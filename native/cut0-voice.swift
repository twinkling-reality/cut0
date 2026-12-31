// What this Mac can say of voices beyond the words themselves, beside native/cut0-extract.swift and built as it is, by the
// first clip that needs it (src/extract.mjs). It never asks for a model, and nothing leaves this Mac.
//
//   cut0-voice times [--locale en-US]
//            stdin: one "<audio file> <tab> <offset seconds>" per line. The recogniser of dictation on each: it hears a
//            little less well than SpeechTranscriber which words are said, and far better when (word-times.mjs puts the two
//            together). {"file", "words": [[in_s, out_s, text, how sure]]}, then a summary, whose locale is null where no
//            model for it is installed.
//   cut0-voice guesses [--locale en-US]
//            stdin: as times. SpeechTranscriber on each, with what else it thinks may have been said: for every few words
//            {"file", "heard": [[in_s, out_s, text, [others]]]}, the space before a word kept, then a summary as of times.
//   cut0-voice isolate [--much 100] [--kind full|quick] [--bits 24|16]
//            stdin: one "<audio file> <tab> <file to write>" per line. The voice without what is around it (AUSoundIsolation),
//            as long as what came in and not later. much: how much of what is around goes, in percent.
//   cut0-voice sounds
//            stdin: one audio file per line. How sure SoundAnalysis is, in each second and every half a second as cut0-extract
//            sound has them, of talking, and of what else a person is heard to do (laughing, breathing, coughing, crying).
//            {"file", "windows": [{"t", "d", "speech": 0..1, "top": [[label, 0..1]]}]}.
//   cut0-voice song [--rate 48000]
//            stdin: the sound itself, one channel of 32 bit floats, for as long as it comes. Only numbers come out, once it is over, and
//            nothing of the sound is written anywhere: {"step", "seconds", "mix": [dB], "voice": [dB] or null where this Mac cannot
//            take a voice out, "windows": [[at second, singing 0..1, talking 0..1]]}, dB being RMS over each step.
import AVFoundation
import AudioToolbox
import Foundation
import SoundAnalysis
import Speech

let VERSION = "2"
// What a person is heard to do that is no word, by the names SoundAnalysis has for it, and how sure it has to be to be told.
let BY_A_PERSON = ["speech", "whispering", "laughter", "giggling", "belly_laugh", "chuckle_chortle", "baby_laughter", "breathing", "sigh", "gasp", "cough", "sneeze", "crying_sobbing", "baby_crying", "screaming", "shout", "children_shouting", "singing", "humming"]
let SOUND_FLOOR = 0.3

struct Failure: Error { let message: String; let code: Int32 }
func fail(_ message: String, code: Int32 = 2) -> Failure { Failure(message: message, code: code) }
func emit(_ obj: [String: Any]) {
    if let d = try? JSONSerialization.data(withJSONObject: obj, options: [.sortedKeys]), let s = String(data: d, encoding: .utf8) { print(s); fflush(stdout) }
}
func round3(_ x: Double) -> Double { x.isFinite ? (x * 1000).rounded() / 1000 : 0 }
func option(_ args: [String], _ name: String) -> String? {
    guard let i = args.firstIndex(of: name), i + 1 < args.count else { return nil }
    return args[i + 1]
}
func given() -> [[String]] {
    var out: [[String]] = []
    while let l = readLine() { if !l.isEmpty { out.append(l.components(separatedBy: "\t")) } }
    return out
}

// ---------- when each word is said ----------

