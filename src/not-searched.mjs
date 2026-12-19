// The one line a search gives when it did not look in what the owner keeps from the chat that asked.
// Without it an empty answer reads as "there is none". It is made from the film's settings, the chat's
// key and the shape of the question, never from what was found or is there: an answer that changed
// with that would tell the chat what was said, one word at a time.
const NAMES = { speech: 'what people say', words: "the owner's private words", records: 'private records' };

// what: what the search covers and this chat may not read: 'speech' (share.speech), 'words'
// and 'records' (share.private). project: whether the search named one: class P is searched in one film at
// a time. because: 'key' when the key itself reads no class P, 'film' when the chat works in another
// film, whatever the owner shares. Null with nothing left out.
export function notSearched(what, { project = true, because = null } = {}) {
  const names = Object.keys(NAMES).filter((k) => what.includes(k)).map((k) => NAMES[k]);
  if (!names.length) return null;
  const list = names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0];
  const [are, them] = names.length > 1 || names[0] !== NAMES.speech ? ['are', 'them'] : ['is', 'it'];
  const said = `${list[0].toUpperCase()}${list.slice(1)} ${are} not searched`;
  if (because === 'key') return `${said}: this key may not read ${them}.`;
  if (!project) return `${said} without a project: name one.`;
  if (because === 'film') return `${said}: your work is in another film, and only this film's chats read ${them}.`;
  return `${said}: the owner has not shared ${them} for this film.`;
}
