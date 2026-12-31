// Made-up clips with a turn planted in some and none in the others, for run.mjs to ask the model on this Mac about. Nobody in
// them is real: figures drawn by a program, voices of macOS. `turn` is the span in which it turns, null where all goes on as
// it began; `says` what is said, by which voice and when; `kinds` what somebody could rightly call it; `has` words of which the
// account of it needs one. Every clip draws itself: draw(k, t) with the kit of page.js.
// CLIPS were looked at while it was written. OTHERS were drawn afterwards, and nothing was changed for them: their numbers are the honest ones.
export const W = 640; export const H = 360; export const FPS = 10;

export const CLIPS = [
  { id: 'gull', dur: 11, turn: [5.0, 5.9], kinds: ['trouble', 'joke'], has: ['bird', 'gull', 'steal', 'takes', 'snatch', 'grab'], draw: `
    k.beach(); const got = t > 5.4; const up = t > 5.9 ? 1 : 0;
    k.man(300, 300, { shirt: '#d33', hair: '#632', arms: up ? [-2.6 + 0.2 * Math.sin(t * 9), 2.6] : [0.3, 1.3], mouth: up ? 'open' : 'smile' });
    if (!got) k.sandwich(352, 212);
    if (t > 4.7 && t < 6.6) { const u = (t - 4.7) / 0.7; const x = u < 1 ? 640 - u * 285 : 355 - (u - 1) * 260; const y = u < 1 ? 40 + u * 160 : 200 - (u - 1) * 120; k.bird(x, y, t); if (got) k.sandwich(x, y + 20); }` },
  { id: 'fall', dur: 12, turn: [6.2, 7.2], says: [{ at: 2.0, voice: 'Daniel', text: 'I never fall off this log. Never.' }], kinds: ['joke', 'trouble', 'daring'], has: ['fall', 'fell', 'slip', 'water', 'splash', 'tumbl'], draw: `
    k.river(); const x = 180 + Math.min(t, 6.2) * 32; const d = Math.max(0, Math.min(1, (t - 6.2) / 0.7));
    if (d < 1) k.man(x + d * 25, 226 + d * 110, { shirt: '#26a', hair: '#111', lean: d * 1.3, arms: [-1.5 - 0.3 * Math.sin(t * 5), 1.5 + 0.3 * Math.sin(t * 5)], step: d ? 0 : Math.sin(t * 6) });
    if (t > 6.9) k.splash(x + 25, 300, Math.min(1, (t - 6.9) * 1.5)); if (t > 8) k.head(x + 25, 296, { hair: '#111' });` },
  { id: 'hug', dur: 11, turn: [5.6, 6.8], kinds: ['tender'], has: ['hug', 'embrac', 'meet', 'arms'], draw: `
    k.station(); const u = Math.max(0, Math.min(1, (t - 3.2) / 2.6)); const e = t > 5.8;
    k.man(90 + u * 205, 310, { shirt: '#293', hair: '#a62', arms: e ? [1.4, 1.6] : [0.3, -0.3], step: u > 0 && u < 1 ? Math.sin(t * 9) : 0, mouth: 'smile' });
    k.man(560 - u * 212, 310, { shirt: '#c4a', hair: '#222', long: true, arms: e ? [-1.6, -1.4] : [0.3, -0.3], step: u > 0 && u < 1 ? Math.sin(t * 9) : 0, mouth: 'smile' });` },
  { id: 'ball', dur: 10, turn: [4.6, 5.3], kinds: ['joke', 'trouble'], has: ['ball', 'hit', 'knock', 'drop'], draw: `
    k.park(); const hit = t > 4.9; const d = Math.max(0, Math.min(1, (t - 4.9) / 0.6));
    k.man(420, 310, { shirt: '#e90', hair: '#531', lean: d * 1.45, arms: hit ? [-2, 2] : [0.4, 1.2], mouth: hit ? 'open' : 'smile' });
    if (!hit) k.cup(472, 224); else k.cup(480 + d * 60, 224 + d * 84);
    if (t > 4.2) { const u = Math.min(1, (t - 4.2) / 0.7); k.ball(hit ? 410 - (t - 4.9) * 90 : u * 400, hit ? Math.min(300, 190 + (t - 4.9) * 160) : 250 - Math.sin(u * 3) * 90); }` },
  { id: 'cake', dur: 12, turn: [6.0, 7.0], says: [{ at: 6.2, voice: 'Samantha', text: 'Surprise! Happy birthday!' }], kinds: ['tender', 'ritual', 'wonder', 'joke'], has: ['light', 'surprise', 'cake', 'appear', 'friends', 'dark'], draw: `
    const on = t > 6.1; k.room(on); const x = t < 5 ? 60 + t * 34 : 230;
    if (on) { k.man(420, 310, { shirt: '#2a7', hair: '#742', arms: [-2.7, 2.7], mouth: 'open' }); k.man(520, 310, { shirt: '#c33', hair: '#eb5', long: true, arms: [-2.6, 2.6], mouth: 'open' }); k.cake(340, 262, t); }
    k.man(x, 310, { shirt: '#57c', hair: '#222', dim: !on, arms: on ? [-1.2, 2.2] : [0.2, -0.2], step: t < 5 ? Math.sin(t * 5) : 0, mouth: on ? 'open' : 'flat' });` },
  { id: 'walk', dur: 11, turn: null, draw: `k.beach(t * 12); k.man(150 + t * 26, 300, { shirt: '#d33', hair: '#632', arms: [0.4 * Math.sin(t * 5), -0.4 * Math.sin(t * 5)], step: Math.sin(t * 5), mouth: 'smile' });` },
  { id: 'talk', dur: 12, turn: null, says: [{ at: 1.0, voice: 'Daniel', text: 'So tomorrow we drive to the lake, and then we go home on Sunday.' }, { at: 6.5, voice: 'Daniel', text: 'It is about two hours by car, I think.' }], draw: `
    k.room(true); const m = (t > 1 && t < 5) || (t > 6.5 && t < 9.2); k.man(320, 330, { big: 1.4, shirt: '#26a', hair: '#111', arms: [0.3 + 0.15 * Math.sin(t * 2), -0.3], mouth: m && Math.sin(t * 14) > 0 ? 'open' : 'smile' });` },
  { id: 'waves', dur: 10, turn: null, draw: `k.beach(0, t); k.boat(220 + t * 12, 150 + 3 * Math.sin(t * 2));` },
  { id: 'rope', dur: 11, turn: null, draw: `
    k.park(); const h = Math.abs(Math.sin(t * 5)) * 26; k.man(320, 310 - h, { shirt: '#e4c', hair: '#421', arms: [-0.9, 0.9], mouth: 'smile' }); k.rope(320, 250 - h / 2, t * 10);` },
  { id: 'hills', dur: 10, turn: null, draw: `k.hills(t * 40);` },
  { id: 'eat', dur: 11, turn: null, draw: `
    k.room(true); const b = Math.max(0, Math.sin(t * 1.6)); k.table(320, 300); k.man(320, 320, { shirt: '#393', hair: '#eb5', arms: [0.4, 1.2 + b * 1.1], mouth: b > 0.8 ? 'open' : 'smile' });` },
  { id: 'dance', dur: 11, turn: null, draw: `
    k.park(); for (const [i, c] of ['#d33', '#26a', '#293'].entries()) k.man(200 + i * 120, 310 - 6 * Math.abs(Math.sin(t * 6)), { shirt: c, hair: '#321', arms: [-1.5 + Math.sin(t * 6 + i), 1.5 + Math.sin(t * 6 + i)], step: Math.sin(t * 6), mouth: 'smile' });` },
];

