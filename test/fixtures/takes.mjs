// A program that takes so many MB of memory and keeps them: node takes.mjs <MB> [<MB a step>]
const want = Number(process.argv[2]) * 1048576;
const step = Number(process.argv[3] ?? 32) * 1048576;
const held = [];
let has = 0;
const more = () => {
  if (has >= want) { console.log('has it'); return; }
  held.push(Buffer.alloc(step, 1 + (held.length % 250)));
  has += step;
  setTimeout(more, 10);
};
more();
setTimeout(() => {}, 30000);
