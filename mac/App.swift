// The Mac app: one window on cut0's board, a place in the menu bar, and the cut0 behind both as a process
// of the app's. The window can be closed: cut0 stays on, so that chats reach it, until the person quits.
// The board, cut0 and everything they know are the same files a person runs from a terminal.
import AppKit
import Security
import ServiceManagement
import WebKit

// A port nobody listens on, asked of the system.
func freePort() -> UInt16? {
  let s = socket(AF_INET, SOCK_STREAM, 0)
  guard s >= 0 else { return nil }
  defer { close(s) }
  var a = sockaddr_in()
  a.sin_family = sa_family_t(AF_INET)
  a.sin_addr.s_addr = inet_addr("127.0.0.1")
  var n = socklen_t(MemoryLayout<sockaddr_in>.size)
  let bound = withUnsafeMutablePointer(to: &a) {
    $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { bind(s, $0, n) == 0 && getsockname(s, $0, &n) == 0 }
  }
  return bound ? UInt16(bigEndian: a.sin_port) : nil
}

// The one-time link a cut0 keeps in its key folder: it makes a new one as soon as one is used. It signs
// this window in as the person whose Mac this is, and is written nowhere else.
func boardLink(in keys: URL) -> URL? {
  guard let s = try? String(contentsOf: keys.appendingPathComponent("board-link"), encoding: .utf8),
    let u = URL(string: s.trimmingCharacters(in: .whitespacesAndNewlines)), u.scheme == "http", u.host == "localhost", u.port != nil else { return nil }
  return u
}

// The person's own cut0: mac/keeper.mjs finds the one that runs, or starts one and keeps it on, and says
// how it stands, a line at a time. The words are its; the app shows them and passes on what is pressed.
final class Keeper {
  struct Word: Decodable, Equatable {
    var state: String
    var line: String?
    var status: String?
    var more: [String]?
    var act: String?
    var does: String?
    var file: String?
    var you: Bool?
    var ours: Bool?
    var port: Int?
    var keys: String?
  }
  private(set) var word = Word(state: "looking", line: "Looking for your cut0")
  var heard: (() -> Void)?
  private var process: Process?
  private var input: Pipe?
  private var rest = Data()
  private var ended: (() -> Void)?

  var running: Bool { process?.isRunning == true }

  func start() {
    guard process == nil else { return }
    guard let node = Engine.tool("node") else { return set(Word(state: "off", line: "cut0 could not start: Node.js is not on this Mac.")) }
    let res = Bundle.main.resourceURL!
    let (p, i, o) = (Process(), Pipe(), Pipe())
    p.executableURL = URL(fileURLWithPath: node)
    p.currentDirectoryURL = URL(fileURLWithPath: Place.home)
    p.arguments = [res.appendingPathComponent("engine/mac/keeper.mjs").path, "--tools", res.appendingPathComponent("tools").path] + Place.port
    p.environment = Place.environment
    p.standardInput = i
    p.standardOutput = o
    p.standardError = FileHandle.nullDevice
    o.fileHandleForReading.readabilityHandler = { [weak self] h in
      let d = h.availableData
      if d.isEmpty { h.readabilityHandler = nil; return }
      DispatchQueue.main.async { self?.take(d) }
    }
    p.terminationHandler = { [weak self] _ in DispatchQueue.main.async { self?.gone() } }
    do { try p.run() } catch { return set(Word(state: "off", line: "cut0 could not start: \(error.localizedDescription)")) }
    (process, input) = (p, i)
  }

  // What the person pressed, or that the Mac woke up.
  func say(_ w: String) {
    if process == nil { return w == "start" ? start() : () }
    try? input?.fileHandleForWriting.write(contentsOf: Data((w + "\n").utf8))
  }

  // The end of its input is its sign to stop the cut0 it started. It goes on stopping without the app too.
  func stop(then: @escaping () -> Void) {
    guard running else { return then() }
    ended = then
    try? input?.fileHandleForWriting.close()
  }

  private func take(_ d: Data) {
    rest.append(d)
    while let n = rest.firstIndex(of: 10) {
      if let w = try? JSONDecoder().decode(Word.self, from: rest[rest.startIndex..<n]) { set(w) }
      rest.removeSubrange(rest.startIndex...n)
    }
  }
  private func set(_ w: Word) { if w != word { word = w; heard?() } }
  private func gone() {
    (process, input, rest) = (nil, nil, Data())
    if let e = ended { ended = nil; return e() }
    set(Word(state: "off", line: "cut0 stopped.", act: "Start cut0"))
  }
}

// Where the app runs and what it gives the programs it starts: only what they need, nothing of the
// surroundings it was opened from.
enum Place {
  static var home: String {
    #if CHECK
    return Check.home
    #else
    return NSHomeDirectory()
    #endif
  }
  static var port: [String] {
    #if CHECK
    return ["--port", Check.port]
    #else
    return []
    #endif
  }
  // What the app brings comes first, then where people's own programs are: Claude Code is one of them.
  static var environment: [String: String] {
    var path = [Bundle.main.resourceURL!.appendingPathComponent("tools").path]
    #if CHECK
    path.insert(contentsOf: Check.path, at: 0)
    #endif
    path += ["\(home)/.local/bin", "\(home)/.claude/local", "/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin", "/usr/sbin", "/sbin"]
    var env = ["HOME": home, "USER": NSUserName(), "LANG": "en_US.UTF-8", "TMPDIR": NSTemporaryDirectory(), "PATH": path.joined(separator: ":")]
    let hostEnv = ProcessInfo.processInfo.environment
    // Forward optional non-secret config vars (never API keys or tokens).
    for k in ["CUT0_PYTHON", "CUT0_SIGLIP_DEVICE", "CLAUDE_CONFIG_DIR"] {
      if let v = hostEnv[k], !v.isEmpty { env[k] = v }
    }
    #if CHECK
    env["NODE_OPTIONS"] = Check.env["CUT0_CHECK_NODE"]
    #endif
    return env
  }
  // An app opened where it was downloaded, or from its disk image, runs from a place that goes again: what
  // is written down there (the line that connects a chat) would name a file that is gone.
  static func borrowed(_ u: URL) -> Bool {
    u.path.contains("/AppTranslocation/") || (try? u.resourceValues(forKeys: [.volumeIsReadOnlyKey]))?.volumeIsReadOnly == true
  }
}

// The app's own file, looked at while it runs: an update puts another in its place.
struct Copy {
  enum Found { case same, other, gone }
  private static func mark() -> String? {
    guard let f = Bundle.main.executablePath, let a = try? FileManager.default.attributesOfItem(atPath: f) else { return nil }
    return "\(a[.systemFileNumber] ?? 0) \((a[.modificationDate] as? Date)?.timeIntervalSince1970 ?? 0)"
  }
  private let first = Copy.mark()
  func look() -> Found {
    guard let now = Copy.mark() else { return .gone }
    return now == first ? .same : .other
  }
  // Whether the one that is there now is whole, and from whoever made this one.
  static func whole(_ u: URL) -> Bool {
    func code(_ u: URL) -> SecStaticCode? { var c: SecStaticCode?; return SecStaticCodeCreateWithPath(u as CFURL, [], &c) == errSecSuccess ? c : nil }
    func team(_ c: SecStaticCode?) -> String? {
      var i: CFDictionary?
      guard let c, SecCodeCopySigningInformation(c, SecCSFlags(rawValue: kSecCSSigningInformation), &i) == errSecSuccess else { return nil }
      return (i as? [String: Any])?[kSecCodeInfoTeamIdentifier as String] as? String
    }
    guard let there = code(u), SecStaticCodeCheckValidity(there, SecCSFlags(rawValue: kSecCSCheckNestedCode | kSecCSStrictValidate), nil) == errSecSuccess else { return false }
    return mine == nil || team(there) == mine
  }
  // The team that signed the app that runs, asked of the program in memory.
  private static let mine: String? = {
    var c: SecCode?, s: SecStaticCode?, i: CFDictionary?
    guard SecCodeCopySelf([], &c) == errSecSuccess, let c, SecCodeCopyStaticCode(c, [], &s) == errSecSuccess, let s,
      SecCodeCopySigningInformation(s, SecCSFlags(rawValue: kSecCSSigningInformation), &i) == errSecSuccess else { return nil }
    return (i as? [String: Any])?[kSecCodeInfoTeamIdentifier as String] as? String
  }()
  static func remember() { _ = mine }
}

