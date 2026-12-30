// cut0-extract: reads media on this Mac with Apple's own frameworks and prints JSON lines.
// Nothing here reaches the network, downloads a model or asks for a permission.
//
// usage: cut0-extract version
//        cut0-extract sound <audio file>
//            SoundAnalysis (built-in classifier) over the file: one line per window, then a summary.
//        cut0-extract speech [--locale <bcp47>]
//            stdin: one "<audio file> <tab> <offset seconds>" per line. SpeechTranscriber on each,
//            with times moved by the offset. Stops with exit 3 if no model for the locale is
//            installed: it never installs one.
//        cut0-extract vision [--every <seconds>] [--size <pixels>] [--pair <seconds>] [--tolerance <seconds>] <movie or still>
//            Vision on frames taken every <every> seconds (a still is one frame): labels, an
//            aesthetics score, counts of people and faces (never who), the change from the frame
//            before (feature print distance), and how the picture moved over the next <pair> seconds.
//        cut0-extract mouths --spans <a:b,c:d> [--fps <n>] [--size <pixels>] <movie>
//            In each of the spans, <fps> times a second (15): where every face is and how far its
//            lips are apart, as a share of the height of the face (never who). One line per frame
//            that shows a face: {"t", "faces": [{"box", "open", "sure", "yaw"}]}.
//        cut0-extract follow [--step <seconds>] [--people <n>] [--size <pixels>] [--skip <a:b,c:d>] <movie>
//            What moves in a movie, every <step> seconds (0.1): the way the camera turned, what moves by itself and
//            where, and at every <n>th of them (2) where people, faces (never who) and their joints are. One line
//            {"follow": {"step", "moves": [[t, x, y, grow, turn, share, own, of, at x, at y]], "people": [{"t",
//            "p": [[x, y, w, h, own]], "f": [[x, y, w, h, yaw, pitch]], "j": [joints]}]}}: x and y in widths and
//            heights a second, to the right and down; grow and turn a second; share of the picture that goes with it;
//            own, how much is left when that is taken off, in `of` of the picture. No frame inside a --skip range is looked at.
//        cut0-extract meta <still>
//            What a picture says about itself (ImageIO): the camera's make and model, the software
//            and lens, when it was taken, and where (latitude, longitude, altitude) when it holds a
//            location. One line {"done": true, ...} with the fields found. Movies and sound are
//            read with ffprobe instead.
//        cut0-extract fdpath <fd>...
//            The path the kernel has now for each open file descriptor given, inherited from the
//            caller (fcntl F_GETPATH): which file was opened, however the path to it was resolved.
//        cut0-extract prints [--every <seconds>] [--tolerance <seconds>] [--size <pixels>] [--bands]
//                            [--skip <a:b,c:d>] --out <file> <movie or still>
//            Frame prints: Vision's image feature print of frames taken every <every> seconds (each
//            the nearest frame that decodes cheaply within the tolerance; a still is one frame), each
//            frame resized to a long side of 299 pixels first. With --bands, a portrait frame is also
//            printed as its centre 16:9 band, the way a 16:9 timeline fills with it. No frame is
//            taken inside a --skip range. Writes the prints to <out> (format below); no pixels.
//        cut0-extract lookup
//            stdin: one JSON request {query: {image} or {video, t}, assets: [{id, kind, prints, file,
//            fps, dur, held}], used: {asset: [[in, out], ...]}, k, candidates}. Finds the clips and
//            times the query image looks like: the whole image, its trimmed content, any screen or
//            viewer Vision finds in it, and for a big screenshot a grid of 16:9 windows; then checks
//            the closest clips by decoding their frames around the best times. One line with the
//            answer, the checked clips and the closest ones by their prints.
//        cut0-extract words --size <w>x<h> --frames <n,n,...> <frames file>
//            The words that stand in frames, and where: the frames file holds grey frames of w by h, a byte a
//            pixel, one after the other. One line a frame named: its number, and each line of words with its
//            place in the frame (0 to 1, from the top left) and how sure the reading is.
//        cut0-extract music <audio file>
//            The shape of a song (Accelerate): tempo and its changes, beats, downbeats and meter,
//            sections, stops and silences, lifts and drops, each with a confidence. Any sample
//            rate and channel count (averaged to mono). One line {"done": true, ...}.
//
// Every run ends with one line {"done": true, ...}. Progress lines are {"progress": 0 to 1}.
//
// A prints file: "C0FP", then little-endian UInt32 format (1), dimensions, count, canonical side
// (299), Vision request revision and two zeros; then per entry a Float32 time in seconds, a UInt32
// variant (0 the whole frame, 1 its centre 16:9 band) and the print as Float32s.

import Accelerate
import AVFoundation
import CoreGraphics
import CoreImage
import CoreMedia
import Foundation
import ImageIO
import SoundAnalysis
import Speech
import UniformTypeIdentifiers
import Vision
import simd

let TOOL_VERSION = "7"
let SOUND_FLOOR = 0.3       // a sound class is reported from this confidence up
let LABEL_FLOOR: Float = 0.3  // the five surest names of a picture are kept from this confidence up
let LABEL_SURE: Float = 0.4   // and every further one from this up: the first five are often one thing five times (outdoor, sky, blue_sky)

struct CommandFailure: Error {
    let message: String
    let code: Int32
}

final class BatchContext: @unchecked Sendable {
    var active = false
    var reqId: Int? = nil
}

let batchCtx = BatchContext()

func emit(_ obj: [String: Any]) {
    var payload = obj
    if batchCtx.active, let id = batchCtx.reqId { payload["_id"] = id }
    guard JSONSerialization.isValidJSONObject(payload),
          let d = try? JSONSerialization.data(withJSONObject: payload, options: [.sortedKeys]) else {
        let fallback = batchCtx.active && batchCtx.reqId != nil
            ? "{\"_id\":\(batchCtx.reqId!),\"error\":\"an output line is not valid JSON\"}\n"
            : "{\"error\":\"an output line is not valid JSON\"}\n"
        FileHandle.standardOutput.write(Data(fallback.utf8))
        if !batchCtx.active { exit(2) }
        return
    }
    FileHandle.standardOutput.write(d)
    FileHandle.standardOutput.write(Data([0x0A]))
}

/// What a look at a movie ends with where none of its pictures could be decoded, which is as often this Mac at that moment as
/// the movie: with what the reader of them said last.
func noFrame(_ why: Error?) throws -> Never {
    let e = why.map { $0 as NSError }
    try failThrow("no frame of this movie could be decoded" + (e.map { ": \($0.domain) \($0.code), \($0.localizedDescription)" } ?? ""))
}

func failThrow(_ s: String, code: Int32 = 2) throws -> Never {
    throw CommandFailure(message: s, code: code)
}

func fail(_ s: String, code: Int32 = 2) -> Never {
    emit(["error": s])
    FileHandle.standardError.write((s + "\n").data(using: .utf8)!)
    exit(code)
}

func round3(_ x: Double) -> Double { x.isFinite ? (x * 1000).rounded() / 1000 : 0 }

func option(_ args: [String], _ name: String) -> String? {
    guard let i = args.firstIndex(of: name), i + 1 < args.count else { return nil }
    return args[i + 1]
}

// ---------- sound ----------

final class Heard: NSObject, SNResultsObserving {
    var windows: [[String: Any]] = []
    var failure: String? = nil
    func request(_ request: SNRequest, didProduce result: SNResult) {
        guard let r = result as? SNClassificationResult else { return }
        let top = r.classifications.prefix(3).filter { $0.confidence >= SOUND_FLOOR }
        let speech = r.classification(forIdentifier: "speech")?.confidence ?? 0
        windows.append(["t": round3(r.timeRange.start.seconds), "d": round3(r.timeRange.duration.seconds),
                        "top": top.map { [$0.identifier, round3($0.confidence)] as [Any] },
                        "speech": round3(speech)])
    }
    func request(_ request: SNRequest, didFailWithError error: Error) { failure = error.localizedDescription }
}

func sound(_ path: String) throws {
    let url = URL(fileURLWithPath: path)
    guard let file = try? AVAudioFile(forReading: url) else { try failThrow("not a sound file this Mac can read") }
    let seconds = Double(file.length) / file.processingFormat.sampleRate
    let t0 = Date()
    do {
        let analyzer = try SNAudioFileAnalyzer(url: url)
        let request = try SNClassifySoundRequest(classifierIdentifier: .version1)
        request.windowDuration = CMTime(seconds: 1.0, preferredTimescale: 1000)
        request.overlapFactor = 0.5
        let heard = Heard()
        try analyzer.add(request, withObserver: heard)
        analyzer.analyze()
        if let f = heard.failure { try failThrow("sound analysis failed: \(f)") }
        for w in heard.windows { emit(w) }
        emit(["done": true, "seconds": round3(seconds), "windows": heard.windows.count,
              "wall_s": round3(Date().timeIntervalSince(t0)), "classifier": "SNClassifierIdentifier.version1"])
    } catch let e as CommandFailure {
        throw e
    } catch {
        try failThrow("sound analysis failed: \(error.localizedDescription)")
    }
}

// ---------- speech and unnamed local speaker turn clustering ----------

struct VoiceDescriptor {
    let vec: [Double]
    let pitch: Double
}

func readMonoFloatPCM(_ path: String) -> (samples: [Float], rate: Double)? {
    guard let file = try? AVAudioFile(forReading: URL(fileURLWithPath: path)) else { return nil }
    let rate = file.processingFormat.sampleRate
    let totalFrames = AVAudioFrameCount(max(0, min(file.length, 16_000 * 3600)))
    guard totalFrames > 0, rate > 0 else { return nil }
    guard let fmt = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: rate, channels: file.processingFormat.channelCount, interleaved: false),
          let buf = AVAudioPCMBuffer(pcmFormat: fmt, frameCapacity: totalFrames) else { return nil }
    do {
        try file.read(into: buf)
    } catch {
        return nil
    }
    let n = Int(buf.frameLength)
    guard n > 0, let chData = buf.floatChannelData else { return nil }
    let chCount = Int(fmt.channelCount)
    if chCount == 1 {
        return (Array(UnsafeBufferPointer(start: chData[0], count: n)), rate)
    }
    var mono = [Float](repeating: 0, count: n)
    let scale = 1.0 / Float(chCount)
    for c in 0..<chCount {
        let ptr = chData[c]
        for i in 0..<n { mono[i] += ptr[i] * scale }
    }
    return (mono, rate)
}

func extractVoiceDescriptor(samples: [Float], rate: Double, start: Double, end: Double) -> VoiceDescriptor? {
    let i0 = max(0, Int(floor(start * rate)))
    let i1 = min(samples.count, Int(ceil(end * rate)))
    let frameSize = 512
    let hop = 256
    guard i1 - i0 >= frameSize else { return nil }

    let log2n = vDSP_Length(9)
    guard let fftSetup = vDSP_create_fftsetup(log2n, FFTRadix(kFFTRadix2)) else { return nil }
    defer { vDSP_destroy_fftsetup(fftSetup) }

    var hann = [Float](repeating: 0, count: frameSize)
    vDSP_hann_window(&hann, vDSP_Length(frameSize), Int32(vDSP_HANN_NORM))

    let half = frameSize / 2
    let numBands = 12
    let minHz = 80.0
    let maxHz = min(7500.0, rate * 0.48)
    let logMin = log(minHz)
    let logSpan = log(max(minHz + 1.0, maxHz)) - logMin
    var bandOfBin = [Int](repeating: -1, count: half)
    for k in 1..<half {
        let hz = Double(k) * rate / Double(frameSize)
        if hz >= minHz && hz <= maxHz {
            let b = Int(floor(((log(hz) - logMin) / logSpan) * Double(numBands)))
            bandOfBin[k] = min(numBands - 1, max(0, b))
        }
    }

    var bandSums = [Double](repeating: 0, count: numBands)
    var centroidSum = 0.0
    var zcrSum = 0.0
    var pitches: [Double] = []
    var voicedFrames = 0

    var windowed = [Float](repeating: 0, count: frameSize)
    var real = [Float](repeating: 0, count: half)
    var imag = [Float](repeating: 0, count: half)
    let lagMin = max(16, Int(rate / 420.0))
    let lagMax = min(frameSize / 2 - 2, Int(rate / 70.0))

    var pos = i0
    while pos + frameSize <= i1 {
        var energy: Float = 0
        samples.withUnsafeBufferPointer { buf in
            let ptr = buf.baseAddress!.advanced(by: pos)
            vDSP_svesq(ptr, 1, &energy, vDSP_Length(frameSize))
        }
        let rms = sqrt(Double(energy) / Double(frameSize))
        if rms >= 0.005 {
            voicedFrames += 1
            var zc = 0
            for j in 0..<frameSize {
                let s = samples[pos + j]
                windowed[j] = s * hann[j]
                if j > 0 && ((samples[pos + j - 1] >= 0) != (s >= 0)) { zc += 1 }
            }
            zcrSum += Double(zc) / Double(frameSize)

            // Autocorrelation pitch estimate in 70..420 Hz.
            if lagMax > lagMin {
                var r0 = 0.0
                for j in 0..<frameSize { let x = Double(windowed[j]); r0 += x * x }
                if r0 > 1e-9 {
                    var bestLag = 0
                    var bestCorr = 0.0
                    for lag in lagMin...lagMax {
                        var sum = 0.0
                        let limit = frameSize - lag
                        for j in 0..<limit { sum += Double(windowed[j]) * Double(windowed[j + lag]) }
                        let norm = sum / r0
                        if norm > bestCorr { bestCorr = norm; bestLag = lag }
                    }
                    if bestCorr >= 0.35 && bestLag > 0 {
                        pitches.append(rate / Double(bestLag))
                    }
                }
            }

            // Split-complex real FFT for 12-band log spectrum + spectral centroid.
            for k in 0..<half {
                real[k] = windowed[2 * k]
                imag[k] = windowed[2 * k + 1]
            }
            real.withUnsafeMutableBufferPointer { rBuf in
                imag.withUnsafeMutableBufferPointer { iBuf in
                    var split = DSPSplitComplex(realp: rBuf.baseAddress!, imagp: iBuf.baseAddress!)
                    vDSP_fft_zrip(fftSetup, &split, 1, log2n, FFTDirection(FFT_FORWARD))
                }
            }
            var magSum = 0.0
            var freqMagSum = 0.0
            for k in 1..<half {
                let pwr = Double(real[k] * real[k] + imag[k] * imag[k])
                let mag = sqrt(pwr)
                let hz = Double(k) * rate / Double(frameSize)
                magSum += mag
                freqMagSum += hz * mag
                let b = bandOfBin[k]
                if b >= 0 { bandSums[b] += pwr }
            }
            if magSum > 1e-9 {
                centroidSum += (freqMagSum / magSum) / (rate * 0.5)
            }
        }
        pos += hop
    }

    guard voicedFrames >= 2 else { return nil }
    var logBands = bandSums.map { log10(max(1e-12, $0 / Double(voicedFrames))) }
    let meanBand = logBands.reduce(0, +) / Double(numBands)
    logBands = logBands.map { $0 - meanBand }

    let meanCentroid = centroidSum / Double(voicedFrames)
    let meanZcr = zcrSum / Double(voicedFrames)
    let medPitch: Double = {
        guard !pitches.isEmpty else { return 0 }
        let sorted = pitches.sorted()
        return sorted[sorted.count / 2]
    }()
    let pitchFeat = medPitch > 0 ? (log2(medPitch / 70.0) / log2(420.0 / 70.0)) * 2.5 : 0.0
    var vec = logBands + [meanCentroid * 4.0, meanZcr * 4.0, pitchFeat]
    let norm = sqrt(vec.reduce(0.0) { $0 + $1 * $1 })
    if norm > 1e-9 { vec = vec.map { $0 / norm } }
    return VoiceDescriptor(vec: vec, pitch: medPitch)
}

func clusterSpeakerDescriptors(_ descs: [VoiceDescriptor?]) -> [String] {
    struct Cluster {
        var sumVec: [Double]
        var pitchSum: Double
        var pitchCount: Int
        var count: Int
    }
    var clusters: [Cluster] = []
    var labels: [String] = []
    let maxClusters = 16

    func cosine(_ a: [Double], _ b: [Double]) -> Double {
        var dot = 0.0, na = 0.0, nb = 0.0
        for i in 0..<min(a.count, b.count) {
            dot += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]
        }
        let den = sqrt(na) * sqrt(nb)
        return den > 1e-12 ? dot / den : 0.0
    }

    for desc in descs {
        guard let d = desc else {
            labels.append(labels.last ?? "speaker-1")
            continue
        }
        var bestIdx = -1
        var bestScore = -Double.infinity
        for (ci, cl) in clusters.enumerated() {
            let centroid = cl.sumVec.map { $0 / Double(cl.count) }
            let sim = cosine(d.vec, centroid)
            let cPitch = cl.pitchCount > 0 ? cl.pitchSum / Double(cl.pitchCount) : 0.0
            let matched: Bool
            var score = sim
            if d.pitch > 0 && cPitch > 0 {
                let semis = abs(12.0 * log2(d.pitch / cPitch))
                matched = (semis <= 4.0 && sim >= 0.78) || (semis <= 2.2 && sim >= 0.68)
                score -= 0.04 * semis
            } else {
                matched = sim >= 0.86
            }
            if matched && score > bestScore {
                bestScore = score
                bestIdx = ci
            }
        }
        if bestIdx >= 0 {
            for k in 0..<d.vec.count { clusters[bestIdx].sumVec[k] += d.vec[k] }
            if d.pitch > 0 { clusters[bestIdx].pitchSum += d.pitch; clusters[bestIdx].pitchCount += 1 }
            clusters[bestIdx].count += 1
            labels.append("speaker-\(bestIdx + 1)")
        } else if clusters.count < maxClusters {
            clusters.append(Cluster(sumVec: d.vec, pitchSum: d.pitch > 0 ? d.pitch : 0, pitchCount: d.pitch > 0 ? 1 : 0, count: 1))
            labels.append("speaker-\(clusters.count)")
        } else {
            // Assign to closest cluster once cap is reached.
            var nearIdx = 0
            var nearSim = -Double.infinity
            for (ci, cl) in clusters.enumerated() {
                let centroid = cl.sumVec.map { $0 / Double(cl.count) }
                let sim = cosine(d.vec, centroid)
                if sim > nearSim { nearSim = sim; nearIdx = ci }
            }
            labels.append("speaker-\(nearIdx + 1)")
        }
    }
    return labels
}

func buildSpeakerTurns(_ segments: [[String: Any]]) -> [[String: Any]] {
    var turns: [[String: Any]] = []
    for seg in segments {
        guard let spk = seg["speaker"] as? String,
              let t = seg["t"] as? Double,
              let tEnd = seg["t_end"] as? Double else { continue }
        let wc = (seg["words"] as? [[Any]])?.count ?? (seg["words_count"] as? Int ?? 0)
        if var last = turns.last,
           let lastSpk = last["speaker"] as? String,
           let lastEnd = last["t_end"] as? Double,
           lastSpk == spk && t <= lastEnd + 1.5 {
            last["t_end"] = round3(max(lastEnd, tEnd))
            last["words_count"] = ((last["words_count"] as? Int) ?? 0) + wc
            turns[turns.count - 1] = last
        } else {
            turns.append(["speaker": spk, "t": round3(t), "t_end": round3(tEnd), "words_count": wc])
        }
    }
    return turns
}

func speakersCommand(_ args: [String]) throws {
    guard let filePath = args.last, !filePath.hasPrefix("--") else {
        try failThrow("usage: cut0-extract speakers --segments t0:t1,t2:t3 <audio file>")
    }
    guard let segStr = option(args, "--segments"), !segStr.isEmpty else {
        try failThrow("speakers requires --segments t0:t1,t2:t3,...")
    }
    guard let pcm = readMonoFloatPCM(filePath) else {
        try failThrow("could not read audio samples from \(filePath)")
    }
    var spans: [(Double, Double)] = []
    for part in segStr.split(separator: ",") {
        let ab = part.split(separator: ":")
        guard ab.count == 2, let a = Double(ab[0]), let b = Double(ab[1]), b > a else { continue }
        spans.append((a, b))
    }
    let descs = spans.map { extractVoiceDescriptor(samples: pcm.samples, rate: pcm.rate, start: $0.0, end: $0.1) }
    let labels = clusterSpeakerDescriptors(descs)
    var segs: [[String: Any]] = []
    for (idx, sp) in spans.enumerated() {
        segs.append(["t": round3(sp.0), "t_end": round3(sp.1), "speaker": labels[idx]])
    }
    let turns = buildSpeakerTurns(segs)
    let distinct = Set(labels).count
    emit(["done": true, "speakers": distinct, "segments": segs, "turns": turns])
}

