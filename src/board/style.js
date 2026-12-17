// The style page: writes each token's value, read from board.css, under the element that uses it,
const css = getComputedStyle(document.documentElement);
for (const e of document.querySelectorAll('[data-token]')) {
  e.textContent = e.dataset.token.split(' ').map((name) => css.getPropertyValue(name).trim()).join('; ');
}
