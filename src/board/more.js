// A text that is longer than its place and opens at a press. What can be pressed says so without the pointer: while some
// of it is cut off, "More" stands at its end, as the last word of it (style: board.css .has-more). `el` is the button with
// the text; its class for all of it is `whole`. Measured when it gets its place and whenever that changes.
const watched = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver((seen) => { for (const { target } of seen) measure(target); });
function measure(el) {
  const open = el.classList.contains(el.dataset.whole);
  el.classList.toggle('has-more', !open && el.scrollHeight > el.clientHeight + 1);
}
export function opensLonger(el, whole) {
  el.dataset.whole = whole;
  el.addEventListener('click', () => queueMicrotask(() => measure(el)));
  watched?.observe(el);
  return el;
}
