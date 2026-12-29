// The switch that shares what people say in the footage with the owner's agents, by the name it has on the page
// (board/settings.js), so that whatever leaves words out says where they can be shared.
export const SPEECH = 'share.speech';
export const SPEECH_LABEL = 'Spoken Words';
export const SPEECH_LINE = 'Agents can search what is said in your footage. The words leave this Mac.';
export const SPEECH_SWITCH = 'Settings, Permissions, "Spoken Words"';
export const SPEECH_AT = `The owner can share what people say in cut0: ${SPEECH_SWITCH}.`;
export const SPEECH_WITHHELD = `class P: transcript lines are shared with agents only when the owner turns on share.speech for this project, in cut0: ${SPEECH_SWITCH}`;
// What an agent asks the person, once, where the film needs the words.
export const SPEECH_ASK = `If the film needs it, ask them once, in one sentence: "May I read what people say in your footage? The words leave this Mac. In cut0: ${SPEECH_SWITCH.replaceAll('"', '')}."`;
