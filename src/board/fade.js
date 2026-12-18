// A list longer than its box (board.css .scroll-fade): it fades at its foot while more is below,
// and at its head once scrolled, so nothing is cut through by either edge and a list that fits
// fades nowhere. Call it after each drawing of the box; it listens to the box's scroll once.
const watched = new WeakSet();
export function fadeHead(box) {
  const set = () => {
    box.toggleAttribute('data-scrolled', box.scrollTop > 0.5);
    box.toggleAttribute('data-more', box.scrollTop + box.clientHeight < box.scrollHeight - 0.5);
  };
  if (!watched.has(box)) { watched.add(box); box.addEventListener('scroll', set, { passive: true }); }
  set();
  return box;
}
