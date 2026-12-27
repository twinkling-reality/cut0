// Names on a picture page, drawn by macOS in its own type, in any script: ffmpeg as Homebrew builds it draws no text.
//   osascript -l JavaScript label-glyphs.js <a file with {"size", "wide", "labels": [...]}> <png to write>
// Writes one label under the other in white on nothing, each line as high as the others, and answers {"h", "w": [the width of
// each]}. One that is wider than wide loses letters in its middle: the end of a file's name is what tells it from the next.
ObjC.import('AppKit');
function run(argv) {
  const asked = JSON.parse($.NSString.stringWithContentsOfFileEncodingError($(argv[0]), $.NSUTF8StringEncoding, $()).js);
  const size = Math.max(8, Math.min(200, Number(asked.size) || 16)); const wide = Math.ceil(asked.wide);
  const cut = $.NSMutableParagraphStyle.alloc.init; cut.setLineBreakMode($.NSLineBreakByTruncatingMiddle);
  const attrs = $({ NSFont: $.NSFont.systemFontOfSizeWeight(size, 0.3), NSColor: $.NSColor.whiteColor, NSParagraphStyle: cut });
  const boxes = asked.labels.map((text) => ({ s: $(text), box: $(text).sizeWithAttributes(attrs) }));
  const w = boxes.map((b) => Math.min(wide, Math.ceil(b.box.width))); const h = Math.ceil(Math.max(size, ...boxes.map((b) => b.box.height)));
  const rep = $.NSBitmapImageRep.alloc.initWithBitmapDataPlanesPixelsWidePixelsHighBitsPerSampleSamplesPerPixelHasAlphaIsPlanarColorSpaceNameBytesPerRowBitsPerPixel($(), wide, h * boxes.length, 8, 4, true, false, $('NSDeviceRGBColorSpace'), 0, 0);
  $.NSGraphicsContext.setCurrentContext($.NSGraphicsContext.graphicsContextWithBitmapImageRep(rep));
  boxes.forEach((b, i) => b.s.drawInRectWithAttributes($.NSMakeRect(0, (boxes.length - 1 - i) * h, wide, h), attrs));
  $.NSGraphicsContext.currentContext.flushGraphics;
  const png = rep.representationUsingTypeProperties($.NSBitmapImageFileTypePNG, $({}));
  if (!png.writeToFileAtomically($(argv[1]), true)) throw new Error('the names could not be written');
  return JSON.stringify({ h, w });
}