// Opening cut0 when the person logs in: the Mac's own switch for it, off until they turn it on.
protocol AtLogin {
  var on: Bool { get }
  func turn(_ on: Bool) throws
}
#if !CHECK
struct MacAtLogin: AtLogin {
  var on: Bool { SMAppService.mainApp.status == .enabled }
  func turn(_ on: Bool) throws {
    if on { try SMAppService.mainApp.register() } else { try SMAppService.mainApp.unregister() }
    if SMAppService.mainApp.status == .requiresApproval { SMAppService.openSystemSettingsLoginItems() }
  }
}
#endif

// How wide a text is set: on one row where it fits, else as narrow as its number of rows allows, so that
// all of them are about as long.
func balanced(_ t: NSTextField, most: CGFloat) -> CGFloat {
  let high = { (w: CGFloat) in t.cell!.cellSize(forBounds: NSRect(x: 0, y: 0, width: w, height: 10000)).height }
  let rows = high(most)
  var (low, wide) = (CGFloat(0), most)
  while wide - low > 1 { let w = (low + wide) / 2; if high(w) > rows { low = w } else { wide = w } }
  return ceil(wide)
}

// The example film, run in a folder of its own that is taken away at the end.
final class Engine {
  let home: URL
  let port: UInt16
  private let process = Process()
  private let leash = Pipe()
  private let said = Pipe()
  private(set) var ready = false
  var onExit: (() -> Void)?
  var keys: URL { home.appendingPathComponent("keys") }

  init?() {
    guard let p = freePort() else { return nil }
    port = p
    home = FileManager.default.temporaryDirectory.appendingPathComponent("cut0-app-\(UUID().uuidString)")
  }

  static func tool(_ name: String) -> String? {
    let own = Bundle.main.resourceURL!.appendingPathComponent("tools/\(name)").path
    return ([own] + ["/opt/homebrew/bin", "/usr/local/bin"].map { "\($0)/\(name)" })
      .first { FileManager.default.isExecutableFile(atPath: $0) }
  }

  // A program of the person's own, where cut0 looks for it too.
  static func find(_ name: String) -> String? {
    Place.environment["PATH"]!.split(separator: ":").map { "\($0)/\(name)" }.first { FileManager.default.isExecutableFile(atPath: $0) }
  }

  func start() throws {
    guard let node = Engine.tool("node") else { throw CocoaError(.fileNoSuchFile) }
    let res = Bundle.main.resourceURL!
    try FileManager.default.createDirectory(at: home, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
    let engine = res.appendingPathComponent("engine")
    process.executableURL = URL(fileURLWithPath: node)
    process.currentDirectoryURL = home
    process.arguments = ["--import", engine.appendingPathComponent("mac/with-app.mjs").absoluteString,
      engine.appendingPathComponent("bin/cut0.mjs").path, "demo", "--port", String(port),
      "--data", home.appendingPathComponent("data").path, "--keys", keys.path,
      "--cache", res.appendingPathComponent("tools").path]
    let example = res.appendingPathComponent("example").path
    if FileManager.default.fileExists(atPath: example) { process.arguments! += ["--clips", example] }
    process.environment = Place.environment
    process.standardInput = leash
    // cut0 says when the example film is whole: the window waits for that, so it never opens on half a film.
    process.standardOutput = said
    var heard = ""
    said.fileHandleForReading.readabilityHandler = { [weak self] h in
      let d = h.availableData
      if d.isEmpty { h.readabilityHandler = nil; return }
      heard = String((heard + String(decoding: d, as: UTF8.self)).suffix(4000))
      if heard.contains("example film is ready") { DispatchQueue.main.async { self?.ready = true } }
    }
    process.standardError = FileHandle.nullDevice
    process.terminationHandler = { [weak self] _ in DispatchQueue.main.async { self?.onExit?() } }
    try process.run()
  }

  // It asks the example to stop and waits beside the window, then takes its folder away.
  func stop(then: @escaping () -> Void = {}) {
    onExit = nil
    DispatchQueue.global().async { [self] in
      if process.isRunning { process.terminate() }
      let end = Date().addingTimeInterval(8)
      while process.isRunning && Date() < end { usleep(50_000) }
      if !process.isRunning { try? FileManager.default.removeItem(at: home) }
      DispatchQueue.main.async(execute: then)
    }
  }
}

// cut0's name, drawn from the page's own file of it (src/board/name.svg): the letters, the ring of the 0 and the film inside it.
// While cut0 is at work the film runs, one of its five frames lit after the other. That is the screen's own work and not this
// program's, so it goes on evenly while cut0 is busy. The page has the same (src/board/board.css .only-runs).
final class Logo: NSView {
  static let shape: CGFloat = 962 / 2647.73
  private static let lit = CGColor(srgbRed: 252 / 255, green: 253 / 255, blue: 253 / 255, alpha: 1)
  private static let dark = CGColor(srgbRed: 17 / 255, green: 18 / 255, blue: 18 / 255, alpha: 1)
  private let whole = CALayer()
  private var frames: [CAShapeLayer] = []
  private var letters: CAShapeLayer?
  var runs = false { didSet { if runs != oldValue { run() } } }
  override var isFlipped: Bool { true }

  init() {
    super.init(frame: .zero)
    wantsLayer = true
    layer?.addSublayer(whole)
    whole.anchorPoint = .zero
    setAccessibilityElement(true)
    setAccessibilityRole(.image)
    setAccessibilityLabel("cut0")
    guard let at = Bundle.main.resourceURL?.appendingPathComponent("engine/src/board/name.svg"), let text = try? String(contentsOf: at, encoding: .utf8),
      let find = try? NSRegularExpression(pattern: "fill=\"#([0-9a-f]{6})\"[^>]* d=\"([^\"]+)\"") else { return }
    let ns = text as NSString
    let parts = find.matches(in: text, range: NSRange(location: 0, length: ns.length)).map { (ns.substring(with: $0.range(at: 1)), ns.substring(with: $0.range(at: 2))) }
    for (i, (fill, d)) in parts.enumerated() {
      let rgb = Int(fill, radix: 16) ?? 0
      // After the letters, the ring and the band come the frames, several in one path.
      for one in i < 3 ? [d] : d.split(separator: "M").map({ "M" + $0 }) {
        let l = CAShapeLayer()
        l.path = Logo.path(one)
        l.fillRule = .evenOdd
        l.fillColor = CGColor(srgbRed: CGFloat(rgb >> 16 & 255) / 255, green: CGFloat(rgb >> 8 & 255) / 255, blue: CGFloat(rgb & 255) / 255, alpha: 1)
        whole.addSublayer(l)
        if i >= 3 { frames.append(l) }
      }
    }
    letters = whole.sublayers?.first as? CAShapeLayer
    frames.sort { $0.path!.boundingBox.midY < $1.path!.boundingBox.midY }
  }
  required init?(coder: NSCoder) { nil }

  // The file has only these five, each with its places in full.
  private static func path(_ d: String) -> CGPath {
    let p = CGMutablePath()
    let read = Scanner(string: d)
    read.charactersToBeSkipped = CharacterSet(charactersIn: " ,\n")
    var does: Character = "M"
    func at() -> CGPoint { CGPoint(x: read.scanDouble() ?? 0, y: read.scanDouble() ?? 0) }
    while !read.isAtEnd {
      if let c = "MLCQZ".first(where: { read.scanString(String($0)) != nil }) { does = c } else if does == "Z" { break }
      switch does {
      case "M": p.move(to: at()); does = "L"
      case "L": p.addLine(to: at())
      case "C": let a = at(), b = at(); p.addCurve(to: at(), control1: a, control2: b)
      case "Q": let a = at(); p.addQuadCurve(to: at(), control: a)
      default: p.closeSubpath()
      }
    }
    return p
  }
  override func layout() {
    super.layout()
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    whole.setAffineTransform(CGAffineTransform(scaleX: bounds.width / 2647.73, y: bounds.width / 2647.73))
    for l in whole.sublayers ?? [] { l.contentsScale = (window?.backingScaleFactor ?? 2) * max(0.05, bounds.width / 2647.73) }
    CATransaction.commit()
  }
  override func viewDidChangeEffectiveAppearance() {
    super.viewDidChangeEffectiveAppearance()
    effectiveAppearance.performAsCurrentDrawingAppearance { letters?.fillColor = Ground.ink.cgColor }
  }
  private func run() {
    for (i, l) in frames.enumerated() {
      l.removeAllAnimations()
      guard runs, !NSWorkspace.shared.accessibilityDisplayShouldReduceMotion else { continue }
      let a = CAKeyframeAnimation(keyPath: "fillColor")
      a.values = [Logo.lit, Logo.dark]
      a.keyTimes = [0, 0.2, 1]
      a.calculationMode = .discrete
      a.duration = 1
      a.timeOffset = Double(5 - i) * 0.2
      a.repeatCount = .infinity
      a.isRemovedOnCompletion = false
      l.add(a, forKey: "runs")
    }
  }
}

// Under the name while it runs: one technique and what it is, of those the page has (src/board/index.html data-lines), the
// one whose turn it is by the clock (src/board/boot.js), with a light going over its words.
final class Tip: NSView {
  static let gap: CGFloat = 28, wide: CGFloat = 520, high: CGFloat = 18
  private static let turn = 6.0
  private let words = NSTextField(labelWithString: "")
  private let light = CAGradientLayer()
  private var lines: [(String, String)] = []
  private var timer: Timer?
  var runs = false { didSet { if runs != oldValue { run() } } }
  override var isFlipped: Bool { true }

