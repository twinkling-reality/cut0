// cut0-listen: hears the sound one app plays on this Mac, through Core Audio process taps
// (macOS 14.2 and later), so an agent can measure a clip while it plays without downloading it.
// The tapped app is muted while it is tapped (CATapMutedWhenTapped): the owner hears nothing.
// Only the named app's own output is tapped: never a microphone, never another app, and no
// global tap. Nothing is written to disk.
//
// usage: cut0-listen version
//            {"version", "os", "process_taps"}: whether this Mac has process taps.
//        cut0-listen app <bundle id>
//            {"bundle", "name", "installed", "running", "processes", "playing", "isolation"}: whether
//            the app is installed and runs, how many of its processes (the app and its helpers) have
//            sound output open, whether any of them plays now, and how helpers are tied to the app:
//            "responsible" (by the process macOS holds responsible for each, so a shared helper
//            such as WebKit's GPU process counts only for the app it works for) or "tree" (only
//            helpers that run under the app, where this Mac does not say who is responsible).
//        cut0-listen browser
//            {"bundle", "name"}: the app this Mac opens web pages in (the owner's default browser).
//        cut0-listen family --pid <pid>
//            {"pid", "pids"}: that process and every process macOS holds it responsible for or that
//            runs under it (a player of cut0's own and its WebKit processes), for tests that check
//            what they send.
//        cut0-listen play --max <s> --proxy 127.0.0.1:<port> [--test-host 127.0.0.1:<port>] -- <page>
//            A small window of cut0's own that plays a public http(s) page, so cut0 can tap it by
//            pid: a web view with a fresh data store that keeps nothing (no cookies, no profile), the
//            default user agent, and autoplay allowed for this view. It first loads a page of its
//            own so its sound process registers with Core Audio, prints {"event": "ready"}, and
//            loads the page only when "go" comes on stdin, once the tap is up. The first line on
//            stdin is the listen's proxy secret. Requests for names go through cut0's proxy at
//            --proxy, carrying that secret, and the proxy checks the address it connects to.
//            WebRTC, WebTransport and DNS prefetch are turned off in WebKit itself. It also
//            refuses any navigation, redirect or frame to an address or name that is not public,
//            blocks requests to loopback, local names, private addresses, any host ending in a dot
//            and any address with a user name by their text,
//            and denies pop-ups, dialogs, uploads,
//            downloads, camera and microphone. The window takes no clicks, never takes focus, sits in
//            a corner titled "cut0 is listening", and quits on SIGTERM, at the end of stdin (the
//            daemon gone), or after --max seconds by its own timer. It runs as a process macOS
//            holds responsible for itself, so the WebKit processes playing its sound are tied to it
//            alone; the first line on stderr, {"event": "player", "pid"}, names the pid to capture.
//            Every 500 ms after "go" it writes the page's state to stdout as one JSON line (read
//            only: nothing is pressed or skipped): {"event": "state", "t", "duration", "paused",
//            "ended", "ad", "error", "title", "host"}.
//        cut0-listen capture (--bundle <id> | --pid <pid>) --seconds <n> [--wait <s>] [--silence <s>]
//            Taps the app with that bundle id and its helper processes (a process macOS holds the
//            app responsible for, as Safari is for its WebKit processes, or one whose bundle id starts
//            with the app's and that runs under it, as Chrome's audio process does), or the
//            process with that pid with every process that runs under it or that macOS holds it
//            responsible for (a browser or a player window cut0 started itself, with its audio and
//            WebKit processes), and writes its sound to stdout as raw float32
//            little-endian, 48 kHz, one channel (the mean of the tapped channels), for <n> seconds
//            (1 to 600) of the clock, or until SIGTERM; sound the app did not send is written as
//            silence, so times stay true. Helpers that start later are added as they appear.
//            With --hold <s>, once the stretch is written the sound output closes but the tap, and so
//            the mute, stays on while the app still makes sound, up to <s> seconds: the done line
//            gives held_s and still_playing. If the reader of stdout goes away (the daemon ended), or
//            SIGHUP or SIGINT comes (the terminal closed, Ctrl-C), the tap stays on until every
//            tapped process is gone, up to 2 s, then the tool exits 2.
//            Waits up to --wait seconds (15) for the app to open sound output. If every sample is
//            zero for --silence seconds (3) while the app plays, it stops: macOS gives silence, not
//            an error, when System Audio Recording is not allowed.
//
// Logs go to stderr, one JSON object a line, each with "event" and a plain "line":
//   start    the processes tapped, the tap's rate and channels, and "mute" as the tap reports it
//   process  a helper process added to the tap
//   measured the stretch is written; with --hold, the tap stays on a while
//   done     seconds and samples written, gaps filled with silence, and how long the tap was held
//   error    what was refused or failed, with "error" (a short code)
// Exit codes: 0 done, 2 refused or failed, 3 silent while playing (permission), 4 no process taps.

import AppKit
import AVFoundation
import CoreAudio
import Darwin
import Foundation
import Network
import WebKit

let TOOL_VERSION = "1"
let OUT_RATE = 48000.0
let MAX_SECONDS = 600.0

// ---------- output ----------

func logLine(_ obj: [String: Any]) {
    guard JSONSerialization.isValidJSONObject(obj),
          var d = try? JSONSerialization.data(withJSONObject: obj, options: [.sortedKeys]) else { return }
    d.append(0x0A)
    d.withUnsafeBytes { p in _ = Darwin.write(2, p.baseAddress, p.count) }
}

func fail(_ error: String, _ line: String, code: Int32 = 2, extra: [String: Any] = [:]) -> Never {
    var o = extra
    o["event"] = "error"
    o["error"] = error
    o["line"] = line
    logLine(o)
    exit(code)
}

func printJson(_ obj: [String: Any]) {
    guard let d = try? JSONSerialization.data(withJSONObject: obj, options: [.sortedKeys]) else { return }
    FileHandle.standardOutput.write(d)
    FileHandle.standardOutput.write(Data([0x0A]))
}

// Flags come before "--"; what follows it (a page address) is never read as a flag.
func option(_ args: [String], _ name: String) -> String? {
    let flags = args.firstIndex(of: "--").map { Array(args[..<$0]) } ?? args
    guard let i = flags.firstIndex(of: name), i + 1 < flags.count else { return nil }
    return flags[i + 1]
}
func flag(_ args: [String], _ name: String) -> Bool {
    (args.firstIndex(of: "--").map { Array(args[..<$0]) } ?? args).contains(name)
}
func operands(_ args: [String]) -> [String] {
    guard let i = args.firstIndex(of: "--") else { return [] }
    return Array(args[(i + 1)...])
}

// ---------- the Mac ----------

func osVersion() -> OperatingSystemVersion { ProcessInfo.processInfo.operatingSystemVersion }
func osString(_ v: OperatingSystemVersion) -> String { "\(v.majorVersion).\(v.minorVersion).\(v.patchVersion)" }
func hasTaps() -> Bool {
    let v = osVersion()
    return (v.majorVersion, v.minorVersion) >= (14, 2)
}