func speech(_ args: [String]) async {
    guard SpeechTranscriber.isAvailable else { fail("SpeechTranscriber is not available on this Mac", code: 3) }
    let installed = await SpeechTranscriber.installedLocales
    let names = installed.map { $0.identifier(.bcp47) }
    let asked = option(args, "--locale")
    let locale: Locale? = {
        if let a = asked, a != "auto" { return installed.first { $0.identifier(.bcp47) == a } }
        return installed.first { $0.identifier(.bcp47) == "en-US" } ?? installed.first { $0.identifier(.bcp47).hasPrefix("en") }
    }()
    guard let locale = locale else {
        emit(["installed": names])
        fail("no speech model is installed for \(asked ?? "English"); cut0 never installs one", code: 3)
    }
    emit(["locale": locale.identifier(.bcp47), "installed": names])
    var lines: [String] = []
    while let line = readLine() { if !line.isEmpty { lines.append(line) } }
    let t0 = Date()
    var audio = 0.0
    struct PieceOut {
        let index: Int
        let offset: Double
        var segments: [[String: Any]]
        let error: String?
    }
    var pieceOuts: [PieceOut] = []
    var allDescs: [VoiceDescriptor?] = []
    var segRefs: [(Int, Int)] = []

    for (i, line) in lines.enumerated() {
        let parts = line.components(separatedBy: "\t")
        let path = parts[0]
        let offset = parts.count > 1 ? (Double(parts[1]) ?? 0) : 0
        do {
            let file = try AVAudioFile(forReading: URL(fileURLWithPath: path))
            audio += Double(file.length) / file.processingFormat.sampleRate
            let transcriber = SpeechTranscriber(locale: locale, transcriptionOptions: [], reportingOptions: [],
                                                attributeOptions: [.audioTimeRange])
            let analyzer = SpeechAnalyzer(modules: [transcriber])
            let collect = Task { () -> [[String: Any]] in
                var out: [[String: Any]] = []
                for try await r in transcriber.results {
                    let text = String(r.text.characters).trimmingCharacters(in: .whitespacesAndNewlines)
                    if text.isEmpty { continue }
                    let start = r.range.start.seconds, length = r.range.duration.seconds
                    var words: [[Any]] = []
                    for run in r.text.runs {
                        guard let range = run.audioTimeRange else { continue }
                        let word = String(r.text[run.range].characters).trimmingCharacters(in: .whitespacesAndNewlines)
                        if word.isEmpty { continue }
                        words.append([round3(offset + range.start.seconds), round3(offset + range.end.seconds), word])
                    }
                    out.append(["t": round3(offset + (start.isFinite ? start : 0)),
                                "t_end": round3(offset + (start.isFinite ? start : 0) + (length.isFinite ? length : 0)),
                                "text": text, "words": words])
                }
                return out
            }
            if let last = try await analyzer.analyzeSequence(from: file) {
                try await analyzer.finalizeAndFinish(through: last)
            } else {
                await analyzer.cancelAndFinishNow()
            }
            let segments = try await collect.value
            let pcm = segments.isEmpty ? nil : readMonoFloatPCM(path)
            let pIdx = pieceOuts.count
            pieceOuts.append(PieceOut(index: i, offset: offset, segments: segments, error: nil))
            for (sIdx, seg) in segments.enumerated() {
                let st = (seg["t"] as? Double ?? offset) - offset
                let en = max(st + 0.05, (seg["t_end"] as? Double ?? (offset + st + 0.05)) - offset)
                let desc = pcm.flatMap { extractVoiceDescriptor(samples: $0.samples, rate: $0.rate, start: max(0, st), end: en) }
                allDescs.append(desc)
                segRefs.append((pIdx, sIdx))
            }
        } catch {
            pieceOuts.append(PieceOut(index: i, offset: offset, segments: [], error: error.localizedDescription))
        }
        emit(["progress": round3(Double(i + 1) / Double(max(1, lines.count)))])
    }

    let speakerLabels = clusterSpeakerDescriptors(allDescs)
    for (k, ref) in segRefs.enumerated() {
        pieceOuts[ref.0].segments[ref.1]["speaker"] = speakerLabels[k]
    }
    var allSegments: [[String: Any]] = []
    for p in pieceOuts {
        if let err = p.error {
            emit(["file": p.index, "offset": round3(p.offset), "error": err])
        } else {
            let pTurns = buildSpeakerTurns(p.segments)
            allSegments.append(contentsOf: p.segments)
            emit(["file": p.index, "offset": round3(p.offset), "segments": p.segments, "turns": pTurns])
        }
    }
    let allTurns = buildSpeakerTurns(allSegments)
    let speakerCount = Set(speakerLabels).count
    emit(["done": true, "files": lines.count, "audio_s": round3(audio), "wall_s": round3(Date().timeIntervalSince(t0)),
          "engine": "SpeechTranscriber", "locale": locale.identifier(.bcp47),
          "speakers": speakerCount, "turns": allTurns])
}

// ---------- vision ----------

/// How the picture moved between two frames: the shift of its centre as a share of the frame's
/// width and height, and how much it grew. Nil when the two cannot be matched. Vision's
/// homographic registration reads low past a shift of about 2 percent of the frame, so pairs are
/// taken a short time apart.
func shift(from a: CGImage, to b: CGImage) -> (x: Double, y: Double, grow: Double)? {
    let req = VNHomographicImageRegistrationRequest(targetedCGImage: b, options: [:])
    try? see([req], VNImageRequestHandler(cgImage: a, options: [:]))
    guard let o = req.results?.first as? VNImageHomographicAlignmentObservation else { return nil }
    let m = o.warpTransform
    let w = Float(a.width), h = Float(a.height)
    func moved(_ x: Float, _ y: Float) -> SIMD2<Float>? {
        let p = m * SIMD3<Float>(x, y, 1)
        return abs(p.z) > 1e-6 ? SIMD2<Float>(p.x / p.z, p.y / p.z) : nil
    }
    guard let c = moved(w / 2, h / 2), let left = moved(w / 4, h / 2), let right = moved(3 * w / 4, h / 2),
          let top = moved(w / 2, h / 4), let bottom = moved(w / 2, 3 * h / 4) else { return nil }
    let dx = Double((c.x - w / 2) / w), dy = Double((c.y - h / 2) / h)
    let grow = Double((simd_distance(left, right) / (w / 2) + simd_distance(top, bottom) / (h / 2)) / 2)
    if abs(dx) > 0.5 || abs(dy) > 0.5 || grow < 0.5 || grow > 2 { return nil }
    return (dx, dy, grow)
}

/// Pixel-level objective visual quality on a decoded CGImage (luma, contrast, highlight/shadow clipping,
/// saturation, warmth, and Laplacian variance sharpness). Fast pure CoreGraphics/CPU (< 1 ms at 512px).
func imageQualityMetrics(_ img: CGImage) -> [String: Any]? {
    let maxSide = 160
    let scale = min(1.0, Double(maxSide) / Double(max(img.width, img.height)))
    let w = max(8, Int((Double(img.width) * scale).rounded()))
    let h = max(8, Int((Double(img.height) * scale).rounded()))
    var rgba = [UInt8](repeating: 0, count: w * h * 4)
    guard let ctx = CGContext(
        data: &rgba, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4,
        space: SRGB, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
    ) else { return nil }
    ctx.interpolationQuality = .low
    ctx.draw(img, in: CGRect(x: 0, y: 0, width: w, height: h))
    let n = w * h
    var luma = [Double](repeating: 0, count: n)
    var lumaSum = 0.0
    var satSum = 0.0
    var warmthSum = 0.0
    var clipHigh = 0
    var clipLow = 0
    for i in 0..<n {
        let base = i * 4
        let r = Double(rgba[base])
        let g = Double(rgba[base + 1])
        let b = Double(rgba[base + 2])
        let y = 0.2126 * r + 0.7152 * g + 0.0722 * b
        luma[i] = y
        lumaSum += y
        if y >= 248.0 { clipHigh += 1 }
        if y <= 8.0 { clipLow += 1 }
        let mx = max(r, max(g, b))
        let mn = min(r, min(g, b))
        satSum += mx > 1.0 ? (mx - mn) / mx : 0.0
        warmthSum += (r - b) / 255.0
    }
    let lumaMean = lumaSum / Double(n)
    var varSum = 0.0
    for i in 0..<n {
        let d = luma[i] - lumaMean
        varSum += d * d
    }
    let lumaStd = sqrt(varSum / Double(n))
    // 4-neighbor discrete Laplacian variance on interior pixels (objective focus/sharpness measure).
    var lapSum = 0.0
    var lapSqSum = 0.0
    var lapCount = 0
    if w >= 3 && h >= 3 {
        for yy in 1..<(h - 1) {
            let row = yy * w
            for xx in 1..<(w - 1) {
                let idx = row + xx
                let lap = luma[idx - 1] + luma[idx + 1] + luma[idx - w] + luma[idx + w] - 4.0 * luma[idx]
                lapSum += lap
                lapSqSum += lap * lap
                lapCount += 1
            }
        }
    }
    let lapMean = lapCount > 0 ? lapSum / Double(lapCount) : 0.0
    let sharpness = lapCount > 0 ? max(0.0, (lapSqSum / Double(lapCount)) - lapMean * lapMean) : 0.0
    return [
        "luma_mean": round3(lumaMean),
        "luma_std": round3(lumaStd),
        "clip_high": round3(Double(clipHigh) / Double(n)),
        "clip_low": round3(Double(clipLow) / Double(n)),
        "saturation": round3(satSum / Double(n)),
        "warmth": round3(warmthSum / Double(n)),
        "sharpness": round3(sharpness),
    ]
}

/// The neural engine is shared by every program, and holds only so many models: while macOS goes through a photo library it can turn
/// cut0's away for hours. What it turns away is done on the processor, which takes about twice as long and sees nearly the
/// same (a label up to 0.06 surer or less sure). The prints of a frame come out up to 0.06 apart, where two
/// other pictures are far more. For a
/// minute after that it is not asked again, as each no takes time too.
let engineLock = NSLock()
var engineFullUntil = Date.distantPast
func onProcessor(_ requests: [VNRequest]) -> Bool {
    guard #available(macOS 14.0, *) else { return false }
    for r in requests {
        guard let stages = try? r.supportedComputeStageDevices else { return false }
        for (stage, devices) in stages {
            guard let cpu = devices.first(where: { if case .cpu = $0 { return true } else { return false } }) else { return false }
            r.setComputeDevice(cpu, for: stage)
        }
    }
    return true
}
func engineTurnedAway(_ error: Error) -> Bool {
    let said = "\(error) \(error.localizedDescription)".lowercased()
    return ["espresso", "anecf", "ane model", "inference plan", "unable to setup request", "neural"].contains { said.contains($0) }
}
/// processor: not asked at all. Returns whether the processor did it.
@discardableResult
func see(_ requests: [VNRequest], _ handler: VNImageRequestHandler, processor: Bool = false) throws -> Bool {
    engineLock.lock(); let full = processor || engineFullUntil > Date(); engineLock.unlock()
    if full && onProcessor(requests) { try handler.perform(requests); return true }
    do { try handler.perform(requests); return false } catch {
        guard engineTurnedAway(error), onProcessor(requests) else { throw error }
        engineLock.lock(); engineFullUntil = Date().addingTimeInterval(60); engineLock.unlock()
        try handler.perform(requests)
        return true
    }
}

/// Labels, aesthetics, people and faces (counts + normalized boxes + pose angles, never who),
/// attention saliency, objective pixel quality, and a feature print for one frame.
func look(_ img: CGImage) -> ([String: Any], VNFeaturePrintObservation?) {
    var out: [String: Any] = [:]
    let classify = VNClassifyImageRequest()
    let print = VNGenerateImageFeaturePrintRequest()
    let faces = VNDetectFaceRectanglesRequest()
    let people = VNDetectHumanRectanglesRequest()
    let aesthetics = VNCalculateImageAestheticsScoresRequest()
    let saliency = VNGenerateAttentionBasedSaliencyImageRequest()
    do {
        try see([classify, print, faces, people, aesthetics, saliency], VNImageRequestHandler(cgImage: img, options: [:]))
    } catch {
        out["error"] = error.localizedDescription
        return (out, nil)
    }
    let labels = (classify.results ?? []).filter { $0.confidence >= LABEL_FLOOR }.enumerated()
        .filter { $0.offset < 5 || $0.element.confidence >= LABEL_SURE }.map { $0.element }
    out["labels"] = labels.map { [$0.identifier, round3(Double($0.confidence))] as [Any] }
    let faceObs = faces.results ?? []
    let humanObs = people.results ?? []
    out["faces"] = faceObs.count
    out["people"] = humanObs.count
    if !faceObs.isEmpty {
        out["face_boxes"] = faceObs.prefix(12).map { f -> [String: Any] in
            let bb = f.boundingBox
            var item: [String: Any] = [
                "box": [round3(bb.origin.x), round3(1.0 - bb.origin.y - bb.height), round3(bb.width), round3(bb.height)]
            ]
            if let yaw = f.yaw?.doubleValue { item["yaw"] = round3(yaw) }
            if let pitch = f.pitch?.doubleValue { item["pitch"] = round3(pitch) }
            if let roll = f.roll?.doubleValue { item["roll"] = round3(roll) }
            return item
        }
    }
    if !humanObs.isEmpty {
        out["human_boxes"] = humanObs.prefix(12).map { h -> [Double] in
            let bb = h.boundingBox
            return [round3(bb.origin.x), round3(1.0 - bb.origin.y - bb.height), round3(bb.width), round3(bb.height)]
        }
    }
    if let sal = saliency.results?.first?.salientObjects?.first {
        let bb = sal.boundingBox
        out["saliency"] = [round3(bb.origin.x), round3(1.0 - bb.origin.y - bb.height), round3(bb.width), round3(bb.height)]
    }
    if let a = aesthetics.results?.first {
        out["aesthetics"] = round3(Double(a.overallScore))
        out["utility"] = a.isUtility
    }
    if let q = imageQualityMetrics(img) {
        out["quality"] = q
    }
    return (out, print.results?.first)
}

func stillImage(_ path: String, size: Int) -> CGImage? {
    guard let src = CGImageSourceCreateWithURL(URL(fileURLWithPath: path) as CFURL, nil) else { return nil }
    let opts: [CFString: Any] = [kCGImageSourceCreateThumbnailFromImageAlways: true,
                                 kCGImageSourceCreateThumbnailWithTransform: true,
                                 kCGImageSourceThumbnailMaxPixelSize: size]
    return CGImageSourceCreateThumbnailAtIndex(src, 0, opts as CFDictionary)
}

let stillTypes: Set<String> = ["jpg", "jpeg", "heic", "heif", "png", "tif", "tiff", "dng", "webp", "gif", "avif"]

func vision(_ args: [String]) async throws {
    guard let path = args.last, args.count >= 3 else { try failThrow("usage: cut0-extract vision [--every s] [--size px] [--pair s] <file>") }
    let every = max(0.1, Double(option(args, "--every") ?? "1") ?? 1)
    let size = max(64, Int(option(args, "--size") ?? "512") ?? 512)
    let pair = max(0.0, Double(option(args, "--pair") ?? "0.1") ?? 0.1)
    let tolerance = min(every / 2, max(0.0, Double(option(args, "--tolerance") ?? "0") ?? 0))
    let t0 = Date()
    if stillTypes.contains(URL(fileURLWithPath: path).pathExtension.lowercased()) {
        guard let img = stillImage(path, size: size) else { try failThrow("not a picture this Mac can read") }
        var (f, _) = autoreleasepool { look(img) }
        f["t"] = 0
        emit(f)
        emit(["done": true, "frames": 1, "wall_s": round3(Date().timeIntervalSince(t0))])
        return
    }
    let asset = AVURLAsset(url: URL(fileURLWithPath: path), options: [AVURLAssetPreferPreciseDurationAndTimingKey: true])
    guard let duration = try? await asset.load(.duration), duration.seconds.isFinite, duration.seconds > 0 else {
        try failThrow("not a movie this Mac can read")
    }
    let seconds = duration.seconds
    // Samples take the nearest frame within the tolerance; the pair frame is always exact.
    let gen = AVAssetImageGenerator(asset: asset)
    gen.appliesPreferredTrackTransform = true
    gen.requestedTimeToleranceBefore = CMTime(seconds: tolerance, preferredTimescale: 600)
    gen.requestedTimeToleranceAfter = CMTime(seconds: tolerance, preferredTimescale: 600)
    gen.maximumSize = CGSize(width: size, height: size)
    let exact = AVAssetImageGenerator(asset: asset)
    exact.appliesPreferredTrackTransform = true
    exact.requestedTimeToleranceBefore = .zero
    exact.requestedTimeToleranceAfter = .zero
    exact.maximumSize = CGSize(width: size, height: size)
    var times: [Double] = []
    var t = min(every / 2, seconds / 2)
    while t < seconds { times.append(t); t += every }
    var previous: VNFeaturePrintObservation? = nil
    var frames = 0
    var failed = 0
    var why: Error? = nil
    for (i, at) in times.enumerated() {
        let img: CGImage, actual: CMTime
        do { (img, actual) = try await gen.image(at: CMTime(seconds: at, preferredTimescale: 600)) } catch { failed += 1; why = error; continue }
        var (f, print) = look(img)
        f["t"] = round3(actual.seconds)
        if let p = print, let q = previous {
            var d: Float = 0
            if (try? p.computeDistance(&d, to: q)) != nil { f["change"] = round3(Double(d)) }
        }
        if print != nil { previous = print }
        if pair > 0, actual.seconds + pair < seconds,
           let (next, nextAt) = try? await exact.image(at: CMTime(seconds: actual.seconds + pair, preferredTimescale: 600)) {
            let dt = nextAt.seconds - actual.seconds
            if dt > 0.01, let s = shift(from: img, to: next) {
                // per second: share of the width, share of the height, and growth as a log rate
                f["moves"] = [round3(s.x / dt), round3(s.y / dt)]
                f["grow"] = round3(log(s.grow) / dt)
            }
        }
        emit(f)
        frames += 1
        emit(["progress": round3(Double(i + 1) / Double(times.count))])
    }
    if frames == 0 { try noFrame(why) }
    let wall = Date().timeIntervalSince(t0)
    emit(["done": true, "frames": frames, "failed": failed, "seconds": round3(seconds), "wall_s": round3(wall),
          "ms_per_frame": round3(frames > 0 ? wall * 1000 / Double(frames) : 0)])
}

// ---------- what moves, a tenth of a second at a time ----------

/// A small grey picture: `w` by `h`, a byte a pixel, rows one after the other.
struct Grey {
    var w: Int, h: Int
    var p: [UInt8]
    init(_ w: Int, _ h: Int) { self.w = w; self.h = h; p = [UInt8](repeating: 0, count: w * h) }
    /// Half as wide and half as high, the mean of four.
    func half() -> Grey {
        var out = Grey(w / 2, h / 2)
        for y in 0..<out.h {
            for x in 0..<out.w {
                let a = (2 * y) * w + 2 * x
                out.p[y * out.w + x] = UInt8((Int(p[a]) + Int(p[a + 1]) + Int(p[a + w]) + Int(p[a + w + 1]) + 2) >> 2)
            }
        }
        return out
    }
}

/// The light of a decoded picture, made small: long side `long`.
func greyOf(_ buf: CVPixelBuffer, long: Int) -> Grey? {
    CVPixelBufferLockBaseAddress(buf, .readOnly)
    defer { CVPixelBufferUnlockBaseAddress(buf, .readOnly) }
    guard let base = CVPixelBufferGetBaseAddressOfPlane(buf, 0) else { return nil }
    let w = CVPixelBufferGetWidthOfPlane(buf, 0), h = CVPixelBufferGetHeightOfPlane(buf, 0)
    let scale = Double(long) / Double(max(w, h))
    var out = Grey(max(16, Int((Double(w) * scale / 4).rounded()) * 4), max(16, Int((Double(h) * scale / 4).rounded()) * 4))
    var src = vImage_Buffer(data: base, height: vImagePixelCount(h), width: vImagePixelCount(w), rowBytes: CVPixelBufferGetBytesPerRowOfPlane(buf, 0))
    let (ow, oh) = (out.w, out.h)
    let ok = out.p.withUnsafeMutableBytes { q -> Bool in
        var dst = vImage_Buffer(data: q.baseAddress!, height: vImagePixelCount(oh), width: vImagePixelCount(ow), rowBytes: ow)
        return vImageScale_Planar8(&src, &dst, nil, vImage_Flags(kvImageNoFlags)) == kvImageNoError
    }
    return ok ? out : nil
}

/// How far each piece of a picture has moved since the one before: found coarse, then fine, then between the pixels.
struct Piece { var x: Double, y: Double, dx: Double, dy: Double, sure: Double }

func piecesMoved(_ a: Grey, _ b: Grey, _ a2: Grey, _ b2: Grey) -> [Piece] {
    let P = 12, S = 10, R = 9
    var out: [Piece] = []
    let w = a.w, h = a.h, w2 = a2.w, h2 = a2.h
    a.p.withUnsafeBufferPointer { ap in b.p.withUnsafeBufferPointer { bp in a2.p.withUnsafeBufferPointer { ap2 in b2.p.withUnsafeBufferPointer { bp2 in
        // The picture in `a` around (x, y) against the one in `b` moved by (dx, dy).
        func far(_ p: UnsafeBufferPointer<UInt8>, _ q: UnsafeBufferPointer<UInt8>, _ w: Int, _ h: Int, _ x: Int, _ y: Int, _ n: Int, _ dx: Int, _ dy: Int, _ stop: Int) -> Int {
            if x + dx < 0 || y + dy < 0 || x + dx + n > w || y + dy + n > h { return Int.max }
            var s = 0
            for j in 0..<n {
                let u = (y + j) * w + x, v = (y + dy + j) * w + x + dx
                var row = 0
                for i in 0..<n { row += abs(Int(p[u + i]) - Int(q[v + i])) }
                s += row
                if s >= stop { return s }
            }
            return s
        }
        var y = 3
        while y + P <= h - 2 {
            var x = 3
            while x + P <= w - 2 {
                // Where a piece is one plain tone nothing can be told of it.
                var sum = 0, sq = 0
                for j in 0..<P { for i in 0..<P { let v = Int(ap[(y + j) * w + x + i]); sum += v; sq += v * v } }
                let n = P * P, spread = (Double(sq) / Double(n) - pow(Double(sum) / Double(n), 2)).squareRoot()
                if spread >= 5 {
                    var best = Int.max, bx = 0, by = 0
                    let c = P / 2
                    for dy in -R...R { for dx in -R...R {
                        let d = far(ap2, bp2, w2, h2, x / 2, y / 2, c, dx, dy, best)
                        // Of two that are alike the nearer one.
                        let e = d == Int.max ? d : d + abs(dx) + abs(dy)
                        if e < best { best = e; bx = dx; by = dy }
                    } }
                    var fine = Int.max, fx = 2 * bx, fy = 2 * by
                    for dy in (2 * by - 2)...(2 * by + 2) { for dx in (2 * bx - 2)...(2 * bx + 2) {
                        let d = far(ap, bp, w, h, x, y, P, dx, dy, fine)
                        if d < fine { fine = d; fx = dx; fy = dy }
                    } }
                    if fine < Int.max {
                        func between(_ l: Int, _ m: Int, _ r: Int) -> Double {
                            guard l < Int.max, r < Int.max else { return 0 }
                            let d = Double(l + r - 2 * m)
                            return d > 0 ? max(-0.5, min(0.5, Double(l - r) / (2 * d))) : 0
                        }
                        let ox = between(far(ap, bp, w, h, x, y, P, fx - 1, fy, Int.max), fine, far(ap, bp, w, h, x, y, P, fx + 1, fy, Int.max))
                        let oy = between(far(ap, bp, w, h, x, y, P, fx, fy - 1, Int.max), fine, far(ap, bp, w, h, x, y, P, fx, fy + 1, Int.max))
                        let left = Double(fine) / Double(n)
                        out.append(Piece(x: Double(x) + Double(P) / 2, y: Double(y) + Double(P) / 2, dx: Double(fx) + ox, dy: Double(fy) + oy, sure: spread / (spread + 4 * left)))
                    }
                }
                x += S
            }
            y += S
        }
    } } } }
    return out
}

/// The one movement most of the picture shares: how far its middle went, how much it grew and turned. That is the camera.
struct Moved { var x = 0.0, y = 0.0, grow = 0.0, turn = 0.0, share = 0.0 }

