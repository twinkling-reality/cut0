// What the made-up clips are drawn with, in a page: kit(ctx) gives the places, the things and the people of clips.mjs.
export function kit(c, W, H) {
  const box = (x, y, w, h, f) => { c.fillStyle = f; c.fillRect(x, y, w, h); };
  const disc = (x, y, r, f) => { c.fillStyle = f; c.beginPath(); c.arc(x, y, r, 0, 7); c.fill(); };
  const line = (p, w, s) => { c.strokeStyle = s; c.lineWidth = w; c.lineCap = 'round'; c.lineJoin = 'round'; c.beginPath(); p.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y))); c.stroke(); };
  const cloud = (x, y) => { for (const [a, b, r] of [[0, 0, 16], [18, -6, 20], [38, 0, 15]]) disc(x + a, y + b, r, '#fff'); };
  const tree = (x, y, s = 1) => { box(x - 6 * s, y - 60 * s, 12 * s, 60 * s, '#754'); disc(x, y - 80 * s, 36 * s, '#3a7a3a'); disc(x - 22 * s, y - 62 * s, 26 * s, '#347034'); disc(x + 22 * s, y - 62 * s, 26 * s, '#408040'); };
  const k = {
    // What draws does, moved to the side: a camera that turns.
    moved(by, draws) { c.save(); c.translate(by, 0); c.beginPath(); c.rect(0, 0, W, H); c.clip(); draws(); c.restore(); },
    beach(shift = 0, t = 0) { box(0, 0, W, 130, '#9bd3f0'); cloud(90 - (shift % 60), 50); cloud(430 - (shift % 60), 36); box(0, 130, W, 80, '#2b7fb0'); for (let i = 0; i < 9; i++) line([[i * 80 - 40 + 20 * Math.sin(t + i), 150 + (i % 3) * 18], [i * 80 + 20 * Math.sin(t + i), 146 + (i % 3) * 18]], 2, '#cfe9f5'); box(0, 205, W, 155, '#ecd9a0'); },
    river() { box(0, 0, W, 180, '#a9dcb4'); tree(70, 180); tree(560, 180); tree(330, 176, 0.8); box(0, 180, W, 180, '#3f93b8'); for (let i = 0; i < 12; i++) line([[i * 60, 260 + (i % 4) * 24], [i * 60 + 30, 256 + (i % 4) * 24]], 2, '#a8d8ea'); box(60, 226, 520, 26, '#7a5230'); disc(60, 239, 13, '#94683f'); },
    station() { box(0, 0, W, H, '#cfd4d8'); for (let i = 0; i < 5; i++) box(30 + i * 130, 60, 80, 90, '#8fb4c8'); box(0, 310, W, 50, '#8a8f94'); box(0, 306, W, 5, '#f0c400'); },
    park() { box(0, 0, W, 200, '#a8dcf2'); cloud(120, 50); box(0, 200, W, 160, '#79b85a'); tree(80, 215); tree(590, 220, 1.1); },
    room(on) { box(0, 0, W, H, on ? '#f3e3c3' : '#1b1b26'); box(70, 60, 110, 90, on ? '#9cc9e6' : '#2a3048'); box(0, 300, W, 60, on ? '#a9784a' : '#241d1a'); if (on) { line([[330, 0], [330, 30]], 3, '#444'); disc(330, 42, 16, '#ffef9a'); } },
    hills(s) { box(0, 0, W, H, '#bfe3f5'); for (const [f, y, a, v] of [['#8fb6a0', 190, 40, 0.4], ['#6b9c76', 240, 34, 0.7], ['#4c8055', 290, 26, 1]]) { c.fillStyle = f; c.beginPath(); c.moveTo(0, H); for (let x = 0; x <= W; x += 8) c.lineTo(x, y + a * Math.sin((x + s * v) / 90) + a / 2 * Math.sin((x + s * v) / 37)); c.lineTo(W, H); c.fill(); } },
    table(x, y) { box(x - 90, y - 30, 180, 12, '#7a4a22'); box(x - 80, y - 20, 10, 60, '#7a4a22'); box(x + 70, y - 20, 10, 60, '#7a4a22'); disc(x, y - 36, 16, '#fff'); },
    sandwich(x, y) { box(x - 16, y - 8, 32, 6, '#d9a45b'); box(x - 17, y - 2, 34, 4, '#5cb040'); box(x - 16, y + 2, 32, 6, '#d9a45b'); },
    cup(x, y) { box(x - 7, y - 10, 14, 20, '#fff'); box(x - 8, y - 12, 16, 4, '#a33'); },
    cake(x, y, t) { box(x - 34, y, 68, 40, '#f7b6c8'); box(x - 34, y, 68, 10, '#fff'); for (const d of [-20, 0, 20]) { box(x + d - 2, y - 16, 4, 16, '#49c'); disc(x + d, y - 20 + Math.sin(t * 9 + d), 4, '#fa3'); } },
    ball(x, y) { disc(x, y, 17, '#fff'); disc(x, y, 6, '#222'); c.strokeStyle = '#222'; c.lineWidth = 2; c.beginPath(); c.arc(x, y, 17, 0, 7); c.stroke(); },
    boat(x, y) { c.fillStyle = '#b33'; c.beginPath(); c.moveTo(x - 40, y); c.lineTo(x + 40, y); c.lineTo(x + 26, y + 18); c.lineTo(x - 26, y + 18); c.fill(); line([[x, y], [x, y - 60]], 4, '#643'); c.fillStyle = '#fff'; c.beginPath(); c.moveTo(x + 3, y - 58); c.lineTo(x + 36, y - 8); c.lineTo(x + 3, y - 8); c.fill(); },
    dot(x, y, f) { disc(x, y, 11, f); },
    hat(x, y) { box(x - 22, y - 4, 44, 5, '#5a3a1a'); box(x - 12, y - 20, 24, 17, '#7a4f25'); },
    dog(x, y, t) { const s = Math.sin(t * 20) * 9; box(x - 26, y - 34, 52, 18, '#8a5a2b'); for (const d of [-20, 18]) { line([[x + d, y - 18], [x + d + s, y]], 6, '#8a5a2b'); line([[x + d, y - 18], [x + d - s, y]], 6, '#7a4d22'); } disc(x - 32, y - 40, 12, '#8a5a2b'); line([[x - 28, y - 48], [x - 22, y - 34]], 7, '#5a3818'); disc(x - 42, y - 38, 4, '#111'); line([[x + 26, y - 32], [x + 40, y - 46]], 5, '#8a5a2b'); },
    rain(t) { box(0, 0, W, 310, '#8d99a6'); box(0, 310, W, 50, '#5f6b63'); for (let i = 0; i < 70; i++) { const x = (i * 97 + 13) % W; const y = (i * 53 + t * 420) % H; line([[x, y], [x - 5, y + 14]], 1.5, '#c9d6e2'); } },
    umbrella(x, y, a) { c.save(); c.translate(x, y); c.rotate(a); line([[0, 0], [0, 78]], 4, '#333'); c.fillStyle = '#c22'; c.beginPath(); c.arc(0, 0, 62, Math.PI, 0); c.fill(); c.restore(); },
    cliff() { box(0, 0, W, 220, '#a8dcf2'); cloud(420, 50); box(0, 220, W, 140, '#2f86b3'); for (let i = 0; i < 10; i++) line([[240 + i * 44, 270 + (i % 3) * 26], [262 + i * 44, 267 + (i % 3) * 26]], 2, '#b6e0f0'); box(0, 170, 220, 190, '#8a7a66'); box(0, 164, 220, 10, '#6aa14f'); },
    gift(x, y) { box(x - 18, y - 14, 36, 30, '#e23'); box(x - 3, y - 14, 6, 30, '#fc3'); box(x - 18, y - 2, 36, 5, '#fc3'); disc(x - 6, y - 18, 6, '#fc3'); disc(x + 6, y - 18, 6, '#fc3'); },
    rope(x, y, a) { c.strokeStyle = '#b22'; c.lineWidth = 4; c.beginPath(); c.ellipse(x, y, 62, Math.abs(80 * Math.cos(a)) + 4, 0, Math.cos(a) > 0 ? 0 : Math.PI, Math.cos(a) > 0 ? Math.PI : 7 - 0.72); c.stroke(); },
    bird(x, y, t) { const f = Math.sin(t * 22) * 22; c.fillStyle = '#fff'; c.beginPath(); c.ellipse(x, y, 24, 10, 0, 0, 7); c.fill(); line([[x - 4, y], [x + 4, y - 14 - f], [x + 30, y - 24 - f]], 8, '#e8e8e8'); disc(x - 24, y - 5, 8, '#fff'); disc(x - 27, y - 7, 2, '#111'); line([[x - 31, y - 4], [x - 42, y - 1]], 4, '#f90'); },
    splash(x, y, u) { for (let i = 0; i < 14; i++) { const a = -Math.PI * (i + 0.5) / 14; const r = 30 + 60 * Math.sin(u * Math.PI); disc(x + Math.cos(a) * r, y + Math.sin(a) * r, 6, '#e8f7ff'); } c.strokeStyle = '#e8f7ff'; c.lineWidth = 3; c.beginPath(); c.ellipse(x, y, 40 + 50 * u, 10 + 8 * u, 0, 0, 7); c.stroke(); },
    head(x, y, { hair = '#321', long = false, mouth = 'smile', big = 1 } = {}) {
      if (long) box(x - 19 * big, y - 8 * big, 38 * big, 40 * big, hair); disc(x, y - 4 * big, 20 * big, hair); disc(x, y + 1 * big, 17 * big, '#f1c9a5'); box(x - 17 * big, y - 17 * big, 34 * big, 10 * big, hair);
      disc(x - 6 * big, y - 1 * big, 2.4 * big, '#222'); disc(x + 6 * big, y - 1 * big, 2.4 * big, '#222');
      if (mouth === 'open') disc(x, y + 9 * big, 5 * big, '#8a1f1f'); else { c.strokeStyle = '#8a1f1f'; c.lineWidth = 2; c.beginPath(); if (mouth === 'smile') c.arc(x, y + 5 * big, 6 * big, 0.3, 2.8); else { c.moveTo(x - 5, y + 9 * big); c.lineTo(x + 5, y + 9 * big); } c.stroke(); }
    },
    // x, y: where the feet are. arms: how far each is turned from hanging down, the left and the right one. lean: how far it is tipped over.
    man(x, y, { shirt = '#26a', hair = '#321', long = false, arms = [0.2, -0.2], step = 0, lean = 0, mouth = 'smile', big = 1, dim = false } = {}) {
      c.save(); c.translate(x, y); c.rotate(lean); c.scale(big, big); if (dim) c.globalAlpha = 0.35;
      line([[-7, -52], [-8 - 14 * step, 0]], 11, '#334'); line([[7, -52], [8 + 14 * step, 0]], 11, '#334');
      const arm = (sx, a) => line([[sx, -100], [sx + 44 * Math.sin(a), -100 + 44 * Math.cos(a)]], 9, '#f1c9a5');
      box(-19, -108, 38, 60, shirt); arm(-18, arms[0] < 0 ? arms[0] : -arms[0]); arm(18, arms[1]); k.head(0, -128, { hair, long, mouth }); c.restore();
    },
  };
  return k;
}