func parentPid(_ pid: pid_t) -> pid_t? {
    var info = kinfo_proc()
    var size = MemoryLayout<kinfo_proc>.stride
    var mib: [Int32] = [CTL_KERN, KERN_PROC, KERN_PROC_PID, pid]
    guard sysctl(&mib, 4, &info, &size, nil, 0) == 0, size > 0 else { return nil }
    let pp = info.kp_eproc.e_ppid
    return pp > 0 ? pp : nil
}
// Whether pid runs under one of the given processes (its parent, or its parent's, and so on).
func runsUnder(_ pid: pid_t, _ roots: Set<pid_t>) -> Bool {
    var p = pid
    for _ in 0..<64 {
        guard let pp = parentPid(p), pp != p else { return false }
        if roots.contains(pp) { return true }
        if pp == 1 { return false }
        p = pp
    }
    return false
}

// The process macOS holds responsible for pid (the app a launchd-started helper works for), from
// libsystem's responsibility_get_pid_responsible_for_pid where this Mac has it.
typealias ResponsibleFn = @convention(c) (pid_t) -> pid_t
let responsibleLookup: ResponsibleFn? = dlsym(UnsafeMutableRawPointer(bitPattern: -2), "responsibility_get_pid_responsible_for_pid")
    .map { unsafeBitCast($0, to: ResponsibleFn.self) }
func responsible(_ pid: pid_t) -> pid_t? {
    guard let f = responsibleLookup else { return nil }
    let r = f(pid)
    return r > 0 ? r : nil
}

// The app that macOS most likely asks System Audio Recording for: the outermost app bundle among
// this tool's parent processes (Terminal, for a cut0 started there).
func responsibleApp() -> String? {
    var p = getpid()
    var found: String? = nil
    for _ in 0..<64 {
        guard let pp = parentPid(p), pp != p, pp > 1 else { break }
        var buf = [CChar](repeating: 0, count: 4 * Int(MAXPATHLEN))
        if proc_pidpath(pp, &buf, UInt32(buf.count)) > 0 {
            let path = String(cString: buf)
            if let r = path.range(of: ".app/") {
                let bundle = String(path[..<r.lowerBound]) + ".app"
                let name = (FileManager.default.displayName(atPath: bundle) as NSString).deletingPathExtension
                found = name
            }
        }
        p = pp
    }
    return found
}

// ---------- Core Audio ----------

func address(_ sel: AudioObjectPropertySelector, _ scope: AudioObjectPropertyScope = kAudioObjectPropertyScopeGlobal) -> AudioObjectPropertyAddress {
    AudioObjectPropertyAddress(mSelector: sel, mScope: scope, mElement: kAudioObjectPropertyElementMain)
}
func readValue<T>(_ obj: AudioObjectID, _ sel: AudioObjectPropertySelector, _ initial: T) -> T? {
    var a = address(sel)
    var v = initial
    var size = UInt32(MemoryLayout<T>.size)
    let st = withUnsafeMutablePointer(to: &v) { AudioObjectGetPropertyData(obj, &a, 0, nil, &size, $0) }
    return st == noErr ? v : nil
}
func readString(_ obj: AudioObjectID, _ sel: AudioObjectPropertySelector) -> String? {
    var a = address(sel)
    var v: Unmanaged<CFString>? = nil
    var size = UInt32(MemoryLayout<Unmanaged<CFString>?>.size)
    let st = withUnsafeMutablePointer(to: &v) { AudioObjectGetPropertyData(obj, &a, 0, nil, &size, $0) }
    guard st == noErr, let s = v else { return nil }
    return s.takeRetainedValue() as String
}
func readList(_ obj: AudioObjectID, _ sel: AudioObjectPropertySelector, _ scope: AudioObjectPropertyScope = kAudioObjectPropertyScopeGlobal) -> [AudioObjectID] {
    var a = address(sel, scope)
    var size: UInt32 = 0
    guard AudioObjectGetPropertyDataSize(obj, &a, 0, nil, &size) == noErr, size > 0 else { return [] }
    var list = [AudioObjectID](repeating: 0, count: Int(size) / MemoryLayout<AudioObjectID>.size)
    guard AudioObjectGetPropertyData(obj, &a, 0, nil, &size, &list) == noErr else { return [] }
    return Array(list.prefix(Int(size) / MemoryLayout<AudioObjectID>.size))
}

struct Proc { let obj: AudioObjectID; let pid: pid_t; let bundle: String }

func audioProcesses() -> [Proc] {
    readList(AudioObjectID(kAudioObjectSystemObject), kAudioHardwarePropertyProcessObjectList).compactMap { obj in
        guard let pid = readValue(obj, kAudioProcessPropertyPID, pid_t(0)), pid > 0 else { return nil }
        return Proc(obj: obj, pid: pid, bundle: readString(obj, kAudioProcessPropertyBundleID) ?? "")
    }
}
func playing(_ obj: AudioObjectID) -> Bool { (readValue(obj, kAudioProcessPropertyIsRunningOutput, UInt32(0)) ?? 0) != 0 }

enum Target {
    case bundle(String)
    case pid(pid_t)
}
func appPids(_ bundle: String) -> Set<pid_t> {
    Set(NSRunningApplication.runningApplications(withBundleIdentifier: bundle).map { $0.processIdentifier })
}
// The processes of the target that have sound output open: the app's own, and its helpers.
func matching(_ t: Target) -> [Proc] {
    let all = audioProcesses()
    switch t {
    case .pid(let pid):
        return all.filter { $0.pid == pid || runsUnder($0.pid, [pid]) || responsible($0.pid) == pid }
    case .bundle(let b):
        let roots = appPids(b)
        if roots.isEmpty { return [] }
        return all.filter { p in
            if p.bundle == b && roots.contains(p.pid) { return true }
            if let r = responsible(p.pid), r != p.pid { return roots.contains(r) }
            return p.bundle.hasPrefix(b + ".") && runsUnder(p.pid, roots)
        }
    }
}
func appName(_ t: Target) -> String {
    switch t {
    case .bundle(let b):
        if let a = NSRunningApplication.runningApplications(withBundleIdentifier: b).first, let n = a.localizedName { return n }
        if let url = NSWorkspace.shared.urlForApplication(withBundleIdentifier: b) {
            return (FileManager.default.displayName(atPath: url.path) as NSString).deletingPathExtension
        }
        return b
    case .pid(let pid):
        if let n = NSRunningApplication(processIdentifier: pid)?.localizedName { return n }
        var buf = [CChar](repeating: 0, count: 4 * Int(MAXPATHLEN))
        if proc_pidpath(pid, &buf, UInt32(buf.count)) > 0 { return (String(cString: buf) as NSString).lastPathComponent }
        return "process \(pid)"
    }
}

let BUNDLE_SHAPE = try! NSRegularExpression(pattern: "^[A-Za-z0-9-]+(\\.[A-Za-z0-9-]+)+$")
func checkBundle(_ b: String) {
    let ok = b.count <= 255 && BUNDLE_SHAPE.firstMatch(in: b, range: NSRange(b.startIndex..., in: b)) != nil
    if !ok { fail("bundle", "\(b) is not a bundle id: give one like com.google.Chrome.") }
}

// ---------- subcommands ----------

func version() {
    printJson(["version": TOOL_VERSION, "os": osString(osVersion()), "process_taps": hasTaps()])
}

func browser() {
    guard let url = NSWorkspace.shared.urlForApplication(toOpen: URL(string: "https://example.com/")!),
          let b = Bundle(url: url)?.bundleIdentifier else { fail("no_browser", "This Mac has no app that opens web pages.") }
    printJson(["bundle": b, "name": (FileManager.default.displayName(atPath: url.path) as NSString).deletingPathExtension])
}