func times(_ args: [String]) async throws {
    let asked = option(args, "--locale") ?? "en-US"
    let installed = await DictationTranscriber.installedLocales
    let tongue = asked.split(separator: "-").first.map(String.init) ?? asked
    let locale = installed.first { $0.identifier(.bcp47) == asked } ?? installed.first { $0.identifier(.bcp47).split(separator: "-").first.map(String.init) == tongue }
    let files = given()
    guard let locale else { emit(["done": true, "files": files.count, "locale": NSNull(), "installed": installed.map { $0.identifier(.bcp47) }]); return }
    for (i, f) in files.enumerated() {
        let offset = f.count > 1 ? Double(f[1]) ?? 0 : 0
        do {
            let file = try AVAudioFile(forReading: URL(fileURLWithPath: f[0]))
            let heard = DictationTranscriber(locale: locale, contentHints: [], transcriptionOptions: [], reportingOptions: [], attributeOptions: [.audioTimeRange, .transcriptionConfidence])
            let analyzer = SpeechAnalyzer(modules: [heard])
            let collect = Task { () -> [[Any]] in
                var words: [[Any]] = []
                for try await r in heard.results {
                    for run in r.text.runs {
                        guard let range = run.audioTimeRange else { continue }
                        let text = String(r.text[run.range].characters).trimmingCharacters(in: .whitespacesAndNewlines)
                        if !text.isEmpty { words.append([round3(offset + range.start.seconds), round3(offset + range.end.seconds), text, round3(run.transcriptionConfidence ?? 0)]) }
                    }
                }
                return words
            }
            if let last = try await analyzer.analyzeSequence(from: file) { try await analyzer.finalizeAndFinish(through: last) } else { await analyzer.cancelAndFinishNow() }
            emit(["file": i, "words": try await collect.value])
        } catch {
            emit(["file": i, "error": error.localizedDescription])
        }
        emit(["progress": round3(Double(i + 1) / Double(max(1, files.count)))])
    }
    emit(["done": true, "files": files.count, "engine": "DictationTranscriber", "locale": locale.identifier(.bcp47)])
}

// ---------- what else may have been said ----------

func guesses(_ args: [String]) async throws {
    let asked = option(args, "--locale") ?? "en-US"
    let installed = SpeechTranscriber.isAvailable ? await SpeechTranscriber.installedLocales : []
    let tongue = asked.split(separator: "-").first.map(String.init) ?? asked
    let locale = installed.first { $0.identifier(.bcp47) == asked } ?? installed.first { $0.identifier(.bcp47).split(separator: "-").first.map(String.init) == tongue }
    let files = given()
    guard let locale else { emit(["done": true, "files": files.count, "locale": NSNull(), "installed": installed.map { $0.identifier(.bcp47) }]); return }
    for (i, f) in files.enumerated() {
        let offset = f.count > 1 ? Double(f[1]) ?? 0 : 0
        do {
            let file = try AVAudioFile(forReading: URL(fileURLWithPath: f[0]))
            let heard = SpeechTranscriber(locale: locale, transcriptionOptions: [], reportingOptions: [.alternativeTranscriptions], attributeOptions: [.audioTimeRange])
            let analyzer = SpeechAnalyzer(modules: [heard])
            let collect = Task { () -> [[Any]] in
                var out: [[Any]] = []
                for try await r in heard.results {
                    let text = String(r.text.characters)
                    if text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { continue }
                    let said = r.text.runs.compactMap { run in String(r.text[run.range].characters).trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? nil : run.audioTimeRange }
                    let from = said.first?.start.seconds ?? r.range.start.seconds, to = said.last?.end.seconds ?? r.range.end.seconds
                    let others = r.alternatives.map { String($0.characters) }.filter { $0 != text }
                    out.append([round3(offset + from), round3(offset + to), text, others])
                }
                return out
            }
            if let last = try await analyzer.analyzeSequence(from: file) { try await analyzer.finalizeAndFinish(through: last) } else { await analyzer.cancelAndFinishNow() }
            emit(["file": i, "heard": try await collect.value])
        } catch {
            emit(["file": i, "error": error.localizedDescription])
        }
        emit(["progress": round3(Double(i + 1) / Double(max(1, files.count)))])
    }
    emit(["done": true, "files": files.count, "engine": "SpeechTranscriber", "locale": locale.identifier(.bcp47)])
}

// ---------- the voice alone ----------