  init() {
    super.init(frame: .zero)
    words.isSelectable = false
    addSubview(words)
    words.wantsLayer = true
    light.startPoint = CGPoint(x: 0, y: 0.5)
    light.endPoint = CGPoint(x: 1, y: 0.5)
    light.colors = [0.64, 1, 0.64].map { CGColor(gray: 0, alpha: $0) }
    light.locations = [0.42, 0.5, 0.58]
    isHidden = true
    guard let at = Bundle.main.resourceURL?.appendingPathComponent("engine/src/board/index.html"), let page = try? String(contentsOf: at, encoding: .utf8),
      let find = try? NSRegularExpression(pattern: "<p class=\"only-tip\"[^>]*><b>([^<]+)</b> <span>([^<]+)</span></p>") else { return }
    let ns = page as NSString
    lines = find.matches(in: page, range: NSRange(location: 0, length: ns.length)).map { (ns.substring(with: $0.range(at: 1)), ns.substring(with: $0.range(at: 2))) }
  }
  required init?(coder: NSCoder) { nil }

  override func layout() {
    super.layout()
    words.frame = bounds
    CATransaction.begin()
    CATransaction.setDisableActions(true)
    light.frame = CGRect(x: -2 * bounds.width, y: 0, width: 3 * bounds.width, height: bounds.height)
    CATransaction.commit()
  }
  private func run() {
    timer?.invalidate()
    timer = nil
    light.removeAllAnimations()
    words.layer?.mask = nil
    isHidden = !runs || lines.isEmpty
    guard !isHidden else { return }
    tell()
    guard !NSWorkspace.shared.accessibilityDisplayShouldReduceMotion else { return }
    words.layer?.mask = light
    let a = CABasicAnimation(keyPath: "transform.translation.x")
    a.fromValue = 0
    a.toValue = 2 * Tip.wide
    a.duration = 2.4
    a.repeatCount = .infinity
    a.isRemovedOnCompletion = false
    light.add(a, forKey: "shines")
  }
  private func tell() {
    let now = Date().timeIntervalSince1970
    let (name, does) = lines[Int(now / Tip.turn) % lines.count]
    let middle = NSMutableParagraphStyle()
    middle.alignment = .center
    let look: [NSAttributedString.Key: Any] = [.font: NSFont.systemFont(ofSize: 13), .foregroundColor: Ground.ink, .paragraphStyle: middle]
    let text = NSMutableAttributedString(string: "\(name) \(does)", attributes: look)
    text.addAttribute(.font, value: NSFont.systemFont(ofSize: 13, weight: .semibold), range: NSRange(location: 0, length: (name as NSString).length))
    words.attributedStringValue = text
    timer = Timer.scheduledTimer(withTimeInterval: Tip.turn - now.truncatingRemainder(dividingBy: Tip.turn) + 0.02, repeats: false) { [weak self] _ in
      MainActor.assumeIsolated { self?.tell() }
    }
  }
}

// Light, dark, or as the Mac is: what the person chose in Settings (src/board/appearance.js), kept here so that the window has
// it before there is a page.
@MainActor enum Appearance {
  #if CHECK
  private static let file = URL(fileURLWithPath: Check.home + "/appearance")
  private static var kept: String? { get { try? String(contentsOf: file, encoding: .utf8) } set { try? newValue?.write(to: file, atomically: true, encoding: .utf8) } }
  #else
  private static var kept: String? { get { UserDefaults.standard.string(forKey: "appearance") } set { UserDefaults.standard.set(newValue, forKey: "appearance") } }
  #endif
  private static let names: [String: NSAppearance.Name?] = ["system": nil, "light": .aqua, "dark": .darkAqua]
  static var now: String { kept.flatMap { names[$0] == nil ? nil : $0 } ?? "system" }
  static func choose(_ v: String) -> Bool {
    guard names[v] != nil else { return false }
    kept = v
    return true
  }
  // nil is the Mac's own, which the app then follows by itself.
  static var look: NSAppearance? { (names[now] ?? nil).flatMap { NSAppearance(named: $0) } }
  // What the page is told before anything of it is drawn.
  static var script: WKUserScript { WKUserScript(source: "globalThis.cut0App = { appearance: '\(now)', glass: true };", injectionTime: .atDocumentStart, forMainFrameOnly: true) }
}

// One colour over all of a view, another in dark.
final class Ground: NSView {
  var color: NSColor { didSet { needsDisplay = true } }
  override var wantsUpdateLayer: Bool { true }
  init(_ c: NSColor) { color = c; super.init(frame: .zero); wantsLayer = true }
  required init?(coder: NSCoder) { nil }
  override func updateLayer() { layer?.backgroundColor = color.cgColor }
  override func viewDidChangeEffectiveAppearance() { super.viewDidChangeEffectiveAppearance(); needsDisplay = true }

  static func pair(_ light: (Int, Int, Int, CGFloat), _ dark: (Int, Int, Int, CGFloat)) -> NSColor {
    NSColor(name: nil) { a in
      let c = a.bestMatch(from: [.aqua, .darkAqua]) == .darkAqua ? dark : light
      return NSColor(srgbRed: CGFloat(c.0) / 255, green: CGFloat(c.1) / 255, blue: CGFloat(c.2) / 255, alpha: c.3)
    }
  }
  // The page's own (src/board/board.css): --ink, --page, --ground, and the last as a tint on the window's glass. With it the
  // smallest words on the edge keep a contrast of 4.6 over a white, a black and a red desktop; with less they do not.
  static let ink = pair((17, 18, 18, 1), (241, 242, 242, 1))
  static let page = pair((246, 246, 246, 1), (20, 21, 21, 1))
  static let edge = pair((236, 237, 239, 1), (31, 33, 34, 1))
  static let tint = pair((238, 239, 241, 0.55), (26, 27, 28, 0.55))
}

final class App: NSObject, NSApplicationDelegate, NSWindowDelegate, NSMenuDelegate, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate, WKScriptMessageHandlerWithReply {
  private var window: NSWindow!
  private var web: WKWebView!
  private var item: NSStatusItem!
  private let keeper = Keeper()
  private var example: Engine?
  // The cut0 whose page the window shows: the person's own, or the example film's.
  private var port: Int?
  private var keys: URL?
  private var loaded = false
  private var loading = false
  private var pendingLoad: URL?
  private var leaving = false
  private var retryDelay: TimeInterval = 0.15
  private var titleObservation: NSKeyValueObservation?
  private let copy = Copy()
  private var away = 0
  private let tint = Ground(Ground.tint)
  private let logo = Logo()
  private let tip = Tip()
  private var below: NSLayoutConstraint!
  private static let quiet: TimeInterval = 4
  private var since = Date.distantPast
  private var wasWorking = false
  private var slow: DispatchWorkItem?
  private let said = NSTextField(wrappingLabelWithString: "")
  private let under = NSStackView()
  private var space: NSLayoutConstraint!
  private let act = NSButton(title: "", target: nil, action: nil)
  private var cover: NSView!
  private var awake: NSObjectProtocol?
  #if CHECK
  private let login: AtLogin = Check.Login()
  #else
  private let login: AtLogin = MacAtLogin()
  #endif