func app(_ b: String) {
    checkBundle(b)
    let running = !appPids(b).isEmpty
    let procs = hasTaps() && running ? matching(.bundle(b)) : []
    printJson(["bundle": b, "name": appName(.bundle(b)), "installed": NSWorkspace.shared.urlForApplication(withBundleIdentifier: b) != nil,
               "running": running, "processes": procs.count, "playing": procs.contains { playing($0.obj) },
               "helpers": procs.filter { $0.bundle != b }.map { $0.bundle }, "isolation": responsibleLookup != nil ? "responsible" : "tree",
               "process_taps": hasTaps()])
}

// One capture. All state lives on `queue`, except what the IO block hands over under `lock`.
@available(macOS 14.2, *)
final class Capture {
    let target: Target
    let name: String
    let seconds: Double
    let silenceS: Double
    let queue = DispatchQueue(label: "cut0.listen")
    var lock = os_unfair_lock()
    // Handed over by the IO block: mono samples at the tap's rate, and frames lost between cycles.
    var pending: [Float] = []
    var nextSampleTime: Double = -1
    var lostFrames: Double = 0
    // Owned by the queue.
    var tapID = AudioObjectID(kAudioObjectUnknown)
    var aggID = AudioObjectID(kAudioObjectUnknown)
    var procID: AudioDeviceIOProcID? = nil
    var desc: CATapDescription? = nil
    var tapped: [Proc] = []
    var tapRate = OUT_RATE
    var channels = 2
    var interleaved = true
    var converter: AVAudioConverter? = nil
    var inFormat: AVAudioFormat? = nil
    var outFormat = AVAudioFormat(commonFormat: .pcmFormatFloat32, sampleRate: OUT_RATE, channels: 1, interleaved: false)!
    var written = 0
    var gaps = 0
    var padded = 0.0
    var heard = false
    var zeroWhilePlaying = 0.0
    var finished = false
    // After the stretch: the tap (and so the mute) held while the app still makes sound.
    var holdS = 0.0
    var holding = false
    var holdStart = Date()
    var held = 0.0
    var stillPlaying = false
    var timers: [DispatchSourceTimer] = []
    var signals: [DispatchSourceSignal] = []

    init(target: Target, seconds: Double, silenceS: Double) {
        self.target = target
        self.seconds = seconds
        self.silenceS = silenceS
        self.name = appName(target)
    }
    var total: Int { Int((seconds * OUT_RATE).rounded()) }

    func start(_ procs: [Proc]) {
        tapped = procs
        let d = CATapDescription(stereoMixdownOfProcesses: procs.map { $0.obj })
        d.name = "cut0-listen"
        d.uuid = UUID()
        d.isPrivate = true
        d.muteBehavior = .mutedWhenTapped
        desc = d
        var st = AudioHardwareCreateProcessTap(d, &tapID)
        if st != noErr { fail("tap", "macOS refused to make a process tap (\(st)).") }
        // What the tap says about itself, read back: the mute behaviour and the format.
        var mute = "unknown"
        var a = address(kAudioTapPropertyDescription)
        var back: Unmanaged<CATapDescription>? = nil
        var size = UInt32(MemoryLayout<Unmanaged<CATapDescription>?>.size)
        if AudioObjectGetPropertyData(tapID, &a, 0, nil, &size, &back) == noErr, let got = back?.takeRetainedValue() {
            mute = ["unmuted", "muted", "mutedWhenTapped"][min(2, max(0, got.muteBehavior.rawValue))]
        }
        guard let asbd = readValue(tapID, kAudioTapPropertyFormat, AudioStreamBasicDescription()), asbd.mSampleRate > 0 else {
            teardown()
            fail("format", "the tap gave no sound format.")
        }
        tapRate = asbd.mSampleRate
        channels = Int(max(1, asbd.mChannelsPerFrame))
        interleaved = (asbd.mFormatFlags & kAudioFormatFlagIsNonInterleaved) == 0
        if asbd.mFormatID != kAudioFormatLinearPCM || (asbd.mFormatFlags & kAudioFormatFlagIsFloat) == 0 || asbd.mBitsPerChannel != 32 {
            teardown()
            fail("format", "the tap's sound is not 32-bit float PCM.")
        }
        if tapRate != OUT_RATE {
            var mono = AudioStreamBasicDescription(mSampleRate: tapRate, mFormatID: kAudioFormatLinearPCM, mFormatFlags: kAudioFormatFlagIsFloat | kAudioFormatFlagIsPacked | kAudioFormatFlagIsNonInterleaved,
                                                   mBytesPerPacket: 4, mFramesPerPacket: 1, mBytesPerFrame: 4, mChannelsPerFrame: 1, mBitsPerChannel: 32, mReserved: 0)
            inFormat = AVAudioFormat(streamDescription: &mono)
            converter = inFormat.flatMap { AVAudioConverter(from: $0, to: outFormat) }
            if converter == nil { teardown(); fail("format", "cannot convert \(Int(tapRate)) Hz to 48 kHz.") }
            converter?.sampleRateConverterQuality = AVAudioQuality.max.rawValue
        }
        // A private aggregate device that holds the tap alone: no microphone, no other device.
        let dict: [String: Any] = [
            kAudioAggregateDeviceNameKey: "cut0-listen",
            kAudioAggregateDeviceUIDKey: "cut0-listen-" + UUID().uuidString,
            kAudioAggregateDeviceIsPrivateKey: true,
            kAudioAggregateDeviceIsStackedKey: false,
            kAudioAggregateDeviceTapAutoStartKey: false,
            kAudioAggregateDeviceTapListKey: [[kAudioSubTapUIDKey: d.uuid.uuidString, kAudioSubTapDriftCompensationKey: true]],
        ]
        st = AudioHardwareCreateAggregateDevice(dict as CFDictionary, &aggID)
        if st != noErr { teardown(); fail("device", "macOS refused to make the device that reads the tap (\(st)).") }
        st = AudioDeviceCreateIOProcIDWithBlock(&procID, aggID, nil) { [unowned self] _, input, inputTime, _, _ in
            self.take(input, inputTime)
        }
        if st != noErr { teardown(); fail("device", "could not read the tap (\(st)).") }
        st = AudioDeviceStart(aggID, procID)
        if st != noErr { teardown(); fail("device", "could not start reading the tap (\(st)).") }
        logLine([
            "event": "start", "name": name, "seconds": seconds, "tap_rate": tapRate, "channels": channels, "mute": mute,
            "processes": procs.map { ["pid": Int($0.pid), "bundle": $0.bundle] }, "permission_app": responsibleApp() ?? "",
            "line": "Listening to \(name) for \(fmt(seconds)) s, \(mute == "mutedWhenTapped" ? "muted while tapped" : "mute: \(mute)")",
        ])
        let flush = DispatchSource.makeTimerSource(queue: queue)
        flush.schedule(deadline: .now() + .milliseconds(20), repeating: .milliseconds(20))
        flush.setEventHandler { [unowned self] in self.drain() }
        flush.resume()
        // A helper that registers with Core Audio joins the tap at once (the process list's own
        // notice), with a 100 ms poll behind it.
        var listAddr = address(kAudioHardwarePropertyProcessObjectList)
        AudioObjectAddPropertyListenerBlock(AudioObjectID(kAudioObjectSystemObject), &listAddr, queue) { [weak self] _, _ in self?.rescan() }
        let watch = DispatchSource.makeTimerSource(queue: queue)
        watch.schedule(deadline: .now() + .milliseconds(100), repeating: .milliseconds(100))
        watch.setEventHandler { [unowned self] in self.rescan() }
        watch.resume()
        // The capture ends on the clock too: an app that stops sending sound (a paused or stalled
        // player) gets no frames, so what is missing at the end is written as silence.
        let deadline = DispatchSource.makeTimerSource(queue: queue)
        deadline.schedule(deadline: .now() + .milliseconds(Int((seconds + 2) * 1000)))
        deadline.setEventHandler { [unowned self] in self.timeUp() }
        deadline.resume()
        timers = [flush, watch, deadline]
        // SIGTERM is a stop. SIGHUP (the terminal closed) and SIGINT (Ctrl-C) reach the whole group
        // the daemon runs in, the player too: they are taken as the reader going away, so the tap
        // holds until every tapped process is gone.
        for sig in [SIGTERM, SIGINT, SIGHUP] {
            signal(sig, SIG_IGN)
            let s = DispatchSource.makeSignalSource(signal: sig, queue: queue)
            s.setEventHandler { [unowned self] in self.finish(sig == SIGTERM ? "stopped" : "closed") }
            s.resume()
            signals.append(s)
        }
    }

