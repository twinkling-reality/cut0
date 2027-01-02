// What a file path and the name of a media file look like, and what stands in their place where they are not told. For the door
// (door-filter.mjs, which gives this on) and for whoever reads what somebody wrote before it gets there.
import { VIDEO_EXT, STILL_EXT, AUDIO_EXT } from './media-run.mjs';

// Anything shaped like an absolute path on this Mac, even cut short, counts as class N.
export const LOCAL_PATH = /(^|[^\w.])\/(Users|Volumes|private|var|tmp|home|Library|System)\//;

export const WITHHELD = '[withheld: path]';
// What a file path or a media file name looks like: an extension of a media file anywhere, a path of
// two or more parts from / or ~ or ./, a home path, a Windows drive, or a file: URL.
export const MEDIA_EXTS = [...VIDEO_EXT, ...STILL_EXT, ...AUDIO_EXT, '.m3u8', '.m3u', '.fcpxml', '.fcpbundle', '.braw', '.r3d', '.ari', '.crm'].map((e) => e.slice(1));
const NAME_SHAPE = new RegExp(`\\.(?:${MEDIA_EXTS.join('|')})(?![\\p{L}\\p{N}_])`, 'iu');
const PATH_SHAPE = /(?<![\p{L}\p{N}_:/.~\\])(?:~|\.{1,2})?\/[^\s/]+\//u;
const HOME_SHAPE = /(?<![\p{L}\p{N}_:/.])~\/[^\s/]/u;
const DRIVE_SHAPE = /(?<![\p{L}\p{N}_])[A-Za-z]:\\/u;
const FILE_URL = /\bfile:\/\//i;
export const hasFolders = (s) => PATH_SHAPE.test(s) || HOME_SHAPE.test(s) || DRIVE_SHAPE.test(s) || FILE_URL.test(s) || LOCAL_PATH.test(s);
export const looksLikeFile = (s) => NAME_SHAPE.test(s) || hasFolders(s);
const NAME_ALL = new RegExp(NAME_SHAPE.source, 'giu');
// Where the names of media files in a text end.
export const nameEnds = (s) => [...s.matchAll(NAME_ALL)].map((m) => m.index + m[0].length);