func sharedMove(_ list: [Piece], w: Int, h: Int) -> Moved? {
    guard list.count >= 6 else { return nil }
    let cx = Double(w) / 2, cy = Double(h) / 2
    func middle(_ v: [Double]) -> Double { let s = v.sorted(); return s[s.count / 2] }
    var m = Moved(x: middle(list.map { $0.dx }), y: middle(list.map { $0.dy }))
    for reach in [3.0, 1.6, 1.0, 0.8] {
        var sw = 0.0, sx = 0.0, sy = 0.0, sr = 0.0, su = 0.0, sv = 0.0, sg = 0.0, st = 0.0
        for q in list {
            let px = q.x - cx, py = q.y - cy
            let ex = q.dx - (m.x + m.grow * px - m.turn * py), ey = q.dy - (m.y + m.grow * py + m.turn * px)
            let d = (ex * ex + ey * ey).squareRoot() / reach
            if d >= 1 { continue }
            let k = q.sure * pow(1 - d * d, 2)
            sw += k; sx += k * px; sy += k * py; sr += k * (px * px + py * py)
            su += k * q.dx; sv += k * q.dy; sg += k * (px * q.dx + py * q.dy); st += k * (px * q.dy - py * q.dx)
        }
        guard sw > 1 else { return m.share > 0 ? m : nil }
        let mx = sx / sw, my = sy / sw, r = sr - sw * (mx * mx + my * my)
        let g = r > 1 ? (sg - mx * su - my * sv) / r : 0, t = r > 1 ? (st - mx * sv + my * su) / r : 0
        m = Moved(x: su / sw - g * mx + t * my, y: sv / sw - g * my - t * mx, grow: g, turn: t, share: 0)
        let near = list.filter { q in let px = q.x - cx, py = q.y - cy; return hypot(q.dx - (m.x + g * px - t * py), q.dy - (m.y + g * py + t * px)) < reach }
        m.share = near.reduce(0) { $0 + $1.sure } / max(1e-6, list.reduce(0) { $0 + $1.sure })
    }
    return m
}

/// What is left of the change between two pictures when the movement of the camera is taken off, in blocks of 8 pixels.
struct Left { var w = 0, h = 0; var v: [Float] = [] }

func leftOver(_ a: Grey, _ b: Grey, _ m: Moved, scale: Double) -> Left {
    let w = b.w, h = b.h, B = 8
    var out = Left(w: w / B, h: h / B, v: [Float](repeating: 0, count: (w / B) * (h / B)))
    let cx = Double(w) / 2, cy = Double(h) / 2
    a.p.withUnsafeBufferPointer { ap in b.p.withUnsafeBufferPointer { bp in
        for y in 1..<(out.h * B - 1) {
            for x in 1..<(out.w * B - 1) {
                // Where this pixel was in the picture before.
                let px = Double(x) - cx, py = Double(y) - cy
                let u = Double(x) - (m.x * scale + m.grow * px - m.turn * py), v = Double(y) - (m.y * scale + m.grow * py + m.turn * px)
                let x0 = Int(u.rounded(.down)), y0 = Int(v.rounded(.down))
                if x0 < 0 || y0 < 0 || x0 + 1 >= w || y0 + 1 >= h { continue }
                let fx = Float(u - Double(x0)), fy = Float(v - Double(y0)), i = y0 * w + x0
                let was = (Float(ap[i]) * (1 - fx) + Float(ap[i + 1]) * fx) * (1 - fy) + (Float(ap[i + w]) * (1 - fx) + Float(ap[i + w + 1]) * fx) * fy
                let k = y * w + x, now = Float(bp[k])
                // An edge that lies half a pixel beside where it was is no movement.
                let edge = abs(Float(bp[k + 1]) - Float(bp[k - 1])) + abs(Float(bp[k + w]) - Float(bp[k - w]))
                let d = abs(now - was) - 3 - 0.3 * edge
                if d > 0 { out.v[(y / B) * out.w + x / B] += d }
            }
        }
    } }
    let n = Float(B * B)
    for i in out.v.indices { out.v[i] /= n }
    return out
}
extension Left {
    /// How much is left in a part of the picture (0 to 1, from the top left), the mean of its blocks.
    func inside(_ r: CGRect) -> Double {
        let x0 = max(0, Int(r.minX * Double(w))), x1 = min(w, max(x0 + 1, Int((r.maxX * Double(w)).rounded(.up))))
        let y0 = max(0, Int(r.minY * Double(h))), y1 = min(h, max(y0 + 1, Int((r.maxY * Double(h)).rounded(.up))))
        var s: Float = 0, n: Float = 0
        if x0 < x1 && y0 < y1 { for y in y0..<y1 { for x in x0..<x1 { s += v[y * w + x]; n += 1 } } }
        return n > 0 ? Double(s / n) : 0
    }
}

/// A film a phone wrote lies as its sensor stood, with a note how to turn it: what is told is as one sees it.
struct Turned {
    var quarter = 0   // quarter turns to the right
    init(_ t: CGAffineTransform) { quarter = (Int((atan2(t.b, t.a) / (.pi / 2)).rounded()) + 4) % 4 }
    var exif: CGImagePropertyOrientation { [.up, .right, .down, .left][quarter] }
    func move(_ x: Double, _ y: Double) -> (Double, Double) { switch quarter { case 1: return (-y, x); case 2: return (-x, -y); case 3: return (y, -x); default: return (x, y) } }
    func point(_ x: Double, _ y: Double) -> (Double, Double) { switch quarter { case 1: return (1 - y, x); case 2: return (1 - x, 1 - y); case 3: return (y, 1 - x); default: return (x, y) } }
    /// From as one sees it back to as it lies.
    func back(_ r: CGRect) -> CGRect {
        switch quarter {
        case 1: return CGRect(x: r.minY, y: 1 - r.maxX, width: r.height, height: r.width)
        case 2: return CGRect(x: 1 - r.maxX, y: 1 - r.maxY, width: r.width, height: r.height)
        case 3: return CGRect(x: 1 - r.maxY, y: r.minX, width: r.height, height: r.width)
        default: return r
        }
    }
}

let JOINTS: [VNHumanBodyPoseObservation.JointName] = [.nose, .neck, .root, .leftWrist, .rightWrist, .leftAnkle, .rightAnkle]

func followCommand(_ args: [String]) async throws {
    guard let path = args.last, args.count >= 3 else { try failThrow("usage: cut0-extract follow [--step s] [--people n] [--size px] [--skip a:b,c:d] <movie>") }
    let step = max(0.05, Double(option(args, "--step") ?? "0.1") ?? 0.1)
    let each = max(1, Int(option(args, "--people") ?? "2") ?? 2)
    let size = max(160, Int(option(args, "--size") ?? "640") ?? 640)
    let skip = rangesOption(option(args, "--skip"))
    let t0 = Date()
    let asset = AVURLAsset(url: URL(fileURLWithPath: path), options: [AVURLAssetPreferPreciseDurationAndTimingKey: true])
    guard let track = try? await asset.loadTracks(withMediaType: .video).first,
          let (natural, transform) = try? await track.load(.naturalSize, .preferredTransform),
          let duration = try? await asset.load(.duration), duration.seconds.isFinite, duration.seconds > 0, natural.width > 0, natural.height > 0 else {
        try failThrow("not a movie this Mac can read")
    }
    let turned = Turned(transform)
    let scale = min(1, Double(size) / Double(max(natural.width, natural.height)))
    let even = { (x: Double) in max(16, Int((x / 2).rounded()) * 2) }
    let reader = try AVAssetReader(asset: asset)
    let output = AVAssetReaderTrackOutput(track: track, outputSettings: [
        kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_420YpCbCr8BiPlanarFullRange,
        kCVPixelBufferWidthKey as String: even(Double(natural.width) * scale), kCVPixelBufferHeightKey as String: even(Double(natural.height) * scale),
    ])
    output.alwaysCopiesSampleData = false
    guard reader.canAdd(output) else { try failThrow("not a movie this Mac can read") }
    reader.add(output)
    guard reader.startReading() else { try failThrow("not a movie this Mac can read: \(reader.error?.localizedDescription ?? "it does not open")") }

    var moves: [[Any]] = [], people: [[String: Any]] = []
    var before: (t: Double, big: Grey, mid: Grey, small: Grey)? = nil
    var next = 0.0, taken = 0, frames = 0, told = 0.0
    let humans = VNDetectHumanRectanglesRequest(); humans.upperBodyOnly = false
    let faces = VNDetectFaceRectanglesRequest(), pose = VNDetectHumanBodyPoseRequest()
    let r4 = { (x: Double) in x.isFinite ? (x * 10000).rounded() / 10000 : 0 }
    while let sample = output.copyNextSampleBuffer() {
        let t = CMSampleBufferGetPresentationTimeStamp(sample).seconds
        guard t.isFinite, let buf = CMSampleBufferGetImageBuffer(sample) else { continue }
        frames += 1
        if t < next - 0.002 { continue }
        next = max(next + step, t + step / 2)
        if within(t, skip) { before = nil; continue }
        try autoreleasepool {
            guard let big = greyOf(buf, long: 320) else { return }
            let mid = big.half(), small = mid.half()
            var left: Left? = nil
            if let was = before, t - was.t < step * 3 {
                let dt = t - was.t
                if let m = sharedMove(piecesMoved(was.mid, mid, was.small, small), w: mid.w, h: mid.h) {
                    let l = leftOver(was.big, big, m, scale: 2)
                    left = l
                    // Where what moves by itself is, and how much of the picture.
                    var s = 0.0, x = 0.0, y = 0.0, on = 0
                    for j in 0..<l.h { for i in 0..<l.w { let v = Double(l.v[j * l.w + i]); if v > 0.6 { s += v; x += v * (Double(i) + 0.5) / Double(l.w); y += v * (Double(j) + 0.5) / Double(l.h); on += 1 } } }
                    let at = s > 0 ? turned.point(x / s, y / s) : (0.5, 0.5)
                    // The way the camera turned: what is in the picture goes the other way.
                    let (vx, vy) = turned.move(-m.x / Double(mid.w) / dt, -m.y / Double(mid.h) / dt)
                    moves.append([round3(t), r4(vx), r4(vy), r4(m.grow / dt), r4(m.turn / dt), round3(m.share), round3(s / Double(l.w * l.h) * 10), round3(Double(on) / Double(l.w * l.h)), round3(at.0), round3(at.1)])
                } else { moves.append([round3(t)]) }
            }
            if taken % each == 0 {
                let handler = VNImageRequestHandler(cvPixelBuffer: buf, orientation: turned.exif, options: [:])
                try see([humans, faces, pose], handler)
                let as1 = { (b: CGRect) in CGRect(x: b.minX, y: 1 - b.maxY, width: b.width, height: b.height) }
                let bodies = (humans.results ?? []).map { as1($0.boundingBox) }.sorted { $0.height > $1.height }.prefix(6)
                let heads = (faces.results ?? []).sorted { $0.boundingBox.height > $1.boundingBox.height }.prefix(6)
                let poses = (pose.results ?? []).compactMap { o -> (Double, [Any])? in
                    guard let all = try? o.recognizedPoints(.all) else { return nil }
                    let pts = JOINTS.map { j -> Any in if let p = all[j], p.confidence > 0.2 { return [round3(Double(p.location.x)), round3(1 - Double(p.location.y))] }; return NSNull() }
                    let ys = all.values.filter { $0.confidence > 0.2 }.map { Double($0.location.y) }
                    return ys.count >= 4 ? (ys.max()! - ys.min()!, pts) : nil
                }.sorted { $0.0 > $1.0 }.prefix(4)
                var one: [String: Any] = ["t": round3(t)]
                if !bodies.isEmpty { one["p"] = bodies.map { b in [round3(b.minX), round3(b.minY), round3(b.width), round3(b.height), round3(left.map { $0.inside(turned.back(b)) } ?? -1)] } }
                if !heads.isEmpty { one["f"] = heads.map { f -> [Double] in let b = as1(f.boundingBox); return [round3(b.minX), round3(b.minY), round3(b.width), round3(b.height), round3(f.yaw?.doubleValue ?? 9), round3(f.pitch?.doubleValue ?? 9)] } }
                if !poses.isEmpty { one["j"] = poses.map { $0.1 } }
                people.append(one)
            }
            taken += 1
            before = (t, big, mid, small)
        }
        if t - told > 2 { told = t; emit(["progress": round3(min(1, t / duration.seconds))]) }
    }
    if reader.status == .failed && taken == 0 { try failThrow("its pictures could not be read: \(reader.error?.localizedDescription ?? "unknown")") }
    let wall = Date().timeIntervalSince(t0)
    emit(["follow": ["step": step, "moves": moves, "people": people, "upright": turned.quarter % 2 == 1]])
    emit(["done": true, "frames": frames, "looked": taken, "seconds": round3(duration.seconds), "wall_s": round3(wall)])
}

// ---------- words in a picture ----------

/// Every frame is read: asking first where words may stand is quicker, and leaves out words that stand over a busy picture.
func wordsIn(_ img: CGImage) throws -> [[String: Any]] {
    let handler = VNImageRequestHandler(cgImage: img, options: [:])
    let read = VNRecognizeTextRequest()
    read.recognitionLevel = .accurate
    read.usesLanguageCorrection = false
    read.automaticallyDetectsLanguage = true
    read.minimumTextHeight = 0.018
    try see([read], handler)
    return (read.results ?? []).compactMap { line in
        guard let best = line.topCandidates(1).first else { return nil }
        let b = line.boundingBox
        let place = [b.origin.x, 1.0 - b.origin.y - b.height, b.width, b.height].map { (v: Double) in (v * 100000).rounded() / 100000 }
        return ["words": best.string, "sure": round3(Double(best.confidence)), "box": place]
    }
}

func wordsCommand(_ args: [String]) throws {
    let usage = "usage: cut0-extract words --size <w>x<h> --frames <n,n,...> <frames file>"
    let side = (option(args, "--size") ?? "").split(separator: "x").compactMap { Int($0) }
    let frames = (option(args, "--frames") ?? "").split(separator: ",").compactMap { Int($0) }
    guard let path = args.last, side.count == 2, side[0] > 15, side[1] > 15, side[0] * side[1] < 100_000_000 else { try failThrow(usage) }
    let (w, h) = (side[0], side[1])
    guard let file = FileHandle(forReadingAtPath: path) else { try failThrow("the frames file is not there") }
    defer { try? file.close() }
    let t0 = Date()
    for (i, n) in frames.enumerated() {
        try autoreleasepool {
            try file.seek(toOffset: UInt64(n) * UInt64(w * h))
            guard let bytes = try file.read(upToCount: w * h), bytes.count == w * h, let from = CGDataProvider(data: bytes as CFData),
                  let img = CGImage(width: w, height: h, bitsPerComponent: 8, bitsPerPixel: 8, bytesPerRow: w, space: CGColorSpaceCreateDeviceGray(),
                                    bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.none.rawValue), provider: from, decode: nil, shouldInterpolate: false, intent: .defaultIntent)
            else { try failThrow("frame \(n) is not in the frames file") }
            emit(["frame": n, "lines": try wordsIn(img)])
        }
        emit(["progress": round3(Double(i + 1) / Double(frames.count))])
    }
    emit(["done": true, "frames": frames.count, "wall_s": round3(Date().timeIntervalSince(t0))])
}

/// Detect faces in one frame, measure Apple Vision capture quality and head pose, and compute a
/// compact 128-dim L2-normalized local feature print per face. Strictly unnamed (local Apple Vision only).
// A request that fails throws: a neural engine with no room is not a frame with nobody in it.
func facePrintsInFrame(_ img: CGImage) throws -> [[String: Any]] {
    let req = VNDetectFaceRectanglesRequest()
    let handler = VNImageRequestHandler(cgImage: img, options: [:])
    try see([req], handler)
    guard let obs = req.results, !obs.isEmpty else { return [] }
    let qualReq = VNDetectFaceCaptureQualityRequest()
    qualReq.inputFaceObservations = obs
    try? see([qualReq], handler)
    let scored = qualReq.results ?? obs
    let iw = Double(img.width)
    let ih = Double(img.height)
    var out: [[String: Any]] = []
    for f in scored {
        let bb = f.boundingBox
        if bb.width < 0.04 || bb.height < 0.04 { continue }
        let padX = bb.width * 0.15
        let padY = bb.height * 0.15
        let x0 = max(0.0, bb.origin.x - padX)
        let y0 = max(0.0, (1.0 - bb.origin.y - bb.height) - padY)
        let x1 = min(1.0, bb.origin.x + bb.width + padX)
        let y1 = min(1.0, (1.0 - bb.origin.y) + padY)
        let rect = CGRect(x: floor(x0 * iw), y: floor(y0 * ih),
                          width: max(8, ceil((x1 - x0) * iw)),
                          height: max(8, ceil((y1 - y0) * ih)))
        guard let crop = img.cropping(to: rect) else { continue }
        guard let fp = framePrint(crop), !fp.isEmpty else { try failThrow("the neural engine gave no print of a face") }
        let dims = 128
        let stride = max(1, fp.count / dims)
        var compact = [Float](repeating: 0, count: dims)
        var normSq: Float = 0
        for d in 0..<dims {
            let start = d * stride
            let end = min(fp.count, start + stride)
            var sum: Float = 0
            for k in start..<end { sum += fp[k] }
            let val = end > start ? sum / Float(end - start) : 0
            compact[d] = val
            normSq += val * val
        }
        let inv = normSq > 1e-12 ? 1.0 / sqrt(normSq) : 0
        for d in 0..<dims { compact[d] *= inv }
        let b64 = compact.withUnsafeBytes { Data($0).base64EncodedString() }
        var item: [String: Any] = [
            "box": [round3(bb.origin.x), round3(1.0 - bb.origin.y - bb.height), round3(bb.width), round3(bb.height)],
            "print_b64": b64,
        ]
        if let q = f.faceCaptureQuality { item["capture_quality"] = round3(Double(q)) }
        if let yaw = f.yaw?.doubleValue { item["yaw"] = round3(yaw) }
        if let pitch = f.pitch?.doubleValue { item["pitch"] = round3(pitch) }
        if let roll = f.roll?.doubleValue { item["roll"] = round3(roll) }
        out.append(item)
    }
    return out
}

func facesCommand(_ args: [String]) async throws {
    guard let path = args.last, args.count >= 3 else { try failThrow("usage: cut0-extract faces [--every s] [--size px] [--tolerance s] <file>") }
    let every = max(0.25, Double(option(args, "--every") ?? "1") ?? 1)
    let size = max(128, Int(option(args, "--size") ?? "768") ?? 768)
    let tolerance = min(every / 2, max(0.0, Double(option(args, "--tolerance") ?? "0") ?? 0))
    let t0 = Date()
    if stillTypes.contains(URL(fileURLWithPath: path).pathExtension.lowercased()) {
        guard let img = stillImage(path, size: size) else { try failThrow("not a picture this Mac can read") }
        let found = try autoreleasepool { try facePrintsInFrame(img) }
        if !found.isEmpty { emit(["t": 0, "faces": found]) }
        emit(["done": true, "frames": 1, "faces": found.count, "dims": 128, "wall_s": round3(Date().timeIntervalSince(t0))])
        return
    }
    let asset = AVURLAsset(url: URL(fileURLWithPath: path), options: [AVURLAssetPreferPreciseDurationAndTimingKey: true])
    guard let duration = try? await asset.load(.duration), duration.seconds.isFinite, duration.seconds > 0 else {
        try failThrow("not a movie this Mac can read")
    }
    let seconds = duration.seconds
    let gen = AVAssetImageGenerator(asset: asset)
    gen.appliesPreferredTrackTransform = true
    gen.requestedTimeToleranceBefore = CMTime(seconds: tolerance, preferredTimescale: 600)
    gen.requestedTimeToleranceAfter = CMTime(seconds: tolerance, preferredTimescale: 600)
    gen.maximumSize = CGSize(width: size, height: size)
    var times: [Double] = []
    var t = min(every / 2, seconds / 2)
    while t < seconds { times.append(t); t += every }
    var frames = 0
    var totalFaces = 0
    var failed = 0
    var why: Error? = nil
    for (i, at) in times.enumerated() {
        let img: CGImage, actual: CMTime
        do { (img, actual) = try await gen.image(at: CMTime(seconds: at, preferredTimescale: 600)) } catch { failed += 1; why = error; continue }
        let found = try facePrintsInFrame(img)
        if !found.isEmpty {
            emit(["t": round3(actual.seconds), "faces": found])
            totalFaces += found.count
        }
        frames += 1
        emit(["progress": round3(Double(i + 1) / Double(times.count))])
    }
    if frames == 0 { try noFrame(why) }
    let wall = Date().timeIntervalSince(t0)
    emit(["done": true, "frames": frames, "failed": failed, "faces": totalFaces, "dims": 128, "seconds": round3(seconds), "wall_s": round3(wall)])
}

// ---------- how far the lips are apart ----------

func mouthsInFrame(_ img: CGImage) throws -> [[String: Any]] {
    let req = VNDetectFaceLandmarksRequest()
    try see([req], VNImageRequestHandler(cgImage: img, options: [:]))
    return (req.results ?? []).compactMap { f -> [String: Any]? in
        let bb = f.boundingBox
        guard bb.height >= 0.05, let marks = f.landmarks, let lips = marks.innerLips?.normalizedPoints, lips.count >= 4 else { return nil }
        let ys = lips.map { Double($0.y) }
        var item: [String: Any] = [
            "box": [round3(bb.origin.x), round3(1.0 - bb.origin.y - bb.height), round3(bb.width), round3(bb.height)],
            "open": (((ys.max() ?? 0) - (ys.min() ?? 0)) * 10000).rounded() / 10000,
            "sure": round3(Double(marks.confidence)),
        ]
        if let yaw = f.yaw?.doubleValue { item["yaw"] = round3(yaw) }
        return item
    }
}

func mouthsCommand(_ args: [String]) async throws {
    guard let path = args.last, args.count >= 5, let text = option(args, "--spans") else { try failThrow("usage: cut0-extract mouths --spans a:b,c:d [--fps n] [--size px] <movie>") }
    let fps = min(30, max(5, Double(option(args, "--fps") ?? "15") ?? 15))
    let size = max(128, Int(option(args, "--size") ?? "768") ?? 768)
    let asset = AVURLAsset(url: URL(fileURLWithPath: path), options: [AVURLAssetPreferPreciseDurationAndTimingKey: true])
    guard let duration = try? await asset.load(.duration), duration.seconds.isFinite, duration.seconds > 0 else { try failThrow("not a movie this Mac can read") }
    let gen = AVAssetImageGenerator(asset: asset)
    gen.appliesPreferredTrackTransform = true
    gen.requestedTimeToleranceBefore = CMTime(seconds: 0.5 / fps, preferredTimescale: 600)
    gen.requestedTimeToleranceAfter = CMTime(seconds: 0.5 / fps, preferredTimescale: 600)
    gen.maximumSize = CGSize(width: size, height: size)
    var times: [CMTime] = []
    for (a, b) in rangesOption(text) {
        var t = max(0, a)
        while t < min(b, duration.seconds) { times.append(CMTime(seconds: t, preferredTimescale: 600)); t += 1 / fps }
    }
    var seen = 0
    var looked = 0
    var why: Error? = nil
    // Asked for no picture, the list of them never ends.
    if times.isEmpty { emit(["done": true, "frames": 0, "failed": 0, "with_faces": 0, "fps": fps]); return }
    for await r in gen.images(for: times) {
        if case .failure(_, let error) = r { why = error }
        guard case .success(_, let img, let at) = r else { continue }
        let faces = try autoreleasepool { try mouthsInFrame(img) }
        looked += 1
        if !faces.isEmpty { emit(["t": round3(at.seconds), "faces": faces]); seen += 1 }
    }
    if looked == 0 { try noFrame(why) }
    emit(["done": true, "frames": looked, "failed": times.count - looked, "with_faces": seen, "fps": fps])
}