    // The IO block: the tap's frames as one mono channel, and any frames lost before them.
    func take(_ input: UnsafePointer<AudioBufferList>, _ time: UnsafePointer<AudioTimeStamp>) {
        let list = UnsafeMutableAudioBufferListPointer(UnsafeMutablePointer(mutating: input))
        guard list.count > 0 else { return }
        var frames = 0
        var mono: [Float] = []
        if interleaved {
            let b = list[0]
            let ch = max(1, Int(b.mNumberChannels))
            frames = Int(b.mDataByteSize) / (4 * ch)
            guard frames > 0, let p = b.mData?.assumingMemoryBound(to: Float.self) else { return }
            mono = [Float](repeating: 0, count: frames)
            let scale = 1 / Float(ch)
            for i in 0..<frames {
                var s: Float = 0
                for c in 0..<ch { s += p[i * ch + c] }
                mono[i] = s * scale
            }
        } else {
            frames = Int(list[0].mDataByteSize) / 4
            guard frames > 0 else { return }
            mono = [Float](repeating: 0, count: frames)
            var n: Float = 0
            for b in list {
                guard let p = b.mData?.assumingMemoryBound(to: Float.self), Int(b.mDataByteSize) / 4 >= frames else { continue }
                for i in 0..<frames { mono[i] += p[i] }
                n += 1
            }
            if n > 1 { for i in 0..<frames { mono[i] /= n } }
        }
        let t = time.pointee
        os_unfair_lock_lock(&lock)
        if (t.mFlags.rawValue & AudioTimeStampFlags.sampleTimeValid.rawValue) != 0 {
            if nextSampleTime >= 0, t.mSampleTime > nextSampleTime + 0.5 { lostFrames += t.mSampleTime - nextSampleTime }
            nextSampleTime = t.mSampleTime + Double(frames)
        }
        pending.append(contentsOf: mono)
        os_unfair_lock_unlock(&lock)
    }

    func drain() {
        if finished { return }
        if holding {
            os_unfair_lock_lock(&lock); pending.removeAll(keepingCapacity: true); lostFrames = 0; os_unfair_lock_unlock(&lock)
            return
        }
        os_unfair_lock_lock(&lock)
        var chunk = pending
        pending.removeAll(keepingCapacity: true)
        let lost = lostFrames
        lostFrames = 0
        os_unfair_lock_unlock(&lock)
        // Frames the device did not deliver are written as silence, so times stay true.
        if lost >= 1 {
            gaps += 1
            chunk = [Float](repeating: 0, count: Int(lost.rounded())) + chunk
        }
        if chunk.isEmpty { return }
        watchSilence(chunk)
        var out = convert(chunk)
        let left = total - written
        if out.count > left { out = Array(out.prefix(left)) }
        if !out.isEmpty && !send(out) { finish("closed"); return }
        written += out.count
        if written >= total { finish("done") }
    }

    // Every sample zero while the app plays, before any sound was heard: macOS is giving silence.
    func watchSilence(_ chunk: [Float]) {
        if heard || silenceS <= 0 { return }
        if chunk.contains(where: { $0 != 0 }) { heard = true; return }
        guard tapped.contains(where: { playing($0.obj) }) else { return }
        zeroWhilePlaying += Double(chunk.count) / tapRate
        if zeroWhilePlaying >= silenceS {
            let who = responsibleApp()
            let line = "\(name) was playing, but every sample cut0 heard for \(fmt(silenceS)) s was zero. macOS gives silence when System Audio Recording is not allowed: "
                + "allow it for \(who ?? "the app that started cut0") in System Settings > Privacy & Security > Screen & System Audio Recording (System Audio Recording Only), then listen again. "
                + "A clip that is paused or muted in the page plays zeros too."
            teardown()
            fail("silent", line, code: 3, extra: who.map { ["app": $0] } ?? [:])
        }
    }

    func convert(_ chunk: [Float]) -> [Float] {
        guard let conv = converter, let inF = inFormat else { return chunk }
        guard let inBuf = AVAudioPCMBuffer(pcmFormat: inF, frameCapacity: AVAudioFrameCount(chunk.count)) else { return [] }
        inBuf.frameLength = AVAudioFrameCount(chunk.count)
        chunk.withUnsafeBufferPointer { src in inBuf.floatChannelData![0].update(from: src.baseAddress!, count: chunk.count) }
        let cap = AVAudioFrameCount(Double(chunk.count) * OUT_RATE / tapRate + 64)
        guard let outBuf = AVAudioPCMBuffer(pcmFormat: outFormat, frameCapacity: cap) else { return [] }
        var given = false
        var err: NSError?
        conv.convert(to: outBuf, error: &err) { _, status in
            if given { status.pointee = .noDataNow; return nil }
            given = true
            status.pointee = .haveData
            return inBuf
        }
        let n = Int(outBuf.frameLength)
        return n > 0 ? Array(UnsafeBufferPointer(start: outBuf.floatChannelData![0], count: n)) : []
    }

    func send(_ samples: [Float]) -> Bool {
        samples.withUnsafeBytes { raw in
            var off = 0
            while off < raw.count {
                let n = Darwin.write(1, raw.baseAddress! + off, raw.count - off)
                if n < 0 { if errno == EINTR { continue }; return false }
                off += n
            }
            return true
        }
    }

    func timeUp() {
        drain()
        if finished || holding { return }
        let missing = total - written
        if missing > 0 {
            if !send([Float](repeating: 0, count: missing)) { finish("closed"); return }
            written += missing
            padded = Double(missing) / OUT_RATE
        }
        finish("done")
    }

