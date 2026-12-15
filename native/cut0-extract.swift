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
//        cut0-extract meta <still>
//            What a picture says about itself (ImageIO): the camera's make and model, the software
//            and lens, when it was taken, and where (latitude, longitude, altitude) when it holds a
//            location. One line {"done": true, ...} with the fields found. Movies and sound are
//            read with ffprobe instead.
//        cut0-extract fdpath <fd>...
//            The path the kernel has now for each open file descriptor given, inherited from the
//            caller (fcntl F_GETPATH): which file was opened, however the path to it was resolved.
//
// Every run ends with one line {"done": true, ...}. Progress lines are {"progress": 0 to 1}.

import AVFoundation
import CoreGraphics
import CoreMedia
import Foundation
import ImageIO
import SoundAnalysis
import Speech
import UniformTypeIdentifiers
import Vision
import simd

let TOOL_VERSION = "3"
let SOUND_FLOOR = 0.3       // a sound class is reported from this confidence up
let LABEL_FLOOR: Float = 0.3

func emit(_ obj: [String: Any]) {
    guard JSONSerialization.isValidJSONObject(obj),
          let d = try? JSONSerialization.data(withJSONObject: obj, options: [.sortedKeys]) else { return }
    FileHandle.standardOutput.write(d)
    FileHandle.standardOutput.write(Data([0x0A]))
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

func sound(_ path: String) {
    let url = URL(fileURLWithPath: path)
    guard let file = try? AVAudioFile(forReading: url) else { fail("not a sound file this Mac can read") }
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
        if let f = heard.failure { fail("sound analysis failed: \(f)") }
        for w in heard.windows { emit(w) }
        emit(["done": true, "seconds": round3(seconds), "windows": heard.windows.count,
              "wall_s": round3(Date().timeIntervalSince(t0)), "classifier": "SNClassifierIdentifier.version1"])
    } catch {
        fail("sound analysis failed: \(error.localizedDescription)")
    }
}

// ---------- speech ----------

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
            emit(["file": i, "offset": round3(offset), "segments": segments])
        } catch {
            emit(["file": i, "offset": round3(offset), "error": error.localizedDescription])
        }
        emit(["progress": round3(Double(i + 1) / Double(max(1, lines.count)))])
    }
    emit(["done": true, "files": lines.count, "audio_s": round3(audio), "wall_s": round3(Date().timeIntervalSince(t0)),
          "engine": "SpeechTranscriber", "locale": locale.identifier(.bcp47)])
}

// ---------- vision ----------