// ---------- what a file says about itself ----------

// EXIF "2025:06:03 14:22:05" and "+02:00" to "2025-06-03T14:22:05+02:00".
func exifTime(_ s: String, _ offset: String?) -> String? {
    let p = s.split(separator: " ")
    guard p.count == 2 else { return nil }
    return p[0].replacingOccurrences(of: ":", with: "-") + "T" + p[1] + (offset ?? "")
}

func meta(_ path: String) throws {
    let url = URL(fileURLWithPath: path)
    var out: [String: Any] = [:]
    guard stillTypes.contains(url.pathExtension.lowercased()) else { try failThrow("meta reads stills; movies and sound are read with ffprobe") }
    guard let src = CGImageSourceCreateWithURL(url as CFURL, nil),
          let props = CGImageSourceCopyPropertiesAtIndex(src, 0, nil) as? [String: Any] else { try failThrow("not a picture this Mac can read") }
    let tiff = props[kCGImagePropertyTIFFDictionary as String] as? [String: Any] ?? [:]
    let exif = props[kCGImagePropertyExifDictionary as String] as? [String: Any] ?? [:]
    let gps = props[kCGImagePropertyGPSDictionary as String] as? [String: Any] ?? [:]
    if let v = tiff[kCGImagePropertyTIFFMake as String] as? String { out["make"] = v }
    if let v = tiff[kCGImagePropertyTIFFModel as String] as? String { out["model"] = v }
    if let v = tiff[kCGImagePropertyTIFFSoftware as String] as? String { out["software"] = v }
    if let v = exif[kCGImagePropertyExifLensModel as String] as? String { out["lens"] = v }
    if let v = exif[kCGImagePropertyExifDateTimeOriginal as String] as? String,
       let t = exifTime(v, exif[kCGImagePropertyExifOffsetTimeOriginal as String] as? String) { out["taken"] = t }
    if let lat = (gps[kCGImagePropertyGPSLatitude as String] as? NSNumber)?.doubleValue,
       let lon = (gps[kCGImagePropertyGPSLongitude as String] as? NSNumber)?.doubleValue {
        let south = (gps[kCGImagePropertyGPSLatitudeRef as String] as? String) == "S"
        let west = (gps[kCGImagePropertyGPSLongitudeRef as String] as? String) == "W"
        var place: [String: Any] = ["lat": south ? -lat : lat, "lon": west ? -lon : lon]
        if let alt = (gps[kCGImagePropertyGPSAltitude as String] as? NSNumber)?.doubleValue {
            place["alt"] = (gps[kCGImagePropertyGPSAltitudeRef as String] as? NSNumber)?.intValue == 1 ? -alt : alt
        }
        out["place"] = place
    }
    out["done"] = true
    emit(out)
}

// ---------- frame prints ----------
//
// A frame print is Vision's image feature print (revision 2: 768 numbers of unit length). Prints
// are not scale invariant: the same frame decoded at 512 and at 1920 pixels is about 0.65 apart,
// further than two different shots often are, so every image is first resized with Core Graphics
// to one long side of 299 pixels, where the two are about 0.04 apart. The distance between two
// prints is plain Euclidean distance (Vision's computeDistance gives the same).

let PRINT_CANON = 299
let PRINT_REVISION = VNGenerateImageFeaturePrintRequestRevision2
let PRINT_FORMAT: UInt32 = 1
let PRINT_HEADER = 32
let PRINT_DIMS = 768
let SRGB = CGColorSpace(name: CGColorSpace.sRGB)!

func canvas(_ w: Int, _ h: Int) -> CGContext? {
    CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: 0, space: SRGB,
              bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)
}

func resized(_ img: CGImage, long: Int) -> CGImage? {
    let s = Double(long) / Double(max(img.width, img.height))
    let w = max(1, Int((Double(img.width) * s).rounded())), h = max(1, Int((Double(img.height) * s).rounded()))
    guard let c = canvas(w, h) else { return nil }
    c.interpolationQuality = .high
    c.draw(img, in: CGRect(x: 0, y: 0, width: w, height: h))
    return c.makeImage()
}

/// processor: how the prints of this clip are made, and what it became with this one.
func framePrint(_ img: CGImage) -> [Float]? { var processor = false; return framePrint(img, &processor) }
func framePrint(_ img: CGImage, _ processor: inout Bool) -> [Float]? {
    guard let small = max(img.width, img.height) == PRINT_CANON ? img : resized(img, long: PRINT_CANON) else { return nil }
    let req = VNGenerateImageFeaturePrintRequest()
    req.revision = PRINT_REVISION
    req.imageCropAndScaleOption = .scaleFill
    guard let how = try? see([req], VNImageRequestHandler(cgImage: small, options: [:]), processor: processor), let o = req.results?.first else { return nil }
    processor = how
    let n = o.elementCount
    if o.elementType == .float { return o.data.withUnsafeBytes { Array($0.bindMemory(to: Float.self).prefix(n)) } }
    return o.data.withUnsafeBytes { $0.bindMemory(to: Double.self).prefix(n).map { Float($0) } }
}

func distance(_ a: [Float], _ b: [Float]) -> Float {
    guard a.count == b.count, !a.isEmpty else { return .infinity }
    var s: Float = 0
    vDSP_distancesq(a, 1, b, 1, &s, vDSP_Length(a.count))
    return sqrt(s)
}

// The centre band of a frame at 16:9, in pixels from the top left: what a 16:9 timeline shows of
// a portrait frame set to fill.
func centreBand(_ w: Int, _ h: Int) -> CGRect {
    let aspect = 16.0 / 9.0
    if Double(w) / Double(h) < aspect {
        let bh = Double(w) / aspect
        return CGRect(x: 0, y: (Double(h) - bh) / 2, width: Double(w), height: bh).integral
    }
    let bw = Double(h) * aspect
    return CGRect(x: (Double(w) - bw) / 2, y: 0, width: bw, height: Double(h)).integral
}
func isPortrait(_ img: CGImage) -> Bool { Double(img.height) > Double(img.width) * 1.05 }
func variantOf(_ img: CGImage, _ variant: UInt32) -> CGImage? { variant == 1 ? img.cropping(to: centreBand(img.width, img.height)) : img }

func within(_ t: Double, _ ranges: [(Double, Double)]) -> Bool { ranges.contains { t >= $0.0 && t < $0.1 } }
// "a:b,c:d" to [(a, b), (c, d)].
func rangesOption(_ s: String?) -> [(Double, Double)] {
    guard let s = s, !s.isEmpty else { return [] }
    return s.split(separator: ",").compactMap { p in
        let ab = p.split(separator: ":").compactMap { Double($0) }
        return ab.count == 2 && ab[1] > ab[0] ? (ab[0], ab[1]) : nil
    }
}

func writePrints(_ out: String, entries: [(Float, UInt32, [Float])]) throws {
    let dims = entries.first?.2.count ?? PRINT_DIMS
    var d = Data(capacity: PRINT_HEADER + entries.count * (8 + 4 * dims))
    func u32(_ v: UInt32) { var x = v.littleEndian; withUnsafeBytes(of: &x) { d.append(contentsOf: $0) } }
    d.append(contentsOf: Array("C0FP".utf8))
    for v in [PRINT_FORMAT, UInt32(dims), UInt32(entries.count), UInt32(PRINT_CANON), UInt32(PRINT_REVISION), 0, 0] { u32(v) }
    for (t, variant, fp) in entries {
        u32(t.bitPattern)
        u32(variant)
        for x in fp { u32(x.bitPattern) }
    }
    try d.write(to: URL(fileURLWithPath: out), options: .atomic)
}

func printsCommand(_ args: [String]) async throws {
    guard let path = args.last, args.count >= 3, let out = option(args, "--out") else {
        try failThrow("usage: cut0-extract prints [--every s] [--tolerance s] [--size px] [--bands] [--skip a:b,...] --out <file> <movie or still>")
    }
    let every = max(0.1, Double(option(args, "--every") ?? "1") ?? 1)
    let tolerance = min(every / 2, max(0.0, Double(option(args, "--tolerance") ?? "0") ?? 0))
    let size = max(PRINT_CANON, Int(option(args, "--size") ?? "512") ?? 512)
    let bands = args.contains("--bands")
    let skip = rangesOption(option(args, "--skip"))
    let t0 = Date()
    var entries: [(Float, UInt32, [Float])] = []
    var frames = 0
    var failed = 0
    var refused = 0
    // The two ways differ by more than two frames of a clip that look the same: all prints of one clip are made in one way.
    var processor = false
    var mixed = false
    func made(_ img: CGImage) -> [Float]? {
        let before = processor
        let p = framePrint(img, &processor)
        if processor && !before && !entries.isEmpty { mixed = true }
        return p
    }
    func add(_ t: Double, _ img: CGImage) {
        autoreleasepool {
            frames += 1
            if let p = made(img) { entries.append((Float(t), 0, p)) } else { failed += 1; refused += 1 }
            if bands && isPortrait(img), let b = variantOf(img, 1), let p = made(b) { entries.append((Float(t), 1, p)) }
        }
    }
    func anew() { entries = []; frames = 0; failed = 0; refused = 0; mixed = false }
    var seconds = 0.0
    if stillTypes.contains(URL(fileURLWithPath: path).pathExtension.lowercased()) {
        guard let img = stillImage(path, size: 1024) else { try failThrow("not a picture this Mac can read") }
        add(0, img)
        if mixed { anew(); add(0, img) }
    } else {
        let asset = AVURLAsset(url: URL(fileURLWithPath: path), options: [AVURLAssetPreferPreciseDurationAndTimingKey: true])
        guard let duration = try? await asset.load(.duration), duration.seconds.isFinite, duration.seconds > 0 else {
            try failThrow("not a movie this Mac can read")
        }
        seconds = duration.seconds
        let gen = AVAssetImageGenerator(asset: asset)
        gen.appliesPreferredTrackTransform = true
        gen.maximumSize = CGSize(width: size, height: size)
        let tol = CMTime(seconds: tolerance, preferredTimescale: 600)
        gen.requestedTimeToleranceBefore = tol
        gen.requestedTimeToleranceAfter = tol
        let times = Array(stride(from: 0.0, to: max(0.01, seconds - 0.05), by: every)).filter { !within($0, skip) }
        var seen = Set<Int>()
        var n = 0
        var why: Error? = nil
        // Asked for no picture, the list of them never ends.
        while !times.isEmpty {
            for await r in gen.images(for: times.map { CMTime(seconds: $0, preferredTimescale: 60000) }) {
                n += 1
                switch r {
                case .success(requestedTime: _, image: let img, actualTime: let at):
                    let t = at.seconds
                    let key = Int((t * 1000).rounded())
                    if !mixed && t.isFinite && !within(t, skip) && !seen.contains(key) { seen.insert(key); add(t, img) }
                case .failure(requestedTime: _, error: let error):
                    failed += 1
                    why = error
                }
                if n % 10 == 0 { emit(["progress": round3(Double(n) / Double(times.count))]) }
            }
            // The engine turned it away half way: once more from the start, all on the processor.
            if mixed { anew(); seen = []; n = 0; continue }
            if frames == 0 { try noFrame(why) }
            break
        }
    }
    // A clip without its prints is found by no picture: said as a failure, so that it is tried again, never kept as done.
    if refused * 10 > frames { try failThrow("the neural engine gave no print of \(refused) of \(frames) pictures") }
    do { try writePrints(out, entries: entries) } catch { try failThrow("cannot write the prints: \(error.localizedDescription)") }
    let wall = Date().timeIntervalSince(t0)
    emit(["done": true, "entries": entries.count, "frames": frames, "failed": failed, "dims": entries.first?.2.count ?? PRINT_DIMS,
          "canon": PRINT_CANON, "revision": PRINT_REVISION, "format": Int(PRINT_FORMAT), "seconds": round3(seconds), "wall_s": round3(wall),
          "ms_per_entry": round3(entries.isEmpty ? 0 : wall * 1000 / Double(entries.count))])
}

// ---------- lookup: an image to the clips and times it looks like ----------

struct LookupAsset: Decodable { let id: String; let kind: String; let prints: String; let file: String?; let fps: Double?; let dur: Double?; let held: [[Double]]? }
struct LookupQuery: Decodable { let image: String?; let video: String?; let t: Double? }
struct LookupRequest: Decodable { let query: LookupQuery; let assets: [LookupAsset]; let used: [String: [[Double]]]?; let k: Int?; let candidates: Int? }

final class PrintIndex {
    var clips: [LookupAsset] = []
    var held: [[(Double, Double)]] = []
    var D = 0
    var eClip: [Int32] = [], eT: [Float] = [], eVar: [UInt8] = []
    var fp: [Float] = [], n2: [Float] = []
    var unreadable: [String] = []
    var N: Int { eClip.count }

    func load(_ a: LookupAsset) {
        guard let d = FileManager.default.contents(atPath: a.prints), d.count >= PRINT_HEADER else { unreadable.append(a.id); return }
        let ok: Bool = d.withUnsafeBytes { raw -> Bool in
            guard Array(raw[0..<4]) == Array("C0FP".utf8) else { return false }
            let u = { (o: Int) -> Int in Int(UInt32(littleEndian: raw.loadUnaligned(fromByteOffset: o, as: UInt32.self))) }
            let format = u(4), dims = u(8), count = u(12), canon = u(16), revision = u(20)
            let size = 8 + 4 * dims
            guard format == Int(PRINT_FORMAT), canon == PRINT_CANON, revision == PRINT_REVISION, dims > 0,
                  d.count >= PRINT_HEADER + count * size, D == 0 || dims == D else { return false }
            D = dims
            let ci = clips.count
            let h = (a.held ?? []).compactMap { $0.count == 2 ? ($0[0], $0[1]) : nil }
            clips.append(a)
            held.append(h)
            var v = [Float](repeating: 0, count: dims)
            for i in 0..<count {
                let off = PRINT_HEADER + i * size
                let t = Float(bitPattern: UInt32(u(off)))
                if a.kind != "photo" && within(Double(t), h) { continue }
                v.withUnsafeMutableBytes { dst in _ = memcpy(dst.baseAddress!, raw.baseAddress! + off + 8, 4 * dims) }
                eClip.append(Int32(ci)); eT.append(t); eVar.append(UInt8(truncatingIfNeeded: u(off + 4)))
                fp.append(contentsOf: v)
                var s: Float = 0
                vDSP_svesq(v, 1, &s, vDSP_Length(dims))
                n2.append(s)
            }
            return true
        }
        if !ok { unreadable.append(a.id) }
    }

    func entry(_ i: Int) -> [Float] { Array(fp[(i * D)..<((i + 1) * D)]) }

    // The closest entry of each clip to one print: distances and entry indexes, per clip.
    func perClip(_ q: [Float]) -> ([Float], [Int32]) {
        var best = [Float](repeating: .infinity, count: clips.count)
        var be = [Int32](repeating: -1, count: clips.count)
        guard N > 0, q.count == D else { return (best, be) }
        var dots = [Float](repeating: 0, count: N)
        vDSP_mmul(fp, 1, q, 1, &dots, 1, vDSP_Length(N), 1, vDSP_Length(D))
        var qn: Float = 0
        vDSP_svesq(q, 1, &qn, vDSP_Length(D))
        for i in 0..<N {
            let d = sqrt(max(0, n2[i] + qn - 2 * dots[i]))
            let c = Int(eClip[i])
            if d < best[c] { best[c] = d; be[c] = Int32(i) }
        }
        return (best, be)
    }
}

let CI = CIContext(options: [.workingColorSpace: SRGB, .outputColorSpace: SRGB])

func cropNormalized(_ img: CGImage, _ r: CGRect) -> CGImage {
    let pr = CGRect(x: r.minX * CGFloat(img.width), y: r.minY * CGFloat(img.height),
                    width: r.width * CGFloat(img.width), height: r.height * CGFloat(img.height)).integral
    return img.cropping(to: pr) ?? img
}

// Flat edges cut off (black bars, flat window furniture): the longest run of rows with content,
// joining flat gaps of up to two rows, then the columns. A normalized rect from the top left.
func autotrim(_ img: CGImage) -> CGRect {
    let whole = CGRect(x: 0, y: 0, width: 1, height: 1)
    let W = 192, H = max(8, Int(Double(img.height) * 192 / Double(img.width)))
    guard let c = CGContext(data: nil, width: W, height: H, bitsPerComponent: 8, bytesPerRow: W, space: CGColorSpaceCreateDeviceGray(),
                            bitmapInfo: CGImageAlphaInfo.none.rawValue), let data = c.data else { return whole }
    c.interpolationQuality = .medium
    c.draw(img, in: CGRect(x: 0, y: 0, width: W, height: H))
    let p = data.assumingMemoryBound(to: UInt8.self)
    func flatRow(_ y: Int) -> Bool { var mn = 255, mx = 0; for x in 0..<W { let v = Int(p[y * W + x]); mn = min(mn, v); mx = max(mx, v) }; return mx - mn < 24 }
    func flatCol(_ x: Int, _ y0: Int, _ y1: Int) -> Bool { var mn = 255, mx = 0; for y in y0..<y1 { let v = Int(p[y * W + x]); mn = min(mn, v); mx = max(mx, v) }; return mx - mn < 24 }
    var bestA = 0, bestB = H - 1, bestLen = -1
    var y = 0
    while y < H {
        while y < H && flatRow(y) { y += 1 }
        if y >= H { break }
        let a = y
        var b = y, gap = 0
        while y < H { if flatRow(y) { gap += 1; if gap > 2 { break } } else { gap = 0; b = y }; y += 1 }
        if b - a > bestLen { bestLen = b - a; bestA = a; bestB = b }
    }
    if bestLen < 0 { return whole }
    var l = 0, r = W - 1
    while l < r && flatCol(l, bestA, bestB + 1) { l += 1 }
    while r > l && flatCol(r, bestA, bestB + 1) { r -= 1 }
    if bestB - bestA < H / 8 || r - l < W / 8 { return whole }
    return CGRect(x: Double(l) / Double(W), y: Double(bestA) / Double(H), width: Double(r - l + 1) / Double(W), height: Double(bestB - bestA + 1) / Double(H))
}

// Screens, viewers and pasted pictures that Vision's rectangle detector finds, rectified.
func rectWindows(_ img: CGImage) -> [CGImage] {
    let req = VNDetectRectanglesRequest()
    req.minimumAspectRatio = 0.3
    req.maximumAspectRatio = 1.0
    req.minimumSize = 0.15
    req.maximumObservations = 8
    req.quadratureTolerance = 20
    req.minimumConfidence = 0.3
    try? see([req], VNImageRequestHandler(cgImage: img, options: [:]))
    let W = CGFloat(img.width), H = CGFloat(img.height)
    let ci = CIImage(cgImage: img)
    var out: [CGImage] = []
    for o in req.results ?? [] {
        func P(_ p: CGPoint) -> CIVector { CIVector(x: p.x * W, y: p.y * H) }
        let r = ci.applyingFilter("CIPerspectiveCorrection", parameters: ["inputTopLeft": P(o.topLeft), "inputTopRight": P(o.topRight),
                                                                        "inputBottomLeft": P(o.bottomLeft), "inputBottomRight": P(o.bottomRight)])
        let ext = r.extent.integral
        if ext.width < 48 || ext.height < 48 { continue }
        if let g = CI.createCGImage(r, from: ext, format: .RGBA8, colorSpace: SRGB) { out.append(g) }
    }
    return out
}

// 16:9 windows at four sizes, overlapping by half, for a big screenshot whose picture sits among
// other pictures (a browser of thumbnails, filmstrips).
func gridWindows(_ img: CGImage) -> [CGRect] {
    let W = Double(img.width), H = Double(img.height)
    var out: [CGRect] = []
    for s in [0.75, 0.6, 0.48, 0.38] {
        var ww = s * W, wh = ww * 9 / 16
        if wh > H { wh = H * 0.95; ww = wh * 16 / 9 }
        var y = 0.0
        while y + wh <= H + 1 {
            var x = 0.0
            while x + ww <= W + 1 { out.append(CGRect(x: x / W, y: y / H, width: ww / W, height: wh / H)); x += ww / 2 }
            y += wh / 2
        }
    }
    return out
}

func queryImage(_ q: LookupQuery) async -> CGImage? {
    if let p = q.image {
        guard let src = CGImageSourceCreateWithURL(URL(fileURLWithPath: p) as CFURL, nil) else { return nil }
        let opts: [CFString: Any] = [kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceCreateThumbnailWithTransform: true,
                                     kCGImageSourceThumbnailMaxPixelSize: 4096]
        return CGImageSourceCreateThumbnailAtIndex(src, 0, opts as CFDictionary)
    }
    guard let v = q.video, let t = q.t else { return nil }
    let gen = AVAssetImageGenerator(asset: AVURLAsset(url: URL(fileURLWithPath: v)))
    gen.appliesPreferredTrackTransform = true
    gen.maximumSize = CGSize(width: 1920, height: 1920)
    gen.requestedTimeToleranceBefore = .zero
    gen.requestedTimeToleranceAfter = .zero
    return try? await gen.image(at: CMTime(seconds: t, preferredTimescale: 60000)).image
}

struct Window { let group: Int; let fp: [Float] }
struct Rank { var d: [Float]; var e: [Int32]; var w: [Int32] }
struct Checked { var clip: Int; var t: Double; var d: Float; var variant: UInt32; var win: Int; var alts: [Double]; var fp: [Float]; var toAnswer: Float = .infinity; var tSame: Double = -1 }
struct Found { var best: Checked; var lo: Double; var hi: Double; var before: Int; var checked: [Checked]; var moved = false }

let WINDOW_NAMES = ["whole", "trim", "rect", "grid"]
let RECT_GAIN: Float = 0.03     // a detected screen or viewer wins only when this much closer
let FAR: Float = 0.40           // the grid is tried only while the answer is this far
let GRID_GAIN: Float = 0.10     // and a grid window wins only when this much closer
let DUPLICATE: Float = 0.10     // two clips whose frames are this close show the same picture

final class Lookup {
    let ix: PrintIndex
    let k: Int
    var windows: [Window] = []
    var generators: [Int: AVAssetImageGenerator] = [:]
    var msCheck = 0.0

    init(_ ix: PrintIndex, k: Int) { self.ix = ix; self.k = k }

    func add(_ group: Int, _ img: CGImage) {
        if let p = framePrint(img) { windows.append(Window(group: group, fp: p)) }
    }
    func rank(upTo group: Int) -> Rank {
        let C = ix.clips.count
        var r = Rank(d: [Float](repeating: .infinity, count: C), e: [Int32](repeating: -1, count: C), w: [Int32](repeating: -1, count: C))
        for (wi, w) in windows.enumerated() where w.group <= group {
            let (d, e) = ix.perClip(w.fp)
            for c in 0..<C where d[c] < r.d[c] { r.d[c] = d[c]; r.e[c] = e[c]; r.w[c] = Int32(wi) }
        }
        return r
    }
    func ranked(_ r: Rank) -> [Int] { (0..<r.d.count).filter { r.d[$0].isFinite }.sorted { r.d[$0] < r.d[$1] } }

