// Clips whose pictures are over before the clip is, made with ffmpeg: a sound that goes on longer, a varying rate whose last picture comes
// early, a file that was cut off; one with a hole in its middle, which goes on after it; and a whole one.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const ff = (...a) => execFileSync('nice', ['-n', '15', 'ffmpeg', '-nostdin', '-v', 'error', '-y', ...a]);
const film = (at, s, sound, ...more) => ff('-f', 'lavfi', '-i', `testsrc2=s=1280x720:r=30:d=${s}`, '-f', 'lavfi', '-i', `sine=d=${sound}`, ...more, '-c:v', 'libx264', '-preset', 'ultrafast', '-g', '30', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-movflags', '+faststart', at);
const cutOff = (from, to) => fs.writeFileSync(to, fs.readFileSync(from).subarray(0, Math.round(fs.statSync(from).size * 0.6)));

export function shortClips(folder, which = ['whole', 'sound', 'varying', 'cut']) {
  const at = (n) => path.join(folder, `${n}.mp4`); const whole = path.join(path.dirname(folder), 'whole.mp4'); film(whole, 10, 10);
  if (which.includes('whole')) fs.copyFileSync(whole, at('whole'));
  if (which.includes('sound')) film(at('sound'), 4, 9);
  if (which.includes('varying')) film(at('varying'), 8, 8, '-vf', "select='lt(t,3)'", '-fps_mode', 'vfr');
  if (which.includes('cut')) cutOff(whole, at('cut'));
  return at;
}
