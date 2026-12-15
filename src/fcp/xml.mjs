// A small, strict, non-validating XML parser for the two XML forms a library holds: Motion's OZML
// (effect parameters) and XML property lists. It builds the same tree that Python's
// xml.etree.ElementTree builds for the parts the reader uses: tag, attributes, children, and
// .text (character data before the first child, or null). It refuses what expat refuses in
// practice: mismatched or unclosed tags, junk after the root, undefined entities, control
// characters, "<" in attribute values, duplicate attributes. Declared entities are not supported,
// nor elements nested deeper than DEPTH, so that what reads the tree never runs out of stack.
//
// With { at: true }, each element also says where it is in the text, line ends made "\n" (XML's own
// rule): at.start (its "<"), at.close (where "/>" or ">" ends its start tag), at.end (just past its
// last ">") and at.values (each attribute's value, from just inside its quotes to its closing
// quote), so a writer can change one attribute or element and keep every other byte.

export class XmlError extends Error {}
const DEPTH = 256;

const NAME = /[^\s/>=<"'!?&;]+/y;
const BAD_CHAR = /[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]/;
const ENT = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };

function decodeRefs(s, pos) {
  if (s.indexOf('&') < 0) return s;
  return s.replace(/&([^;&\s<]*);?/g, (m, name) => {
    if (!m.endsWith(';')) throw new XmlError(`bad reference near ${pos}`);
    if (name[0] === '#') {
      const cp = name[1] === 'x' ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
      const ok = /^#(x[0-9a-fA-F]+|[0-9]+)$/.test(name);
      if (!ok || !(cp === 0x9 || cp === 0xa || cp === 0xd || (cp >= 0x20 && cp <= 0xd7ff) || (cp >= 0xe000 && cp <= 0xfffd) || (cp >= 0x10000 && cp <= 0x10ffff))) {
        throw new XmlError(`bad character reference near ${pos}`);
      }
      return String.fromCodePoint(cp);
    }
    if (!(name in ENT)) throw new XmlError(`undefined entity &${name}; near ${pos}`);
    return ENT[name];
  });
}