    // Decode a clip's frames at these times and measure each against a print. Times inside held
    // ranges are never decoded.
    func probe(_ c: Int, _ times: [Double], _ variant: UInt32, _ q: [Float]) async -> [(Double, Float, [Float])] {
        let a = ix.clips[c]
        guard let file = a.file else { return [] }
        let t0 = Date()
        defer { msCheck += Date().timeIntervalSince(t0) * 1000 }
        // Each time is moved to the middle of its frame, and each frame asked for once: asking
        // AVFoundation for one frame twice in a row fails to decode the second time.
        let end = (a.dur ?? 0) > 0.02 ? a.dur! - 0.02 : Double.infinity
        let fps = (a.fps ?? 0) > 0 ? a.fps! : 1000
        var seen = Set<Int>()
        var ts: [Double] = []
        for t in times.sorted() {
            let n = Int((min(max(0, t), end) * fps + 1e-6).rounded(.down))
            let m = min(end, (Double(n) + 0.5) / fps)
            if seen.insert(n).inserted && !within(m, ix.held[c]) { ts.append(m) }
        }
        if ts.isEmpty { return [] }
        let g: AVAssetImageGenerator
        if let have = generators[c] { g = have } else {
            g = AVAssetImageGenerator(asset: AVURLAsset(url: URL(fileURLWithPath: file)))
            g.appliesPreferredTrackTransform = true
            g.maximumSize = CGSize(width: 512, height: 512)
            g.requestedTimeToleranceBefore = .zero
            g.requestedTimeToleranceAfter = .zero
            generators[c] = g
        }
        var out: [(Double, Float, [Float])] = []
        for await r in g.images(for: ts.map { CMTime(seconds: $0, preferredTimescale: 60000) }) {
            guard case .success(requestedTime: _, image: let img, actualTime: let at) = r, !within(at.seconds, ix.held[c]),
                  let v = variantOf(img, variant), let p = framePrint(v) else { continue }
            out.append((at.seconds, distance(p, q), p))
        }
        return out
    }

    // Check one clip: decode around its best times by prints (up to two starts more than 1.2 s
    // apart) and keep the closest frame. Other times of the clip that look as close are kept as
    // "looks the same at".
    func check(_ c: Int, _ r: Rank) async -> Checked {
        let w = Int(r.w[c]), q = windows[w].fp
        let e0 = Int(r.e[c])
        let variant = UInt32(ix.eVar[e0])
        if ix.clips[c].kind == "photo" { return Checked(clip: c, t: -1, d: r.d[c], variant: variant, win: w, alts: [], fp: ix.entry(e0)) }
        var es: [(Int, Float)] = []
        for i in 0..<ix.N where Int(ix.eClip[i]) == c && UInt32(ix.eVar[i]) == variant { es.append((i, distance(ix.entry(i), q))) }
        es.sort { $0.1 < $1.1 }
        var starts: [Int] = []
        for (i, d) in es where d <= es[0].1 * 1.15 + 0.01 {
            if starts.allSatisfy({ abs(Double(ix.eT[$0] - ix.eT[i])) > 1.2 }) { starts.append(i) }
            if starts.count == 2 { break }
        }
        var times: [Double] = []
        for i in starts { let t = Double(ix.eT[i]); times += [t - 0.5, t - 0.25, t, t + 0.25, t + 0.5] }
        var best = (Double(ix.eT[e0]), r.d[c], ix.entry(e0))
        for x in await probe(c, times, variant, q) where x.1 < best.1 { best = x }
        let alts = es.filter { $0.1 <= best.1 * 1.05 + 0.01 && abs(Double(ix.eT[$0.0]) - best.0) > 1.2 }.map { Double(ix.eT[$0.0]) }
        return Checked(clip: c, t: best.0, d: best.1, variant: variant, win: w, alts: alts.sorted(), fp: best.2)
    }

    // How close another checked clip comes to the answer's own frame, and at what time: frame by
    // frame within 0.3 s of its best time, and within 0.1 s of the answer's time (a copy keeps the
    // times of its source). Neighbouring frames of a moving shot can be 0.1 apart, so a coarser
    // search misses the frame. By the triangle inequality only a clip within DUPLICATE of the
    // answer's distance to the query can be within DUPLICATE of the answer; the check finds a
    // clip's best time only to about a quarter second, so 0.08 of slack.
    func sameAs(_ v: Checked, _ win: Checked) async -> Checked {
        var v = v
        v.toAnswer = distance(v.fp, win.fp)
        v.tSame = v.t
        let a = ix.clips[v.clip]
        if a.kind == "photo" || v.d - win.d >= DUPLICATE + 0.08 { return v }
        let fd = (a.fps ?? 0) > 0 ? 1 / a.fps! : 1.0 / 30
        let times = Array(stride(from: v.t - 0.3, through: v.t + 0.3, by: fd)) + Array(stride(from: win.t - 0.1, through: win.t + 0.1, by: fd))
        for x in await probe(v.clip, times, v.variant, win.fp) where x.1 < v.toAnswer { v.toAnswer = x.1; v.tSame = x.0 }
        return v
    }

    // Check the closest clips (up to k within 0.12 of the closest), refine the closest frame by
    // frame, and measure the others against it. When every other checked clip is a duplicate of
    // the answer, the next clip is checked too, so the margin is to a checked clip.
    func answer(_ r: Rank) async -> Found? {
        let rk = ranked(r)
        guard let top = rk.first else { return nil }
        var cands = rk.prefix(k).filter { r.d[$0] <= r.d[top] + 0.12 }
        if cands.isEmpty { cands = [top] }
        var vs: [Checked] = []
        for c in cands { vs.append(await check(c, r)) }
        vs.sort { $0.d < $1.d }
        var win = vs[0]
        var lo = win.t, hi = win.t
        let a = ix.clips[win.clip]
        if a.kind != "photo" {
            let fd = (a.fps ?? 0) > 0 ? 1 / a.fps! : 1.0 / 30
            let pr = await probe(win.clip, Array(stride(from: win.t - 0.2, through: win.t + 0.2, by: fd)), win.variant, windows[win.win].fp)
            for x in pr where x.1 < win.d { win.t = x.0; win.d = x.1; win.fp = x.2 }
            let near = pr.filter { $0.1 <= win.d * 1.05 + 0.005 }.map { $0.0 }
            lo = near.min() ?? win.t
            hi = near.max() ?? win.t
        }
        vs[0] = win
        for i in vs.indices.dropFirst() { vs[i] = await sameAs(vs[i], win) }
        var extra = 0
        while extra < 3, vs.dropFirst().allSatisfy({ $0.toAnswer < DUPLICATE }), let next = rk.first(where: { c in !vs.contains { $0.clip == c } }) {
            vs.append(await sameAs(await check(next, r), win))
            extra += 1
        }
        return Found(best: win, lo: lo, hi: hi, before: top, checked: vs)
    }

    // A shot can look the same at several times. When the caller names the ranges a film uses,
    // prefer a time inside them: probe those ranges and move there when a frame in them is about
    // as close (within 5 percent and 0.02) as the best frame found outside them.
    func preferUsed(_ f: Found, _ used: [(Double, Double)]) async -> Found {
        let c = f.best.clip
        let a = ix.clips[c]
        if a.kind == "photo" || used.isEmpty || used.contains(where: { f.best.t >= $0.0 - 0.05 && f.best.t <= $0.1 + 0.05 }) { return f }
        let q = windows[f.best.win].fp
        var times: [Double] = []
        for (x, y) in used {
            let n = min(80, Int((y - x) / 0.1) + 1)
            for i in 0..<n { times.append(n == 1 ? x : x + (y - x) * Double(i) / Double(n - 1)) }
        }
        let pr = await probe(c, times, f.best.variant, q)
        guard var best = pr.min(by: { $0.1 < $1.1 }), best.1 <= f.best.d * 1.05 + 0.02 else { return f }
        let fd = (a.fps ?? 0) > 0 ? 1 / a.fps! : 1.0 / 30
        let fine = await probe(c, Array(stride(from: best.0 - 0.06, through: best.0 + 0.06, by: fd)).filter { t in used.contains { t >= $0.0 - 1e-3 && t <= $0.1 + 1e-3 } }, f.best.variant, q)
        for x in fine where x.1 < best.1 { best = x }
        var g = f
        g.best.alts = ([f.best.t] + f.best.alts).filter { abs($0 - best.0) > 1.2 }.sorted()
        g.best.t = best.0
        g.best.d = best.1
        g.best.fp = best.2
        let near = (pr + fine).filter { $0.1 <= best.1 * 1.05 + 0.005 }.map { $0.0 }
        g.lo = near.min() ?? best.0
        g.hi = near.max() ?? best.0
        g.moved = true
        g.checked[0] = g.best
        return g
    }
}

func r4(_ x: Float) -> Double { x.isFinite ? (Double(x) * 10000).rounded() / 10000 : 9 }

func lookupCommand() async {
    let t0 = Date()
    let input = FileHandle.standardInput.readDataToEndOfFile()
    guard let req = try? JSONDecoder().decode(LookupRequest.self, from: input) else { fail("the lookup request is not the JSON this tool reads") }
    let ix = PrintIndex()
    for a in req.assets { ix.load(a) }
    let tLoad = Date().timeIntervalSince(t0) * 1000
    guard let img = await queryImage(req.query) else { fail("the query image cannot be read") }
    let t1 = Date()
    let L = Lookup(ix, k: max(1, min(8, req.k ?? 3)))
    // The cascade: the whole image and its trimmed content first; a detected screen or viewer only
    // when it is clearly closer; the grid of windows (big screenshots only) only while still far.
    L.add(0, img)
    let tr = autotrim(img)
    if tr.width < 0.98 || tr.height < 0.98 { L.add(1, cropNormalized(img, tr)) }
    var found = await L.answer(L.rank(upTo: 1))
    var used = 1
    let rects = rectWindows(img)
    for r in rects {
        L.add(2, r)
        let t2 = autotrim(r)
        if t2.width < 0.97 || t2.height < 0.97 { L.add(2, cropNormalized(r, t2)) }
    }
    if !rects.isEmpty, let f = await L.answer(L.rank(upTo: 2)), found == nil || f.best.d < found!.best.d - RECT_GAIN { found = f; used = 2 }
    if let f = found, f.best.d >= FAR, max(img.width, img.height) >= 2000 {
        for g in gridWindows(img) {
            let sub = cropNormalized(img, g)
            L.add(3, sub)
            let t2 = autotrim(sub)
            if t2.width < 0.97 || t2.height < 0.97 { L.add(3, cropNormalized(sub, t2)) }
        }
        if let g = await L.answer(L.rank(upTo: 3)), g.best.d < f.best.d - GRID_GAIN { found = g; used = 3 }
    }
    if var f = found, let u = req.used?[ix.clips[f.best.clip].id] {
        f = await L.preferUsed(f, u.compactMap { $0.count == 2 ? ($0[0], $0[1]) : nil })
        found = f
    }
    let final = L.rank(upTo: used)
    let coarse = L.ranked(final).prefix(max(10, req.candidates ?? 5)).map { c -> [String: Any] in
        ["asset": ix.clips[c].id, "d": r4(final.d[c]), "t": ix.clips[c].kind == "photo" ? NSNull() : round3(Double(ix.eT[Int(final.e[c])]))]
    }
    var out: [String: Any] = ["done": true, "assets": ix.clips.count, "entries": ix.N, "unreadable": ix.unreadable, "coarse": coarse,
                              "query": ["width": img.width, "height": img.height], "windows": L.windows.count]
    if let f = found {
        let b = f.best
        let photo = ix.clips[b.clip].kind == "photo"
        out["answer"] = ["asset": ix.clips[b.clip].id, "t": photo ? NSNull() : round3(b.t), "lo": photo ? NSNull() : round3(f.lo), "hi": photo ? NSNull() : round3(f.hi),
                         "d": r4(b.d), "also": b.alts.map { round3($0) }, "window": WINDOW_NAMES[min(3, L.windows[b.win].group)], "moved_into_cut": f.moved,
                         "coarse_top": ix.clips[f.before].id] as [String: Any]
        out["checked"] = f.checked.dropFirst().map { v -> [String: Any] in
            let photo = ix.clips[v.clip].kind == "photo"
            let same = v.toAnswer < DUPLICATE
            return ["asset": ix.clips[v.clip].id, "t": photo ? NSNull() : round3(same ? v.tSame : v.t), "d": r4(v.d), "to_answer": r4(min(v.toAnswer, distance(v.fp, b.fp)))]
        }
    }
    out["ms"] = ["load": round3(tLoad), "match": round3(Date().timeIntervalSince(t1) * 1000 - L.msCheck), "check": round3(L.msCheck),
                 "total": round3(Date().timeIntervalSince(t0) * 1000)]
    emit(out)
}

// ---------- music: the shape of a song ----------
//
// The channels averaged, non-finite samples taken as silence, samples past full scale clipped, a
// DC offset removed (a high-pass at 10 Hz). Frames every 5.8 ms (128 samples at 22050 Hz, scaled to the file's rate), with a Hann
// window of the power of two nearest 46 ms (1024 samples at 22050 Hz, 2048 at 44.1 and 48 kHz):
// power in 40 Mel bands from 30 Hz to 11025 Hz (the same bands at every rate), the mean square of
// the samples, and the power under 150 Hz. From them:
//   onset strength  spectral flux of log(1 + 10^6 p), p the Mel power over the file's peak (a soft
//                   60 dB floor), half-wave rectified, summed over bands, smoothed (Gaussian, 10 ms).
//   tempo           the flux's autocorrelation in 8 s windows every second, normalised by lag 0 and
//                   by the window's own overlap, weighted by a log-normal prior at 120 BPM (one
//                   octave), with half of its double or a third of its triple added in (after Ellis
//                   2007's TPS2 and TPS3); a Viterbi path through the lags (40 to 300 BPM) at a cost
//                   per octave of change, then again with a second prior, half an octave wide, at
//                   the tempo that path holds longest, taken where the two differ for 12 windows or
//                   fewer, or where it is half the first's tempo and every other beat of the first
//                   has under half the flux under 2 kHz of the one before (the first counted the
//                   hats between the beats); elsewhere the first. Confidence: the least of the
//                   autocorrelation one, two, three and four periods on (a beat keeps time), along
//                   the path, weighted by the flux's energy; under 0.3 there is no steady beat
//                   (white noise gives 0.02, speech-like syllables 0.1, the band under noise as loud
//                   as itself 0.64).
//   beats           Ellis 2007's dynamic programming over the flux with the period of the tempo
//                   path at each frame, and librosa's local score, first and last beat and trim;
//                   each beat then moved back to where its sound starts: the steepest rise of the
//                   flux within half a window before the peak the tracker picked.
//   tempo curve     from the beats: a new tempo where three beat intervals running agree with each
//                   other and differ from the tempo before by more than 4 percent, its tempo the
//                   mean interval of its beats.
//   downbeats       after Goto 2001, and Davies and Plumbley 2006: the beat of the bar where the
//                   sound held under 2 kHz changes (a chord, the bass), or where nothing is held,
//                   the accented beat; a Viterbi path through each beat's place in a bar of 3 or 4,
//                   so the bar can move (a bar of two beats, an edit). The song's meter the one that
//                   path holds longest; a stretch in the other keeps it from 8 of the song's bars
//                   when its downbeats score one standard deviation of the cue more in it. Each
//                   stretch of one bar is as sure as its place leads the runner-up (the chance of a
//                   lead, a Bayes factor at even odds, times how much likelier the lead is its
//                   own), and gives its downbeats only from 0.1.
//   sections        Foote 2000 novelty: a Gaussian checkerboard kernel (6 s each side) along the
//                   cosine self-similarity of 0.25 s blocks of z-scored log Mel, inside the music;
//                   peaks snapped to a downbeat or a beat, or at a stop to where the music stops.
//   stops           the level (50 ms blocks) 25 dB under the loudest 400 ms of the 4 s before, for
//                   at least 0.5 s and 1.5 beats, with music after; a silence when it is mostly under
//                   -60 dBFS.
//   lifts, drops    the level of the 4 s after a point 6 dB or more over the 4 s before; a drop when
//                   the bass rises 10 dB or more from 10 dB under its usual level, having been there
//                   earlier in the song (the bassline comes back).
// With no steady beat, or under 4 s, there are no beats, sections or marks.

let M_RATE = 22050.0, M_N = 1024.0, M_HOP = 128.0
let M_BANDS = 40
let M_LOW_HZ = 30.0, M_TOP_HZ = 11025.0, M_BASS_HZ = 150.0, M_DOWNBEAT_HZ = 2000.0
let M_GAIN: Float = 1e6
let M_SMOOTH_S = 0.010
let M_MIN_BPM = 40.0, M_MAX_BPM = 300.0, M_PRIOR_S = 0.5, M_PRIOR_OCTAVES = 1.0, M_SONG_OCTAVES = 0.5
let M_FASTEST_BPM = 185.0
let M_WINDOW_S = 8.0, M_WINDOW_HOP_S = 1.0, M_SWITCH = 1.0, M_EXCURSION = 12, M_OFFBEAT = 0.5
let M_ALPHA = 400.0
let M_CONFIDENCE = 0.3
let M_MIN_BEATS = 4, M_TEMPO_HOLD = 3
let M_SHORT_S = 4.0
let M_SILENT_DB = -60.0
let M_HELD_LEVEL = 1.0, M_BAR_JUMP = 4.0, M_METER_BARS = 8, M_METER_GAIN = 1.0, M_DOWNBEAT_FLOOR = 0.1
let M_BLOCK_S = 0.05, M_LOOK_S = 4.0
let M_STOP_DB = 25.0, M_STOP_S = 0.5, M_STOP_BEATS = 1.5
let M_LIFT_DB = 3.5, M_LIFT_GAP_S = 4.0, M_DROP_DB = 7.0
let M_DRIFT_CONFIDENCE = 0.14, M_DRIFT_RHO12 = 0.26, M_DRIFT_ALPHA = 120.0
let M_SECTION_BLOCK_S = 0.25, M_SECTION_HALF_S = 6.0, M_SECTION_EDGE_S = 4.0, M_SECTION_GAP_S = 4.0, M_SECTION_FLOOR = 0.1

struct SongFrames {
    var rate = 0.0, channels = 0, samples = 0, n = 0, hop = 0
    var mel: [Float] = []      // frames x M_BANDS, power
    var ms: [Float] = []       // mean square of the samples around each frame's centre
    var bass: [Float] = []     // power under M_BASS_HZ
    var centres: [Double] = [] // the Mel bands' centre frequencies
    var count: Int { ms.count }
    var fps: Double { rate / Double(hop) }
}

func db(_ x: Double) -> Double { x > 1e-12 ? 10 * log10(x) : -120 }
func round1(_ x: Double) -> Double { x.isFinite ? (x * 10).rounded() / 10 : 0 }

// Triangular Mel filters (HTK scale), M_BANDS x (n/2 + 1), and their centres.
func melBank(n: Int, rate: Double) -> ([Float], [Double]) {
    let mel = { (f: Double) in 2595 * log10(1 + f / 700) }
    let hz = { (m: Double) in 700 * (pow(10, m / 2595) - 1) }
    let top = min(M_TOP_HZ, rate / 2)
    let pts = (0...(M_BANDS + 1)).map { hz(mel(M_LOW_HZ) + Double($0) * (mel(top) - mel(M_LOW_HZ)) / Double(M_BANDS + 1)) }
    let bins = n / 2 + 1
    var w = [Float](repeating: 0, count: M_BANDS * bins)
    for b in 0..<M_BANDS {
        let (l, c, r) = (pts[b], pts[b + 1], pts[b + 2])
        for k in 0..<bins {
            let f = Double(k) * rate / Double(n)
            if f > l && f <= c { w[b * bins + k] = Float((f - l) / (c - l)) } else if f > c && f < r { w[b * bins + k] = Float((r - f) / (r - c)) }
        }
    }
    return (w, Array(pts[1...M_BANDS]))
}

// Read a sound file in chunks, average its channels, and measure every frame.
func songFrames(_ path: String) throws -> SongFrames {
    guard let file = try? AVAudioFile(forReading: URL(fileURLWithPath: path)) else { try failThrow("not a sound file this Mac can read") }
    let fmt = file.processingFormat
    var s = SongFrames()
    s.rate = fmt.sampleRate
    s.channels = Int(fmt.channelCount)
    s.samples = Int(file.length)
    s.hop = max(1, Int((s.rate * M_HOP / M_RATE).rounded()))
    // The window: the power of two nearest M_N at M_RATE, so about 46 ms at every rate.
    let want = s.rate * M_N / M_RATE
    var log2n = 1
    while Double(1 << (log2n + 1)) <= want { log2n += 1 }
    if want - Double(1 << log2n) > Double(1 << (log2n + 1)) - want { log2n += 1 }
    s.n = 1 << log2n
    let (n, hop, half, bins) = (s.n, s.hop, s.n / 2, s.n / 2 + 1)
    let (bank, centres) = melBank(n: n, rate: s.rate)
    s.centres = centres
    let bassTop = max(1, min(bins - 1, Int(M_BASS_HZ * Double(n) / s.rate)))
    guard let setup = vDSP_create_fftsetup(vDSP_Length(log2n), FFTRadix(kFFTRadix2)) else { try failThrow("the FFT cannot be set up") }
    defer { vDSP_destroy_fftsetup(setup) }
    var window = [Float](repeating: 0, count: n)
    vDSP_hann_window(&window, vDSP_Length(n), Int32(vDSP_HANN_DENORM))
    let total = s.samples > 0 ? s.samples / hop + 1 : 0
    s.mel.reserveCapacity(total * M_BANDS)
    var buf = [Float](repeating: 0, count: half) // frames are centred: the first starts half a window early
    var start = -half                               // the file sample buf[0] holds
    var next = 0
    var frame = [Float](repeating: 0, count: n)
    var re = [Float](repeating: 0, count: n / 2), im = [Float](repeating: 0, count: n / 2)
    var power = [Float](repeating: 0, count: bins)
    var bands = [Float](repeating: 0, count: M_BANDS)
    func measure() {
        let off = next * hop - half - start
        buf.withUnsafeBufferPointer { b in vDSP_vmul(b.baseAddress! + off, 1, window, 1, &frame, 1, vDSP_Length(n)) }
        re.withUnsafeMutableBufferPointer { rp in
            im.withUnsafeMutableBufferPointer { ip in
                var split = DSPSplitComplex(realp: rp.baseAddress!, imagp: ip.baseAddress!)
                frame.withUnsafeBytes { raw in vDSP_ctoz(raw.bindMemory(to: DSPComplex.self).baseAddress!, 2, &split, 1, vDSP_Length(n / 2)) }
                vDSP_fft_zrip(setup, &split, 1, vDSP_Length(log2n), FFTDirection(FFT_FORWARD))
                vDSP_zvmags(&split, 1, &power, 1, vDSP_Length(n / 2))
            }
        }
        power[n / 2] = im[0] * im[0]
        power[0] = re[0] * re[0]
        vDSP_mmul(bank, 1, power, 1, &bands, 1, vDSP_Length(M_BANDS), 1, vDSP_Length(bins))
        s.mel.append(contentsOf: bands)
        var lo = 0.0 as Float
        let a = next * hop - hop / 2 - start
        buf.withUnsafeBufferPointer { b in vDSP_measqv(b.baseAddress! + a, 1, &lo, vDSP_Length(hop)) }
        s.ms.append(lo)
        var low = 0.0 as Float
        power.withUnsafeBufferPointer { p in vDSP_sve(p.baseAddress! + 1, 1, &low, vDSP_Length(bassTop)) }
        s.bass.append(low)
        next += 1
    }
    let chunk: AVAudioFrameCount = 1 << 16
    guard let pcm = AVAudioPCMBuffer(pcmFormat: fmt, frameCapacity: chunk) else { try failThrow("the sound cannot be read") }
    var read = 0
    var chunks = 0
    // A DC blocker (a one-pole high-pass at 10 Hz), so an offset in the recording is not heard as sound;
    // a sample past full scale is clipped to it first (a stray 3e38 would overflow the filter).
    let pole = Float(exp(-2 * Double.pi * 10 / s.rate))
    var lastIn: Float? = nil, lastOut: Float = 0
    while read < s.samples {
        do { try file.read(into: pcm, frameCount: AVAudioFrameCount(min(Int(chunk), s.samples - read))) } catch { try failThrow("the sound cannot be read: \(error.localizedDescription)") }
        let got = Int(pcm.frameLength)
        if got == 0 { break }
        var mono = [Float](repeating: 0, count: got)
        for c in 0..<s.channels { vDSP_vadd(mono, 1, pcm.floatChannelData![c], 1, &mono, 1, vDSP_Length(got)) }
        if s.channels > 1 { var k = 1 / Float(s.channels); vDSP_vsmul(mono, 1, &k, &mono, 1, vDSP_Length(got)) }
        for k in 0..<got {
            let x = mono[k].isFinite ? max(-1, min(1, mono[k])) : 0
            lastOut = x - (lastIn ?? x) + pole * lastOut
            lastIn = x
            mono[k] = lastOut
        }
        buf.append(contentsOf: mono)
        read += got
        while next < total && next * hop + half <= start + buf.count { measure() }
        let used = next * hop - half - start
        if used > 0 { buf.removeFirst(used); start += used }
        chunks += 1
        if chunks % 16 == 0 { emit(["progress": round3(0.9 * Double(read) / Double(s.samples))]) }
    }
    // A file can hold fewer samples than its header says: only what was read is measured.
    s.samples = read
    let measured = read > 0 ? read / hop + 1 : 0
    buf.append(contentsOf: [Float](repeating: 0, count: n + hop))
    while next < measured { measure() }
    return s
}

