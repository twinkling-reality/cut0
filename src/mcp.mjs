// MCP over Streamable HTTP at POST /mcp. Revision 2026-07-28 first: every request carries its
// version, client and capabilities in _meta, mirrored in MCP-Protocol-Version, Mcp-Method and
// Mcp-Name headers; no session, no initialize. Clients of 2025-11-25 and earlier still work: they
// send initialize, and every later request of theirs is answered statelessly in their revision.
// JSON responses only. The caller's lane and scopes come from its bearer token (checked by the daemon).
import crypto from 'node:crypto';
import { Refusal } from './refusal.mjs';
import { diskFull, FULL_LINE } from './sqlite-safe.mjs';
import { VERSION } from './store.mjs';
import { shortTool, whatTools } from './tool-list.mjs';
import { FULL_TOOLS, TOOL_SCHEMAS } from './tool-schemas.mjs';
import { FRAMES, FRAMES_TOOL, framesContent } from './frames.mjs';
import { SHOW_TOOL, UI, VIEW_MIME, VIEW_URI, showLines, showsViews } from './chat-view.mjs';

export { FULL_TOOLS, TOOL_SCHEMAS };

export const MODERN = '2026-07-28';
export const LEGACY = ['2025-11-25', '2025-06-18', '2025-03-26'];
export const SUPPORTED = [MODERN, LEGACY[0]];
const SERVER_INFO = { name: 'cut0', version: VERSION };
// This server has a view for a chat to draw (MCP Apps, chat-view.mjs).
const EXTENSIONS = { [UI]: { mimeTypes: [VIEW_MIME] } };
// A client of an earlier revision says once, in initialize, that it shows views: its later requests
// carry it in the session id they were given. It names no session, and nothing is kept by it.
const VIEWS_SESSION = /^ui-[0-9a-f-]{36}$/;
const P = 'io.modelcontextprotocol/';

// What a chat gets of cut0 at its start, unasked. Claude Code reads the first 4,096 characters of it (2,048 before its
// version 2.1.296) and drops the rest, so what comes first is what every chat needs (code.claude.com/docs/en/mcp).
export const MOST_INSTRUCTIONS = 4096;
export const INSTRUCTIONS = [
  'First call lane_resume: who you are here, the project your token is for, and what the owner answered since; then read cut0://so-far/<project>, one page on where the film stands (unless it was given to you as you began), and brief for the scene you work on before you change anything.',
  'What they ask of the film, and what they praise here or in another film, pass on with relay in their own words before you work on it, each wish by itself, also when there is no cut yet: what holds for all of it as a rule, the rest as a note, with the time where they name one. The next chat knows what was passed on, and no more.',
  'You propose and the owner decides: add versions, claims and questions with propose and board_post, and never edit the owner\'s files, Final Cut library or footage yourself.',
  'Before you make an opening, a change between parts, an ending or a whole cut, ask taste: what they liked and turned down like it.',
  'A tool answer that starts with Refused lists each field to fix: fix those and call again. A refusal about scope, a held file or a budget is the owner\'s or the lead\'s limit: do not work around it; say so to the owner.',
  'brief lists the owner\'s standing precedents, kept_shots (a clip and a range that stay whole), locked_parts (left as they stand) and not_to_touch (a stretch of a cut): plan around them, and change one only when the owner asks. A no to one item is not a no to its kind.',
  'To show the person footage, call show_footage every time you would make a contact sheet, a grid of frames or a screenshot: clips play in the chat with their sound, or you get lines and one address to pass on.',
  'When what you made can be looked at, cut0 gives you one line with an address (for_person in the answer, or by itself as your turn ends): say it as the last line of your answer. Never ask them to go and look for it.',
  'Find footage with find: its project, and in phrasings one plain sentence with all you want of it ("quiet moments by the water with two people, not used yet"); the owner\'s rules come beside it (words for them: cut0://vocabulary). Nothing found is not "there is none": see looked and next. "Funny" and "bloopers" find what was seen to happen. looked_at: false: nobody looked. Read cut0:// addresses with read. Ranges are exact seconds on an asset\'s own timebase: cut0://range/<asset>/<in>-<out>.',
  'What you can ask, by what you want to do: cut0://ask, and all that one tool takes: cut0://ask/<tool>; {a*, b} is an object with a and b, and a is needed. Every shot by what is seen in it: cut0://footage/<project>?q=<words>&people=none|one|two|more&time_of_day=&place= (?view=laughs: lines that end in a laugh; ?view=angles: a shot of the film from another side). The best moments not used yet: cut0://moments/<project>?limit=10. A long answer is cut: <list>_left_out has how many more, and where. To check a version: cut0://problems/<project>/<version>.',
  'propose adds what you conclude, with a confidence and the ids of your evidence, and overwrites nothing. An open question of the owner\'s (open_asks) is answered by its id in answers_asks of a propose or a board_post. Hear the owner with board_inbox (pass its next cursor back) and cut0://notes/<project>; save where you are with lane_checkpoint.',
  'Also: frame_lookup (which clip a screenshot shows), preview (a clip, or two side by side, in a post), deliver (the film as one movie), export_fcpxml (for Final Cut Pro), listen (the sound of a public video page), ingest (the lead reads in a folder), look_at_frames (frames for your own eyes, once the owner turns it on).',
  'How to work with cut0: read cut0://skill.',
].join(' ');
// Slim MCP-facing tools derived from FULL_TOOLS; full prose and deep schemas live at cut0://ask/<tool>.
export const TOOLS = FULL_TOOLS.map(shortTool);