// What the first question got wrong on filmed clips: a camera that turns is no moment, and a sentence can be one. The turn of a
// sentence is where the answer comes, and `because` says that it has to be told as brought about by what is heard.
export const SAID_ONES = [
  { id: 'pan', dur: 11, turn: null, draw: `
    const u = Math.max(0, Math.min(1, (t - 4) / 1.6)); k.moved(-u * 640, () => { k.park(); k.man(300, 310, { shirt: '#26a', hair: '#321', mouth: 'smile' }); });
    k.moved(640 - u * 640, () => { k.beach(0, t); k.boat(330, 160); });` },
  { id: 'pantalk', dur: 12, turn: null, says: [{ at: 1.0, voice: 'Daniel', text: 'Here is the park where we eat, and there is the beach.' }], draw: `
    const u = Math.max(0, Math.min(1, (t - 5) / 1.6)); k.moved(-u * 640, () => { k.park(); k.man(320, 310, { shirt: '#293', hair: '#a62', mouth: t > 1 && t < 4.6 && Math.sin(t * 13) > 0 ? 'open' : 'smile' }); });
    k.moved(640 - u * 640, () => { k.beach(0, t); k.boat(330, 160); });` },
  { id: 'quip', dur: 12, turn: [5.0, 8.4], because: true, says: [{ at: 1.2, voice: 'Daniel', text: 'So, how do you like my beautiful new hat?' }, { at: 5.2, voice: 'Samantha', text: 'It looks like a dead chicken on your head!' }], kinds: ['joke'], has: ['hat', 'joke', 'chicken', 'tease', 'insult', 'laugh', 'answer', 'compar'], draw: `
    k.room(true); const b = Math.sin(t * 13) > 0; const p = t > 1.2 && t < 4; const q = t > 5.2 && t < 7.6; const l = t > 7.6;
    k.man(230, 320, { shirt: '#26a', hair: '#321', arms: [0.2, l ? 2.4 : 0.9], mouth: p && b ? 'open' : l ? 'flat' : 'smile' }); k.hat(230, 178); k.man(410, 320, { shirt: '#c4a', hair: '#eb5', long: true, lean: l ? 0.12 * Math.sin(t * 9) : 0, arms: [l ? -1.2 : -0.2, 0.2], mouth: (q && b) || l ? 'open' : 'smile' });` },
  { id: 'yes', dur: 12, turn: [5.0, 8.0], because: true, says: [{ at: 1.6, voice: 'Daniel', text: 'Will you marry me?' }, { at: 5.2, voice: 'Samantha', text: 'Yes! Yes, of course I will!' }], kinds: ['tender', 'wonder', 'joke'], has: ['yes', 'accept', 'agree', 'propos', 'marry', 'hug', 'happy'], draw: `
    k.park(); const b = Math.sin(t * 13) > 0; const y = t > 5.2; k.man(240, 310, { shirt: '#293', hair: '#321', arms: [0.2, y ? 2.4 : 1.3], mouth: (t > 1.6 && t < 3 && b) || y ? 'open' : 'smile' }); if (!y) k.gift(300, 210);
    k.man(400, 310, { shirt: '#c4a', hair: '#eb5', long: true, arms: [y ? -2.5 : -0.2, y ? 2.5 : 0.2], mouth: y && (t > 7.6 || b) ? 'open' : 'smile' });` },
];