func gaussianSmooth(_ x: [Float], sigma: Double) -> [Float] {
    if sigma < 0.5 || x.isEmpty { return x }
    let r = Int((3 * sigma).rounded(.up))
    let k = (-r...r).map { Float(exp(-0.5 * pow(Double($0) / sigma, 2))) }
    let sum = k.reduce(0, +)
    var out = [Float](repeating: 0, count: x.count)
    for i in 0..<x.count {
        var v: Float = 0
        for j in -r...r where i + j >= 0 && i + j < x.count { v += k[j + r] * x[i + j] }
        out[i] = v / sum
    }
    return out
}

func median(_ xs: [Double]) -> Double? {
    if xs.isEmpty { return nil }
    let s = xs.sorted()
    return s.count % 2 == 1 ? s[s.count / 2] : (s[s.count / 2 - 1] + s[s.count / 2]) / 2
}

// The tempo: a period in frames for each window of M_WINDOW_S every M_WINDOW_HOP_S, the
// autocorrelation along that path, and the flux energy of each window. `low` is the flux under
// M_DOWNBEAT_HZ.
struct TempoPath { var lags: [Double]; var rho: [Double]; var rho12: [Double]; var halfSupport: [Double]; var doubleSupport: [Double]; var energy: [Double]; var foldedBy3: [Bool]; var hopFrames: Int }

func tempoPath(_ env: [Float], low: [Float], fps: Double) -> TempoPath {
    let F = env.count
    // Ellis's high-pass (about 0.4 Hz), so the autocorrelation has no constant part.
    let a = Float(1 - 2 * Double.pi * 0.4 / fps)
    var hp = [Float](repeating: 0, count: F)
    for i in 1..<max(1, F) { hp[i] = env[i] - env[i - 1] + a * hp[i - 1] }
    let nw = max(8, Int(M_WINDOW_S * fps) / 2 * 2)
    let hw = max(1, Int(M_WINDOW_HOP_S * fps))
    let minLag = max(1, Int((fps * 60 / M_MAX_BPM).rounded(.down)))
    let maxLag = Int((fps * 60 / M_MIN_BPM).rounded(.up))
    let rhoMax = min(4 * maxLag + 1, nw - 1)
    var w = [Float](repeating: 0, count: nw)
    vDSP_hann_window(&w, vDSP_Length(nw), Int32(vDSP_HANN_DENORM))
    var wr = [Float](repeating: 0, count: rhoMax + 1)
    for l in 0...rhoMax { vDSP_dotpr(w, 1, Array(w[l...]), 1, &wr[l], vDSP_Length(nw - l)) }
    let J = max(1, (F + hw - 1) / hw)
    let S = maxLag - minLag + 1
    var rhos = [[Double]](), energy = [Double]()
    var seg = [Float](repeating: 0, count: nw)
    for j in 0..<J {
        let c = j * hw
        for i in 0..<nw { let k = c - nw / 2 + i; seg[i] = k >= 0 && k < F ? hp[k] * w[i] : 0 }
        var r = [Double](repeating: 0, count: rhoMax + 1)
        seg.withUnsafeBufferPointer { p in
            for l in 0...rhoMax { var v: Float = 0; vDSP_dotpr(p.baseAddress!, 1, p.baseAddress! + l, 1, &v, vDSP_Length(nw - l)); r[l] = Double(v) }
        }
        let e0 = r[0] / Double(wr[0])
        rhos.append((0...rhoMax).map { l in e0 > 1e-12 && wr[l] > 0 ? (r[l] / Double(wr[l])) / e0 : 0 })
        energy.append(r[0])
    }
    // A log-normal prior over lags, centred at `centre` seconds, `octaves` wide.
    let prior = { (centre: Double, octaves: Double) in (0...rhoMax).map { l -> Double in l == 0 ? 0 : exp(-0.5 * pow(log2(Double(l) / fps / centre) / octaves, 2)) } }
    // Each window's score for each lag: the autocorrelation at the lag under the prior at
    // M_PRIOR_S, with half of the best of the three lags around its double or a third of its triple
    // added in (after Ellis 2007's TPS2 and TPS3; the lag grid is coarse there); all of it times
    // `song`, a prior on the window's tempo.
    let general = prior(M_PRIOR_S, M_PRIOR_OCTAVES)
    func emission(_ song: [Double]) -> [[Double]] {
        rhos.map { rho in
            let sc = (0...rhoMax).map { max(0, rho[$0]) * general[$0] }
            let near = { (l: Int) -> Double in (l - 1...l + 1).map { $0 <= rhoMax ? sc[$0] : 0 }.max()! }
            return (minLag...maxLag).map { l in song[l] * (sc[l] + max(0.5 * near(2 * l), 0.33 * near(3 * l))) }
        }
    }
    // Viterbi: the best path through the lags, at M_SWITCH per octave of change.
    var cost = [Double](repeating: 0, count: S * S)
    for x in 0..<S { for y in 0..<S { cost[x * S + y] = M_SWITCH * abs(log2(Double(minLag + x) / Double(minLag + y))) } }
    func viterbi(_ emission: [[Double]]) -> [Int] {
        var score = emission[0]
        var back = [[Int]](repeating: [Int](repeating: 0, count: S), count: J)
        for j in 1..<J {
            var nextScore = [Double](repeating: 0, count: S)
            for x in 0..<S {
                var best = -Double.infinity, arg = 0
                for y in 0..<S { let v = score[y] - cost[x * S + y]; if v > best { best = v; arg = y } }
                nextScore[x] = best + emission[j][x]
                back[j][x] = arg
            }
            score = nextScore
        }
        var x = score.indices.max { score[$0] < score[$1] } ?? 0
        var path = [Int](repeating: 0, count: J)
        for j in stride(from: J - 1, through: 0, by: -1) { path[j] = minLag + x; x = back[j][x] }
        return path
    }
    // First with that prior alone, which settles the song's tempo; then also with a prior at the
    // tempo that first path holds longest, M_SONG_OCTAVES wide. Where the two disagree, the second
    // is taken for a run of up to M_EXCURSION windows (a riff accented every dotted quarter is not a
    // tempo of its own), or where it is an octave under the first and the first's pulses alternate
    // under 2 kHz, every other one with under M_OFFBEAT of the sound there of the one before (the
    // kick, snare and bass on the beats, the hats alone between: the first counted the eighths);
    // elsewhere the first (a part that moves to 3:2).
    let same = { (a: Int, b: Int) in abs(Double(a) / Double(b) - 1) <= 0.04 }
    // The comb of the flux under 2 kHz in window j at lag L: half a period after its best phase,
    // against that phase.
    func offbeat(_ j: Int, _ L: Int) -> Double {
        let c = j * hw - nw / 2
        var comb = [Double](repeating: 0, count: L)
        for f in max(0, c)..<min(F, c + nw) { comb[(f - c) % L] += Double(low[f]) }
        let top = comb.indices.max { comb[$0] < comb[$1] }!
        let half = (-1...1).map { comb[(top + L / 2 + L + $0) % L] }.max()!
        return comb[top] > 0 ? half / comb[top] : 1
    }
    func offbeat3(_ j: Int, _ L: Int) -> Double {
        let c = j * hw - nw / 2
        var comb = [Double](repeating: 0, count: L)
        for f in max(0, c)..<min(F, c + nw) { comb[(f - c) % L] += Double(low[f]) }
        let top = comb.indices.max { comb[$0] < comb[$1] }!
        let t1 = (-1...1).map { comb[(top + L / 3 + L + $0) % L] }.max()!
        let t2 = (-1...1).map { comb[(top + (2 * L) / 3 + L + $0) % L] }.max()!
        return comb[top] > 0 ? max(t1, t2) / comb[top] : 1
    }
    let first = viterbi(emission([Double](repeating: 1, count: rhoMax + 1)))
    let held = first.map { l in first.filter { same($0, l) }.count }
    let second = viterbi(emission(prior(Double(first[held.indices.max { held[$0] < held[$1] }!]) / fps, M_SONG_OCTAVES)))
    var path = first
    var j0 = 0
    while j0 < J {
        var j1 = j0
        while j1 < J && !same(first[j1], second[j1]) { j1 += 1 }
        let run = j0..<j1
        if !run.isEmpty && (run.count <= M_EXCURSION || run.reduce(0.0) { $0 + (same(second[$1], 2 * first[$1]) ? offbeat($1, second[$1]) : 1) } < M_OFFBEAT * Double(run.count)) {
            for j in run { path[j] = second[j] }
        }
        j0 = max(j1, j0 + 1)
    }
    // Resolve compound triple-subdivision eighth-note paths (e.g. 6/8 tracked on eighths): when
    // two of every three pulses carry almost no flux under 2 kHz (offbeat3 < 0.45) and
    // autocorrelation at 3*l is strong and stronger than at 2*l, fold to 3*l.
    var foldedBy3 = [Bool](repeating: false, count: J)
    let fast3Lag = Int((60.0 * fps / 120.0).rounded())
    var c0 = 0
    while c0 < J {
        if path[c0] < fast3Lag && 3 * path[c0] <= maxLag {
            var c1 = c0
            while c1 < J && path[c1] < fast3Lag && 3 * path[c1] <= maxLag && same(path[c1], path[c0]) { c1 += 1 }
            let run = c0..<c1
            let meanOff3 = run.reduce(0.0) { $0 + offbeat3($1, 3 * path[$1]) } / Double(run.count)
            let meanRatio3 = run.reduce(0.0) { acc, j -> Double in
                let l = path[j]
                let p1 = max(1e-6, rhos[j][l])
                let p3 = (max(1, 3 * l - 1)...min(rhoMax, 3 * l + 1)).map { rhos[j][$0] }.max() ?? 0
                return acc + p3 / p1
            } / Double(run.count)
            let meanRatio2 = run.reduce(0.0) { acc, j -> Double in
                let l = path[j]
                let p1 = max(1e-6, rhos[j][l])
                let p2 = (max(1, 2 * l - 1)...min(rhoMax, 2 * l + 1)).map { rhos[j][$0] }.max() ?? 0
                return acc + p2 / p1
            } / Double(run.count)
            if meanOff3 < 0.45 && meanRatio3 >= 0.65 && meanRatio3 > meanRatio2 {
                for j in run { path[j] = 3 * path[j]; foldedBy3[j] = true }
            }
            c0 = c1
        } else {
            c0 += 1
        }
    }
    // Resolve hi-hat double-time on fast paths (> 155 BPM): when every other pulse carries almost
    // no flux under 2 kHz (offbeat < 0.45) and the half-time autocorrelation is strong, fold to 2*l.
    let fastLag = Int((60.0 * fps / 155.0).rounded())
    var f0 = 0
    while f0 < J {
        if path[f0] < fastLag && 2 * path[f0] <= maxLag {
            var f1 = f0
            while f1 < J && path[f1] < fastLag && 2 * path[f1] <= maxLag && same(path[f1], path[f0]) { f1 += 1 }
            let run = f0..<f1
            let meanOff = run.reduce(0.0) { $0 + offbeat($1, 2 * path[$1]) } / Double(run.count)
            let meanRatio = run.reduce(0.0) { acc, j -> Double in
                let l = path[j]
                let p1 = max(1e-6, rhos[j][l])
                let p2 = (max(1, 2 * l - 1)...min(rhoMax, 2 * l + 1)).map { rhos[j][$0] }.max() ?? 0
                return acc + p2 / p1
            } / Double(run.count)
            if meanOff < 0.45 && meanRatio >= 0.75 {
                for j in run { path[j] = 2 * path[j] }
            }
            f0 = f1
        } else {
            f0 += 1
        }
    }
    // Twice and half a tempo are one tempo counted in two ways, so a song keeps one of them: a verse of plucked eighths
    // under a band that comes later is no change of tempo. A pace over M_FASTEST_BPM, where the beats of half of it stand
    // as firm, is counted in half. Then, of the paces that stand an octave apart, the one that weighs most (the flux it is
    // held through, the general prior on it) is taken for the windows of the other.
    let fastest = Int((60 * fps / M_FASTEST_BPM).rounded(.up))
    let firm = { (j: Int, l: Int) -> Double in l + 1 <= rhoMax ? (max(1, l - 1)...l + 1).map { rhos[j][$0] }.max()! : 0 }
    var paces = [(lag: Int, windows: [Int])]()
    for j in 0..<J {
        if let k = paces.firstIndex(where: { same(path[j], $0.lag) }) { paces[k].windows.append(j) } else { paces.append((path[j], [j])) }
    }
    for (l, windows) in paces where l < fastest && 2 * l <= maxLag && windows.reduce(0.0, { $0 + firm($1, 2 * path[$1]) }) >= 0.75 * windows.reduce(0.0, { $0 + firm($1, path[$1]) }) {
        for j in windows { path[j] = 2 * path[j] }
    }
    let weight = { (l: Int) -> Double in (0..<J).filter { same(path[$0], l) }.reduce(0.0) { $0 + energy[$1].squareRoot() * general[path[$1]] } }
    for l in Set(path).sorted(by: { weight($0) > weight($1) }) {
        for j in 0..<J where 2 * l <= maxLag && same(path[j], 2 * l) && weight(l) >= weight(2 * l) { path[j] = Int((Double(path[j]) / 2).rounded()) }
        for j in 0..<J where l / 2 >= minLag && same(2 * path[j], l) && weight(l) >= weight(l / 2) { path[j] = 2 * path[j] }
    }
    var lags = [Double](), rho = [Double](), rho12 = [Double](), halfSupport = [Double](), doubleSupport = [Double]()
    for j in 0..<J {
        let l = path[j]
        let p = rhos[j]
        // The lag to a fraction of a frame: a parabola through the autocorrelation around it.
        var d = 0.0
        if l > 1 && l < rhoMax { let den = p[l - 1] - 2 * p[l] + p[l + 1]; if den < 0 { d = max(-0.5, min(0.5, 0.5 * (p[l - 1] - p[l + 1]) / den)) } }
        lags.append(Double(l) + d)
        // A steady or gently drifting beat keeps time: allow a small proportional lag tolerance
        // (up to 3 percent at k >= 2) so rubato/drifting tempos do not collapse across 3-4 beats.
        let harm = (1...4).map { k -> Double in
            let tol = k <= 1 ? 1 : max(1, min(l / 4, Int((0.03 * Double(k * l)).rounded())))
            let lo = max(1, k * l - tol), hi = min(rhoMax, k * l + tol)
            if lo > hi { return 0 }
            return (lo...hi).map { p[$0] }.max() ?? 0
        }
        rho.append(max(0, min(1, harm.min() ?? 0)))
        rho12.append(max(0, min(1, min(harm[0], harm[1]))))
        let atLag = { (target: Int) -> Double in
            if target < 1 || target > rhoMax { return 0 }
            let lo = max(1, target - 1), hi = min(rhoMax, target + 1)
            return max(0, min(1, (lo...hi).map { p[$0] }.max() ?? 0))
        }
        halfSupport.append(2 * l <= rhoMax ? atLag(2 * l) : 0)
        doubleSupport.append(l / 2 >= minLag ? atLag(l / 2) : 0)
    }
    return TempoPath(lags: lags, rho: rho, rho12: rho12, halfSupport: halfSupport, doubleSupport: doubleSupport, energy: energy, foldedBy3: foldedBy3, hopFrames: hw)
}

// Ellis 2007's dynamic programming with a period for every frame; librosa's local score, first beat,
// last beat and trim. Returns beat frames. Follows librosa/beat.py (https://github.com/librosa/librosa),
// changed: Copyright (c) 2013--2026, librosa development team. ISC License, in THIRD_PARTY_NOTICES.md.
func trackBeats(_ env: [Float], period: [Double], alpha: Double = M_ALPHA, ms: [Float]? = nil) -> [Int] {
    let F = env.count
    let mean = env.reduce(0, +) / Float(F)
    let sd = sqrt(env.reduce(0) { $0 + ($1 - mean) * ($1 - mean) } / Float(F))
    if sd <= 0 { return [] }
    let med = median(period) ?? 1
    let local = gaussianSmooth(env.map { $0 / sd }, sigma: med / 32).map(Double.init)
    let thresh = 0.01 * (local.max() ?? 0)
    var cum = [Double](repeating: 0, count: F), back = [Int](repeating: -1, count: F)
    var started = false
    for f in 0..<F {
        cum[f] = local[f]
        if !started { started = local[f] >= thresh; continue }
        let tau = period[f]
        let lo = max(0, f - Int((2 * tau).rounded())), hi = f - Int((tau / 2).rounded())
        if hi < lo { continue }
        var best = -Double.infinity, arg = -1
        for p in lo...hi { let v = cum[p] - alpha * pow(log(Double(f - p) / tau), 2); if v > best { best = v; arg = p } }
        cum[f] = local[f] + best
        back[f] = arg
    }
    var peaks = [Int]()
    for f in 1..<max(1, F - 1) where cum[f] > cum[f - 1] && cum[f] >= cum[f + 1] { peaks.append(f) }
    guard let m = median(peaks.map { cum[$0] }), let last = peaks.last(where: { cum[$0] >= 0.5 * m }) else { return [] }
    var beats = [last]
    while back[beats[0]] >= 0 { beats.insert(back[beats[0]], at: 0) }
    // Trim dead-air and phantom trailing beats at both ends without chopping quiet intros or fade-outs:
    // require the beat itself (not only Hann-smoothed neighbors) to carry onset energy above the floor
    // and audible signal level near the beat.
    let at = beats.map { local[$0] }
    let rmsAt = sqrt(at.reduce(0) { $0 + $1 * $1 } / Double(max(1, at.count)))
    let smooth = at.indices.map { i in (i > 0 ? 0.5 * at[i - 1] : 0) + at[i] + (i + 1 < at.count ? 0.5 * at[i + 1] : 0) }
    let rmsSmooth = sqrt(smooth.reduce(0) { $0 + $1 * $1 } / Double(max(1, smooth.count)))
    let cutAt = 0.08 * rmsAt
    let cutSmooth = 0.08 * rmsSmooth
    let peakDb = ms.flatMap { $0.max() }.map { db(Double($0)) } ?? 0.0
    let floorDb = max(M_SILENT_DB, peakDb - 40.0)
    let win = max(1, Int((med * 0.15).rounded()))
    let audible = { (i: Int) -> Bool in
        if at[i] <= cutAt || smooth[i] <= cutSmooth { return false }
        guard let ms = ms, ms.count == F else { return true }
        let b = beats[i]
        let hi = (max(0, b - win)...min(F - 1, b + win)).reduce(Float(0)) { max($0, ms[$1]) }
        return db(Double(hi)) > floorDb
    }
    guard let a = smooth.indices.first(where: audible), let b = smooth.indices.last(where: audible) else { return [] }
    return Array(beats[a...b])
}