export const TEMPLATES = [
  { uriTemplate: 'cut0://project/{id}', name: 'project', description: 'A project: assets, ingest progress, exports, open decisions', mimeType: 'application/json' },
  { uriTemplate: 'cut0://asset/{id}', name: 'asset', description: 'An asset: probe, observations, moments, claims', mimeType: 'application/json' },
  { uriTemplate: 'cut0://range/{asset}/{in}-{out}', name: 'range', description: 'A range of an asset in exact seconds: what was measured and claimed in it. ?view=clock: words, sounds, movement, people and what somebody saw on one time line, a row an instant', mimeType: 'application/json' },
  { uriTemplate: 'cut0://observation/{id}', name: 'observation', description: 'One observation with its full series', mimeType: 'application/json' },
  { uriTemplate: 'cut0://claim/{id}', name: 'claim', description: 'One claim with the owner\'s verdicts', mimeType: 'application/json' },
  { uriTemplate: 'cut0://post/{id}', name: 'post', description: 'One post on the review board', mimeType: 'application/json' },
  { uriTemplate: 'cut0://decision/{id}', name: 'decision', description: 'A decision put to the owner, its options and status', mimeType: 'application/json' },
  { uriTemplate: 'cut0://precedent/{id}', name: 'precedent', description: 'One of the owner\'s precedents, with its scope, words and sources', mimeType: 'application/json' },
  { uriTemplate: 'cut0://story/{project}', name: 'story', description: 'The film as a tree of scenes in film order, each with what it plays, its choices and their options (versions), who made each and its preview; the threads across scenes and who works where', mimeType: 'application/json' },
  { uriTemplate: 'cut0://story/{project}/{scene}', name: 'story of a scene', description: 'One scene of the film and the scenes inside it, as in the story', mimeType: 'application/json' },
  { uriTemplate: 'cut0://scene/{project}/{scene}', name: 'scene laid out', description: 'One scene\'s cut as ranges: each item with its time in the scene and the film, its media and file ranges, its lane and what it is connected to', mimeType: 'application/json' },
  { uriTemplate: 'cut0://film/{project}', name: 'film projects', description: 'The Final Cut projects of the newest library read and the likely sections of the film, in order', mimeType: 'application/json' },
  { uriTemplate: 'cut0://compare/{project}/{a}/{b}', name: 'compare', description: 'Exact A/B diff between two branches, exports, scenes or sequences: added, removed, reordered and trimmed clips, pacing, beat alignment and loudness deltas', mimeType: 'application/json' },
  { uriTemplate: 'cut0://sent-films/{project}', name: 'sent films', description: 'Every sent film in order, parent link, current flag, and what the owner was told (host paths stripped)', mimeType: 'application/json' },
  { uriTemplate: 'cut0://so-far/{project}', name: 'where the film stands', description: 'One page for a chat that did not make the film so far: what it is about, the newest cut and what was said of it, what was left unfinished, what has to stay, what was tried and decided, and the next step', mimeType: 'application/json' },
  { uriTemplate: 'cut0://so-far/{project}/{what}', name: 'where the film stands, one kind of it whole', description: 'In lines to read. what: said (what they said of each cut and what became of it; ?cut=), shots (what they want of each shot of the newest cut; ?part=), tried (versions that were tried, with their words), decided (what they answered and turned down; ?about=<words> before you ask them something), left (what was begun and not sent)', mimeType: 'application/json' },
  { uriTemplate: 'cut0://sent-compare/{project}/{a}/{b}', name: 'sent compare', description: 'Shot, credits-photo, and repeat diff between two sent cuts or the working cut', mimeType: 'application/json' },
  { uriTemplate: 'cut0://film-shape/{project}/{cut}', name: 'film shape', description: 'The shape of a sent cut (the newest where none is named), measured against itself: where it builds, rests, turns and is highest and what the song does there, each with its numbers; the longest stretches with nothing new; what is seen twice; what comes back after a long time away; and what agents said it sets up and pays off', mimeType: 'application/json' },
  { uriTemplate: 'cut0://fits/{project}/{cut}', name: 'what fits here', description: 'For a place in a cut (the newest where none is named; ?after=<shot> or ?before= or ?instead_of=), the best few pieces of the footage with their exact seconds and why each fits: time, movement over the cut, where one looks, size, light, who is in it, the song at that second, what is not used yet. How much each kind counts comes from the cuts this person made. ?need=<what is wanted there, in words>. Says so when nothing fits well', mimeType: 'application/json' },
  { uriTemplate: 'cut0://repeats/{project}', name: 'repeats', description: 'Moments, clips and photos seen twice in the newest sent cut and what was made since, or in the film as it stands (neutral unless owner ruled)', mimeType: 'application/json' },
  { uriTemplate: 'cut0://continuity/{project}', name: 'continuity', description: 'Local craft and continuity checks across a project or version (?version=<ref>&loudness_lu=<n>): duplicate footage, adjacent same-moment clips, weak drop picks, quick song fade cuts, camera clashes, placeholders in done/exported parts, flash frames, gaps, loudness jumps and beat sync', mimeType: 'application/json' },
  { uriTemplate: 'cut0://continuity/{project}/{scene}', name: 'continuity of a scene', description: 'Local craft and continuity checks for one scene and the scenes inside it', mimeType: 'application/json' },
  { uriTemplate: 'cut0://moments/{project}', name: 'ranked moments', description: 'Action-peak moments with setup_s, peak_s, payoff_s, and 1-5 score_5 ranked by climax, a measure of movement and sound, each with what is seen in it or that nobody looked (?from=&to=&max_s=&in_film=false&sort=climax&min_score=&limit=)', mimeType: 'application/json' },
  { uriTemplate: 'cut0://turns/{project}', name: 'moments with a turn', description: 'What turns in the clips: how it was before, what changes it and how it is after, each with seconds, who, the reaction, the kind and what one has to know first, how many clips were seen in motion, and what waits for the person to say: never guess at that, and ask one more with propose range_facts of the kind question (?kind=joke|daring|tender|wonder|trouble|ritual&q=&asset=&limit=). ?by=agent: what agents wrote who watched the clips, the best first (&kind=&score=)', mimeType: 'application/json' },
  { uriTemplate: 'cut0://pairs/{project}', name: 'pairs to look at', description: 'Something said (a rule of a count, a warning, a vow, a boast, a bet, a claim) and what came otherwise, here or clips later: leads to look at, never jokes that were found; cut0://pairs/{project}/<happening> for one evening', mimeType: 'application/json' },
  { uriTemplate: 'cut0://links/{project}', name: 'links between moments', description: 'What goes with what across the footage, with why, how it is known, how sure, and exact seconds: a cause, a joke or a thing that comes back, a question answered later, somebody missing until then, the same person or place long apart, the same shape or movement. ?asset=&t= gives what could come next after that second, what set it up, and what is against each (&kind=&limit=)', mimeType: 'application/json' },
  { uriTemplate: 'cut0://seconds/{project}/{clip}', name: 'the seconds of a clip', description: 'Which few seconds of one clip to take for a place of so many (?long=3&most=3), each with why, and what happens in it when: who comes in and goes out, when the camera settles, where a movement begins and peaks, who looks at the camera, what is said, a laugh and what came before it, and what somebody saw happen who looked', mimeType: 'application/json' },
  { uriTemplate: 'cut0://coverage/{project}', name: 'footage coverage', description: 'Per-layer footage analysis coverage, broken down by source as the files say (camera make and model, codec, container, interlaced) (?prefix=<file name start>&source=<key>&layer=&missing_only=true)', mimeType: 'application/json' },
  { uriTemplate: 'cut0://copies/{project}', name: 'linked copies', description: 'Duplicate and lower-resolution copy groups preferring the highest-quality canonical copy (?asset=<aid>)', mimeType: 'application/json' },
  { uriTemplate: 'cut0://ledger/{project}', name: 'used-moments ledger', description: 'Used source ranges per version of every part, cross-part moment claims, duplicate ranges across parts, unused moments scored 4-5, and the seconds around the shots of each clip that the film does not play (?view=all|unused|around|duplicates|version|claims&version=&part=&min_score=4&limit=)', mimeType: 'application/json' },
  { uriTemplate: 'cut0://shots/{project}/{version}', name: 'version shots storyboard', description: 'Ordered shots in film order with source in/out, film frames, action frame still, and exact 16:9 crop band for portrait clips', mimeType: 'application/json' },
  { uriTemplate: 'cut0://export-checks/{project}', name: 'export checks', description: 'Deduplicated plain-English export findings (silent stretches, per-part loudness, black frames, off-beat cuts, fade in speech, music stopping early after a join)', mimeType: 'application/json' },
  { uriTemplate: 'cut0://people-moments/{project}', name: 'people per moment', description: 'Unnamed stable person_key per moment (in_frame, featured, speaking, strangers, me_alone once faces.me is set)', mimeType: 'application/json' },
  { uriTemplate: 'cut0://speech-meta/{project}', name: 'speech timings and flags', description: 'Class D speech line start/end, delivery (to_camera vs background), and mentions_person_name flag with share.speech still off (zero transcript words)', mimeType: 'application/json' },
  { uriTemplate: 'cut0://fusion/{project}', name: 'multimodal signal fusion', description: 'Inspectable derived speaker windows (on_camera_speaker vs off_camera_voiceover), reaction-shot candidates, and J/L-cut split-edit frame offsets from speech, faces, vision, clip cuts/marks, loudness, motion, and song beats', mimeType: 'application/json' },
  { uriTemplate: 'cut0://flags/{project}', name: 'proposed flags', description: 'Proposed time-ranged flags (number_plate, readable_sign, private_talk, food, strangers); proposals only, never auto-holds', mimeType: 'application/json' },
  { uriTemplate: 'cut0://happenings/{project}', name: 'happenings', description: 'The film as what happened in it: clips filmed in one go, each with a title, what happens, who by how they look, its best seconds, and whether anybody looked at it; cut0://happenings/{project}/<happening> has its clips', mimeType: 'application/json' },
  { uriTemplate: 'cut0://places/{project}', name: 'inferred places', description: 'Clip places including chronological neighbor inference for clips without GPS, marked inferred: true with inferred_from provenance', mimeType: 'application/json' },
  { uriTemplate: 'cut0://song-maps/{project}', name: 'song maps and joins', description: 'Structured song maps (real starts, bars, beats, downbeats, sections, vocal entries, hits) and part-boundary song joins (L-cut, pre-lap, ring-out, continuation)', mimeType: 'application/json' },
  { uriTemplate: 'cut0://song/{project}/{song}', name: 'one song for a cut', description: 'Before you cut a song: the seconds of each sung line and of the rests between them, where the full band comes in, holes after which it returns, and where the song can stop, each with how sure; ?at=<seconds> says of a second how long until the next voice, line end, full hit and stop. Also of a page that was listened to. ?for=<part> or ?long=<seconds> says which passage of it fits, from which second to which; ?then=<song>&at=<second left>&in=<second the other comes in> how another song follows it: louder or quieter, faster or slower. {song} is an id, a file name or a path in the work folder. cut0://song/{project} lists the songs by their ids, with length, tempo and whether each is measured, and with ?for=<part of the newest cut, or a version>&on=<seconds of it that count> lays each under that scene and says what is for it and against it, the best first', mimeType: 'application/json' },
  { uriTemplate: 'cut0://edit-table/{project}/{version}', name: 'edit table and pre-FCP checker', description: 'First-class edit table rows with pre-Final Cut checks (overlaps, gaps, source lengths, rate conform, duplicate clips, real song starts, boundary continuity, speech fades, duplicate sound beds)', mimeType: 'application/json' },
  { uriTemplate: 'cut0://heard/{project}', name: 'what the owner typed', description: 'What the owner typed in followed agent chats, kept only where the owner turned heard on: id, time, the version it is guessed to be about, and the text (redacted), newest first. Unconfirmed words, not rules; quote one in a rule suggestion or ruling with heard: "<id>" and cut0 checks the quote. Refused to a run\'s token, and to a lane whose work is in another film.', mimeType: 'application/json' },
  { uriTemplate: 'cut0://taste/{project}/{version}', name: 'owner taste warnings', description: 'Advisory, never blocking: what the owner\'s taste checks that reach this work find in a version, and what open check proposals would find (standing false). Empty when there are none.', mimeType: 'application/json' },
  { uriTemplate: 'cut0://movie-compare/{project}/{version}', name: 'what really changed in the movie', description: 'Stored comparison of a version\'s movie with the version before, by pairs of stretches: changed_not_said first, then said_not_changed, as_said, stretches no pair covers, gone, finished pieces missing, and effects a list promises that the movie does not show. Empty (stored: false) until the version\'s movie appears.', mimeType: 'application/json' },
  { uriTemplate: 'cut0://acts/{project}', name: 'what the owner did', description: 'The owner\'s acts on a film, newest first (?kind=&before=&limit=): shots kept, parts locked, shots asked back, versions picked or judged, suggestions dropped, clips named, each as a fact with what was measured of it and what stood beside it. No conclusion in it. Cite at least three ids as acts in check_proposals to suggest a rule.', mimeType: 'application/json' },
  { uriTemplate: 'cut0://learning/{project}', name: 'does it get better', description: 'For each standing rule of the owner\'s, how many shots broke it in each version measured since he gave it, part by part in time order (?rule=<check> for one rule with its versions), and each note he gave more than once with how often and when. Counts, no trend; fewer than three versions of a part say too few.', mimeType: 'application/json' },
  { uriTemplate: 'cut0://history/{project}/{part}', name: 'version history of a part', description: 'Each version of a part in order: its line, what changed against its parent, the owner\'s verdict, its export, and what it broke of the owner\'s standing rules (counts and rule names). Advisory, never blocking.', mimeType: 'application/json' },
  { uriTemplate: 'cut0://readback/{project}/{version}', name: 'FCP readback comparison', description: 'Read-only comparison of what Final Cut stored (from library copies only) vs intended frames, speeds, and audio levels', mimeType: 'application/json' },
  { uriTemplate: 'cut0://resolve/{project}/{sequence}', name: 'resolve timecode', description: 'Resolve a timecode (?t=<seconds or HH:MM:SS:FF>) on a sequence, branch, export, scene or film to the exact clip, source range, project row, scene and version', mimeType: 'application/json' },
  { uriTemplate: 'cut0://references/{project}', name: 'reference metrics', description: 'Measured editing metrics for reference videos in a project (?asset=&version=): shot lengths, beat-cut share, song changes, opening and ending profiles, plus numeric comparison against a version', mimeType: 'application/json' },
  { uriTemplate: 'cut0://problems/{project}/{version}', name: 'what is wrong with a version or a cut', description: 'Every finding on one version of a part, or on a whole cut that was sent (by its name), in one list: what blocks first, then by time, each with its source (cut checks, movie, edit table, the owner\'s checks, locked parts and taste)', mimeType: 'application/json' },
  { uriTemplate: 'cut0://critic/{project}/{version}', name: 'critic review', description: 'Critic stage review of a version against craft checks and project references (?reference=), returning pass/hold verdict, blocking and advisory findings, and hold reason', mimeType: 'application/json' },
  { uriTemplate: 'cut0://faces/{project}', name: 'who is in a clip, and where else', description: '?clip=<clip>[&at_s=]: who is in a clip you know and in which others, surely or only likely, and whether the film plays those; ?person= for somebody known. Without: the unnamed people found in the footage (?version=&end_s=), whether everyone is in a version and who is held at the end (off unless setting vision.faces is true)', mimeType: 'application/json' },
  { uriTemplate: 'cut0://presence/{project}', name: 'screen time presence', description: 'Seconds on screen per person, place, and object across the film, each part, each version, and unused footage (optional ?version=&scene=)', mimeType: 'application/json' },
  { uriTemplate: 'cut0://presence/{project}/{version}', name: 'version screen time presence', description: 'Seconds on screen per person, place, and object in one version, also one that is only a list of shots, and what changed beside the version before it', mimeType: 'application/json' },
  { uriTemplate: 'cut0://assemble/{project}/{song}', name: 'beat-locked assembly', description: 'Deterministic beat-locked rough-cut assembly (?from=&to=&reference=&max_s=&in_film=&target_shot_s=&start_s=&end_s=&limit=&speech_aware=&split_edits=&split_s=&duck_music=&duck_db=) pairing ranked climax moments to song beats and marks with speech-pause cutting, J/L-cut split edits, and dialogue music ducking, emitting a cut_list ready for export_fcpxml', mimeType: 'application/json' },
  { uriTemplate: 'cut0://explain/{project}', name: 'explain film', description: 'Glass-box explanation of the film (?version=&compare_to=&clip=): premise, ordered arc of parts, craft methods with plain-English definitions, blind-audition-safe reasons (stated/hidden/missing), answered and open owner notes, owner verdicts, structured changed_since_last diff, and on-demand clip detail', mimeType: 'application/json' },
  { uriTemplate: 'cut0://explain/{project}/{version}', name: 'explain version', description: 'Glass-box explanation of one version of the film (?compare_to=&clip=)', mimeType: 'application/json' },
  { uriTemplate: 'cut0://facts/{project}', name: 'range facts', description: 'Unified range fact search (?asset=&kind=&label=&q=&source=&checked=&from_s=&to_s=&include_measured=&analyzer=&version=&run=&include_history=&limit=) combining stored open-vocabulary range facts and measured time-ranged layers with raw measurements and analyzer provenance', mimeType: 'application/json' },
  { uriTemplate: 'cut0://footage/{project}', name: 'compound footage query', description: 'One search over the footage: the words each shot is described with, how many people are in it, when and where (?q=&people=none|one|two|more&faces=&time_of_day=morning|afternoon|evening|night&place=), together with what was measured (?view=ranges|clips|laughs|takes|angles|retakes|beats|concepts|people&seen=&sound=&person=&camera_motion=&framing=&no_speech=&speech_q=&vlm_q=&vlm_backend=cloud|local&visual_q=&device=&day=&folder=&since=&in_film=&min_aesthetics=&min_lufs=&max_lufs=&min_motion=&max_motion=&no_clipping=&has_stutter=&not_seen=&concept=&window_s=&sort=relevance|visual|opening|aesthetics|motion|loudness|duration|time&limit=) intersecting time-ranged facts, VLM shot descriptions, and local SigLIP 2 visual search with raw measurements and analyzer provenance', mimeType: 'application/json' },
  { uriTemplate: 'cut0://analyzers/{project}', name: 'analyzer inventory and run diff', description: 'List every analyzer and version that produced observations or range facts in a project (?layer=&asset=&extractor=&limit=), and compare two runs (?run_a=&run_b=) non-destructively', mimeType: 'application/json' },
  { uriTemplate: 'cut0://stories/{project}', name: 'ways to tell the film', description: 'The stories offered for the film, each an order of happenings with what it does and costs, what the person changed or chose, and the story of the newest cut', mimeType: 'application/json' },
  { uriTemplate: 'cut0://stories/{project}/{story}', name: 'one way to tell the film', description: 'One story; how in its place: how an order is found in what was filmed', mimeType: 'application/json' },
  { uriTemplate: 'cut0://story-plan/{project}', name: 'story and songs plan', description: 'Owner-agreed story premise, planned parts in order, and chosen songs linked to cut0 song maps (zero lyrics)', mimeType: 'application/json' },
  { uriTemplate: 'cut0://batches/{project}', name: 'batches', description: 'Durable unattended batches for a project with live progress, shard fan-out status (shards_done, clips_done, active_runs, eta_s, reported_cost_usd), and task counts', mimeType: 'application/json' },
  { uriTemplate: 'cut0://batches/{project}/{batch}', name: 'batch detail', description: 'One durable batch with per-task progress and shard status', mimeType: 'application/json' },
  { uriTemplate: 'cut0://speech/{project}', name: 'speech search', description: 'Catalogue-wide structured speech search (?q=&asset=&speaker=&takes=1&partly=1&limit=) returning exact word-level [in_s, out_s], unnamed speaker turn, who says it where the pictures settle that, context snippet, and how clear the line is said; takes=1: what is said more than once, with each take (share.speech and hold gated)', mimeType: 'application/json' },
  { uriTemplate: 'cut0://notes/{project}', name: 'owner notes', description: 'Open and answered time-anchored owner notes (?scene=&status=open|answered|all) grouped per part with whole-film pin and answering version linkage', mimeType: 'application/json' },
  { uriTemplate: 'cut0://notes/{project}/{scene}', name: 'scene owner notes', description: 'Open and answered time-anchored owner notes for one scene (?status=open|answered|all)', mimeType: 'application/json' },
  { uriTemplate: 'cut0://precedents/{project}/{scene}', name: 'precedents', description: 'The owner\'s precedents for a scene: on it, the scenes around it and the whole film, live ones first', mimeType: 'application/json' },
  { uriTemplate: 'cut0://levels/{project}', name: 'levels', description: 'Where a work sits: its identity, outlet and person records, arcs, series, open setups, checks, overrides and conflicts, each labelled with its level', mimeType: 'application/json' },
  { uriTemplate: 'cut0://identity/{id}', name: 'identity', description: 'An identity (a brand): its outlets, works, arc, series, rules, setups and look book', mimeType: 'application/json' },
  { uriTemplate: 'cut0://bible/{identity}', name: 'bible', description: 'An identity\'s bible as read-only Markdown', mimeType: 'text/markdown' },
  { uriTemplate: 'cut0://role/{role}', name: 'role', description: 'An agent role: its mark, its works, the precedents pushed to it and the records it changed', mimeType: 'application/json' },
  { uriTemplate: 'cut0://checks/{project}', name: 'checks', description: 'The owner\'s checks for a project: measurable rules run on proposals of ranges and on exports', mimeType: 'application/json' },
  { uriTemplate: 'cut0://branch/{id}', name: 'branch', description: 'A version of a scene of the film: its ranges in order, parent and rationale', mimeType: 'application/json' },
  { uriTemplate: 'cut0://concept/{id}', name: 'concept', description: 'An editing concept: definition, aliases, broader and related ones, Final Cut steps, examples', mimeType: 'application/json' },
  { uriTemplate: 'cut0://skill/{heading}', name: 'one part of how to work with cut0', description: 'One part of how to work with cut0, by its heading, such as search or music; cut0://skill/parts lists them', mimeType: 'text/markdown' },
  { uriTemplate: 'cut0://md/{project}/{view}', name: 'markdown', description: 'A read-only Markdown view: brief, precedents, decisions, bible or glossary', mimeType: 'text/markdown' },
];
export const FIXED = [
  { uri: 'cut0://ask', name: 'what you can ask', description: 'What an agent can ask cut0, by what it wants to do: find footage, check a version, hear the owner', mimeType: 'application/json' },
  { uri: 'cut0://vocabulary', name: 'vocabulary', description: 'Feeling words, topic names, scene names, and concept names and aliases, for writing find phrasings. No records.', mimeType: 'application/json' },
  { uri: 'cut0://limits', name: 'limits', description: 'How many ranges a version and a decision option carry in propose, and how many ranges or edits one export carries', mimeType: 'application/json' },
  { uri: 'cut0://concepts', name: 'concepts', description: 'Every editing concept, by id', mimeType: 'application/json' },
  { uri: 'cut0://md/glossary', name: 'glossary', description: 'The concepts as a read-only Markdown glossary', mimeType: 'text/markdown' },
  { uri: 'cut0://skill', name: 'skill', description: 'How to work with cut0, for agents', mimeType: 'text/markdown' },
];