    // Helpers of the app (or processes under the pid) that open sound output after the start join the tap.
    func rescan() {
        guard !finished, let d = desc else { return }
        let now = matching(target)
        let known = Set(tapped.map { $0.obj })
        let added = now.filter { !known.contains($0.obj) }
        if added.isEmpty { return }
        tapped += added
        d.processes = tapped.map { $0.obj }
        var a = address(kAudioTapPropertyDescription)
        var ref = Unmanaged.passUnretained(d)
        let st = AudioObjectSetPropertyData(tapID, &a, 0, nil, UInt32(MemoryLayout<Unmanaged<CATapDescription>>.size), &ref)
        for p in added {
            logLine(["event": "process", "pid": Int(p.pid), "bundle": p.bundle, "ok": st == noErr,
                     "line": st == noErr ? "Added a process of \(name) to the tap" : "Could not add a process of \(name) to the tap (\(st))"])
        }
    }

    func teardown() {
        if aggID != kAudioObjectUnknown {
            if let p = procID { AudioDeviceStop(aggID, p); AudioDeviceDestroyIOProcID(aggID, p) }
            AudioHardwareDestroyAggregateDevice(aggID)
            aggID = AudioObjectID(kAudioObjectUnknown)
            procID = nil
        }
        if tapID != kAudioObjectUnknown {
            AudioHardwareDestroyProcessTap(tapID)
            tapID = AudioObjectID(kAudioObjectUnknown)
        }
    }

    // The stretch is measured: close the sound output, then keep the tap until the app is quiet or
    // holdS has passed, so a page that plays on is not heard aloud.
    func startHold() {
        holding = true
        holdStart = Date()
        close(1)
        logLine(["event": "measured", "seconds": Double(written) / OUT_RATE,
                 "line": "Measured \(fmt(Double(written) / OUT_RATE)) s; \(name) stays muted while it still makes sound, up to \(fmt(holdS)) s"])
        let t = DispatchSource.makeTimerSource(queue: queue)
        t.schedule(deadline: .now() + .milliseconds(250), repeating: .milliseconds(250))
        t.setEventHandler { [unowned self] in
            self.rescan()
            let now = matching(self.target).contains { playing($0.obj) }
            let h = Date().timeIntervalSince(self.holdStart)
            if !now || h >= self.holdS {
                self.held = h
                self.stillPlaying = now
                self.holding = false
                self.finish("done")
            }
        }
        t.resume()
        timers.append(t)
    }

    // The reader went away (the daemon ended or crashed): keep the tap, and so the mute, until every
    // tapped process is gone, up to 2 s, so a player the daemon's end also stops is never heard.
    var orphaned = false
    func holdOrphaned() {
        orphaned = true
        holding = true
        let since = Date()
        let t = DispatchSource.makeTimerSource(queue: queue)
        t.schedule(deadline: .now() + .milliseconds(20), repeating: .milliseconds(20))
        t.setEventHandler { [unowned self] in
            let alive = self.tapped.contains { kill($0.pid, 0) == 0 || errno == EPERM }
            if !alive || Date().timeIntervalSince(since) >= 2 {
                self.holding = false
                self.finished = true
                self.timers.forEach { $0.cancel() }
                self.teardown()
                exit(2)
            }
        }
        t.resume()
        timers.append(t)
    }

    func finish(_ how: String) {
        if finished || orphaned { return }
        if how == "closed" { holdOrphaned(); return }
        // A stop during the hold ends it at once.
        if holding {
            if how == "done" { return }
            held = Date().timeIntervalSince(holdStart)
            stillPlaying = matching(target).contains { playing($0.obj) }
            holding = false
            finished = true
            timers.forEach { $0.cancel() }
            teardown()
            logLine(["event": "done", "how": "done", "seconds": Double(written) / OUT_RATE, "samples": written, "gaps": gaps, "padded_s": padded, "heard": heard,
                     "held_s": (held * 10).rounded() / 10, "still_playing": stillPlaying, "line": "Listened to \(name) for \(fmt(Double(written) / OUT_RATE)) s; the hold was stopped"])
            exit(0)
        }
        if how == "done" && holdS > 0 && held == 0 && !stillPlaying { startHold(); return }
        // On a stop, what the device has handed over already still goes out.
        if how == "stopped" { drain() }
        if finished { return }
        finished = true
        timers.forEach { $0.cancel() }
        teardown()
        let s = Double(written) / OUT_RATE
        let line = how == "done" ? "Listened to \(name) for \(fmt(s)) s" : how == "stopped" ? "Stopped listening to \(name) after \(fmt(s)) s" : "The reader of the sound went away after \(fmt(s)) s"
        logLine(["event": "done", "how": how, "seconds": s, "samples": written, "gaps": gaps, "padded_s": padded, "heard": heard,
                 "held_s": (held * 10).rounded() / 10, "still_playing": stillPlaying,
                 "line": padded > 0 ? "\(line); the last \(fmt(padded)) s came as silence, as \(name) sent no sound then" : line])
        exit(how == "closed" ? 2 : 0)
    }
}

func fmt(_ s: Double) -> String {
    s == s.rounded() ? String(Int(s)) : String(format: "%.1f", s)
}

func capture(_ args: [String]) {
    let bundle = option(args, "--bundle")
    let pidArg = option(args, "--pid")
    if (bundle == nil) == (pidArg == nil) { fail("usage", "give --bundle <id> or --pid <pid>, one of them.") }
    guard let secs = option(args, "--seconds").flatMap(Double.init), secs >= 1, secs <= MAX_SECONDS else {
        fail("seconds", "--seconds is how long to listen: 1 to \(Int(MAX_SECONDS)).")
    }
    let wait = option(args, "--wait").flatMap(Double.init) ?? 15
    let silence = option(args, "--silence").flatMap(Double.init) ?? 3
    let hold = min(max(option(args, "--hold").flatMap(Double.init) ?? 0, 0), MAX_SECONDS)
    if !hasTaps() {
        fail("macos", "This Mac runs macOS \(osString(osVersion())); listening needs macOS 14.2 or later, which has Core Audio process taps.", code: 4)
    }
    let target: Target
    if let b = bundle {
        checkBundle(b)
        if appPids(b).isEmpty { fail("not_running", "\(appName(.bundle(b))) (\(b)) is not running: open it and start the clip, then listen again.") }
        target = .bundle(b)
    } else {
        guard let p = pidArg.flatMap({ Int32($0) }), p > 1, p != getpid(), kill(p, 0) == 0 || errno == EPERM else {
            fail("pid", "--pid names a running process other than this one.")
        }
        target = .pid(p)
    }
    guard #available(macOS 14.2, *) else {
        fail("macos", "This Mac runs macOS \(osString(osVersion())); listening needs macOS 14.2 or later, which has Core Audio process taps.", code: 4)
    }
    signal(SIGPIPE, SIG_IGN)
    // Wait for the app to open sound output: a process object appears once it does.
    let until = Date().addingTimeInterval(max(0, wait))
    var procs = matching(target)
    while procs.isEmpty && Date() < until {
        usleep(100_000)
        procs = matching(target)
    }
    let name = appName(target)
    if procs.isEmpty { fail("no_sound", "\(name) has not opened sound output in \(fmt(wait)) s: start the clip, then listen again.") }
    let c = Capture(target: target, seconds: secs, silenceS: silence)
    c.holdS = hold
    c.queue.async { c.start(procs) }
    dispatchMain()
}

// ---------- play ----------