func isolate(_ from: String, _ to: String, much: Float, quick: Bool, bits: Int) throws {
    guard let file = try? AVAudioFile(forReading: URL(fileURLWithPath: from)) else { throw fail("not a sound file this Mac can read") }
    let format = file.processingFormat
    let engine = AVAudioEngine(), player = AVAudioPlayerNode()
    let unit = AVAudioUnitEffect(audioComponentDescription: AudioComponentDescription(
        componentType: kAudioUnitType_Effect, componentSubType: kAudioUnitSubType_AUSoundIsolation,
        componentManufacturer: kAudioUnitManufacturer_Apple, componentFlags: 0, componentFlagsMask: 0))
    engine.attach(player)
    engine.attach(unit)
    engine.connect(player, to: unit, format: format)
    engine.connect(unit, to: engine.mainMixerNode, format: format)
    try engine.enableManualRenderingMode(.offline, format: format, maximumFrameCount: 4096)
    let kind = Float(quick ? kAUSoundIsolationSoundType_Voice : kAUSoundIsolationSoundType_HighQualityVoice)
    guard AudioUnitSetParameter(unit.audioUnit, AudioUnitParameterID(kAUSoundIsolationParam_SoundToIsolate), kAudioUnitScope_Global, 0, kind, 0) == noErr,
          AudioUnitSetParameter(unit.audioUnit, AudioUnitParameterID(kAUSoundIsolationParam_WetDryMixPercent), kAudioUnitScope_Global, 0, much, 0) == noErr
    else { throw fail("this Mac cannot take a voice out of what is around it") }
    try engine.start()
    defer { engine.stop() }
    player.scheduleFile(file, at: nil)
    player.play()
    // It answers late, by as much as it says: that much is left off the front, so that the voice stays where it was.
    var late: Float64 = 0
    var size = UInt32(MemoryLayout<Float64>.size)
    AudioUnitGetProperty(unit.audioUnit, kAudioUnitProperty_Latency, kAudioUnitScope_Global, 0, &late, &size)
    var skip = AVAudioFramePosition((late * format.sampleRate).rounded())
    let out = try AVAudioFile(forWriting: URL(fileURLWithPath: to), settings: [
        AVFormatIDKey: kAudioFormatLinearPCM, AVSampleRateKey: format.sampleRate, AVNumberOfChannelsKey: format.channelCount,
        AVLinearPCMBitDepthKey: bits, AVLinearPCMIsFloatKey: false, AVLinearPCMIsBigEndianKey: false,
    ], commonFormat: .pcmFormatFloat32, interleaved: false)
    guard let buffer = AVAudioPCMBuffer(pcmFormat: engine.manualRenderingFormat, frameCapacity: 4096) else { throw fail("no memory for the sound") }
    var written: AVAudioFramePosition = 0
    while written < file.length {
        guard try engine.renderOffline(4096, to: buffer) == .success else { throw fail("the sound could not be made") }
        let n = AVAudioFramePosition(buffer.frameLength)
        let first = min(n, skip)
        skip -= first
        let keep = min(n - first, file.length - written)
        if keep <= 0 { continue }
        if first > 0, let channels = buffer.floatChannelData {
            for c in 0..<Int(format.channelCount) { memmove(channels[c], channels[c] + Int(first), Int(keep) * MemoryLayout<Float>.size) }
        }
        buffer.frameLength = AVAudioFrameCount(keep)
        try out.write(from: buffer)
        written += keep
    }
}
func isolateAll(_ args: [String]) throws {
    let much = Float(option(args, "--much") ?? "100") ?? 100
    guard much >= 0, much <= 100 else { throw fail("--much goes from 0 to 100") }
    let quick = option(args, "--kind") == "quick"
    let bits = option(args, "--bits") == "16" ? 16 : 24
    let files = given()
    for (i, f) in files.enumerated() {
        guard f.count > 1 else { emit(["file": i, "error": "where to is not said"]); continue }
        do { try isolate(f[0], f[1], much: much, quick: quick, bits: bits); emit(["file": i, "to": f[1]]) } catch let e as Failure { emit(["file": i, "error": e.message]) } catch { emit(["file": i, "error": error.localizedDescription]) }
        emit(["progress": round3(Double(i + 1) / Double(max(1, files.count)))])
    }
    emit(["done": true, "files": files.count, "much": Double(much)])
}

// ---------- the sounds a person makes that are no words ----------

