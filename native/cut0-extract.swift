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

let TOOL_VERSION = "4"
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

func framePrint(_ img: CGImage) -> [Float]? {
    guard let small = max(img.width, img.height) == PRINT_CANON ? img : resized(img, long: PRINT_CANON) else { return nil }
    let req = VNGenerateImageFeaturePrintRequest()
    req.revision = PRINT_REVISION
    req.imageCropAndScaleOption = .scaleFill
    guard (try? VNImageRequestHandler(cgImage: small, options: [:]).perform([req])) != nil, let o = req.results?.first else { return nil }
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

func printsCommand(_ args: [String]) async {
    guard let path = args.last, args.count >= 3, let out = option(args, "--out") else {
        fail("usage: cut0-extract prints [--every s] [--tolerance s] [--size px] [--bands] [--skip a:b,...] --out <file> <movie or still>")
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
    func add(_ t: Double, _ img: CGImage) {
        frames += 1
        if let p = framePrint(img) { entries.append((Float(t), 0, p)) } else { failed += 1 }
        if bands && isPortrait(img), let b = variantOf(img, 1), let p = framePrint(b) { entries.append((Float(t), 1, p)) }
    }
    var seconds = 0.0
    if stillTypes.contains(URL(fileURLWithPath: path).pathExtension.lowercased()) {
        guard let img = stillImage(path, size: 1024) else { fail("not a picture this Mac can read") }
        add(0, img)
    } else {
        let asset = AVURLAsset(url: URL(fileURLWithPath: path), options: [AVURLAssetPreferPreciseDurationAndTimingKey: true])
        guard let duration = try? await asset.load(.duration), duration.seconds.isFinite, duration.seconds > 0 else {
            fail("not a movie this Mac can read")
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
        for await r in gen.images(for: times.map { CMTime(seconds: $0, preferredTimescale: 60000) }) {
            n += 1
            switch r {
            case .success(requestedTime: _, image: let img, actualTime: let at):
                let t = at.seconds
                let key = Int((t * 1000).rounded())
                if t.isFinite && !within(t, skip) && !seen.contains(key) { seen.insert(key); add(t, img) }
            case .failure(requestedTime: _, error: _):
                failed += 1
            }
            if n % 10 == 0 { emit(["progress": round3(Double(n) / Double(max(1, times.count)))]) }
        }
        if frames == 0 && !times.isEmpty { fail("no frame of this movie could be decoded") }
    }
    do { try writePrints(out, entries: entries) } catch { fail("cannot write the prints: \(error.localizedDescription)") }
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
    try? VNImageRequestHandler(cgImage: img, options: [:]).perform([req])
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

// ---------- main ----------

// Top-level code: build with `swiftc -O cut0-extract.swift` (no @main, no -parse-as-library).
let mainArgs = CommandLine.arguments
guard mainArgs.count >= 2 else { fail("usage: cut0-extract version | sound <file> | speech [--locale x] | vision [...] <file> | prints [...] <file> | lookup") }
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
case "prints":
    await printsCommand(mainArgs)
case "lookup":
    await lookupCommand()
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