// Public hosts only: an address must be public, and a name must have a dot, not end in .local
// (or another name for this Mac or the local network), and resolve to public addresses only.
func publicAddress(_ sa: UnsafePointer<sockaddr>) -> Bool {
    if sa.pointee.sa_family == sa_family_t(AF_INET) {
        let a = sa.withMemoryRebound(to: sockaddr_in.self, capacity: 1) { UInt32(bigEndian: $0.pointee.sin_addr.s_addr) }
        return publicV4(a)
    }
    if sa.pointee.sa_family == sa_family_t(AF_INET6) {
        let b = sa.withMemoryRebound(to: sockaddr_in6.self, capacity: 1) { p in withUnsafeBytes(of: p.pointee.sin6_addr) { Array($0) } }
        return publicV6(b)
    }
    return false
}
func publicV4(_ a: UInt32) -> Bool {
    let blocked: [(UInt32, Int)] = [(0x00000000, 8), (0x0A000000, 8), (0x64400000, 10), (0x7F000000, 8), (0xA9FE0000, 16), (0xAC100000, 12),
                                    (0xC0000000, 24), (0xC0000200, 24), (0xC0A80000, 16), (0xC6120000, 15), (0xC6336400, 24), (0xCB007100, 24), (0xE0000000, 3)]
    return !blocked.contains { (net, bits) in (a >> UInt32(32 - bits)) == (net >> UInt32(32 - bits)) }
}
func publicV6(_ b: [UInt8]) -> Bool {
    if b[0..<12].allSatisfy({ $0 == 0 }) { return false }                      // ::/96: ::, ::1, IPv4-compatible
    if b[0..<10].allSatisfy({ $0 == 0 }) && b[10] == 0xff && b[11] == 0xff {     // ::ffff:a.b.c.d
        return publicV4(UInt32(b[12]) << 24 | UInt32(b[13]) << 16 | UInt32(b[14]) << 8 | UInt32(b[15]))
    }
    if b[0] == 0x00 && b[1] == 0x64 && b[2] == 0xff && b[3] == 0x9b { return publicV4(UInt32(b[12]) << 24 | UInt32(b[13]) << 16 | UInt32(b[14]) << 8 | UInt32(b[15])) }
    if b[0] == 0x20 && b[1] == 0x02 { return publicV4(UInt32(b[2]) << 24 | UInt32(b[3]) << 16 | UInt32(b[4]) << 8 | UInt32(b[5])) }
    if (b[0] & 0xfe) == 0xfc { return false }                                   // fc00::/7
    if b[0] == 0xfe && (b[1] & 0xc0) == 0x80 { return false }                    // fe80::/10
    if b[0] == 0xff { return false }                                             // multicast
    if b[0] == 0x20 && b[1] == 0x01 && b[2] == 0x0d && b[3] == 0xb8 { return false } // documentation
    if b[0] == 0x01 && b[1..<8].allSatisfy({ $0 == 0 }) { return false }         // 100::/64
    return true
}
// For the real-tap tests only, passed as `play --test-host 127.0.0.1:<port>`: that one host and port,
// where a test serves a page of its own, counts as public. Nothing inherited can set it.
var TEST_HOST: String? = nil
let LOCAL_SUFFIXES = [".local", ".localhost", ".localdomain", ".internal", ".home.arpa", ".lan", ".home", ".corp"]
func publicURL(_ u: URL?) -> Bool {
    guard let u = u, let scheme = u.scheme?.lowercased(), scheme == "http" || scheme == "https", u.user == nil, u.password == nil,
          var host = u.host?.lowercased(), !host.isEmpty else { return false }
    if host.hasSuffix(".") { host.removeLast() }
    if let t = TEST_HOST, host == "127.0.0.1", "\(host):\(u.port ?? -1)" == t { return true }
    var hints = addrinfo(ai_flags: AI_NUMERICHOST, ai_family: AF_UNSPEC, ai_socktype: SOCK_STREAM, ai_protocol: 0, ai_addrlen: 0, ai_canonname: nil, ai_addr: nil, ai_next: nil)
    var res: UnsafeMutablePointer<addrinfo>? = nil
    let bare = host.hasPrefix("[") ? String(host.dropFirst().dropLast()) : host
    if getaddrinfo(bare, nil, &hints, &res) == 0, let r = res {
        defer { freeaddrinfo(res) }
        return publicAddress(r.pointee.ai_addr)
    }
    if !host.contains(".") || host == "localhost" || LOCAL_SUFFIXES.contains(where: { host.hasSuffix($0) }) { return false }
    hints.ai_flags = 0
    guard getaddrinfo(host, nil, &hints, &res) == 0, let first = res else { return false }
    defer { freeaddrinfo(res) }
    var p: UnsafeMutablePointer<addrinfo>? = first
    while let q = p { if !publicAddress(q.pointee.ai_addr) { return false }; p = q.pointee.ai_next }
    return true
}

// Sub-resources: WebKit sends a request for a name through cut0's proxy (--proxy), which resolves
// the name and connects only to a public address; it does not send requests for loopback, local
// names or private addresses there. Those are blocked here by their text: a host that ends in a
// dot (so "localhost." is never a way around a rule), any address with a user name, local and
// single-label names, every IPv6 literal, and the IPv4 ranges that are not public.
let BLOCK_PATTERNS = [
    "[^/]*\\.[:/]", "[^/]*@", "localhost[:/]", "[^/:]*\\.local[:/]", "[^/:]*\\.localhost[:/]", "[^/:.]+[:/]", "\\[",
    "127\\.", "10\\.", "0\\.", "169\\.254\\.", "192\\.168\\.", "172\\.1[6-9]\\.", "172\\.2[0-9]\\.", "172\\.3[01]\\.",
    "100\\.6[4-9]\\.", "100\\.[7-9][0-9]\\.", "100\\.1[01][0-9]\\.", "100\\.12[0-7]\\.",
    "192\\.0\\.0\\.", "192\\.0\\.2\\.", "198\\.1[89]\\.", "198\\.51\\.100\\.", "203\\.0\\.113\\.", "22[4-9]\\.", "2[3-5][0-9]\\.",
]
func blockRules() -> String {
    var rules: [[String: Any]] = BLOCK_PATTERNS.map { ["trigger": ["url-filter": "^[a-z]+://" + $0], "action": ["type": "block"]] }
    if let t = TEST_HOST {
        let exact = NSRegularExpression.escapedPattern(for: t)
        rules.append(["trigger": ["url-filter": "^http://" + exact + "/"], "action": ["type": "ignore-previous-rules"]])
    }
    return String(data: try! JSONSerialization.data(withJSONObject: rules), encoding: .utf8)!
}

// The engine's own switches for what would go around the proxy and the rules: WebRTC (straight
// UDP to any address, and mDNS on the local network), WebTransport (QUIC over UDP, from a worker
// too) and DNS prefetch (the system resolver asked for names the page picks). They are turned off
// in WebKit itself, for every frame and worker; a WebKit without one of them does not play.
let OFF_FEATURES = ["PeerConnectionEnabled", "WebTransportEnabled", "LinkDNSPrefetchEnabled"]
func featuresOff(_ prefs: WKPreferences) -> Bool {
    guard let all = (WKPreferences.self as AnyObject).perform(NSSelectorFromString("_features"))?.takeUnretainedValue() as? [NSObject] else { return false }
    let set = NSSelectorFromString("_setEnabled:forFeature:")
    let get = NSSelectorFromString("_isEnabledForFeature:")
    guard prefs.responds(to: set), prefs.responds(to: get) else { return false }
    typealias SetFn = @convention(c) (AnyObject, Selector, Bool, AnyObject) -> Void
    typealias GetFn = @convention(c) (AnyObject, Selector, AnyObject) -> Bool
    let setFn = unsafeBitCast(prefs.method(for: set), to: SetFn.self)
    let getFn = unsafeBitCast(prefs.method(for: get), to: GetFn.self)
    for key in OFF_FEATURES {
        guard let f = all.first(where: { ($0.value(forKey: "key") as? String) == key }) else { return false }
        setFn(prefs, set, false, f)
        if getFn(prefs, get, f) { return false }
    }
    return true
}