func musicCommand(_ path: String) throws {
    let t0 = Date()
    let s = try songFrames(path)
    let F = s.count, fps = s.fps
    let seconds = Double(s.samples) / max(1, s.rate)
    var out: [String: Any] = ["done": true, "seconds": round3(seconds), "rate": Int(s.rate), "channels": s.channels, "frames": F,
                              "hop_s": (Double(s.hop) / max(1, s.rate) * 1e6).rounded() / 1e6, "window_s": (Double(s.n) / max(1, s.rate) * 1e6).rounded() / 1e6, "silent": false,
                              "tempo": NSNull(), "beats": [Double](), "downbeats": [Double](), "meter": NSNull(), "downbeat_confidence": NSNull(),
                              "sections": [[String: Any]](), "marks": [[String: Any]](),
                              "phrases": [[String: Any]](), "endings": [[String: Any]](), "entries": [[String: Any]](),
                              "no_beat": NSNull()]
    func finish() { out["wall_s"] = round3(Date().timeIntervalSince(t0)); emit(out) }
    let peakMs = Double(s.ms.max() ?? 0)
    if F == 0 || db(peakMs) < M_SILENT_DB {
        out["silent"] = true
        out["no_beat"] = "silent"
        return finish()
    }
    // The end of frame f's window: a sound that starts there is heard from frame f + 1 on.
    let windowEnd = { (f: Int) -> Double in (Double(f * s.hop) + Double(s.n) / 2) / s.rate }

    // Onset strength.
    let peak = s.mel.max() ?? 0
    var logMel = [Float](repeating: 0, count: s.mel.count)
    if peak > 0 {
        var g = M_GAIN / peak
        vDSP_vsmul(s.mel, 1, &g, &logMel, 1, vDSP_Length(s.mel.count))
        var count = Int32(logMel.count)
        vvlog1pf(&logMel, logMel, &count)
    }
    let lowBands = s.centres.filter { $0 < M_DOWNBEAT_HZ }.count
    var flux = [Float](repeating: 0, count: F), lowFlux = [Float](repeating: 0, count: F)
    for f in 1..<max(1, F) {
        var v: Float = 0
        for b in 0..<M_BANDS {
            v += max(0, logMel[f * M_BANDS + b] - logMel[(f - 1) * M_BANDS + b])
            if b == lowBands - 1 { lowFlux[f] = v }
        }
        flux[f] = v
    }
    let env = gaussianSmooth(flux, sigma: M_SMOOTH_S * fps)

    // Tempo and beats.
    var beatFrames = [Int]()
    var beatPeriod = 0.0
    var foldedBy3Share = 0.0
    if seconds < M_SHORT_S {
        out["no_beat"] = "too short"
    } else {
        let tp = tempoPath(env, low: gaussianSmooth(lowFlux, sigma: M_SMOOTH_S * fps), fps: fps)
        let eMax = tp.energy.max() ?? 0
        let sure = tp.energy.indices.filter { tp.energy[$0] >= 0.1 * eMax }
        let wsum = sure.reduce(0.0) { $0 + tp.energy[$1] }
        foldedBy3Share = wsum > 0 ? sure.reduce(0.0) { $0 + (tp.foldedBy3[$1] ? tp.energy[$1] : 0) } / wsum : 0
        let confidence = wsum > 0 ? sure.reduce(0.0) { $0 + tp.energy[$1] * tp.rho[$1] } / wsum : 0
        let conf12 = wsum > 0 ? sure.reduce(0.0) { $0 + tp.energy[$1] * tp.rho12[$1] } / wsum : 0
        let active12Share = sure.isEmpty ? 0 : Double(sure.filter { tp.rho12[$0] >= 0.25 }.count) / Double(sure.count)
        let envMean = Double(env.reduce(0, +)) / Double(max(1, F))
        let envSd = sqrt(env.reduce(0.0) { $0 + pow(Double($1) - envMean, 2) } / Double(max(1, F)))
        let onsetCv = envMean > 1e-6 ? envSd / envMean : 0
        let drifting = confidence < M_CONFIDENCE && confidence >= M_DRIFT_CONFIDENCE && conf12 >= M_DRIFT_RHO12 && active12Share >= 0.4 && onsetCv >= 0.7
        if confidence < M_CONFIDENCE && !drifting {
            out["no_beat"] = "no steady beat"
        } else {
            let period = (0..<F).map { tp.lags[min(tp.lags.count - 1, Int((Double($0) / Double(tp.hopFrames)).rounded()))] }
            let rawBeatFrames = trackBeats(env, period: period, alpha: drifting ? M_DRIFT_ALPHA : M_ALPHA, ms: s.ms)
            // Each beat where its sound starts. The tracker picks the peak of the smoothed flux,
            // which comes after the start: the window's taper hears a sound only once it is well
            // inside, and a sound that keeps building moves the peak later. So the beat goes back
            // to the steepest rise of the flux within half a window before the peak, at the end of
            // the last window that does not yet hear it. Drop any beat at or past the file's end.
            let reach = max(1, s.n / 2 / s.hop)
            let beatPairs = rawBeatFrames.compactMap { b -> (Int, Double)? in
                var best = b, slope = -Float.infinity
                for f in max(1, b - reach)...min(F - 1, b + 1) where flux[f] - flux[f - 1] > slope { slope = flux[f] - flux[f - 1]; best = f }
                let t = windowEnd(best - 1)
                return t < seconds ? (b, t) : nil
            }
            beatFrames = beatPairs.map { $0.0 }
            let beats = beatPairs.map { $0.1 }
            if beatFrames.count < M_MIN_BEATS {
                beatFrames = []
                out["no_beat"] = "no steady beat"
            } else {
                // The tempo curve from the beats themselves, so the two always agree: a new entry where
                // M_TEMPO_HOLD beat intervals running agree with each other and all differ from the
                // current tempo by more than 4 percent, its tempo the mean interval over its beats. The
                // tempo of the song: the one held longest.
                let gaps = zip(beats.dropFirst(), beats).map { $0 - $1 }
                let near = { (a: Double, b: Double) in abs(a / b - 1) <= 0.04 }
                var runs = [[Int]]()
                var firstSteady = false
                var firstSteadyFrom = 0
                for k in gaps.indices {
                    let next = Array(gaps[k..<min(gaps.count, k + M_TEMPO_HOLD)])
                    let steady = next.count == M_TEMPO_HOLD && next.allSatisfy { near($0, median(next)!) }
                    if runs.isEmpty {
                        runs.append([k])
                        if steady { firstSteady = true; firstSteadyFrom = 0 }
                        continue
                    }
                    if runs.count == 1 && !firstSteady {
                        if steady { firstSteady = true; firstSteadyFrom = runs[0].count }
                        runs[0].append(k)
                        continue
                    }
                    let base = runs.count == 1 ? Array(runs[0][firstSteadyFrom...]) : runs.last!
                    let current = median(base.map { gaps[$0] }) ?? gaps[k]
                    if steady && next.allSatisfy { !near($0, current) } { runs.append([]) }
                    runs[runs.count - 1].append(k)
                }
                let curve = runs.enumerated().map { (i, run) -> (t: Double, period: Double, held: Double) in
                    let period = run.reduce(0.0) { $0 + gaps[$1] } / Double(run.count)
                    return (i == 0 ? 0 : beats[run[0]], period, beats[run.last! + 1] - beats[run[0]])
                }
                guard let longest = curve.max(by: { $0.held < $1.held }) else { try failThrow("no tempo curve from \(beats.count) beats") }
                beatPeriod = longest.period
                let mainBpm = round1(60 / beatPeriod)
                let effConf = drifting ? max(confidence, conf12 * 0.75) : confidence
                let halfSup = wsum > 0 ? sure.reduce(0.0) { $0 + tp.energy[$1] * tp.halfSupport[$1] } / wsum : 0
                let dblSup = wsum > 0 ? sure.reduce(0.0) { $0 + tp.energy[$1] * tp.doubleSupport[$1] } / wsum : 0
                var candidates: [[String: Any]] = [["bpm": mainBpm, "relation": "primary", "strength": round3(effConf)]]
                var halfBpm: Any = NSNull()
                if mainBpm >= 100 {
                    let h = round1(mainBpm / 2)
                    halfBpm = h
                    candidates.append(["bpm": h, "relation": "half", "strength": round3(halfSup)])
                }
                var doubleBpm: Any = NSNull()
                if mainBpm <= 140 {
                    let d2 = round1(mainBpm * 2)
                    doubleBpm = d2
                    candidates.append(["bpm": d2, "relation": "double", "strength": round3(dblSup)])
                }
                out["tempo"] = ["bpm": mainBpm, "confidence": round3(effConf),
                                "half_bpm": halfBpm, "double_bpm": doubleBpm,
                                "candidates": candidates, "drifting": drifting,
                                "curve": curve.map { [round3($0.t), round1(60 / $0.period)] }] as [String: Any]
                out["beats"] = beats.map(round3)
            }
        }
    }

    // Stops, lifts, drops and sections are told in beats and bars: with no steady beat there are none.
    if beatFrames.isEmpty { return finish() }

    // Downbeats (after Goto 2001, and Davies and Plumbley 2006): the beat of the bar where the
    // sound held under 2 kHz changes, as a chord or the bass changes on the one. For each beat, the
    // rise of the spectrum held after the attack (frames whose window starts a quarter beat after
    // the onset, up to the next onset) over the beat before. Where nothing is held between the
    // beats (a metronome), the accent decides: the onset strength at the beat.
    if beatFrames.count >= 8 {
        let after = s.n / s.hop + Int(beatPeriod * fps / 4)
        var held = [[Double]]()
        var accent = [Double]()
        for (i, b) in beatFrames.enumerated() {
            let e = min(F, i + 1 < beatFrames.count ? beatFrames[i + 1] : b + Int(beatPeriod * fps))
            let a = max(0, min(e - 1, b + after))
            var v = [Double](repeating: 0, count: lowBands)
            for f in a..<e { for k in 0..<lowBands { v[k] += Double(logMel[f * M_BANDS + k]) } }
            held.append(v.map { $0 / Double(max(1, e - a)) })
            accent.append(Double((max(0, b - 2)...min(F - 1, b + 2)).map { env[$0] }.max() ?? 0))
        }
        let rise = held.indices.dropFirst().map { i in zip(held[i], held[i - 1]).reduce(0.0) { $0 + max(0, $1.0 - $1.1) } }
        let heldLevel = held.reduce(0.0) { $0 + $1.reduce(0, +) / Double(lowBands) } / Double(held.count)
        let cues = (heldLevel >= M_HELD_LEVEL ? [rise] : []) + [Array(accent.dropFirst())]
        // A Viterbi path through each beat's place in a bar of 3 or 4, one place on from the beat
        // before or, at a cost of M_BAR_JUMP standard deviations of the cue, any place (a bar of two
        // beats, an edit, another meter). Its score is the cue at the downbeats, in standard
        // deviations of the cue over the 12 beats either side (a loud part does not drown a quiet
        // one); a wrong bar scores about nothing, as its downbeats fall on every place of the true
        // one. The song's meter is the one that path holds longest. A stretch of it in the other meter
        // keeps that meter when it lasts M_METER_BARS of the song's bars or more and its downbeats
        // score M_METER_GAIN (one standard deviation of the cue) more in it than in the song's (a
        // bridge in three); otherwise it is read in the song's (a riff that repeats every three beats
        // is as likely in bars of four, and a short one does not make bars of three).
        let x = cues[0]
        let cue = x.indices.map { i -> Double in
            let near = x[max(0, i - 12)..<min(x.count, i + 13)]
            let mu = near.reduce(0, +) / Double(near.count)
            let sd = sqrt(near.reduce(0) { $0 + ($1 - mu) * ($1 - mu) } / Double(near.count))
            return sd > 0 ? (x[i] - mu) / sd : 0
        }
        var subBeat = [Double](), sub13 = [Double](), sub23 = [Double](), sub12 = [Double]()
        for i in 0..<(beatFrames.count - 1) {
            let b0 = beatFrames[i], b1 = beatFrames[i + 1], d = b1 - b0
            if d < 12 { continue }
            let peakAt = { (f: Int) -> Double in
                Double((max(0, f - 2)...min(F - 1, f + 2)).map { env[$0] }.max() ?? 0)
            }
            subBeat.append(peakAt(b0))
            sub13.append(peakAt(b0 + d / 3))
            sub23.append(peakAt(b0 + (2 * d) / 3))
            sub12.append(peakAt(b0 + d / 2))
        }
        let mBeat = median(subBeat) ?? 0
        let m13 = median(sub13) ?? 0
        let m23 = median(sub23) ?? 0
        let m12 = median(sub12) ?? 0
        let hasTripleSub = mBeat > 0 && min(m13, m23) > 1.25 * m12 && min(m13, m23) > 0.12 * mBeat
        let isCompound = foldedBy3Share >= 0.5 || hasTripleSub
        let allowedMeters = isCompound ? [2, 3, 4] : [3, 4]
        let states = allowedMeters.flatMap { m in (0..<m).map { (meter: m, place: $0) } }
        let onFrom = states.map { st in states.firstIndex { $0.meter == st.meter && $0.place == (st.place + st.meter - 1) % st.meter }! }
        // The path with each beat in a bar of `only[i]` beats, or of either with none, and its score.
        func barPath(_ only: [Int]?) -> (path: [Int], score: Double) {
            let allowed = { (i: Int, k: Int) in only.map { states[k].meter == $0[i] } ?? true }
            var score = states.indices.map { k in allowed(0, k) ? (states[k].place == 0 ? cue[0] : 0) : -Double.infinity }
            var from = [[Int]](repeating: [Int](repeating: 0, count: states.count), count: cue.count)
            for i in 1..<cue.count {
                let best = score.indices.max { score[$0] < score[$1] }!
                score = states.indices.map { k in
                    if !allowed(i, k) { return -Double.infinity }
                    let on = onFrom[k]
                    from[i][k] = score[on] >= score[best] - M_BAR_JUMP ? on : best
                    return score[from[i][k]] - (from[i][k] == on ? 0 : M_BAR_JUMP) + (states[k].place == 0 ? cue[i] : 0)
                }
            }
            var path = [Int](repeating: 0, count: cue.count)
            path[cue.count - 1] = score.indices.max { score[$0] < score[$1] }!
            for i in stride(from: cue.count - 1, to: 0, by: -1) { path[i - 1] = from[i][path[i]] }
            return (path, score[path[cue.count - 1]])
        }
        let freeMeter = barPath(nil).path.map { states[$0].meter }
        let meter = allowedMeters.max { a, b in
            let ca = freeMeter.filter { $0 == a }.count
            let cb = freeMeter.filter { $0 == b }.count
            return ca != cb ? ca < cb : a < b
        } ?? 4
        var only = [Int](repeating: meter, count: cue.count)
        var i0 = 0
        while i0 < cue.count {
            var i1 = i0
            while i1 < cue.count && freeMeter[i1] == freeMeter[i0] { i1 += 1 }
            if freeMeter[i0] != meter && i1 - i0 >= M_METER_BARS * meter {
                var other = only
                for i in i0..<i1 { other[i] = freeMeter[i0] }
                if barPath(other).score >= barPath(only).score + M_METER_GAIN { only = other }
            }
            i0 = i1
        }
        let path = barPath(only).path
        // Each stretch of one bar: how sure its downbeats are. Its downbeat place against its
        // runner-up (the other place whose cue is highest there): the Bayes factor of a lead of about
        // the cue's own spread (normal, one standard deviation) against none (the two alike), the
        // lead's variance from the noise of the cue within a place over the song. Its confidence: the
        // chance of a lead, at even odds, times how much likelier that lead is its own place's than the
        // runner-up's. Two places alike (a kick on one and three) grow less sure the longer the song,
        // as does a bar not heard at all; a cue that is clear and wrong (chords pushed ahead of the
        // bar) is sure. Its downbeats are given only from M_DOWNBEAT_FLOOR.
        var starts = [0] + (1..<cue.count).filter { onFrom[path[$0]] != path[$0 - 1] }
        starts.append(cue.count)
        let stateMean = states.indices.map { k -> Double in
            let v = cue.indices.filter { path[$0] == k }.map { cue[$0] }
            return v.isEmpty ? 0 : v.reduce(0, +) / Double(v.count)
        }
        let within = cue.indices.reduce(0.0) { $0 + pow(cue[$1] - stateMean[path[$1]], 2) } / Double(max(1, cue.count - Set(path).count))
        let beatTimes = out["beats"] as! [Double]
        var downbeats = [Double](), weighted = 0.0
        for k in 0..<(starts.count - 1) {
            let r = starts[k]..<starts[k + 1]
            let first = states[path[r.lowerBound]].place
            let byPlace = (0..<states[path[r.lowerBound]].meter).map { q in r.filter { states[path[$0]].place == q }.map { cue[$0] } }
            let mean = byPlace.map { $0.isEmpty ? 0 : $0.reduce(0, +) / Double($0.count) }
            let next = (1..<mean.count).max { mean[$0] < mean[$1] }!
            let lead = mean[0] - mean[next]
            let spread = byPlace[0].isEmpty || byPlace[next].isEmpty ? 0 : within * (1 / Double(byPlace[0].count) + 1 / Double(byPlace[next].count))
            let factor = lead > 0 && spread > 0 ? 0.5 * log(spread / (spread + 1)) + 0.5 * lead * lead / (spread * (spread + 1)) : -Double.infinity
            let confidence = erf(lead / sqrt(2 * spread * (spread + 1))) / (1 + exp(-factor))
            weighted += confidence * Double(r.count)
            guard confidence >= M_DOWNBEAT_FLOOR else { continue }
            if k == 0 && first == 1 { downbeats.append(beatTimes[0]) }
            downbeats += r.filter { states[path[$0]].place == 0 }.map { beatTimes[$0 + 1] }
        }
        out["meter"] = meter
        out["downbeat_confidence"] = round3(weighted / Double(cue.count))
        out["downbeats"] = downbeats
    }
    let beats = out["beats"] as! [Double]
    let downbeats = out["downbeats"] as! [Double]
    // A time moved to the nearest downbeat within a beat, or the nearest beat within half a beat.
    func snap(_ t: Double) -> Double {
        if beatPeriod <= 0 { return t }
        if let d = downbeats.min(by: { abs($0 - t) < abs($1 - t) }), abs(d - t) <= 0.6 * beatPeriod { return d }
        if let b = beats.min(by: { abs($0 - t) < abs($1 - t) }), abs(b - t) <= 0.5 * beatPeriod { return b }
        return t
    }

    // Levels in 50 ms blocks: the level, the 400 ms level ending there, the bass.
    let bf = max(1, Int((M_BLOCK_S * fps).rounded()))
    let NB = F / bf
    let blockS = Double(bf * s.hop) / s.rate
    var bms = [Double](repeating: 0, count: NB), bbass = [Double](repeating: 0, count: NB)
    for i in 0..<NB {
        for f in (i * bf)..<((i + 1) * bf) { bms[i] += Double(s.ms[f]); bbass[i] += Double(s.bass[f]) }
        bms[i] /= Double(bf)
        bbass[i] /= Double(bf)
    }
    let lev = bms.map(db)
    func mean(_ a: Int, _ b: Int, _ x: [Double]) -> Double {
        if b <= a { return 0 }
        var sum = 0.0
        for k in a..<b { sum += x[k] }
        return sum / Double(b - a)
    }
    let lev400 = (0..<NB).map { i -> Double in db(mean(max(0, i - 7), i + 1, bms)) }
    let look = Int(M_LOOK_S / blockS)
    var marks = [[String: Any]]()

    // Stops and silences.
    let minStop = max(M_STOP_S, M_STOP_BEATS * beatPeriod)
    var i = 1
    while i < NB {
        let ref = lev400[max(0, i - look)..<i].max() ?? -120
        guard ref > -50, lev[i] < ref - M_STOP_DB else { i += 1; continue }
        var j = i
        while j < NB && lev[j] < ref - M_STOP_DB { j += 1 }
        let back = j < NB && (lev[j..<min(NB, j + look / 2)].max() ?? -120) >= ref - 15
        if back && Double(j - i) * blockS >= minStop {
            let silent = lev[i..<j].filter { $0 < M_SILENT_DB }.count * 2 >= j - i
            let depth = min(120, ref - db(mean(i, j, bms)))
            let st = round3(min(1, depth / 40))
            marks.append(["kind": silent ? "silence" : "stop", "t": round3(Double(i) * blockS), "t_end": round3(Double(j) * blockS),
                          "depth_db": round1(depth), "strength": st, "confidence": st])
        }
        i = j
    }
    let stopSpans = marks.map { ($0["t"] as! Double, $0["t_end"] as! Double) }
    let nearStop = { (a: Double, b: Double) -> Bool in stopSpans.contains { $0.0 <= b && $0.1 >= a } }

    // Lifts and drops.
    let musicBlocks = (0..<NB).filter { lev[$0] > M_SILENT_DB }
    let usualBass = median(musicBlocks.map { db(bbass[$0]) }) ?? -120
    var liftDropTimes = [Double]()
    if NB > 2 * look {
        var rise = [Double](repeating: -120, count: NB)
        for k in look...(NB - look) where k < NB {
            let tSec = Double(k) * blockS
            // Ignore level jumps caused purely by returning from a stop or silence.
            if nearStop(tSec - M_LOOK_S - 0.2, tSec + 0.5) { continue }
            let before = mean(k - look, k, bms)
            if db(before) > M_SILENT_DB { rise[k] = db(mean(k, k + look, bms)) - db(before) }
        }
        let gap = Int(M_LIFT_GAP_S / blockS)
        for k in look..<NB where rise[k] >= M_LIFT_DB {
            let lo = max(0, k - gap), hi = min(NB, k + gap + 1)
            guard !(lo..<hi).contains(where: { rise[$0] > rise[k] || (rise[$0] == rise[k] && $0 < k) }) else { continue }
            let bassBefore = db(mean(k - look, k, bbass))
            let bassRise = db(mean(k, min(NB, k + look), bbass)) - bassBefore
            let earlier = (0..<(k - look)).contains { db(bbass[$0]) >= usualBass - 6 }
            let drop = bassRise >= M_DROP_DB && bassBefore <= usualBass - 6.0 && earlier
            let t = snap(Double(k) * blockS)
            let st = drop ? round3(min(1, max(rise[k] / 10, bassRise / 14))) : round3(min(1, rise[k] / 10))
            var m: [String: Any] = ["kind": drop ? "drop" : "lift", "t": round3(t), "t_end": round3(t + (beatPeriod > 0 ? beatPeriod : 0.5)),
                                    "rise_db": round1(rise[k]), "strength": st, "confidence": round3(min(1, rise[k] / 12))]
            if drop { m["bass_rise_db"] = round1(bassRise) }
            liftDropTimes.append(t)
            marks.append(m)
        }
    }

    // Accents: beat-aligned transient/energy hits that stand clearly above surrounding beats.
    if beatFrames.count >= 8 && NB > 0 {
        let bPeak = beatFrames.map { b -> Double in
            Double((max(0, b - 3)...min(F - 1, b + 3)).map { env[$0] }.max() ?? 0)
        }
        var accCands = [(t: Double, strength: Double, conf: Double, ratio: Double)]()
        for idx in 0..<beatFrames.count {
            let bt = beats[idx]
            if nearStop(bt - 1.0, bt + 1.0) { continue }
            if liftDropTimes.contains(where: { abs($0 - bt) <= max(0.6 * beatPeriod, 0.4) }) { continue }
            let lo = max(0, idx - 8), hi = min(beatFrames.count, idx + 9)
            let nbrs = (lo..<hi).filter { $0 != idx }.map { bPeak[$0] }
            guard nbrs.count >= 4, let med = median(nbrs), med > 0 else { continue }
            let sd = sqrt(nbrs.reduce(0.0) { $0 + pow($1 - med, 2) } / Double(nbrs.count))
            let ratio = bPeak[idx] / med
            let z = sd > 1e-6 ? (bPeak[idx] - med) / sd : 0
            let bk = max(0, min(NB - 1, Int((bt / blockS).rounded())))
            let beforeDb = db(mean(max(0, bk - 6), bk, bms))
            let afterDb = db(mean(bk, min(NB, bk + 3), bms))
            let burstDb = afterDb - beforeDb
            if ratio >= 1.38 && z >= 2.3 && sd >= 0.05 * med && burstDb >= 2.0 && afterDb > M_SILENT_DB {
                let st = round3(min(1, max(0.15, (ratio - 1.2) / 0.8)))
                let cf = round3(min(1, z / 5))
                accCands.append((bt, st, cf, ratio))
            }
        }
        accCands.sort { $0.strength > $1.strength }
        var keptAcc = [(t: Double, strength: Double, conf: Double, ratio: Double)]()
        for c in accCands where keptAcc.allSatisfy({ abs($0.t - c.t) >= 1.0 }) {
            keptAcc.append(c)
        }
        for c in keptAcc {
            marks.append(["kind": "accent", "t": round3(c.t), "t_end": round3(c.t + min(0.5, beatPeriod > 0 ? beatPeriod : 0.5)),
                          "strength": c.strength, "confidence": c.conf, "flux_ratio": round1(c.ratio)])
        }
    }
    out["marks"] = marks.sorted { ($0["t"] as! Double) < ($1["t"] as! Double) }

    // Sections: Foote novelty on blocks of z-scored log Mel. The kernel (its taper, signs and norm)
    // follows libfmp/c4/c4s4_novelty_kernel.py (https://github.com/meinardmueller/libfmp), changed:
    // Copyright (c) 2020 Meinard Müller and Frank Zalkow. MIT License, in THIRD_PARTY_NOTICES.md.
    let sb = max(1, Int((M_SECTION_BLOCK_S * fps).rounded()))
    let NS = F / sb
    let half = Int(M_SECTION_HALF_S / M_SECTION_BLOCK_S), edge = Int(M_SECTION_EDGE_S / M_SECTION_BLOCK_S)
    var bounds = [(Double, Double)]()
    if NS > 2 * edge {
        var v = [[Double]](repeating: [Double](repeating: 0, count: M_BANDS), count: NS)
        for i in 0..<NS { for f in (i * sb)..<((i + 1) * sb) { for b in 0..<M_BANDS { v[i][b] += Double(logMel[f * M_BANDS + b]) / Double(sb) } } }
        for b in 0..<M_BANDS {
            let m = v.reduce(0.0) { $0 + $1[b] } / Double(NS)
            let sd = max(1e-6, sqrt(v.reduce(0.0) { $0 + ($1[b] - m) * ($1[b] - m) } / Double(NS)))
            for i in 0..<NS { v[i][b] = (v[i][b] - m) / sd }
        }
        for i in 0..<NS { let norm = sqrt(v[i].reduce(0) { $0 + $1 * $1 }); if norm > 0 { v[i] = v[i].map { $0 / norm } } }
        var sim = [[Double]](repeating: [Double](repeating: 0, count: 2 * half + 1), count: NS)
        for i in 0..<NS { for d in 0...(2 * half) where i + d < NS { sim[i][d] = zip(v[i], v[i + d]).reduce(0) { $0 + $1.0 * $1.1 } } }
        let taper = (0...half).map { k in exp(-pow(sqrt(0.5) / (Double(half) * 0.5), 2) * Double(k * k)) }
        // Novelty only where the kernel fits inside the music: silence before and after belongs to
        // the first and the last section.
        let loud = (0..<NS).filter { i in db((i * sb..<(i + 1) * sb).reduce(0.0) { $0 + Double(s.ms[$1]) } / Double(sb)) > M_SILENT_DB }
        let (first, last) = (loud.first ?? 0, loud.last ?? 0)
        var nov = [Double](repeating: 0, count: NS)
        for i in first...max(first, last) {
            let r = min(half, i - first, last - i)
            if r < edge { continue }
            var sum = 0.0, norm = 0.0
            for k in -r...r where k != 0 {
                for l in -r...r where l != 0 {
                    let w = Double(k.signum() * l.signum()) * taper[abs(k)] * taper[abs(l)]
                    let (x, y) = (i + k, i + l)
                    sum += w * sim[min(x, y)][abs(x - y)]
                    norm += abs(w)
                }
            }
            nov[i] = sum / norm
        }
        // A boundary: a peak of novelty, the highest within half the least gap either side, at least
        // M_SECTION_FLOOR (the blocks on each side more like each other than like the other side)
        // and twice the median novelty; kept highest first, at least the least gap apart.
        let floor = max(M_SECTION_FLOOR, 2 * (median(nov.filter { $0 != 0 }) ?? 0))
        let top = nov.max() ?? 0
        let reach = Int(M_SECTION_GAP_S / 2 / M_SECTION_BLOCK_S), gap = Int(M_SECTION_GAP_S / M_SECTION_BLOCK_S)
        var peaks = (0..<NS).filter { i in nov[i] >= floor && !(max(0, i - reach)..<min(NS, i + reach + 1)).contains { nov[$0] > nov[i] } }
        peaks.sort { nov[$0] > nov[$1] }
        var kept = [Int]()
        for p in peaks where kept.allSatisfy({ abs($0 - p) >= gap }) { kept.append(p) }
        // At a stop the section changes where the music stops; elsewhere on the downbeat.
        // A stop's own novelty spreads either side of it, so a peak within the least gap of a stop
        // is the stop's.
        let stops = marks.filter { ["stop", "silence"].contains($0["kind"] as! String) }.map { ($0["t"] as! Double, $0["t_end"] as! Double) }
        for i in kept {
            let t = (Double(i) + 0.5) * Double(sb * s.hop) / s.rate
            let at = stops.first { t >= $0.0 - M_SECTION_GAP_S && t <= $0.1 + M_SECTION_GAP_S }?.0 ?? snap(t)
            if !bounds.contains(where: { $0.0 == at }) { bounds.append((at, top > 0 ? nov[i] / top : 0)) }
        }
        bounds.sort { $0.0 < $1.0 }
    }
    if seconds > 0 {
        let starts = [(0.0, 1.0)] + bounds.filter { $0.0 > 0.5 && $0.0 < seconds - 0.5 }
        out["sections"] = starts.indices.map { k -> [String: Any] in
            let (t, c) = starts[k]
            let end = k + 1 < starts.count ? starts[k + 1].0 : seconds
            let a = min(F, Int(t * s.rate) / s.hop), b = max(a + 1, min(F, Int(end * s.rate) / s.hop))
            let level = db((a..<min(F, b)).reduce(0.0) { $0 + Double(s.ms[$1]) } / Double(max(1, min(F, b) - a)))
            return ["t": round3(t), "t_end": round3(end), "confidence": round3(c), "level_db": round1(level)]
        }
    }

    // Phrases (4-bar / 8-bar harmonic/novelty phrase boundaries snapped to downbeats),
    // natural endings (cadence/decay/resolution/stop_exit), and ranked clean entry points.
    if seconds > 0 && !beats.isEmpty && beatPeriod > 0 {
        let meterInt = (out["meter"] as? Int) ?? 4
        let barGrid: [Double] = {
            if downbeats.count >= 4 { return downbeats }
            let step = max(2, meterInt)
            var g = [Double]()
            var idx = 0
            while idx < beats.count { g.append(beats[idx]); idx += step }
            return g
        }()
        let barS = barGrid.count >= 2 ? max(0.8, median(zip(barGrid.dropFirst(), barGrid).map { $0 - $1 }) ?? (beatPeriod * Double(meterInt))) : (beatPeriod * Double(meterInt))

        // 1) Bar-level spectral vectors and harmonic/arrangement novelty for 4/8-bar phrases.
        var phraseList = [[String: Any]]()
        var phraseBounds = [(t: Double, conf: Double)]()
        if barGrid.count >= 4 {
            let B = barGrid.count
            var barVec = [[Double]](repeating: [Double](repeating: 0, count: M_BANDS), count: B)
            var barLevel = [Double](repeating: -120, count: B)
            for b in 0..<B {
                let t0b = barGrid[b]
                let t1b = b + 1 < B ? barGrid[b + 1] : min(seconds, t0b + barS)
                let fa = max(0, min(F - 1, Int(t0b * s.rate) / s.hop))
                let fb = max(fa + 1, min(F, Int(t1b * s.rate) / s.hop))
                let cnt = Double(max(1, fb - fa))
                var msSum = 0.0
                for f in fa..<fb {
                    msSum += Double(s.ms[f])
                    for band in 0..<M_BANDS { barVec[b][band] += Double(logMel[f * M_BANDS + band]) / cnt }
                }
                barLevel[b] = db(msSum / cnt)
                let norm = sqrt(barVec[b].reduce(0.0) { $0 + $1 * $1 })
                if norm > 1e-9 { barVec[b] = barVec[b].map { $0 / norm } }
            }
            func avgBarVec(_ lo: Int, _ hi: Int) -> [Double] {
                var acc = [Double](repeating: 0, count: M_BANDS)
                let c = Double(max(1, hi - lo))
                for k in lo..<hi { for band in 0..<M_BANDS { acc[band] += barVec[k][band] / c } }
                let norm = sqrt(acc.reduce(0.0) { $0 + $1 * $1 })
                return norm > 1e-9 ? acc.map { $0 / norm } : acc
            }
            var barNov = [Double](repeating: 0, count: B)
            for b in 2..<(B - 1) {
                let pre = avgBarVec(max(0, b - 2), b)
                let post = avgBarVec(b, min(B, b + 2))
                let cosSim = zip(pre, post).reduce(0.0) { $0 + $1.0 * $1.1 }
                var score = max(0.0, 1.0 - cosSim)
                let bt = barGrid[b]
                if bounds.contains(where: { abs($0.0 - bt) <= barS * 0.6 }) { score += 0.35 }
                if liftDropTimes.contains(where: { abs($0 - bt) <= beatPeriod * 1.1 }) { score += 0.30 }
                barNov[b] = score
            }
            let medNov = median(barNov.filter { $0 > 0 }) ?? 0.05
            let maxNov = max(1e-6, barNov.max() ?? 0.1)

            // Choose 4-bar vs 8-bar phrase boundaries deterministically from bar 0.
            var cuts = [0]
            var cur = 0
            while cur + 4 <= B {
                if cur + 8 <= B {
                    let s4 = barNov[cur + 4]
                    let s8 = cur + 8 < B ? barNov[cur + 8] : maxNov * 0.6
                    // Split at 4 bars if there is genuine harmonic/structural novelty at bar +4, else hold 8 bars.
                    if s4 >= max(medNov * 1.05, 0.04) || s4 >= s8 * 0.85 {
                        cur += 4
                    } else {
                        cur += 8
                    }
                } else {
                    cur += 4
                }
                if cur < B { cuts.append(cur) }
            }
            for k in 0..<cuts.count {
                let bStart = cuts[k]
                let bEnd = k + 1 < cuts.count ? cuts[k + 1] : B
                let nBars = max(1, bEnd - bStart)
                let tStart = barGrid[bStart]
                let tEnd = bEnd < B ? barGrid[bEnd] : min(seconds, barGrid[B - 1] + barS)
                if tEnd - tStart < 0.5 { continue }
                let fa = max(0, min(F - 1, Int(tStart * s.rate) / s.hop))
                let fb = max(fa + 1, min(F, Int(tEnd * s.rate) / s.hop))
                let lvl = db((fa..<fb).reduce(0.0) { $0 + Double(s.ms[$1]) } / Double(max(1, fb - fa)))
                let rawConf = k == 0 ? 0.9 : min(1.0, max(0.35, 0.35 + 0.65 * (barNov[bStart] / maxNov)))
                phraseList.append([
                    "n": phraseList.count + 1,
                    "t": round3(tStart),
                    "t_end": round3(tEnd),
                    "bars": nBars,
                    "confidence": round3(rawConf),
                    "level_db": round1(lvl),
                ])
                phraseBounds.append((tStart, rawConf))
            }
        }
        out["phrases"] = phraseList

        // 2) Natural endings: stop exits, phrase-end decays/cadences, and final song resolution tail.
        var endingCands = [(t: Double, tEnd: Double, kind: String, conf: Double, dropDb: Double, phraseEnd: Bool)]()
        for m in marks {
            guard let mk = m["kind"] as? String, (mk == "stop" || mk == "silence"),
                  let mt = m["t"] as? Double, let mEnd = m["t_end"] as? Double else { continue }
            let depth = (m["depth_db"] as? Double) ?? 15.0
            let cf = (m["confidence"] as? Double) ?? 0.7
            endingCands.append((mt, mEnd, "stop_exit", min(1.0, max(0.5, cf)), depth, false))
        }
        for ph in phraseList {
            guard let pEnd = ph["t_end"] as? Double, pEnd > 1.0 && pEnd < seconds - 0.3 else { continue }
            let bk = max(1, min(NB - 1, Int((pEnd / blockS).rounded())))
            let barBlocks = max(4, Int((barS / blockS).rounded()))
            let preDb = db(mean(max(0, bk - barBlocks), bk, bms))
            let postDb = db(mean(bk, min(NB, bk + max(4, Int(0.6 / blockS))), bms))
            let halfBar = max(2, barBlocks / 2)
            let earlyBarDb = db(mean(max(0, bk - barBlocks), max(1, bk - halfBar), bms))
            let lateBarDb = db(mean(max(0, bk - halfBar), bk, bms))
            let dropDb = max(0.0, preDb - postDb)
            let settleDb = max(0.0, earlyBarDb - lateBarDb)
            let pConf = (ph["confidence"] as? Double) ?? 0.5
            if dropDb >= 5.5 {
                endingCands.append((max(0, pEnd - 0.15), min(seconds, pEnd + 0.35), "decay", min(1.0, 0.55 + dropDb / 24.0), dropDb, true))
            } else if settleDb >= 2.5 || pConf >= 0.55 {
                let cf = min(1.0, max(0.45, 0.45 + settleDb / 14.0 + (pConf - 0.5) * 0.4))
                endingCands.append((max(0, pEnd - 0.1), min(seconds, pEnd + 0.2), "cadence", cf, max(dropDb, settleDb), true))
            }
        }
        // Final song tail / resolution exit.
        let medMusicDb = median(musicBlocks.map { lev[$0] }) ?? -20.0
        var tailIdx = NB - 1
        while tailIdx > 0 && lev[tailIdx] < medMusicDb - 14.0 { tailIdx -= 1 }
        let tailEndT = min(seconds, Double(min(NB, tailIdx + 4)) * blockS)
        let tailStartT = max(0.0, min(tailEndT - 0.2, snap(max(0.0, tailEndT - min(barS, 2.0)))))
        if tailEndT > 1.0 {
            let tailDrop = max(0.0, medMusicDb - (NB > 0 ? lev[NB - 1] : -60.0))
            endingCands.append((tailStartT, max(tailStartT + 0.2, tailEndT), "resolution", 0.92, tailDrop, true))
        }
        endingCands.sort { $0.conf > $1.conf }
        var keptEndings = [(t: Double, tEnd: Double, kind: String, conf: Double, dropDb: Double, phraseEnd: Bool)]()
        for c in endingCands where keptEndings.allSatisfy({ abs($0.t - c.t) >= 1.5 }) {
            keptEndings.append(c)
        }
        keptEndings.sort { $0.t < $1.t }
        out["endings"] = keptEndings.map { e -> [String: Any] in
            [
                "t": round3(e.t),
                "t_end": round3(max(e.t + 0.1, e.tEnd)),
                "kind": e.kind,
                "confidence": round3(e.conf),
                "drop_db": round1(e.dropDb),
                "phrase_end": e.phraseEnd,
            ]
        }

        // 3) Ranked clean entry points (intro, drop, lift, phrase_start, pickup, downbeat).
        var entryCands = [(t: Double, kind: String, score: Double, conf: Double)]()
        let firstAudibleBlock = musicBlocks.first ?? 0
        let firstAudibleT = Double(firstAudibleBlock) * blockS
        let introT = barGrid.first(where: { $0 >= max(0.0, firstAudibleT - beatPeriod) }) ?? beats.first ?? 0.0
        entryCands.append((introT, "intro", 0.95, 0.92))

        for m in marks {
            guard let mk = m["kind"] as? String, (mk == "drop" || mk == "lift"),
                  let mt = m["t"] as? Double else { continue }
            let st = (m["strength"] as? Double) ?? 0.7
            let cf = (m["confidence"] as? Double) ?? 0.75
            let onDown = barGrid.contains { abs($0 - mt) <= 0.2 }
            let sc = (mk == "drop" ? 0.86 : 0.76) + 0.10 * st + (onDown ? 0.04 : 0.0)
            entryCands.append((mt, mk, min(1.0, sc), cf))
            if mt > beatPeriod * 1.2 {
                let pT = mt - beatPeriod
                let pb = max(0, min(NB - 1, Int((pT / blockS).rounded())))
                if lev[pb] > M_SILENT_DB {
                    entryCands.append((pT, "pickup", min(0.82, sc - 0.14), cf * 0.85))
                }
            }
        }
        for (idx, pb) in phraseBounds.enumerated() where idx > 0 {
            let bk = max(0, min(NB - 1, Int((pb.t / blockS).rounded())))
            let preQuiet = bk >= 4 && db(mean(max(0, bk - 4), bk, bms)) < medMusicDb - 4.0
            let sc = min(0.94, 0.62 + 0.25 * pb.conf + (preQuiet ? 0.08 : 0.0))
            entryCands.append((pb.t, "phrase_start", sc, pb.conf))
        }
        if entryCands.count < 4 {
            for (idx, dbT) in barGrid.enumerated() where idx % 4 == 0 && dbT > 0.5 {
                entryCands.append((dbT, "downbeat", 0.55, 0.65))
            }
        }
        entryCands.sort { $0.score > $1.score || ($0.score == $1.score && $0.t < $1.t) }
        var keptEntries = [(t: Double, kind: String, score: Double, conf: Double)]()
        for c in entryCands where keptEntries.allSatisfy({ abs($0.t - c.t) >= 0.45 }) {
            keptEntries.append(c)
            if keptEntries.count >= 16 { break }
        }
        let phraseStartsSorted = phraseBounds.map { $0.t }.sorted()
        out["entries"] = keptEntries.enumerated().map { (rankIdx, e) -> [String: Any] in
            let nextPhraseT = phraseStartsSorted.first(where: { $0 > e.t + 0.2 }) ?? seconds
            let barsToNext = max(0, Int(((nextPhraseT - e.t) / max(0.5, barS)).rounded()))
            return [
                "t": round3(e.t),
                "t_end": round3(min(seconds, e.t + max(0.25, beatPeriod))),
                "kind": e.kind,
                "rank": rankIdx + 1,
                "score": round3(e.score),
                "confidence": round3(e.conf),
                "bars_to_next_phrase": barsToNext,
            ]
        }
    }
    finish()
}