  func applicationDidFinishLaunching(_ n: Notification) {
    NSApp.mainMenu = menu()
    makeWindow()
    makeItem()
    if opensQuietly(n) { NSApp.setActivationPolicy(.accessory) } else { show() }
    #if CHECK
    Check.listen(self)
    if Check.borrowed { return say("Move cut0 to your Applications folder, then open it from there.") }
    #endif
    if Place.borrowed(Bundle.main.bundleURL) { return say("Move cut0 to your Applications folder, then open it from there.") }
    // Closed or not, the app keeps cut0 on: the Mac must not put it to rest. It may still go to sleep.
    awake = ProcessInfo.processInfo.beginActivity(options: .userInitiatedAllowingIdleSystemSleep, reason: "cut0 is on")
    Copy.remember()
    Timer.scheduledTimer(withTimeInterval: 5, repeats: true) { [weak self] _ in self?.lookAtCopy() }
    NSWorkspace.shared.notificationCenter.addObserver(forName: NSWorkspace.didWakeNotification, object: nil, queue: .main) { [weak self] _ in self?.keeper.say("look") }
    keeper.heard = { [weak self] in self?.follow() }
    follow()
    keeper.start()
  }

  // Opened at login, or again by itself while its window was closed: the menu bar is enough.
  private func opensQuietly(_ n: Notification) -> Bool {
    if CommandLine.arguments.contains("--no-window") { return true }
    let e = NSAppleEventManager.shared().currentAppleEvent
    return e?.eventID == AEEventID(kAEOpenApplication) && e?.paramDescriptor(forKeyword: AEKeyword(keyAEPropData))?.enumCodeValue == OSType(keyAELaunchedAsLogInItem)
  }

  // ---------- the window ----------