// Read only: the page's own state, for cut0 to tell playing from an ad or the player's error.
let STATE_JS = """
(() => {
  const v = document.querySelector('video');
  const shown = (el) => !!el && el.offsetParent !== null && getComputedStyle(el).display !== 'none';
  return JSON.stringify({
    title: document.title, host: location.hostname,
    video: !!v, t: v ? v.currentTime : null, duration: v && isFinite(v.duration) ? v.duration : null,
    paused: v ? v.paused : null, ended: v ? v.ended : null,
    ad: !!document.querySelector('.ad-showing, .ad-interrupting'),
    error: shown(document.querySelector('.ytp-error')) ? (document.querySelector('.ytp-error')?.innerText || 'error').slice(0, 200) : null,
  });
})()
"""

// The window takes no clicks and never becomes key or main.
final class QuietPanel: NSPanel {
    override var canBecomeKey: Bool { false }
    override var canBecomeMain: Bool { false }
}

final class Player: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKUIDelegate {
    let url: URL
    let maxS: Double
    var proxy: (String, UInt16)? = nil
    var secret = ""
    var panel: NSPanel!
    var web: WKWebView!
    var keep: [Any] = []
    var started = false
    init(url: URL, maxS: Double) { self.url = url; self.maxS = maxS }

    func applicationDidFinishLaunching(_ n: Notification) {
        // The hard limit is this process's own timer: nothing in the page can reach it.
        let end = Timer.scheduledTimer(withTimeInterval: maxS, repeats: false) { _ in self.quit("the player's time is up") }
        let term = DispatchSource.makeSignalSource(signal: SIGTERM, queue: .main)
        signal(SIGTERM, SIG_IGN)
        term.setEventHandler { NSApp.terminate(nil) }
        term.resume()
        keep = [end, term]
        WKContentRuleListStore.default().compileContentRuleList(forIdentifier: "cut0-listen-\(getpid())", encodedContentRuleList: blockRules()) { list, err in
            guard let list = list else { self.quit("the player could not set its address rules: \(err?.localizedDescription ?? "unknown")"); return }
            self.open(list)
        }
    }
    func open(_ rules: WKContentRuleList) {
        let config = WKWebViewConfiguration()
        let store = WKWebsiteDataStore.nonPersistent()
        if #available(macOS 14.0, *), let (h, p) = proxy, let port = NWEndpoint.Port(rawValue: p) {
            let pc = ProxyConfiguration(httpCONNECTProxy: .hostPort(host: NWEndpoint.Host(h), port: port))
            pc.applyCredential(username: "cut0", password: secret)
            store.proxyConfigurations = [pc]
        } else { quit("cut0's player needs macOS 14 for its proxy"); return }
        config.websiteDataStore = store
        config.mediaTypesRequiringUserActionForPlayback = []
        config.userContentController.add(rules)
        if !featuresOff(config.preferences) { quit("this Mac's WebKit cannot turn off WebRTC and WebTransport, so cut0's player does not play here"); return }
        config.preferences.javaScriptCanOpenWindowsAutomatically = false
        let frame = NSRect(x: 0, y: 0, width: 360, height: 220)
        web = WKWebView(frame: frame, configuration: config)
        web.navigationDelegate = self
        web.uiDelegate = self
        panel = QuietPanel(contentRect: frame, styleMask: [.titled, .nonactivatingPanel, .utilityWindow], backing: .buffered, defer: false)
        panel.title = "cut0 is listening"
        panel.contentView = web
        panel.hidesOnDeactivate = false
        panel.ignoresMouseEvents = true
        if let screen = NSScreen.main?.visibleFrame {
            panel.setFrameOrigin(NSPoint(x: screen.maxX - frame.width - 16, y: screen.minY + 16))
        }
        panel.orderFrontRegardless()
        // A page of cut0's own first, so the web view's sound process registers with Core Audio
        // and can be tapped before the page is loaded.
        // It is ready once that page has loaded (webView(_:didFinish:)), so "go" never meets it.
        web.loadHTMLString("<!doctype html><title>cut0</title><script>new AudioContext()</script>", baseURL: nil)
        // stdin is the daemon's: "go" loads the page; its end (the daemon gone) ends the player.
        let input = FileHandle.standardInput
        DispatchQueue.global().async {
            var buf = Data()
            while true {
                let d = input.availableData
                if d.isEmpty { DispatchQueue.main.async { self.quit(nil) }; return }
                buf.append(d)
                if let s = String(data: buf, encoding: .utf8), s.contains("go\n") {
                    buf.removeAll()
                    DispatchQueue.main.async { self.go() }
                }
            }
        }
        let t = Timer.scheduledTimer(withTimeInterval: 0.5, repeats: true) { [weak self] _ in self?.report() }
        keep.append(t)
    }
    func go() {
        if started { return }
        started = true
        if !publicURL(url) { refuse(url); return }
        web.load(URLRequest(url: url))
        logLine(["event": "open", "line": "Opened \(url.host ?? "the page") in cut0's player"])
    }
    func quit(_ why: String?) {
        if let w = why { logLine(["event": "error", "error": "player", "line": w]) }
        NSApp.terminate(nil)
    }
    func refuse(_ u: URL?) {
        logLine(["event": "error", "error": "address", "host": u?.host ?? "", "line": "cut0 opens public web pages only, and \(u?.host ?? "that address") is not one."])
        NSApp.terminate(nil)
    }
    func report() {
        guard started else { return }
        web.evaluateJavaScript(STATE_JS) { result, _ in
            guard let s = result as? String, let d = s.data(using: .utf8),
                  var o = (try? JSONSerialization.jsonObject(with: d)) as? [String: Any] else { return }
            o["event"] = "state"
            if let out = try? JSONSerialization.data(withJSONObject: o) {
                FileHandle.standardOutput.write(out + Data([10]))
            }
        }
    }
    // Every navigation, redirects and frames included: public http(s) pages only, no downloads.
    func webView(_ w: WKWebView, decidePolicyFor a: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        if !started { decisionHandler(a.request.url?.absoluteString == "about:blank" ? .allow : .cancel); return }
        if a.shouldPerformDownload { decisionHandler(.cancel); return }
        if publicURL(a.request.url) { decisionHandler(.allow); return }
        decisionHandler(.cancel)
        if a.targetFrame?.isMainFrame ?? true { refuse(a.request.url) }
    }
    func webView(_ w: WKWebView, decidePolicyFor r: WKNavigationResponse, decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
        decisionHandler(r.canShowMIMEType ? .allow : .cancel)
    }
    func webView(_ w: WKWebView, didReceiveServerRedirectForProvisionalNavigation n: WKNavigation!) {
        if started && !publicURL(w.url) { w.stopLoading(); refuse(w.url) }
    }
    var ready = false
    func webView(_ w: WKWebView, didFinish n: WKNavigation!) {
        if ready || started { return }
        ready = true
        logLine(["event": "ready", "pid": Int(getpid()), "line": "cut0's player is ready"])
    }
    func webView(_ w: WKWebView, didFail n: WKNavigation!, withError e: Error) { failLoad(e) }
    func webView(_ w: WKWebView, didFailProvisionalNavigation n: WKNavigation!, withError e: Error) { failLoad(e) }
    func failLoad(_ e: Error) {
        if !started { return }
        if (e as NSError).code == NSURLErrorCancelled || (e as NSError).domain == "WebKitErrorDomain" { return }
        quit("cut0's player could not load the page: \(e.localizedDescription)")
    }
    // No pop-ups, dialogs, uploads, camera or microphone.
    func webView(_ w: WKWebView, createWebViewWith c: WKWebViewConfiguration, for a: WKNavigationAction, windowFeatures f: WKWindowFeatures) -> WKWebView? { nil }
    func webView(_ w: WKWebView, runJavaScriptAlertPanelWithMessage m: String, initiatedByFrame f: WKFrameInfo, completionHandler: @escaping () -> Void) { completionHandler() }
    func webView(_ w: WKWebView, runJavaScriptConfirmPanelWithMessage m: String, initiatedByFrame f: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) { completionHandler(false) }
    func webView(_ w: WKWebView, runJavaScriptTextInputPanelWithPrompt p: String, defaultText: String?, initiatedByFrame f: WKFrameInfo, completionHandler: @escaping (String?) -> Void) { completionHandler(nil) }
    func webView(_ w: WKWebView, runOpenPanelWith p: WKOpenPanelParameters, initiatedByFrame f: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void) { completionHandler(nil) }
    @available(macOS 12.0, *)
    func webView(_ w: WKWebView, requestMediaCapturePermissionFor o: WKSecurityOrigin, initiatedByFrame f: WKFrameInfo, type: WKMediaCaptureType, decisionHandler: @escaping (WKPermissionDecision) -> Void) { decisionHandler(.deny) }
}

