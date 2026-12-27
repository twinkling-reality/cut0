// Plays a list of notes (notesFor in src/song-cut-songs.mjs) with the sampled General MIDI sounds that every Mac has, to measure the
// cutting of songs on real instruments: song-instruments <notes.json> <out.wav>. Used by scripts/song-cut-eval.mjs alone.
import AVFoundation
import AudioToolbox
struct Note: Decodable { let t: Double; let d: Double; let ch: Int; let p: Int; let v: Int }
struct Song: Decodable { let seconds: Double; let programs: [String: Int]; let volumes: [String: Int]?; let notes: [Note]; let reverb: Int? }
let song = try JSONDecoder().decode(Song.self, from: Data(contentsOf: URL(fileURLWithPath: CommandLine.arguments[1])))
let rate = 44100.0
let engine = AVAudioEngine()
let desc = AudioComponentDescription(componentType: kAudioUnitType_MusicDevice, componentSubType: kAudioUnitSubType_DLSSynth, componentManufacturer: kAudioUnitManufacturer_Apple, componentFlags: 0, componentFlagsMask: 0)
let synth = AVAudioUnitMIDIInstrument(audioComponentDescription: desc)
engine.attach(synth)
let fmt = AVAudioFormat(standardFormatWithSampleRate: rate, channels: 2)!
engine.connect(synth, to: engine.mainMixerNode, format: fmt)
try engine.enableManualRenderingMode(.offline, format: fmt, maximumFrameCount: 64)
try engine.start()
for (c, p) in song.programs { synth.sendProgramChange(UInt8(p), onChannel: UInt8(c)!) }
for (c, v) in song.volumes ?? [:] { synth.sendController(7, withValue: UInt8(v), onChannel: UInt8(c)!) }
for c in 0..<16 { synth.sendController(91, withValue: UInt8(song.reverb ?? 40), onChannel: UInt8(c)) }
var ev = [(Double, UInt8, UInt8, UInt8, Bool)]()
for n in song.notes { ev.append((n.t, UInt8(n.ch), UInt8(n.p), UInt8(max(1, min(127, n.v))), true)); ev.append((n.t + n.d, UInt8(n.ch), UInt8(n.p), 0, false)) }
ev.sort { $0.0 == $1.0 ? (!$0.4 && $1.4) : $0.0 < $1.0 }
var i = 0; var peak: Float = 0
// In a function of its own, so that the file is closed when it is over.
func play() throws {
  let out = try AVAudioFile(forWriting: URL(fileURLWithPath: CommandLine.arguments[2]), settings: [AVFormatIDKey: kAudioFormatLinearPCM, AVSampleRateKey: rate, AVNumberOfChannelsKey: 2, AVLinearPCMBitDepthKey: 16, AVLinearPCMIsFloatKey: false], commonFormat: .pcmFormatFloat32, interleaved: false)
  let buf = AVAudioPCMBuffer(pcmFormat: engine.manualRenderingFormat, frameCapacity: 64)!
  var at = 0.0
  while at < song.seconds {
    while i < ev.count && ev[i].0 <= at { let e = ev[i]; if e.4 { synth.startNote(e.2, withVelocity: e.3, onChannel: e.1) } else { synth.stopNote(e.2, onChannel: e.1) }; i += 1 }
    let st = try engine.renderOffline(64, to: buf)
    guard st == .success else { print("status \(st.rawValue)"); break }
    for c in 0..<2 { let p = buf.floatChannelData![c]; for k in 0..<Int(buf.frameLength) { peak = max(peak, abs(p[k])) } }
    try out.write(from: buf)
    at += 64 / rate
  }
}
try play()
print("{\"peak\": \(peak), \"events\": \(i)}")
