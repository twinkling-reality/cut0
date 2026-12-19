// What a saved answer depends on beside the log and the question: who reads it. Two readers whose key,
export function readerKey(reader, project) {
  if (!reader || reader.owner) return 'O';
  const seen = (cls) => Number(!!reader.seen?.(project, cls));
  const speech = typeof reader.speechSeen === 'function' ? Number(!!reader.speechSeen(project, 'P')) : '-';
  return `A${seen('D')}${seen('P')}${speech}`;
}