// The player runs as a process macOS holds responsible for itself (disclaimed at spawn), so the
// WebKit processes that play its sound are tied to it and to nothing else. This first process
// starts that player, passes its output through, ends it on SIGTERM, and exits with it.
typealias DisclaimFn = @convention(c) (UnsafeMutablePointer<posix_spawnattr_t?>, Int32) -> Int32
func spawnDisclaimed(_ args: [String]) -> Never {
    guard let sym = dlsym(UnsafeMutableRawPointer(bitPattern: -2), "responsibility_spawnattrs_setdisclaim") else {
        fail("isolation", "This Mac cannot start cut0's player on its own, so its sound could not be told from other apps'.")
    }
    var attr: posix_spawnattr_t? = nil
    posix_spawnattr_init(&attr)
    _ = unsafeBitCast(sym, to: DisclaimFn.self)(&attr, 1)
    let exe = Bundle.main.executablePath ?? CommandLine.arguments[0]
    let argv = ([exe, args[0], "--child"] + args.dropFirst()).map { strdup($0) } + [nil]
    let envp = ProcessInfo.processInfo.environment.map { strdup("\($0.key)=\($0.value)") } + [nil]
    var pid: pid_t = 0
    let st = posix_spawn(&pid, exe, nil, &attr, argv, envp)
    if st != 0 { fail("spawn", "cut0's player did not start (\(st)).") }
    logLine(["event": "player", "pid": Int(pid), "line": "Started cut0's player"])
    signal(SIGTERM, SIG_IGN)
    let term = DispatchSource.makeSignalSource(signal: SIGTERM, queue: .main)
    term.setEventHandler { kill(pid, SIGTERM) }
    term.resume()
    DispatchQueue.global().async {
        var status: Int32 = 0
        waitpid(pid, &status, 0)
        exit((status >> 8) & 0xff)
    }
    _ = term
    dispatchMain()
}

func play(_ args: [String]) {
    if !flag(args, "--child") { spawnDisclaimed(args) }
    guard let u = operands(args).first.flatMap(URL.init(string:)), ["http", "https"].contains(u.scheme?.lowercased() ?? "") else {
        fail("url", "usage: cut0-listen play --max <s> --proxy 127.0.0.1:<port> [--test-host 127.0.0.1:<port>] -- <http(s) page>")
    }
    guard let maxS = option(args, "--max").flatMap(Double.init), maxS >= 5, maxS <= MAX_SECONDS + 300 else {
        fail("max", "--max is how long the player may live, 5 to \(Int(MAX_SECONDS) + 300) s.")
    }
    // Every connection of the page goes through cut0's proxy on this Mac.
    guard let pr = option(args, "--proxy"), let colon = pr.lastIndex(of: ":"), String(pr[..<colon]) == "127.0.0.1",
          let pport = UInt16(pr[pr.index(after: colon)...]) else {
        fail("proxy", "--proxy is 127.0.0.1:<port>, cut0's proxy for the page.")
    }
    if let t = option(args, "--test-host") {
        guard t.hasPrefix("127.0.0.1:"), UInt16(t.dropFirst(10)) != nil else { fail("test-host", "--test-host is 127.0.0.1:<port>.") }
        TEST_HOST = t
    }
    let app = NSApplication.shared
    app.setActivationPolicy(.accessory)
    let p = Player(url: u, maxS: maxS)
    p.proxy = ("127.0.0.1", pport)
    // The proxy's secret for this listen is the first line on stdin, never an argument (which
    // every user of this Mac can read).
    var line = [UInt8]()
    var byte: UInt8 = 0
    while read(0, &byte, 1) == 1 && byte != 10 && line.count < 256 { line.append(byte) }
    guard let sec = String(bytes: line, encoding: .utf8), sec.count >= 16 else { fail("secret", "cut0's player reads its proxy secret as the first line on stdin.") }
    p.secret = sec
    app.delegate = p
    app.run()
}

// `family --pid <pid>`: the pid and every process macOS holds it responsible for or that runs
// under it, for checking what a player or browser of cut0's own sends.
func family(_ args: [String]) {
    guard let p = option(args, "--pid").flatMap({ pid_t($0) }), p > 0 else { fail("usage", "usage: cut0-listen family --pid <pid>") }
    let n = proc_listallpids(nil, 0)
    var pids = [pid_t](repeating: 0, count: Int(max(n, 0)) + 64)
    let got = proc_listallpids(&pids, Int32(pids.count * MemoryLayout<pid_t>.size))
    let all = pids.prefix(Int(max(got, 0))).filter { $0 > 0 }
    let mine = all.filter { $0 == p || runsUnder($0, [p]) || responsible($0) == p }
    FileHandle.standardOutput.write(try! JSONSerialization.data(withJSONObject: ["pid": Int(p), "pids": mine.map { Int($0) }.sorted()]) + Data([10]))
}

let args = Array(CommandLine.arguments.dropFirst())
switch args.first {
case "family": family(args)
case "version": version()
case "app":
    guard args.count >= 2 else { fail("usage", "usage: cut0-listen app <bundle id>") }
    app(args[1])
case "browser": browser()
case "capture": capture(args)
case "play": play(args)
default: fail("usage", "usage: cut0-listen version | browser | app <bundle id> | family --pid <pid> | capture (--bundle <id> | --pid <pid>) --seconds <n> | play --max <s> --proxy 127.0.0.1:<port> -- <page>")
}