const rpcError = (id, code, message, data) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message, ...(data ? { data } : {}) } });
const decodeHeader = (v) => {
  const m = /^=\?base64\?(.*)\?=$/.exec(v ?? '');
  return m ? Buffer.from(m[1], 'base64').toString('utf8') : v;
};

function toolResult(structured) {
  const content = [{ type: 'text', text: JSON.stringify(structured) }];
  for (const item of structured?.items ?? []) if (item?.uri) content.push({ type: 'resource_link', uri: item.uri, name: item.id, description: item.line });
  return { content, structuredContent: structured, isError: false };
}
function toolRefusal(e) {
  // What only the owner can turn on is nothing to fix and call again: it is told in one line.
  const text = e.problems.length === 1 && e.problems[0].field === FRAMES ? `Refused: ${e.problems[0].fix}`
    : `Refused. ${e.mend ?? 'Fix and call again'}:\n${e.problems.map((p) => `- ${p.field}: ${p.fix}`).join('\n')}${e.ask ? `\nHow it is given: read ${e.ask}` : ''}`;
  return { content: [{ type: 'text', text }], structuredContent: { error: 'refused', ...(e.mend ? { mend: e.mend } : {}), problems: e.problems, ...(e.ask ? { ask: e.ask } : {}) }, isError: true };
}

