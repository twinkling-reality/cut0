export function h(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k === 'text') e.textContent = v;
    else if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'style') Object.assign(e.style, v);
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat()) if (k != null && k !== false) e.append(k);
  return e;
}

export function only(root, line, action = null) {
  if (!action) {
    root.replaceChildren(h('p', { class: 'only', text: line }));
    return;
  }
  root.replaceChildren(h('div', { class: 'only' }, h('p', { text: line }), h('button', { type: 'button', class: 'only-action', text: action.label, onclick: action.onClick })));
}