export const OTHERS = [
  { id: 'hat', dur: 11, turn: [5.2, 6.4], kinds: ['joke', 'trouble'], has: ['dog', 'hat', 'runs', 'steal', 'takes', 'chase'], draw: `
    k.park(); const got = t > 5.4; k.man(360, 310, { shirt: '#26a', hair: '#a62', arms: got ? [-0.6, 2.4] : [0.2, -0.2], mouth: got ? 'open' : 'smile' });
    if (!got) k.hat(330, 306); if (t > 4) { const x = got ? 330 - (t - 5.4) * 210 : 640 - (t - 4) * 215; k.dog(x, 312, t); if (got) k.hat(x - 34, 286); }` },
  { id: 'umbrella', dur: 11, turn: [5.0, 6.0], kinds: ['joke', 'trouble'], has: ['umbrella', 'wind', 'flip', 'fl', 'blow', 'away'], draw: `
    k.rain(t); const u = Math.max(0, t - 5.2); k.man(300, 310, { shirt: '#e90', hair: '#321', arms: [0.2, u ? 2.6 : 1.9], mouth: u ? 'open' : 'smile' }); k.umbrella(340 + u * 170, 150 - u * 60, u * 2.4);` },
  { id: 'jump', dur: 12, turn: [6.0, 7.2], says: [{ at: 1.5, voice: 'Daniel', text: 'Okay. Three, two, one.' }], kinds: ['daring', 'joke', 'wonder'], has: ['jump', 'leap', 'dive', 'water', 'splash', 'cliff'], draw: `
    k.cliff(); const u = Math.max(0, Math.min(1, (t - 6) / 1)); if (u < 1) k.man(190 + u * 150, 170 + u * u * 150 - Math.sin(u * 3.1) * 40, { shirt: '#d33', hair: '#111', arms: u ? [-2.4, 2.4] : [0.3, -0.3] });
    if (t > 6.95) k.splash(345, 316, Math.min(1, (t - 6.95) * 1.4)); if (t > 8.2) k.head(345, 312, { hair: '#111' });` },
  { id: 'gift', dur: 12, turn: [5.0, 6.4], says: [{ at: 2.4, voice: 'Samantha', text: 'This is for you.' }], kinds: ['tender', 'wonder', 'ritual'], has: ['gift', 'box', 'present', 'gives', 'hand'], draw: `
    k.room(true); const u = Math.max(0, Math.min(1, (t - 5) / 1)); k.man(230, 320, { shirt: '#c4a', hair: '#eb5', long: true, arms: [0.2, 1.4 - u * 0.9] }); k.man(400, 320, { shirt: '#293', hair: '#321', arms: u >= 1 ? [-1.5, 1.2] : [-0.3, 0.3], mouth: u >= 1 ? 'open' : 'flat' }); k.gift(286 + u * 58, 220);` },
  { id: 'row', dur: 11, turn: null, draw: `k.beach(0, t); k.boat(120 + t * 26, 172 + 2 * Math.sin(t * 3)); k.head(120 + t * 26 - 14, 158, { hair: '#321', big: 0.7 });` },
  { id: 'juggle', dur: 11, turn: null, draw: `k.park(); k.man(320, 310, { shirt: '#26a', hair: '#a62', arms: [-1 - 0.3 * Math.sin(t * 8), 1 + 0.3 * Math.cos(t * 8)] }); for (const i of [0, 1, 2]) { const a = t * 4 + i * 2.1; k.dot(320 + Math.cos(a) * 46, 170 + Math.sin(a) * 60, '#d33'); }` },
  { id: 'story', dur: 13, turn: null, says: [{ at: 0.8, voice: 'Samantha', text: 'We had soup in the evening, and it was fine, and then we slept.' }, { at: 6.8, voice: 'Daniel', text: 'Yes, the soup was fine. I had two bowls of it.' }], draw: `
    k.room(true); const b = Math.sin(t * 13) > 0; const [p, q] = [t > 0.8 && t < 5.2, t > 6.8 && t < 10.5]; k.man(230, 320, { shirt: '#c4a', hair: '#eb5', long: true, mouth: p && b ? 'open' : 'smile' }); k.man(410, 320, { shirt: '#26a', hair: '#111', mouth: q && b ? 'open' : 'smile' });` },
  { id: 'follow', dur: 11, turn: null, draw: `k.hills(t * 60); k.man(320, 340, { shirt: '#e90', hair: '#321', arms: [0.5 * Math.sin(t * 6), -0.5 * Math.sin(t * 6)], step: Math.sin(t * 6) }); k.man(230, 340, { shirt: '#26a', hair: '#111', arms: [-0.5 * Math.sin(t * 6), 0.5 * Math.sin(t * 6)], step: -Math.sin(t * 6) });` },
];

// One line said clearly, and the same under wind. Of the second cut0 has to say that it is unsure (src/footage/doubt.mjs), whether or not it got the words.
const SAID = [{ at: 1.5, voice: 'Moira', text: 'I think your brother forgot his shoes on the boat again.' }];
const TALKS = `k.beach(0, t); k.man(320, 310, { big: 1.2, mouth: t > 1.5 && t < 5.5 && Math.sin(t * 13) > 0 ? 'open' : 'smile' });`;
export const LINES = [
  { id: 'clear', dur: 9, turn: null, clearly: true, says: SAID, draw: TALKS },
  { id: 'wind', dur: 9, turn: null, clearly: false, noise: 0.3, says: SAID, draw: TALKS },
];