// What a tool gives back as the answer of tools/call. show_footage says it in plain lines, for a
// chat that shows no view as much as for the agent; look_at_frames adds its pictures here, the only
// place they are given.
const answerOf = (name, out, ctx, door) => (name === SHOW_TOOL.name
  ? { content: [{ type: 'text', text: showLines(out, { views: ctx.views === true }) }], structuredContent: out, isError: false }
  : name === FRAMES_TOOL.name ? framesContent(out, door.framesOf(out.id)) : toolResult(out));

// Handle one JSON-RPC message. Returns { status, body, headers } (body undefined for 202).
export async function handleMcp({ msg, headers, door, ctx }) {
  if (Array.isArray(msg)) return { status: 400, body: rpcError(null, -32600, 'Batches are not supported: send one JSON-RPC message per request.') };
  if (!msg || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') {
    if (msg && msg.jsonrpc === '2.0' && msg.id !== undefined && (msg.result !== undefined || msg.error !== undefined)) return { status: 202 };
    return { status: 400, body: rpcError(msg?.id, -32600, 'Invalid request: expected a JSON-RPC 2.0 message with a method.') };
  }
  const { id, method } = msg;
  const params = msg.params ?? {};
  if (id === undefined) return { status: 202 };
  const meta = params._meta ?? {};
  const header = headers['mcp-protocol-version'];
  const modern = meta[`${P}protocolVersion`] !== undefined || header === MODERN || method === 'server/discover';
  const views = modern ? showsViews(meta[`${P}clientCapabilities`]) : VIEWS_SESSION.test(String(headers['mcp-session-id'] ?? ''));
  ctx = { ...ctx, views };
  const mine = door.toolsFor(ctx);
  const tools = TOOLS.filter((t) => mine.includes(t.name));

  if (!modern) {
    // 2025-11-25 and earlier: initialize, then stateless requests in that revision.
    if (method === 'initialize') {
      const asked = params.protocolVersion;
      return {
        status: 200,
        ...(showsViews(params.capabilities) ? { headers: { 'mcp-session-id': `ui-${crypto.randomUUID()}` } } : {}),
        body: {
          jsonrpc: '2.0', id,
          result: { protocolVersion: LEGACY.includes(asked) ? asked : LEGACY[0], capabilities: { tools: { listChanged: false }, resources: {}, extensions: EXTENSIONS }, serverInfo: SERVER_INFO, instructions: INSTRUCTIONS },
        },
      };
    }
    if (header !== undefined && !LEGACY.includes(header)) {
      return { status: 400, body: rpcError(id, -32022, 'Unsupported protocol version', { supported: SUPPORTED, requested: header }) };
    }
    const out = await serve(method, params, { tools, door, ctx, legacy: true });
    return { status: 200, body: out.error ? { jsonrpc: '2.0', id, error: out.error } : { jsonrpc: '2.0', id, result: out.result } };
  }

  // 2026-07-28: validate the per-request metadata and the mirrored headers.
  const version = meta[`${P}protocolVersion`];
  if (typeof version !== 'string') return { status: 400, body: rpcError(id, -32602, `Invalid params: _meta["${P}protocolVersion"] is required.`) };
  if (version !== MODERN) return { status: 400, body: rpcError(id, -32022, 'Unsupported protocol version', { supported: SUPPORTED, requested: version }) };
  if (meta[`${P}clientCapabilities`] === undefined) return { status: 400, body: rpcError(id, -32602, `Invalid params: _meta["${P}clientCapabilities"] is required.`) };
  const mismatch = (what) => ({ status: 400, body: rpcError(id, -32020, `Header mismatch: ${what}`) });
  if (header !== version) return mismatch(`MCP-Protocol-Version header ${header ?? '(missing)'} does not match the body's ${version}`);
  if (headers['mcp-method'] !== method) return mismatch(`Mcp-Method header ${headers['mcp-method'] ?? '(missing)'} does not match the body's ${method}`);
  const nameOf = method === 'tools/call' ? params.name : method === 'resources/read' ? params.uri : undefined;
  if (nameOf !== undefined && decodeHeader(headers['mcp-name']) !== nameOf) return mismatch(`Mcp-Name header does not match the body's ${nameOf}`);
  const modernCtx = { ...ctx, client: meta[`${P}clientInfo`] ?? null };
  const out = await serve(method, params, { tools, door, ctx: modernCtx, legacy: false });
  if (out.error) return { status: out.error.code === -32601 ? 404 : 200, body: { jsonrpc: '2.0', id, error: out.error } };
  return { status: 200, body: { jsonrpc: '2.0', id, result: { resultType: 'complete', ...out.result, _meta: { [`${P}serverInfo`]: SERVER_INFO } } } };
}