// ---------- persistent --batch JSONL daemon ----------

func dispatchBatch(_ cmd: String, _ args: [String]) async throws {
    let full = ["cut0-extract", cmd] + args
    switch cmd {
    case "ping":
        emit(["done": true, "pong": true])
    case "version":
        emit(["done": true, "tool": "cut0-extract", "version": TOOL_VERSION,
              "os": ProcessInfo.processInfo.operatingSystemVersionString,
              "speech_available": SpeechTranscriber.isAvailable])
    case "sound":
        guard let file = args.last, !args.isEmpty else { try failThrow("usage: cut0-extract sound <file>") }
        try sound(file)
    case "speakers":
        try speakersCommand(full)
    case "vision":
        try await vision(full)
    case "faces":
        try await facesCommand(full)
    case "mouths":
        try await mouthsCommand(full)
    case "follow":
        try await followCommand(full)
    case "meta":
        guard let file = args.last, !args.isEmpty else { try failThrow("usage: cut0-extract meta <file>") }
        try meta(file)
    case "prints":
        try await printsCommand(full)
    case "words":
        try wordsCommand(full)
    case "music":
        guard let file = args.last, !args.isEmpty else { try failThrow("usage: cut0-extract music <file>") }
        try musicCommand(file)
    default:
        try failThrow("unsupported batch command \(cmd)")
    }
}

func batchCommand() async {
    batchCtx.active = true
    batchCtx.reqId = nil
    emit(["ready": true, "tool": "cut0-extract", "version": TOOL_VERSION,
          "os": ProcessInfo.processInfo.operatingSystemVersionString,
          "speech_available": SpeechTranscriber.isAvailable])
    while let line = readLine(strippingNewline: true) {
        let trimmed = line.trimmingCharacters(in: .whitespacesAndNewlines)
        if trimmed.isEmpty { continue }
        guard let data = trimmed.data(using: .utf8),
              let req = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let cmd = req["cmd"] as? String else {
            emit(["error": "invalid batch request JSON", "code": 2])
            continue
        }
        let reqId = req["id"] as? Int
        let reqArgs = (req["args"] as? [Any])?.map { String(describing: $0) } ?? []
        batchCtx.reqId = reqId
        if cmd == "quit" || cmd == "exit" {
            emit(["done": true])
            break
        }
        do {
            try await dispatchBatch(cmd, reqArgs)
        } catch let e as CommandFailure {
            emit(["error": e.message, "code": Int(e.code)])
        } catch {
            emit(["error": error.localizedDescription, "code": 2])
        }
        batchCtx.reqId = nil
    }
}

// ---------- main ----------

// Top-level code: build with `swiftc -O cut0-extract.swift` (no @main, no -parse-as-library).
let mainArgs = CommandLine.arguments
guard mainArgs.count >= 2 else { fail("usage: cut0-extract version | --batch | sound <file> | speech [--locale x] | vision [...] <file> | prints [...] <file> | lookup | music <file>") }
do {
    switch mainArgs[1] {
    case "--batch", "batch":
        await batchCommand()
    case "version":
        emit(["tool": "cut0-extract", "version": TOOL_VERSION,
              "os": ProcessInfo.processInfo.operatingSystemVersionString,
              "speech_available": SpeechTranscriber.isAvailable])
    case "sound":
        guard mainArgs.count >= 3 else { try failThrow("usage: cut0-extract sound <file>") }
        try sound(mainArgs[2])
    case "speech":
        await speech(mainArgs)
    case "speakers":
        try speakersCommand(mainArgs)
    case "vision":
        try await vision(mainArgs)
    case "faces":
        try await facesCommand(mainArgs)
    case "mouths":
        try await mouthsCommand(mainArgs)
    case "follow":
        try await followCommand(mainArgs)
    case "meta":
        guard mainArgs.count >= 3 else { try failThrow("usage: cut0-extract meta <file>") }
        try meta(mainArgs[2])
    case "prints":
        try await printsCommand(mainArgs)
    case "words":
        try wordsCommand(mainArgs)
    case "lookup":
        await lookupCommand()
    case "music":
        guard mainArgs.count >= 3 else { try failThrow("usage: cut0-extract music <file>") }
        try musicCommand(mainArgs[2])
    case "fdpath":
        for a in mainArgs.dropFirst(2) {
            guard let fd = Int32(a) else { fail("usage: cut0-extract fdpath <fd>...") }
            var buf = [CChar](repeating: 0, count: Int(MAXPATHLEN))
            if fcntl(fd, F_GETPATH, &buf) == -1 {
                emit(["fd": Int(fd), "error": String(cString: strerror(errno))])
            } else {
                emit(["fd": Int(fd), "path": String(cString: buf)])
            }
        }
        emit(["done": true])
    default:
        try failThrow("unknown command \(mainArgs[1])")
    }
} catch let e as CommandFailure {
    fail(e.message, code: e.code)
} catch {
    fail(error.localizedDescription)
}
