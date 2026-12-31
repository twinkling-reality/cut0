// The words of every page that only holds a message (frame.js only): its one large line, the quiet line
// under it, its button and the second way under that. What is said once the film is on the screen stands
// with what it is about: cut0 itself in the top line (live.js), an address that names nothing with the
// film (links.mjs).
const ANOTHER = 'Another way';
export const PAGES = Object.freeze({
  // Nobody is signed in in this browser (sign-in.js).
  // openApp: where the Mac app is, which knows its person (at-place.js appLink).
  openApp: { title: 'Open this in cut0', line: 'This browser is not signed in. The app needs no sign-in.', button: 'Open In App', more: 'Sign In' },
  signIn: { title: 'Sign in to cut0', line: 'Your Mac asks you to allow this browser.', button: 'Sign In', more: ANOTHER },
  asking: { title: 'Press Allow on your Mac', number: (n) => `The window shows ${n}.`, more: ANOTHER },
  late: { title: 'That took too long', button: 'Try Again', more: ANOTHER },
  refused: { title: 'Not allowed', button: 'Try Again', more: ANOTHER },
  tooMany: { title: 'Too many tries', again: (minutes) => `Try again in ${minutes} minute${minutes === 1 ? '' : 's'}.`, button: ANOTHER },
  noWindow: { title: 'This Mac cannot ask you', line: 'Nobody is logged in at its screen.', button: ANOTHER },
  elsewhere: { title: 'Another browser is signing in', line: 'Answer the window on your Mac first.', button: 'Try Again', more: ANOTHER },
  passkey: { title: 'Sign in to cut0', button: 'Use Passkey', more: ANOTHER },
  passkeyFailed: { title: 'The passkey did not work', button: 'Try Again', more: ANOTHER },
  usedLink: { title: 'This link was used already', line: 'A link signs in one browser, once.', button: 'Sign In', more: ANOTHER },
  link: { title: 'Sign in with a link', line: 'This browser is not signed in. Run a command in Terminal, then open the link it prints.', back: 'Back' },
  // cut0 gave no answer: nothing took the call, it took it and said nothing, or it still reads its log.
  // How it was started, and so is again, is what this browser keeps (how-started.js); `line`: nothing is known.
  stopped: { title: 'cut0 is not running', hand: 'Run a command in Terminal and this page goes on by itself.', service: 'It starts again by itself.', line: 'Open the cut0 app, or start it where you started it before.' },
  busy: { title: 'cut0 is busy' },
  // `reading`: how far a start is, of the text "412,000 of 1,049,432" (start-progress.mjs recordsCount).
  starting: { title: 'cut0 is starting', reading: (count) => { const [done, all] = count.split(' of ').map((x) => Number(x.replace(/\D/g, ''))); return all > 0 ? `Reading Records · ${Math.min(99, Math.floor((100 * done) / all))}%` : null; } },
  // It answered, and what the page needs could not be read: with cut0's own reason where it gave one.
  notOpened: { title: 'The page could not open', button: 'Try Again' },
  notRead: { title: 'The film could not open', button: 'Try Again' },
  // What an address names is not there.
  noPage: { title: 'There is no page here', button: 'Open cut0' },
  shownGone: { title: 'This is no longer here', line: 'Ask your agent to show it again.' },
});