async function serve(method, params, { tools, door, ctx, legacy }) {
  const notFound = legacy ? -32002 : -32602;
  // A run's token: only the methods bound.mjs opens to it.
  if (door.gate && !door.gate.mcp(method, door.boundOf(ctx))) return { error: { code: -32601, message: `Method not found: ${method}.` } };
  switch (method) {
    case 'server/discover':
      return { result: { supportedVersions: SUPPORTED, capabilities: { tools: {}, resources: {}, extensions: EXTENSIONS }, instructions: INSTRUCTIONS } };
    case 'ping':
      return { result: {} };
    case 'tools/list':
      // Slim tool list; full prose and deep schemas live at cut0://ask/<tool> (tool-schemas.mjs).
      return { result: { tools } };
    case 'tools/call': {
      const name = params.name;
      if (!tools.some((t) => t.name === name)) return { error: { code: -32602, message: `Unknown tool: ${name}.${whatTools(name, tools.map((t) => t.name))}` } };
      try {
        return { result: answerOf(name, await door.call(name, ctx, params.arguments), ctx, door) };
      } catch (e) {
        if (e instanceof Refusal || e?.name === 'Refusal') return { result: toolRefusal(e) };
        return { result: { content: [{ type: 'text', text: e.withheld ? e.message : diskFull(e) ? FULL_LINE : `The door failed: ${door.scrub(e.message)}` }], isError: true } };
      }
    }
    case 'resources/list':
      try {
        const { projects } = await door.read(ctx, 'cut0://projects');
        return { result: { resources: [{ uri: 'cut0://projects', name: 'projects', mimeType: 'application/json' }, ...FIXED, ...projects.map((p) => ({ uri: p.uri, name: p.id, title: p.title, mimeType: 'application/json' }))] } };
      } catch (e) {
        return { error: { code: -32603, message: door.scrub(e.message) } };
      }
    case 'resources/templates/list':
      return { result: { resourceTemplates: TEMPLATES } };
    case 'resources/read':
      try {
        if (params.uri === VIEW_URI) {
          const page = door.chatPage(ctx);
          return page ? { result: { contents: [page] } } : { error: { code: notFound, message: `No resource ${VIEW_URI} for this token.` } };
        }
        const out = await door.read(ctx, params.uri);
        if (out?.mimeType === 'text/markdown') return { result: { contents: [{ uri: params.uri, mimeType: 'text/markdown', text: out.markdown }] } };
        return { result: { contents: [{ uri: params.uri, mimeType: 'application/json', text: JSON.stringify(out) }] } };
      } catch (e) {
        // A uri refused for carrying a secret key is not echoed back.
        if (e instanceof Refusal) return { error: { code: e.status === 404 ? notFound : -32602, message: e.problems.map((p) => p.fix).join(' '), ...(e.problems.some((p) => p.field === 'arguments') ? {} : { data: { uri: params.uri } }) } };
        return { error: { code: -32603, message: door.scrub(e.message) } };
      }
    default:
      return { error: { code: -32601, message: `Method not found: ${method}. This server offers server/discover, tools/list, tools/call, resources/list, resources/templates/list and resources/read.` } };
  }
}
