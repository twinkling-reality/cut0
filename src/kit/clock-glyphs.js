// The digits of the running clock on a phone copy, drawn by macOS in its own type: ffmpeg as Homebrew
// builds it draws no text.
//   osascript -l JavaScript clock-glyphs.js <height of the type in pixels> <png to write>
// Writes one row of 0123456789:. in white on nothing and answers {"h", "w": [the width of each]}.
ObjC.import('AppKit');
function run(argv) {
  const size = Math.max(8, Math.min(200, Number(argv[0]) || 36));
  const attrs = $({ NSFont: $.NSFont.monospacedDigitSystemFontOfSizeWeight(size, 0.3), NSColor: $.NSColor.whiteColor });
  const boxes = [...'0123456789:.'].map((ch) => ({ s: $(ch), box: $(ch).sizeWithAttributes(attrs) }));
  const w = boxes.map((b) => Math.ceil(b.box.width));
  const h = Math.ceil(Math.max(...boxes.map((b) => b.box.height)));
  const rep = $.NSBitmapImageRep.alloc.initWithBitmapDataPlanesPixelsWidePixelsHighBitsPerSampleSamplesPerPixelHasAlphaIsPlanarColorSpaceNameBytesPerRowBitsPerPixel($(), w.reduce((a, b) => a + b, 0), h, 8, 4, true, false, $('NSDeviceRGBColorSpace'), 0, 0);
  $.NSGraphicsContext.setCurrentContext($.NSGraphicsContext.graphicsContextWithBitmapImageRep(rep));
  let x = 0;
  boxes.forEach((b, i) => { b.s.drawAtPointWithAttributes($.NSMakePoint(x, 0), attrs); x += w[i]; });
  $.NSGraphicsContext.currentContext.flushGraphics;
  const png = rep.representationUsingTypeProperties($.NSBitmapImageFileTypePNG, $({}));
  if (!png.writeToFileAtomically($(argv[1]), true)) throw new Error('the digits could not be written');
  return JSON.stringify({ h, w });
}