export function parseXml(input, { at: where = false } = {}) {
  const s = input.replace(/\r\n?/g, '\n');
  let i = 0;
  const n = s.length;
  const err = (msg) => { throw new XmlError(`${msg} at ${i}`); };
  const skipWs = () => { while (i < n && (s[i] === ' ' || s[i] === '\n' || s[i] === '\t')) i++; };

  function misc(allowDoctype) {
    for (;;) {
      skipWs();
      if (s.startsWith('<!--', i)) { const e = s.indexOf('-->', i + 4); if (e < 0) err('unclosed comment'); i = e + 3; continue; }
      if (s.startsWith('<?', i)) {
        if (/^<\?xml[\s?]/i.test(s.slice(i, i + 6))) err('XML declaration not at start');
        const e = s.indexOf('?>', i + 2); if (e < 0) err('unclosed processing instruction'); i = e + 2; continue;
      }
      if (allowDoctype && s.startsWith('<!DOCTYPE', i)) {
        let depth = 0; let j = i + 9;
        for (; j < n; j++) {
          const c = s[j];
          if (c === '[') depth++;
          else if (c === ']') depth--;
          else if (c === '>' && depth <= 0) break;
          else if (c === '"' || c === "'") { const e = s.indexOf(c, j + 1); if (e < 0) err('unclosed doctype'); j = e; }
        }
        if (j >= n) err('unclosed doctype');
        i = j + 1; allowDoctype = false; continue;
      }
      return;
    }
  }

  function readName() {
    NAME.lastIndex = i;
    const m = NAME.exec(s);
    if (!m) err('expected a name');
    i = NAME.lastIndex;
    return m[0];
  }

  function element(depth = 1) {
    if (depth > DEPTH) throw Object.assign(new XmlError(`cut0 reads elements nested up to ${DEPTH} deep, and this file nests them deeper; Final Cut Pro keeps compound and multicam clips by reference, so its own exports nest far less`), { limit: true });
    if (s[i] !== '<') err('expected <');
    const start = i;
    i++;
    const tag = readName();
    const attrs = new Map();
    const values = where ? new Map() : null;
    let close;
    for (;;) {
      const before = i;
      skipWs();
      if (s[i] === '/' && s[i + 1] === '>') {
        close = i;
        i += 2;
        const leaf = { tag, attrs, children: [], text: null };
        if (where) leaf.at = { start, close, end: i, values };
        return leaf;
      }
      if (s[i] === '>') { close = i; i++; break; }
      if (i === before) err('expected whitespace before attribute');
      const name = readName();
      skipWs();
      if (s[i] !== '=') err('expected =');
      i++; skipWs();
      const q = s[i];
      if (q !== '"' && q !== "'") err('expected quoted attribute value');
      const e = s.indexOf(q, i + 1);
      if (e < 0) err('unclosed attribute value');
      const raw = s.slice(i + 1, e);
      if (raw.includes('<')) err('< in attribute value');
      if (BAD_CHAR.test(raw)) err('invalid character in attribute');
      if (attrs.has(name)) err('duplicate attribute');
      attrs.set(name, decodeRefs(raw.replace(/[\n\t]/g, ' '), i));
      values?.set(name, [i + 1, e]);
      i = e + 1;
    }
    const el = { tag, attrs, children: [], text: null };
    if (where) el.at = { start, close, end: null, values };
    let text = null;
    const push = (t) => {
      if (!t) return;
      if (BAD_CHAR.test(t)) err('invalid character');
      if (el.children.length === 0) text = (text ?? '') + t;
    };
    for (;;) {
      if (i >= n) err(`unclosed element <${tag}>`);
      const lt = s.indexOf('<', i);
      if (lt < 0) err(`unclosed element <${tag}>`);
      if (lt > i) {
        const raw = s.slice(i, lt);
        if (raw.includes(']]>')) err(']]> in text');
        push(decodeRefs(raw, i));
        i = lt;
      }
      if (s.startsWith('</', i)) {
        i += 2;
        const close = readName();
        if (close !== tag) err(`mismatched tag </${close}> for <${tag}>`);
        skipWs();
        if (s[i] !== '>') err('expected >');
        i++;
        el.text = text;
        if (where) el.at.end = i;
        return el;
      }
      if (s.startsWith('<!--', i)) { const e = s.indexOf('-->', i + 4); if (e < 0) err('unclosed comment'); i = e + 3; continue; }
      if (s.startsWith('<![CDATA[', i)) { const e = s.indexOf(']]>', i + 9); if (e < 0) err('unclosed CDATA'); push(s.slice(i + 9, e)); i = e + 3; continue; }
      if (s.startsWith('<?', i)) { const e = s.indexOf('?>', i + 2); if (e < 0) err('unclosed processing instruction'); i = e + 2; continue; }
      if (s.startsWith('<!', i)) err('markup declaration inside element');
      if (el.children.length === 0) el.text = text;
      el.children.push(element(depth + 1));
    }
  }

  if (s.startsWith('<?xml')) {
    const e = s.indexOf('?>');
    if (e < 0) err('unclosed XML declaration');
    i = e + 2;
  }
  misc(true);
  if (i >= n) err('no element found');
  const root = element();
  misc(false);
  if (i < n) err('junk after document element');
  return root;
}

// ElementTree-style lookups over direct children
export const find = (el, tag) => el.children.find((c) => c.tag === tag) ?? null;
export const findall = (el, tag) => el.children.filter((c) => c.tag === tag);
export function findtext(el, tag) {
  const c = find(el, tag);
  return c === null ? null : (c.text ?? '');
}
export const attr = (el, name) => (el.attrs.has(name) ? el.attrs.get(name) : null);
