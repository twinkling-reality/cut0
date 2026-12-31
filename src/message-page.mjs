// A page that only holds a message, made by cut0 itself where the board is not there to draw it
// (board/frame.js `message` draws the same one): while a start reads a long log, and at an address cut0
// has no page for. Its words are cut0's own (board/page-words.js), never a visitor's. again: the seconds
// after which the browser looks again, and until then cut0's name runs (logo.js); action: where its button leads, { label, href }.
import { logoHtml } from './board/logo.js';

export const messagePage = ({ title, line = null, action = null, again = null }) => `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
${again ? `<meta http-equiv="refresh" content="${again}">\n` : ''}<title>cut0</title>
<link rel="stylesheet" href="/board.css">
<link rel="stylesheet" href="/chapters.css">
<main id="board" class="canvas"><section class="only${again ? ' waits' : ''}">${again ? logoHtml() : '<img class="only-name" src="/name.svg" alt="cut0">'}<h1 class="only-title">${title}</h1>${line ? `<p class="only-line">${line}</p>` : ''}${action ? `<a class="only-action" href="${action.href}">${action.label}</a>` : ''}</section></main>
</html>
`;