final class Windows: NSObject, SNResultsObserving {
    var list: [[String: Any]] = []
    var failure: String? = nil
    func request(_ request: SNRequest, didProduce result: SNResult) {
        guard let r = result as? SNClassificationResult else { return }
        func sure(_ name: String) -> Double { r.classification(forIdentifier: name)?.confidence ?? 0 }
        let top = BY_A_PERSON.map { ($0, sure($0)) }.filter { $0.1 >= SOUND_FLOOR }.sorted { $0.1 > $1.1 }
        list.append(["t": round3(r.timeRange.start.seconds), "d": round3(r.timeRange.duration.seconds), "speech": round3(sure("speech")),
                     "top": top.map { [$0.0, round3($0.1)] as [Any] }])
    }
    func request(_ request: SNRequest, didFailWithError error: Error) { failure = error.localizedDescription }
}
func sounds() throws {
    let files = given()
    for (i, f) in files.enumerated() {
        do {
            let analyzer = try SNAudioFileAnalyzer(url: URL(fileURLWithPath: f[0]))
            let request = try SNClassifySoundRequest(classifierIdentifier: .version1)
            request.windowDuration = CMTime(seconds: 1.0, preferredTimescale: 1000)
            request.overlapFactor = 0.5
            let heard = Windows()
            try analyzer.add(request, withObserver: heard)
            analyzer.analyze()
            if let why = heard.failure { emit(["file": i, "error": why]) } else { emit(["file": i, "windows": heard.list]) }
        } catch { emit(["file": i, "error": error.localizedDescription]) }
        emit(["progress": round3(Double(i + 1) / Double(max(1, files.count)))])
    }
    emit(["done": true, "files": files.count])
}

// ---------- a song ----------