  private func makeWindow() {
    let set = WKWebViewConfiguration()
    set.mediaTypesRequiringUserActionForPlayback = []
    set.preferences.isElementFullscreenEnabled = true
    set.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "folder")
    set.userContentController.addUserScript(Appearance.script)
    #if CHECK
    set.websiteDataStore = .nonPersistent()
    #endif
    web = WKWebView(frame: .zero, configuration: set)
    #if !CHECK
    let savedZoom = UserDefaults.standard.double(forKey: "boardZoom")
    if savedZoom >= 0.5 && savedZoom <= 2.0 { web.pageZoom = savedZoom }
    #endif
    #if CHECK
    // Its window stands behind all others, where a page would stop moving.
    web.setValue(false, forKey: "windowOcclusionDetectionEnabled")
    #endif
    // The window's glass is behind the page, and shows where the page leaves it free.
    web.setValue(false, forKey: "drawsBackground")
    web.navigationDelegate = self
    web.uiDelegate = self
    web.isHidden = true
    titleObservation = web.observe(\.title, options: [.new]) { [weak self] _, _ in
      DispatchQueue.main.async { self?.updateWindowTitle() }
    }
    let vis = NSScreen.main?.visibleFrame ?? NSRect(x: 0, y: 0, width: 1440, height: 900)
    let w = min(1440, floor(vis.width * 0.92))
    let h = min(932, floor(vis.height * 0.90)) // with the 32 of the title, which the glass is under too
    let initRect = NSRect(x: vis.origin.x + floor((vis.width - w) / 2), y: vis.origin.y + floor((vis.height - h) / 2), width: w, height: h)
    window = NSWindow(contentRect: initRect,
      styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView], backing: .buffered, defer: false)
    window.title = "cut0"
    window.titlebarAppearsTransparent = true
    window.appearance = Appearance.look
    window.backgroundColor = Ground.edge
    window.minSize = NSSize(width: 960, height: 640)
    window.isReleasedWhenClosed = false
    window.delegate = self
    // Glass from edge to edge, under the title too: one pane, tinted, with the page on it.
    let room = NSVisualEffectView()
    room.material = .popover
    room.blendingMode = .behindWindow
    #if CHECK
    // A build for checking is never in front, where glass is grey.
    room.state = .active
    #endif
    room.addSubview(tint)
    tint.autoresizingMask = [.width, .height]
    clear()
    NSWorkspace.shared.notificationCenter.addObserver(forName: NSWorkspace.accessibilityDisplayOptionsDidChangeNotification, object: nil, queue: .main) { [weak self] _ in
      MainActor.assumeIsolated { self?.clear() }
    }
    said.textColor = .secondaryLabelColor
    said.isSelectable = false
    said.alignment = .center
    under.orientation = .vertical
    under.spacing = 6
    space = under.topAnchor.constraint(equalTo: said.bottomAnchor)
    act.bezelStyle = .rounded
    act.keyEquivalent = "\r"
    act.target = self
    act.action = #selector(pressed)
    let all = Ground(Ground.page)
    cover = all
    for v in [web!, all] as [NSView] { v.translatesAutoresizingMaskIntoConstraints = false; room.addSubview(v) }
    for v in [logo, tip, said, under, act] as [NSView] { v.translatesAutoresizingMaskIntoConstraints = false; all.addSubview(v) }
    // cut0's name stands where the page has it while it opens (src/board/board.css .only.waits), so that the page comes in under
    // it with nothing moving; the words, what stands under them and the button follow below, and stay where they are when one of
    // them comes or goes.
    let wide = logo.widthAnchor.constraint(equalTo: all.widthAnchor, multiplier: 0.26)
    // Under the window's own size (.windowSizeStayPut): else the name's widest would hold the whole window to 1308.
    wide.priority = NSLayoutConstraint.Priority(490)
    below = said.topAnchor.constraint(equalTo: logo.bottomAnchor, constant: Tip.gap)
    window.contentView = room
    let free = window.contentLayoutGuide as! NSLayoutGuide
    NSLayoutConstraint.activate([
      said.centerXAnchor.constraint(equalTo: all.centerXAnchor), below,
      tip.centerXAnchor.constraint(equalTo: all.centerXAnchor), tip.topAnchor.constraint(equalTo: logo.bottomAnchor, constant: Tip.gap), tip.widthAnchor.constraint(equalToConstant: Tip.wide), tip.heightAnchor.constraint(equalToConstant: Tip.high),
      wide, logo.widthAnchor.constraint(greaterThanOrEqualToConstant: 200), logo.widthAnchor.constraint(lessThanOrEqualToConstant: 340),
      logo.heightAnchor.constraint(equalTo: logo.widthAnchor, multiplier: Logo.shape), logo.centerXAnchor.constraint(equalTo: all.centerXAnchor),
      NSLayoutConstraint(item: logo, attribute: .centerY, relatedBy: .equal, toItem: all, attribute: .bottom, multiplier: 0.42, constant: 0),
      act.centerXAnchor.constraint(equalTo: all.centerXAnchor), act.topAnchor.constraint(equalTo: under.bottomAnchor, constant: 16),
      space, under.centerXAnchor.constraint(equalTo: all.centerXAnchor),
      all.topAnchor.constraint(equalTo: free.topAnchor), all.bottomAnchor.constraint(equalTo: room.bottomAnchor),
      all.leadingAnchor.constraint(equalTo: room.leadingAnchor), all.trailingAnchor.constraint(equalTo: room.trailingAnchor),
      web.topAnchor.constraint(equalTo: free.topAnchor), web.bottomAnchor.constraint(equalTo: room.bottomAnchor),
      web.leadingAnchor.constraint(equalTo: room.leadingAnchor), web.trailingAnchor.constraint(equalTo: room.trailingAnchor),
    ])
    #if !CHECK
    if !window.setFrameUsingName("board") { window.setFrame(initRect, display: false) }
    window.setFrameAutosaveName("board")
    #else
    window.center()
    #endif
  }

  // Where the Mac is asked for less transparency the edge is one plain grey.
  private func clear() { tint.color = NSWorkspace.shared.accessibilityDisplayShouldReduceTransparency ? Ground.edge : Ground.tint }

  // Chosen in Settings: the window has it at once, and a page that opens later too.
  private func take(_ appearance: String) -> Bool {
    guard Appearance.choose(appearance) else { return false }
    window.appearance = Appearance.look
    let c = web.configuration.userContentController
    c.removeAllUserScripts()
    c.addUserScript(Appearance.script)
    return true
  }

  private func updateWindowTitle() {
    if example != nil { window.title = "cut0 · Example Film"; return }
    let t = web.title?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    window.title = t.isEmpty || t == "cut0" ? "cut0" : "cut0 · \(t)"
  }

  private func updateStatusItem() {
    guard let btn = item?.button else { return }
    if example != nil {
      btn.toolTip = "cut0 · Example Film"
      btn.appearsDisabled = false
      return
    }
    let w = keeper.word
    switch w.state {
    case "up":
      if let st = w.status, !st.isEmpty {
        btn.toolTip = "cut0 · \(st)"
      } else {
        btn.toolTip = w.ours == true ? "cut0 · Running" : "cut0 · Joined (external)"
      }
      btn.appearsDisabled = false
    case "waiting":
      btn.toolTip = w.line.map { "cut0 · \($0)" } ?? "cut0 · Waiting"
      btn.appearsDisabled = false
    case "off":
      btn.toolTip = w.line.map { "cut0 · \($0)" } ?? "cut0 · Off"
      btn.appearsDisabled = true
    default:
      btn.toolTip = w.line.map { "cut0 · \($0)" } ?? "cut0 · Starting"
      btn.appearsDisabled = false
    }
  }

  @objc private func show() {
    NSApp.setActivationPolicy(.regular)
    if window.isMiniaturized { window.deminiaturize(nil) }
    #if CHECK
    window.orderBack(nil)
    #else
    window.makeKeyAndOrderFront(nil)
    NSApp.activate(ignoringOtherApps: true)
    DispatchQueue.main.async { [weak self] in
      guard let self, self.window.isVisible else { return }
      self.window.makeKeyAndOrderFront(nil)
      if self.loaded && self.cover.isHidden { self.window.makeFirstResponder(self.web) }
    }
    #endif
  }

  // Closed, the window is only put away: cut0 stays on in the menu bar, and the same page comes back.
  func windowShouldClose(_ w: NSWindow) -> Bool {
    if w.styleMask.contains(.fullScreen) { w.toggleFullScreen(nil); return false }
    if loaded { web.evaluateJavaScript("document.querySelectorAll('video,audio').forEach(function(m){try{m.pause()}catch(e){}})") }
    w.orderOut(nil)
    NSApp.setActivationPolicy(.accessory)
    return false
  }
  // Back from somewhere else, as from System Settings: the page looks again at what was in the way there.
  func applicationDidBecomeActive(_ n: Notification) { if loaded { web.evaluateJavaScript("dispatchEvent(new Event('focus'))") } }
  func applicationShouldTerminateAfterLastWindowClosed(_ a: NSApplication) -> Bool { false }
  func applicationShouldHandleReopen(_ a: NSApplication, hasVisibleWindows v: Bool) -> Bool { if !v { show() }; return true }

  // cut0://see/b12-b13, cut0://at/<film>/<page>/<place> and the others (Link): what an agent gave, or a browser that knows
  // nobody sent on. It only says what to look at, and the page opens it as it opens any address (src/board/at-place.js),
  // once it is there.
  private var wanted: String?
  func application(_ a: NSApplication, open urls: [URL]) {
    guard let u = urls.last(where: { $0.scheme == "cut0" }) else { return }
    if let to = Link.place(u) { wanted = to }
    if example != nil { myFilm() } else { show() }
    see()
  }
  private func see() {
    guard let w = wanted, loaded, example == nil else { return }
    wanted = nil
    web.evaluateJavaScript("location.hash = '#/\(w)'")
  }

  // What stands in the window while there is no page to show: one line, smaller ones under it, and the one
  // thing to do, if any.
  private func say(_ line: String, more: [String] = [], working: Bool = false, act title: String? = nil) {
    if cover.isHidden { wasWorking = false }
    web.isHidden = true
    cover.isHidden = false
    said.stringValue = line
    #if CHECK
    Check.lines.append(line)
    #endif
    said.preferredMaxLayoutWidth = balanced(said, most: 720)
    for v in under.arrangedSubviews { v.removeFromSuperview() }
    for m in more {
      let t = NSTextField(wrappingLabelWithString: m)
      t.font = .systemFont(ofSize: NSFont.smallSystemFontSize)
      t.textColor = .secondaryLabelColor
      t.isSelectable = false
      t.alignment = .center
      t.preferredMaxLayoutWidth = balanced(t, most: 720)
      under.addArrangedSubview(t)
    }
    space.constant = more.isEmpty ? 0 : 8
    logo.runs = working
    tip.runs = working
    below.constant = working ? Tip.gap + Tip.high + 12 : Tip.gap
    // While it works the name says so by itself; what it is at is said only when it takes long.
    slow?.cancel()
    slow = nil
    if working {
      if !wasWorking { since = Date() }
      let show = DispatchWorkItem { [weak self] in self?.said.alphaValue = 1; self?.under.alphaValue = 1 }
      slow = show
      (said.alphaValue, under.alphaValue) = (0, 0)
      let left = Self.quiet - Date().timeIntervalSince(since)
      if left > 0 { DispatchQueue.main.asyncAfter(deadline: .now() + left, execute: show) } else { show.perform() }
    } else { (said.alphaValue, under.alphaValue) = (1, 1) }
    said.font = .systemFont(ofSize: working ? NSFont.smallSystemFontSize : NSFont.systemFontSize)
    wasWorking = working
    act.isHidden = title == nil
    act.title = title ?? ""
  }
  private func uncover() {
    if !cover.isHidden {
      // The page has the same name at the same place while it still opens, and is there itself when it does not.
      let t = CATransition()
      t.type = .fade
      t.duration = NSWorkspace.shared.accessibilityDisplayShouldReduceMotion ? 0 : 0.18
      window.contentView?.wantsLayer = true
      window.contentView?.layer?.add(t, forKey: "page")
    }
    cover.isHidden = true
    logo.runs = false
    tip.runs = false
    web.isHidden = false
    window.makeFirstResponder(web)
  }

  // ---------- the person's own cut0 ----------

  private func follow() {
    updateStatusItem()
    updateWindowTitle()
    guard example == nil, !leaving else { return }
    let w = keeper.word
    if w.state == "up", let p = w.port, let k = w.keys {
      let nextKeys = URL(fileURLWithPath: k).standardizedFileURL
      let sameTarget = (port == p && keys?.standardizedFileURL == nextKeys)
      // The page itself goes on when the same cut0 was away for a moment (src/board/live.js);
      // a different cut0 on the same port (different key folder) must reload and sign in anew.
      if loaded, sameTarget { return uncover() }
      if loading, sameTarget { return }
      if !sameTarget { retryDelay = 0.15 }
      (port, keys) = (p, nextKeys)
      return openPage()
    }
    say(w.line ?? "cut0 is not running.", more: w.more ?? [], working: w.state != "off" && w.you != true, act: w.act)
  }

  private func openPage() {
    loaded = false
    loading = false
    pendingLoad = nil
    guard let k = keys, let u = boardLink(in: k), u.port == port else { return again() }
    loading = true
    // WKWebView treats a same-origin/path/query URL with only a new #code fragment as an
    // in-page hash jump without reloading; hop via about:blank so a new cut0 on the same port reloads cleanly.
    if let cur = web.url, cur.scheme == u.scheme, cur.host == u.host, cur.port == u.port, cur.path == u.path, (cur.query ?? "") == (u.query ?? "") {
      pendingLoad = u
      web.load(URLRequest(url: URL(string: "about:blank")!))
      return
    }
    web.load(URLRequest(url: u))
  }
  private func again() {
    let delay = retryDelay
    retryDelay = min(1.0, retryDelay * 2)
    DispatchQueue.main.asyncAfter(deadline: .now() + delay) { [weak self] in
      guard let self, !self.loaded, self.example == nil, self.keeper.word.state == "up" else { return }
      self.openPage()
    }
  }

  @objc private func pressed() {
    switch keeper.word.does {
    case "log": if let f = keeper.word.file { reveal(URL(fileURLWithPath: f)); keeper.say("shown") }
    case "back": keeper.say("back")
    default: keeper.say("start")
    }
  }
  // Something of the Mac's is opened for the person: a file, a page of System Settings, or Claude Code.
  private func reveal(_ u: URL, with app: URL? = nil) {
    #if CHECK
    Check.noted = "opened \(u.isFileURL ? u.path : u.absoluteString)\(app.map { " with \($0.lastPathComponent)" } ?? "")"
    #else
    if let app { NSWorkspace.shared.open([u], withApplicationAt: app, configuration: NSWorkspace.OpenConfiguration()) } else { NSWorkspace.shared.open(u) }
    #endif
  }

  @objc private func myFilm() {
    show()
    let e = example
    example = nil
    e?.stop()
    loaded = false
    loading = false
    pendingLoad = nil
    retryDelay = 0.15
    follow()
  }

  @objc private func openInBrowser() {
    guard let p = port, let k = keys else { return }
    let url = boardLink(in: k).flatMap { $0.port == p ? $0 : nil } ?? URL(string: "http://localhost:\(p)/")
    if let url { reveal(url) }
  }

  @objc private func openSettings() {
    show()
    guard loaded else { return }
    web.evaluateJavaScript("document.querySelector('.frame-view[data-view=settings]')?.click()")
  }

  // ---------- the example film ----------

  @objc private func openExample() {
    show()
    if example != nil { return }
    say("Making the example film", working: true)
    guard let e = Engine() else { return say("cut0 found no free port on this Mac. Quit and open it again.") }
    example = e
    loaded = false
    loading = false
    pendingLoad = nil
    (port, keys) = (Int(e.port), e.keys)
    updateStatusItem()
    updateWindowTitle()
    e.onExit = { [weak self] in self?.say("The example film stopped. Choose My Film or Example Film in the File menu.") }
    do { try e.start() } catch { example = nil; updateStatusItem(); updateWindowTitle(); return say("cut0 could not start: Node.js is not on this Mac.") }
    look(e)
  }

  private func look(_ e: Engine) {
    guard example === e else { return }
    if e.ready, let u = boardLink(in: e.keys), u.port == port { web.load(URLRequest(url: u)); return }
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.2) { [weak self] in self?.look(e) }
  }

  // ---------- the page ----------

  private func ours(_ u: URL?) -> Bool { u?.host == "localhost" && port != nil && u?.port == port }

  func webView(_ w: WKWebView, decidePolicyFor a: WKNavigationAction, decisionHandler: @escaping @MainActor (WKNavigationActionPolicy) -> Void) {
    if a.shouldPerformDownload { return decisionHandler(ours(a.request.url) ? .download : .cancel) }
    if ours(a.request.url) || a.request.url?.scheme == "about" || a.request.url?.scheme == "blob" { return decisionHandler(.allow) }
    decisionHandler(.cancel)
    outside(a.request.url)
  }

  // A page that is not cut0's opens in the person's own browser, and only after a click.
  private func outside(_ u: URL?) { if let u, u.scheme == "https" { reveal(u) } }

  func webView(_ w: WKWebView, createWebViewWith c: WKWebViewConfiguration, for a: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
    outside(a.request.url)
    return nil
  }

  func webView(_ w: WKWebView, didFinish n: WKNavigation!) {
    if let next = pendingLoad {
      pendingLoad = nil
      web.load(URLRequest(url: next))
      return
    }
    loaded = true
    loading = false
    retryDelay = 0.15
    updateWindowTitle()
    if example != nil || keeper.word.state == "up" { uncover() }
    see()
  }

  func webView(_ w: WKWebView, didFailProvisionalNavigation n: WKNavigation!, withError e: Error) {
    loading = false
    pendingLoad = nil
    if let x = example { DispatchQueue.main.asyncAfter(deadline: .now() + 1) { [weak self] in self?.look(x) } } else { again() }
  }

  func webViewWebContentProcessDidTerminate(_ w: WKWebView) { w.reload() }

  // The page asks for a folder of the person's: it gets the path of the one they choose, or nothing. And one
  // that cut0 does not know any more asks for the code of the newest link, to sign itself in.
  func userContentController(_ c: WKUserContentController, didReceive m: WKScriptMessage, replyHandler: @escaping @MainActor (Any?, String?) -> Void) {
    let from = m.frameInfo.securityOrigin
    guard m.name == "folder", m.frameInfo.isMainFrame, from.host == "localhost", from.port == port else { return replyHandler(nil, "this page may not ask") }
    if (m.body as? String) == "link" {
      let u = keys.flatMap { boardLink(in: $0) }
      return replyHandler(u?.port == port ? u?.fragment.map { $0.replacingOccurrences(of: "code=", with: "") } : nil, nil)
    }
    // Going back to a copy: "back" queries whether the app can; "back <copy>" requires native owner confirmation.
    if let b = m.body as? String, b == "back" || b.hasPrefix("back ") {
      let can = example == nil && keeper.word.state == "up" && keeper.word.ours == true
      if b == "back" { return replyHandler(can, nil) }
      let copy = String(b.dropFirst(5))
      guard can, copy.range(of: "^cut0-[0-9]{8}T[0-9]{6}Z-e[0-9]+\\.db(\\.zst)?$", options: .regularExpression) != nil else {
        return replyHandler(false, nil)
      }
      #if CHECK
      return replyHandler(false, nil)
      #else
      show()
      let alert = NSAlert()
      alert.alertStyle = .warning
      alert.messageText = "Go back to an earlier copy?"
      alert.informativeText = "cut0 will stop and open \(copy). What came after it is kept in a folder; nothing is deleted."
      alert.addButton(withTitle: "Go Back")
      alert.addButton(withTitle: "Cancel")
      alert.beginSheetModal(for: window) { response in
        guard response == .alertFirstButtonReturn else { return replyHandler(false, nil) }
        self.keeper.say("back \(copy)")
        replyHandler(true, nil)
      }
      return
      #endif
    }
    if let b = m.body as? String, b.hasPrefix("appearance ") { return replyHandler(take(String(b.dropFirst(11))), nil) }
    if (m.body as? String) == "access" {
      // Where the person lets an app read a folder: System Settings, Privacy & Security, Files & Folders.
      reveal(URL(string: "x-apple.systempreferences:com.apple.settings.PrivacySecurity.extension?Privacy_FilesAndFolders")!)
      return replyHandler(true, nil)
    }
    if (m.body as? String) == "claude" {
      // Claude Code asks them to sign in by itself, in its own window. Which program that is says the app,
      // never the page.
      guard let c = Engine.find("claude") else { return replyHandler(false, nil) }
      reveal(URL(fileURLWithPath: c), with: URL(fileURLWithPath: "/System/Applications/Utilities/Terminal.app"))
      return replyHandler(true, nil)
    }
    if (m.body as? String) == "browser" {
      openInBrowser()
      return replyHandler(true, nil)
    }
    if (m.body as? String) == "agents" { return replyHandler(Agents.here(), nil) }
    guard let what = m.body as? String, ["", "footage", "chat", "agent", "versions"].contains(what) else {
      return replyHandler(nil, "unknown request")
    }
    #if CHECK
    return replyHandler(Check.folder, nil)
    #else
    let p = NSOpenPanel()
    p.canChooseFiles = false
    p.canChooseDirectories = true
    let words = ["chat": "Choose the folder Claude Code works in. The next page shows what cut0 would do there.",
      "agent": "Choose the folder your agent works in. The next page shows what cut0 would do there.",
      "versions": "Choose the folder the versions are saved in. cut0 reads it and never writes there."]
    p.message = words[what] ?? "Choose the folder your footage is in. cut0 reads it and leaves it where it is."
    p.prompt = "Choose"
    p.beginSheetModal(for: window) { replyHandler($0 == .OK ? p.url?.path : nil, nil) }
    #endif
  }

  func webView(_ w: WKWebView, navigationAction: WKNavigationAction, didBecome d: WKDownload) { d.delegate = self }
  func download(_ d: WKDownload, decideDestinationUsing r: URLResponse, suggestedFilename: String, completionHandler: @escaping @MainActor (URL?) -> Void) {
    let p = NSSavePanel()
    p.nameFieldStringValue = suggestedFilename
    p.beginSheetModal(for: window) { completionHandler($0 == .OK ? p.url : nil) }
  }

  // ---------- another copy of the app in this one's place ----------

  private func lookAtCopy() {
    guard !leaving else { return }
    switch copy.look() {
    case .same: away = 0
    case .gone:
      // Another one may be on its way into its place.
      away += 1
      if away == 4 { note("cut0 was moved while it was open", "Quit it, then open it from its new place.") }
    case .other:
      away = 0
      let u = Bundle.main.bundleURL
      DispatchQueue.global().async { if Copy.whole(u) { DispatchQueue.main.async { self.openAgain(u) } } }
    }
  }

  // The new one is opened once the cut0 of this one has stopped, so that it starts its own on the same data.
  private func openAgain(_ u: URL) {
    guard !leaving else { return }
    leaving = true
    let shown = window.isVisible
    say("cut0 was updated. It opens again.", working: true)
    stopAll {
      let c = NSWorkspace.OpenConfiguration()
      c.createsNewApplicationInstance = true
      if !shown { c.arguments = ["--no-window"] }
      #if CHECK
      c.environment = Check.env.filter { $0.key.hasPrefix("CUT0_CHECK") || ["HOME", "CFFIXED_USER_HOME"].contains($0.key) }
      c.activates = false
      #endif
      NSWorkspace.shared.openApplication(at: u, configuration: c) { _, _ in DispatchQueue.main.async { NSApp.terminate(nil) } }
    }
  }

  private func note(_ title: String, _ text: String) {
    #if CHECK
    Check.noted = "\(title). \(text)"
    #else
    show()
    let a = NSAlert()
    a.messageText = title
    a.informativeText = text
    a.beginSheetModal(for: window)
    #endif
  }

  // ---------- quitting ----------

  private func stopAll(_ then: @escaping () -> Void) {
    let g = DispatchGroup()
    if let e = example { g.enter(); e.stop { g.leave() } }
    g.enter(); keeper.stop { g.leave() }
    g.notify(queue: .main, execute: then)
  }

  // Quitting stops the cut0 this app started, and waits for it; one that was joined goes on. One that
  // takes long goes on stopping by itself.
  func applicationShouldTerminate(_ a: NSApplication) -> NSApplication.TerminateReply {
    if leaving { return .terminateNow }
    leaving = true
    window.orderOut(nil)
    var told = false
    let go = { if !told { told = true; NSApp.reply(toApplicationShouldTerminate: true) } }
    stopAll(go)
    DispatchQueue.main.asyncAfter(deadline: .now() + 20, execute: go)
    return .terminateLater
  }

  // ---------- the menu bar ----------

  private func makeItem() {
    item = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
    let sign = Bundle.main.url(forResource: "menu-sign", withExtension: "svg").flatMap { NSImage(contentsOf: $0) }
    sign?.size = NSSize(width: 18, height: 18)
    sign?.isTemplate = true
    item.button?.image = sign
    item.button?.toolTip = "cut0"
    item.menu = NSMenu()
    item.menu?.delegate = self
  }

  func menuNeedsUpdate(_ m: NSMenu) {
    m.removeAllItems()
    let w = keeper.word
    let words = ["up": "cut0 is on", "off": "cut0 is off", "waiting": "cut0 is waiting", "looking": "cut0 is starting", "starting": "cut0 is starting"]
    let status = m.addItem(withTitle: words[w.state] ?? w.state, action: nil, keyEquivalent: "")
    status.isEnabled = false
    if example != nil {
      let ex = m.addItem(withTitle: "Viewing Example Film", action: nil, keyEquivalent: "")
      ex.isEnabled = false
    } else if w.state == "up" {
      if let st = w.status, !st.isEmpty {
        let live = m.addItem(withTitle: st, action: nil, keyEquivalent: "")
        live.isEnabled = false
      }
      let sub = m.addItem(withTitle: w.ours == true ? "Your agents can reach it until you quit" : "Started outside this app, stays on", action: nil, keyEquivalent: "")
      sub.isEnabled = false
    } else if let line = w.line, !line.isEmpty, w.state == "waiting" || w.state == "off" {
      let sub = m.addItem(withTitle: line, action: nil, keyEquivalent: "")
      sub.isEnabled = false
    }
    m.addItem(.separator())
    m.addItem(withTitle: "Open cut0", action: #selector(show), keyEquivalent: "").target = self
    if let a = w.act { m.addItem(withTitle: a, action: #selector(pressed), keyEquivalent: "").target = self }
    let l = m.addItem(withTitle: "Open at Login", action: #selector(turnLogin), keyEquivalent: "")
    l.target = self
    l.state = login.on ? .on : .off
    m.addItem(.separator())
    m.addItem(withTitle: "Quit cut0", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "")
  }

  @objc private func turnLogin() {
    do { try login.turn(!login.on) } catch { note("cut0 could not change that", error.localizedDescription) }
  }

  @objc private func goBack() { if web.canGoBack { web.goBack() } }
  @objc private func goForward() { if web.canGoForward { web.goForward() } }
  @objc private func reload() { web.reload() }
  private func setZoom(_ z: CGFloat) {
    let clamped = min(2.0, max(0.5, (z * 10).rounded() / 10))
    web.pageZoom = clamped
    #if !CHECK
    UserDefaults.standard.set(Double(clamped), forKey: "boardZoom")
    #endif
  }
  @objc private func larger() { setZoom(web.pageZoom + 0.1) }
  @objc private func smaller() { setZoom(web.pageZoom - 0.1) }
  @objc private func actual() { setZoom(1.0) }

  private func menu() -> NSMenu {
    let bar = NSMenu()
    func add(_ title: String, _ items: [(String, Selector?, String)?]) -> NSMenu {
      let top = NSMenuItem(), m = NSMenu(title: title)
      for i in items { m.addItem(i.map { NSMenuItem(title: $0.0, action: $0.1, keyEquivalent: $0.2) } ?? .separator()) }
      top.submenu = m
      bar.addItem(top)
      return m
    }
    let appMenu = add("cut0", [("About cut0", #selector(NSApplication.orderFrontStandardAboutPanel(_:)), ""), nil,
      ("Settings…", #selector(openSettings), ","), nil,
      ("Hide cut0", #selector(NSApplication.hide(_:)), "h"), nil, ("Quit cut0", #selector(NSApplication.terminate(_:)), "q")])
    appMenu.items.first { $0.action == #selector(openSettings) }?.target = self
    let film = add("File", [("My Film", #selector(myFilm), "1"), ("Example Film", #selector(openExample), "2"), nil,
      ("Open in Browser", #selector(openInBrowser), "B"), nil,
      ("Close", #selector(NSWindow.performClose(_:)), "w")])
    for i in film.items where i.action == #selector(myFilm) || i.action == #selector(openExample) || i.action == #selector(openInBrowser) { i.target = self }
    if let b = film.items.first(where: { $0.action == #selector(openInBrowser) }) { b.keyEquivalentModifierMask = [.command, .shift] }
    _ = add("Edit", [("Undo", Selector(("undo:")), "z"), ("Redo", Selector(("redo:")), "Z"), nil, ("Cut", #selector(NSText.cut(_:)), "x"),
      ("Copy", #selector(NSText.copy(_:)), "c"), ("Paste", #selector(NSText.paste(_:)), "v"), ("Select All", #selector(NSText.selectAll(_:)), "a")])
    let view = add("View", [("Back", #selector(goBack), "["), ("Forward", #selector(goForward), "]"), nil,
      ("Reload", #selector(reload), "r"), nil, ("Actual Size", #selector(actual), "0"), ("Zoom In", #selector(larger), "="),
      ("Zoom Out", #selector(smaller), "-")])
    for i in view.items where i.action != nil { i.target = self }
    NSApp.windowsMenu = add("Window", [("Minimize", #selector(NSWindow.performMiniaturize(_:)), "m"), ("Zoom", #selector(NSWindow.performZoom(_:)), ""),
      ("Enter Full Screen", #selector(NSWindow.toggleFullScreen(_:)), "f")])
    if let fs = NSApp.windowsMenu?.items.first(where: { $0.action == #selector(NSWindow.toggleFullScreen(_:)) }) { fs.keyEquivalentModifierMask = [.command, .control] }
    return bar
  }

  func validateMenuItem(_ menuItem: NSMenuItem) -> Bool {
    if menuItem.action == #selector(myFilm) { menuItem.state = example == nil ? .on : .off; return true }
    if menuItem.action == #selector(openExample) { menuItem.state = example != nil ? .on : .off; return true }
    if menuItem.action == #selector(goBack) { return loaded && web.canGoBack }
    if menuItem.action == #selector(goForward) { return loaded && web.canGoForward }
    if menuItem.action == #selector(openInBrowser) { return port != nil && keys != nil }
    if menuItem.action == #selector(openSettings) { return loaded }
    return true
  }

  #if CHECK
  // What a check asks of the app, by name (mac/check.mjs): the same things a person does, without a hand
  // on the mouse and without taking the screen.
  func asked(_ what: String, _ arg: String, _ done: @escaping (Any) -> Void) {
    switch what {
    case "state":
      menuNeedsUpdate(item.menu!)
      done(["word": ["state": keeper.word.state, "line": keeper.word.line ?? "", "status": keeper.word.status ?? "", "act": keeper.word.act ?? "", "ours": keeper.word.ours ?? false, "port": keeper.word.port ?? 0] as [String: Any],
        "covered": !cover.isHidden, "said": cover.isHidden ? "" : said.stringValue, "under": cover.isHidden ? [] : under.arrangedSubviews.map { ($0 as! NSTextField).stringValue }, "turns": !cover.isHidden && logo.runs, "button": act.isHidden ? "" : act.title, "visible": window.isVisible, "dock": NSApp.activationPolicy() == .regular,
        "page": (web.url?.absoluteString ?? "").replacingOccurrences(of: "#code=.*", with: "", options: .regularExpression), "menu": item.menu!.items.map(\.title), "login": login.on, "noted": Check.noted, "lines": Check.lines,
        "pid": Int(ProcessInfo.processInfo.processIdentifier)] as [String: Any])
    case "shot":
      let write = { (i: NSBitmapImageRep?) in try? i?.representation(using: .png, properties: [:])?.write(to: URL(fileURLWithPath: arg)); done(true) }
      if !cover.isHidden, let v = window.contentView, let r = v.bitmapImageRepForCachingDisplay(in: v.bounds) {
        NSGraphicsContext.saveGraphicsState()
        NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: r)
        window.backgroundColor.setFill()
        v.bounds.fill()
        NSGraphicsContext.restoreGraphicsState()
        v.cacheDisplay(in: v.bounds, to: r)
        return write(r)
      }
      web.takeSnapshot(with: nil) { i, _ in write(i?.tiffRepresentation.flatMap { NSBitmapImageRep(data: $0) }) }
    case "js": web.callAsyncJavaScript(arg, in: nil, in: .page) { r in done((try? r.get()) ?? "failed: \(r)") }
    case "pick":
      menuNeedsUpdate(item.menu!)
      let all = item.menu!.items + NSApp.mainMenu!.items.flatMap { $0.submenu?.items ?? [] }
      guard let i = all.first(where: { $0.title == arg }), let a = i.action else { return done("no such item") }
      done(true)
      // As a click comes in: not from inside a block of the main queue, which quitting waits for.
      RunLoop.main.perform { NSApp.sendAction(a, to: i.target, from: i) }
    case "press": act.performClick(nil); done(!act.isHidden)
    case "close": window.performClose(nil); done(true)
    case "open": _ = applicationShouldHandleReopen(NSApp, hasVisibleWindows: window.isVisible); done(true)
    case "front": applicationDidBecomeActive(Notification(name: NSApplication.didBecomeActiveNotification)); done(true)
    case "link": application(NSApp, open: [URL(string: arg)].compactMap { $0 }); done(true)
    case "folder": Check.folder = arg.isEmpty ? nil : arg; done(true)
    case "apps": Check.apps = (try? JSONDecoder().decode([String: String].self, from: Data(arg.utf8))) ?? [:]; done(true)
    case "woke": NSWorkspace.shared.notificationCenter.post(name: NSWorkspace.didWakeNotification, object: NSWorkspace.shared); done(true)
    default: done("no such question")
    }
  }
  #endif
}

// What a cut0:// address may say: things by cut0's own ids, or a page of a film and a place on it, each by its name in
// the page's own address. Only what is written here goes on to the page, each part written anew, and nothing it can say
// turns anything on. Tested by itself, out of this file (test/app-links.test.mjs).
enum Link {
  static let pages: Set<String> = ["film", "story", "footage", "settings", "review", "sent", "watch", "ideas", "taste", "face-check", "clip-questions", "story-plan", "shots", "shown", "agents", "library", "breakdown", "techniques"]
  private static func fits(_ s: String, _ pattern: String) -> Bool { s.range(of: "\\A(?:\(pattern))\\z", options: .regularExpression) != nil }

  static func place(_ u: URL) -> String? {
    guard u.scheme == "cut0", let c = URLComponents(url: u, resolvingAgainstBaseURL: false), c.query == nil, c.fragment == nil, c.user == nil, c.port == nil else { return nil }
    let parts = c.percentEncodedPath.split(separator: "/", omittingEmptySubsequences: false).dropFirst().map { String($0).removingPercentEncoding ?? "" }
    switch (c.host, parts.count) {
    case ("see", 1): return fits(parts[0], "[bdpsx][0-9]{1,12}(-[bdpsx][0-9]{1,12}){0,11}") ? "see/\(parts[0])" : nil
    case ("p", 1): return fits(parts[0], "p[0-9]{1,12}") ? "p/\(parts[0])" : nil
    case ("x", 1): return fits(parts[0], "x[0-9]{1,12}") ? "x/\(parts[0])" : nil
    case ("at", 1...3):
      guard fits(parts[0], "[a-z0-9][a-z0-9._-]{0,63}"), parts.count < 2 || pages.contains(parts[1]),
        parts.count < 3 || fits(parts[2], "[\\p{L}\\p{N}][\\p{L}\\p{N} ._:&()+-]{0,79}") else { return nil }
      let plain = CharacterSet(charactersIn: "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789._-")
      return "at/" + parts.map { $0.addingPercentEncoding(withAllowedCharacters: plain)! }.joined(separator: "/")
    default: return nil
    }
  }
}

// The agents' own programs on this Mac, by the name macOS gives each: an app keeps what it is to macOS when
// its makers call it something else. The ones cut0 can put its tools into are in src/setup/programs.mjs.
@MainActor enum Agents {
  static let claude = "com.anthropic.claudefordesktop"
  private static let apps = [("claude", claude), ("codex", "com.openai.codex"), ("cursor", "com.todesktop.230313mzl4w4u92")]

  private static func name(_ id: String) -> String? {
    #if CHECK
    return Check.apps[id]
    #else
    guard let u = NSWorkspace.shared.urlForApplication(withBundleIdentifier: id) else { return nil }
    let n = FileManager.default.displayName(atPath: u.path)
    return n.hasSuffix(".app") ? String(n.dropLast(4)) : n
    #endif
  }
  static func here() -> [[String: String]] {
    let code = Engine.find("claude") == nil ? [] : [["id": "claude-code", "name": "Claude Code"]]
    return code + apps.compactMap { id, app in (name(app) ?? (id == "codex" && Engine.find("codex") != nil ? "Codex" : nil)).map { ["id": id, "name": $0] } }
  }
}

#if CHECK
// A build made for checking knows nothing of the person whose Mac it is: without a made-up home, a port
// and a folder to be asked in, it ends before it has looked at anything.
enum Check {
  static let env = ProcessInfo.processInfo.environment
  private static func need(_ n: String) -> String {
    if let v = env[n], !v.isEmpty { return v }
    FileHandle.standardError.write(Data("This is a build for checking. Run it with mac/check.mjs: \(n) is not set.\n".utf8))
    exit(2)
  }
  static let home = need("CUT0_CHECK_HOME"), port = need("CUT0_CHECK_PORT"), talk = URL(fileURLWithPath: need("CUT0_CHECK_TALK"))
  static let path = (env["CUT0_CHECK_PATH"] ?? "").split(separator: ":").map(String.init)
  static let borrowed = env["CUT0_CHECK_BORROWED"] == "1"
  static var folder: String?
  static var noted = ""
  // Every line the window said, since one may stand there for a moment only.
  static var lines: [String] = []
  // The apps that are on the made-up Mac, by what they are to macOS.
  static var apps: [String: String] = [:]

  // The switch for opening at login, as a file: the Mac's own is never touched by a check.
  struct Login: AtLogin {
    private let file = Check.home + "/opens-at-login"
    var on: Bool { FileManager.default.fileExists(atPath: file) }
    func turn(_ on: Bool) throws { if on { try Data().write(to: URL(fileURLWithPath: file)) } else { try FileManager.default.removeItem(atPath: file) } }
  }

  // Questions are files by number, and so are the answers: they outlast an app that opens itself again.
  static func listen(_ app: App) {
    func next() {
      let names = Set((try? FileManager.default.contentsOfDirectory(atPath: talk.path)) ?? [])
      if let n = names.compactMap({ $0.hasSuffix(".ask") ? Int($0.dropLast(4)) : nil }).filter({ !names.contains("\($0).answer") }).min(),
        let d = try? Data(contentsOf: talk.appendingPathComponent("\(n).ask")), let q = try? JSONDecoder().decode([String].self, from: d) {
        return app.asked(q[0], q[1]) { a in
          let d = (try? JSONSerialization.data(withJSONObject: ["is": a])) ?? Data("{}".utf8)
          try? d.write(to: talk.appendingPathComponent("\(n).answer"), options: .atomic)
          DispatchQueue.main.async(execute: next)
        }
      }
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.05, execute: next)
    }
    next()
  }
}
#endif

#if CHECK
_ = (Check.home, Check.port, Check.talk)
#endif
let app = NSApplication.shared
let delegate = App()
app.delegate = delegate
app.setActivationPolicy(.regular)
app.run()