/// How the picture moved between two frames: the shift of its centre as a share of the frame's
/// width and height, and how much it grew. Nil when the two cannot be matched. Vision's
/// homographic registration reads low past a shift of about 2 percent of the frame, so pairs are
/// taken a short time apart.
func shift(from a: CGImage, to b: CGImage) -> (x: Double, y: Double, grow: Double)? {
    let req = VNHomographicImageRegistrationRequest(targetedCGImage: b, options: [:])
    try? VNImageRequestHandler(cgImage: a, options: [:]).perform([req])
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

/// Labels, aesthetics, people and faces (counts only) and a feature print for one frame.
func look(_ img: CGImage) -> ([String: Any], VNFeaturePrintObservation?) {
    var out: [String: Any] = [:]
    let classify = VNClassifyImageRequest()
    let print = VNGenerateImageFeaturePrintRequest()
    let faces = VNDetectFaceRectanglesRequest()
    let people = VNDetectHumanRectanglesRequest()
    let aesthetics = VNCalculateImageAestheticsScoresRequest()
    do {
        try VNImageRequestHandler(cgImage: img, options: [:]).perform([classify, print, faces, people, aesthetics])
    } catch {
        out["error"] = error.localizedDescription
        return (out, nil)
    }
    let labels = (classify.results ?? []).filter { $0.confidence >= LABEL_FLOOR }.prefix(5)
    out["labels"] = labels.map { [$0.identifier, round3(Double($0.confidence))] as [Any] }
    out["faces"] = faces.results?.count ?? 0
    out["people"] = people.results?.count ?? 0
    if let a = aesthetics.results?.first {
        out["aesthetics"] = round3(Double(a.overallScore))
        out["utility"] = a.isUtility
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

let stillTypes: Set<String> = ["jpg", "jpeg", "heic", "heif", "png", "tif", "tiff", "dng", "webp"]

func vision(_ args: [String]) async {
    guard let path = args.last, args.count >= 3 else { fail("usage: cut0-extract vision [--every s] [--size px] [--pair s] <file>") }
    let every = max(0.1, Double(option(args, "--every") ?? "1") ?? 1)
    let size = max(64, Int(option(args, "--size") ?? "512") ?? 512)
    let pair = max(0.0, Double(option(args, "--pair") ?? "0.1") ?? 0.1)
    let tolerance = min(every / 2, max(0.0, Double(option(args, "--tolerance") ?? "0") ?? 0))
    let t0 = Date()
    if stillTypes.contains(URL(fileURLWithPath: path).pathExtension.lowercased()) {
        guard let img = stillImage(path, size: size) else { fail("not a picture this Mac can read") }
        var (f, _) = look(img)
        f["t"] = 0
        emit(f)
        emit(["done": true, "frames": 1, "wall_s": round3(Date().timeIntervalSince(t0))])
        return
    }
    let asset = AVURLAsset(url: URL(fileURLWithPath: path), options: [AVURLAssetPreferPreciseDurationAndTimingKey: true])
    guard let duration = try? await asset.load(.duration), duration.seconds.isFinite, duration.seconds > 0 else {
        fail("not a movie this Mac can read")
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
    for (i, at) in times.enumerated() {
        guard let (img, actual) = try? await gen.image(at: CMTime(seconds: at, preferredTimescale: 600)) else { continue }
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
    let wall = Date().timeIntervalSince(t0)
    emit(["done": true, "frames": frames, "seconds": round3(seconds), "wall_s": round3(wall),
          "ms_per_frame": round3(frames > 0 ? wall * 1000 / Double(frames) : 0)])
}

// ---------- what a file says about itself ----------

// EXIF "2026:12:03 14:22:05" and "+13:00" to "2026-12-03T14:22:05+13:00".
func exifTime(_ s: String, _ offset: String?) -> String? {
    let p = s.split(separator: " ")
    guard p.count == 2 else { return nil }
    return p[0].replacingOccurrences(of: ":", with: "-") + "T" + p[1] + (offset ?? "")
}

func meta(_ path: String) {
    let url = URL(fileURLWithPath: path)
    var out: [String: Any] = [:]
    guard stillTypes.contains(url.pathExtension.lowercased()) else { fail("meta reads stills; movies and sound are read with ffprobe") }
    guard let src = CGImageSourceCreateWithURL(url as CFURL, nil),
          let props = CGImageSourceCopyPropertiesAtIndex(src, 0, nil) as? [String: Any] else { fail("not a picture this Mac can read") }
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

// ---------- main ----------

// Top-level code: build with `swiftc -O cut0-extract.swift` (no @main, no -parse-as-library).
let mainArgs = CommandLine.arguments
guard mainArgs.count >= 2 else { fail("usage: cut0-extract version | sound <file> | speech [--locale x] | vision [...] <file>") }
switch mainArgs[1] {
case "version":
    emit(["tool": "cut0-extract", "version": TOOL_VERSION,
          "os": ProcessInfo.processInfo.operatingSystemVersionString,
          "speech_available": SpeechTranscriber.isAvailable])
case "sound":
    guard mainArgs.count >= 3 else { fail("usage: cut0-extract sound <file>") }
    sound(mainArgs[2])
case "speech":
    await speech(mainArgs)
case "vision":
    await vision(mainArgs)
case "meta":
    guard mainArgs.count >= 3 else { fail("usage: cut0-extract meta <file>") }
    meta(mainArgs[2])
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
    fail("unknown command \(mainArgs[1])")
}