let SONG_STEP = 0.05
let SINGING = ["singing", "choir_singing", "rapping", "humming", "yodeling"]
final class Sung: NSObject, SNResultsObserving {
    var list: [[Double]] = []
    func request(_ request: SNRequest, didProduce result: SNResult) {
        guard let r = result as? SNClassificationResult else { return }
        let sure = { (names: [String]) in names.map { r.classification(forIdentifier: $0)?.confidence ?? 0 }.max() ?? 0 }
        list.append([round3(r.timeRange.start.seconds), round3(sure(SINGING)), round3(sure(["speech"]))])
    }
    func request(_ request: SNRequest, didFailWithError error: Error) {}
}
// The level of what comes in, step by step.
struct Levels {
    let each: Int; var list: [Double] = []; var sum = 0.0; var n = 0
    init(_ rate: Double) { each = Int((SONG_STEP * rate).rounded()) }
    mutating func take(_ p: UnsafePointer<Float>, _ count: Int) {
        for i in 0..<count { let v = Double(p[i]); sum += v * v; n += 1; if n == each { list.append(db()); sum = 0; n = 0 } }
    }
    func db() -> Double { max(-120, (100 * log10(sum / Double(max(1, n)) + 1e-12)).rounded() / 10) }
}
func song(_ args: [String]) throws {
    guard let rate = Double(option(args, "--rate") ?? "48000"), rate >= 8000, rate <= 192000,
          let format = AVAudioFormat(standardFormatWithSampleRate: rate, channels: 1) else { throw fail("--rate is samples a second") }
    let block = 1024
    let engine = AVAudioEngine(), player = AVAudioPlayerNode()
    // The voice alone: null where this Mac has no such unit, and the rest is told all the same.
    var alone = true; var skip = 0
    let unit = AVAudioUnitEffect(audioComponentDescription: AudioComponentDescription(
        componentType: kAudioUnitType_Effect, componentSubType: kAudioUnitSubType_AUSoundIsolation,
        componentManufacturer: kAudioUnitManufacturer_Apple, componentFlags: 0, componentFlagsMask: 0))
    do {
        engine.attach(player); engine.attach(unit)
        engine.connect(player, to: unit, format: format); engine.connect(unit, to: engine.mainMixerNode, format: format)
        try engine.enableManualRenderingMode(.offline, format: format, maximumFrameCount: AVAudioFrameCount(block))
        guard AudioUnitSetParameter(unit.audioUnit, AudioUnitParameterID(kAUSoundIsolationParam_SoundToIsolate), kAudioUnitScope_Global, 0, Float(kAUSoundIsolationSoundType_HighQualityVoice), 0) == noErr,
              AudioUnitSetParameter(unit.audioUnit, AudioUnitParameterID(kAUSoundIsolationParam_WetDryMixPercent), kAudioUnitScope_Global, 0, 100, 0) == noErr else { throw fail("no voice") }
        try engine.start(); player.play()
        var late: Float64 = 0; var size = UInt32(MemoryLayout<Float64>.size)
        AudioUnitGetProperty(unit.audioUnit, kAudioUnitProperty_Latency, kAudioUnitScope_Global, 0, &late, &size)
        // Late by as much as the unit says, and by one block, since the player begins with the block after the one it is given in.
        skip = Int((late * rate).rounded()) + block
    } catch { alone = false }
    let heard = Sung(); let analyzer = SNAudioStreamAnalyzer(format: format)
    if let request = try? SNClassifySoundRequest(classifierIdentifier: .version1) {
        request.windowDuration = CMTime(seconds: 1.0, preferredTimescale: 1000); request.overlapFactor = 0.5
        try? analyzer.add(request, withObserver: heard)
    }
    guard let out = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(block)) else { throw fail("no memory for the sound") }
    var mix = Levels(rate), voice = Levels(rate); var at: AVAudioFramePosition = 0; var left = skip
    // One block through the unit; what it is late by is left off the front.
    func through(_ b: AVAudioPCMBuffer) {
        guard alone else { return }
        player.scheduleBuffer(b)
        guard (try? engine.renderOffline(b.frameLength, to: out)) == .success, let c = out.floatChannelData else { alone = false; return }
        let n = Int(out.frameLength); let first = min(n, left); left -= first; voice.take(c[0] + first, n - first)
    }
    let input = FileHandle.standardInput; var rest = Data(); let bytes = block * 4
    func buffer(_ d: Data?, _ n: Int) -> AVAudioPCMBuffer? {
        guard let b = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: AVAudioFrameCount(n)), let c = b.floatChannelData else { return nil }
        b.frameLength = AVAudioFrameCount(n)
        if let d { d.withUnsafeBytes { _ = memcpy(c[0], $0.baseAddress!, n * 4) } } else { memset(c[0], 0, n * 4) }
        for i in 0..<n where !c[0][i].isFinite { c[0][i] = 0 }
        return b
    }
    func take(_ d: Data) throws {
        let n = d.count / 4; guard n > 0, let b = buffer(d, n), let c = b.floatChannelData else { return }
        mix.take(c[0], n); analyzer.analyze(b, atAudioFramePosition: at); at += AVAudioFramePosition(n); through(b)
    }
    while true {
        let more = autoreleasepool { input.availableData }
        if more.isEmpty { break }
        rest.append(more)
        while rest.count >= bytes { let d = rest.prefix(bytes); try autoreleasepool { try take(Data(d)) }; rest.removeFirst(bytes) }
    }
    try take(Data(rest.prefix(rest.count / 4 * 4)))
    // What it still holds back comes out with silence behind it.
    var tail = skip; while alone, tail > 0 { if let b = buffer(nil, block) { through(b) }; tail -= block }
    analyzer.completeAnalysis()
    let steps = mix.list.count
    emit(["step": SONG_STEP, "seconds": round3(Double(at) / rate), "mix": mix.list, "voice": alone && voice.list.count >= steps ? Array(voice.list.prefix(steps)) as Any : NSNull(), "windows": heard.list])
}

let mainArgs = CommandLine.arguments
do {
    switch mainArgs.count > 1 ? mainArgs[1] : "" {
    case "version":
        let v = ProcessInfo.processInfo.operatingSystemVersion
        emit(["version": VERSION, "os": "macOS \(v.majorVersion).\(v.minorVersion).\(v.patchVersion)"])
    case "times": try await times(mainArgs)
    case "guesses": try await guesses(mainArgs)
    case "isolate": try isolateAll(mainArgs)
    case "sounds": try sounds()
    case "song": try song(mainArgs)
    default: throw fail("usage: cut0-voice version|times|guesses|isolate|sounds|song")
    }
} catch let e as Failure {
    FileHandle.standardError.write(Data("\(e.message)\n".utf8))
    exit(e.code)
} catch {
    FileHandle.standardError.write(Data("\(error.localizedDescription)\n".utf8))
    exit(2)
}
