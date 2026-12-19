// A text as it goes into the log or onto the terminal. Names of files and folders, and the errors that
// quote them, hold whatever a person or a program put there: a line break in one stands in from the
// edge, so that no line but cut0's own starts with a date, and a character that moves the cursor, turns
// the writing around or shows nothing is spelled out.
const spelled = (c) => `\\u${c.codePointAt(0).toString(16).padStart(4, '0')}`;
export const logText = (text) => String(text).replace(/\r\n/g, '\n')
  .replace(/[^\P{Cc}\n\t]|[\u2028\u2029]|\p{Bidi_Control}/gu, spelled).replace(/\n/g, '\n    ');
