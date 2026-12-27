// Draws words for made-up clips (marked-clips-made.mjs), for the tests alone.
//   swift draw-words.swift <folder>    each line in: name|words|font|size|weight; out: <name>.pgm, white words on black
import AppKit

let out = CommandLine.arguments[1]
while let line = readLine() {
    let p = line.components(separatedBy: "|"); let size = CGFloat(Double(p[3])!)
    let font = p[2] == "system" ? NSFont.systemFont(ofSize: size, weight: p[4] == "bold" ? .bold : .regular) : NSFont(name: p[2], size: size)!
    let text = NSAttributedString(string: p[1].replacingOccurrences(of: "\\n", with: "\n"), attributes: [.font: font, .foregroundColor: NSColor.white])
    let b = text.boundingRect(with: NSSize(width: 4000, height: 2000), options: [.usesLineFragmentOrigin]); let w = Int(ceil(b.width)) + 4; let h = Int(ceil(b.height)) + 4
    let ctx = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w, space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGImageAlphaInfo.none.rawValue)!
    NSGraphicsContext.current = NSGraphicsContext(cgContext: ctx, flipped: false); text.draw(with: NSRect(x: 2, y: 2, width: w - 4, height: h - 4), options: [.usesLineFragmentOrigin])
    var d = Data("P5 \(w) \(h) 255\n".utf8); d.append(Data(bytes: ctx.data!, count: w * h)); try! d.write(to: URL(fileURLWithPath: "\(out)/\(p[0]).pgm"))
}
