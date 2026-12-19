# Parser and import limits

cut0 bounds every parser, Final Cut Pro library copy, library read, timeline diff and board import
so malformed or oversized inputs fail cleanly with an actionable refusal rather than stalling the
daemon or exhausting memory or disk space. Each limit leaves headroom for large Final Cut Pro
libraries (tens of projects, hundreds of media files, and multi-thousand-item timelines).

How much memory and time heavy work may take on this Mac, and how much of it runs at once, is yours to set:
[Keep heavy work inside limits](../how-to/limit-heavy-work.md).

## Property lists (`plist`)

| Limit | Value | When exceeded | Remedy |
| --- | --- | --- | --- |
| Input size (`MAX_PLIST_BYTES`) | 1 MiB (1,048,576 bytes) | `PlistError` (limit refusal) | Remove or inspect oversized plist files before reading. |
| Binary integer width | 16 bytes (`L <= 4`) | `PlistError` | Export a valid property list; markers past 16 bytes are invalid. |
| Binary object offsets | Unique per object | `PlistError` | Duplicate object offsets indicate a malformed or aliased plist. |
| Expanded node visits (`MAX_PLIST_NODES`) | 100,000 nodes | `PlistError` (limit refusal) | Reduce shared DAG expansion or plist object count before reading. |
| Container nesting depth | 128 levels | `PlistError` (limit refusal) | Reduce plist nesting depth. |
| XML `<integer>` format | Signed decimal or unsigned `0x...` hex | `PlistError` | Fix malformed integer literals such as signed hex strings (`-0x1`). |

Library plist reads open the target without following symbolic links (`O_NOFOLLOW`), check the open
file descriptor's regular-file type and byte size before reading, and reject non-regular files.

## NSKeyedArchiver blobs (`nska`)

| Limit | Value | When exceeded | Remedy |
| --- | --- | --- | --- |
| Expanded node visits (`MAX_NSKA_NODES`) | 100,000 nodes | `NskaError` (limit refusal) | Split or simplify the library object archive. |
| Archive nesting depth | 80 levels | `NskaError` (limit refusal) | Reduce archive nesting depth. |
| Object graph cycles | Forbidden | `NskaError` | Repair the corrupt circular archive. |

Expanded node accounting tracks the expanded size of each UID subgraph so shared DAG nodes cannot
amplify work exponentially.

## XML and Motion OZML (`xml`, `reader`)

| Limit | Value | When exceeded | Remedy |
| --- | --- | --- | --- |
| XML element nesting depth | 256 levels | `XmlError` | Export valid XML or OZML without excessive nesting. |
| Motion OZML parameter blob size | 4 MiB (4,194,304 bytes) | Unparsed parameter marker | Oversized or deeply nested OZML blobs record `{ param: '?', error: 'unparsed' }` instead of failing the library read. |

## Final Cut Pro library copy (`copy`)

A library copy skips `Original Media`, `Transcoded Media`, `Render Files`, `Shared Items`,
`Peaks Data`, `Thumbnails` and `Analysis Files`, copying only metadata databases and property lists.

| Limit | Value | When exceeded | Remedy |
| --- | --- | --- | --- |
| Single file size (`MAX_FILE_BYTES`) | 64 MiB | Refusal; partial copy removed | Compact or split the library database before importing. |
| Total copied bytes (`MAX_COPY_TOTAL_BYTES`) | 2 GiB | Refusal; partial copy removed | Split the library or remove unneeded metadata databases before importing. |
| Copied file count (`MAX_COPY_FILES`) | 20,000 files | Refusal; partial copy removed | Split the library into smaller libraries before importing. |
| Directory entries scanned | 200,000 entries | Refusal; partial copy removed | Remove excess entries from the library bundle before importing. |
| Sparse files | Refused when logical size > 64 KiB and allocated blocks (`st.blocks * 512`) < half logical size | Refusal; partial copy removed | Replace sparse files in the bundle with regular materialized files. |
| Symbolic links | Skipped during directory walk; refused on `CurrentVersion.flexolibrary` and database files | Refusal or skip | Use a real library bundle rather than symbolic links. |

Each file is opened with `O_RDONLY | O_NOFOLLOW | O_NONBLOCK`, validated via `fstat` on the open
descriptor, and streamed from that descriptor. Failed or aborted copies and reads remove their
temporary directory under `fcp-copies/` in a `finally` cleanup path.

## Final Cut Pro library read and connector (`reader`, `connector`, `watch`)

| Limit | Value | When exceeded | Remedy |
| --- | --- | --- | --- |
| SQLite views, triggers, virtual tables and generated columns | Forbidden in library databases | Read refused | Remove views, triggers, virtual tables or generated columns from the library database before importing. |
| Timeline items per library read (`MAX_ITEMS`) | 50,000 items | Read refused | Split the library into smaller libraries or archive unused projects. |
| Timeline item nesting depth | 64 levels | Read refused | Flatten excessive nested storylines or anchored items. |
| Reference clip expansion depth | 8 levels (with cycle detection) | Left unexpanded | Reduce compound, multicam or synchronized clip nesting depth. |
| Expanded reference items (`MAX_EXPANDED_ITEMS`) | 50,000 items (in `preview-plan` and `first-cut`) | Remaining references left unexpanded | Reduce compound, multicam or synchronized clip fanout before previewing or laying out scenes. |
| Observations per import (`MAX_OBSERVATIONS`) | 100,000 observations | Import refused before writing | Split the library or import fewer projects at once. |
| Read-child stdout size (`MAX_CHILD_STDOUT`) | 64 MiB | Child killed; read refused | Split the library so the serialized read fits within 64 MiB. |
| Read-child heap (`CHILD_HEAP_MB`) | 512 MiB (`--max-old-space-size=512`) | Child exits; read refused | Split large libraries before importing. |
| Read-child timeout (`CHILD_TIMEOUT_MS`) | 60 seconds | Child killed; read refused | Retry on a smaller or idle library bundle. |
| Active library watches (`MAX_WATCHES`) | 32 watches | Refusal (422) | Stop an unused library watch before starting another. |
| Media content-id cache files kept | 64 newest `.media-*.json` files | Oldest caches pruned | Automatic cleanup; no owner action needed. |

Relationships in `Z_13ANCHOREDITEMS` and other join tables are deduplicated per parent, and
placement traversal tracks visited items and storylines so shared references cannot amplify output.
Media files are resolved only as regular files inside the copied or named library bundle; symbolic
links inside the bundle are never followed, and `__BackupInfo.plist`'s `originalURL` is never
followed to paths outside the bundle.

## Timeline diff and guides (`diff`, `steps`, `guides`)

| Limit | Value | When exceeded | Remedy |
| --- | --- | --- | --- |
| Items per timeline in `diffProjects` (`MAX_DIFF_ITEMS`) | 50,000 items | Diff refused | Split the timeline before comparing. |
| Items per version for step guides (`MOST_ITEMS`) | 5,000 items | Guide returns pitfall instead of steps | Compare smaller timelines or sections. |
| Reordered clips in one storyline (`MOST_DRAGS`) | 100 clips | Storyline reorder listed as pitfall | Compare closer timeline versions. |
| Working-copy operations per guide (`MOST_WORK`) | 3,000,000 units | Guide returns pitfall instead of steps | Compare closer timeline versions. |
| Guide worker concurrency (`MOST_GUIDING` / `MOST_WAITING`) | 2 running, 16 waiting | Extra guide requests refused | Wait for active guide threads to finish. |
| Guide worker heap (`GUIDE_HEAP_MB`) | 256 MiB | Worker stops; no guide stored | Compare smaller timeline versions. |
| Guide worker timeout (`GUIDE_MS`) | 10 seconds | Worker terminated; no guide stored | Compare smaller timeline versions. |

Longest common subsequence computation uses linear-space `Uint32Array` patience sorting (`O(n log n)`
time and `O(n)` memory).

## Board import (`board-import`)

| Limit | Value | When exceeded | Remedy |
| --- | --- | --- | --- |
| `/api/posts` response size (`MAX_POSTS`) | 64 MiB | Response stream aborted immediately | Reduce the number or size of exported posts before importing. |
| Unsized media download stream (`MAX_BUFFERED`) | 256 MiB | Response stream aborted immediately | Ensure the board server sends `Content-Length` or keep media under 256 MiB. |

Both caps count bytes incrementally as chunks arrive and abort the HTTP request through
`AbortController` as soon as the limit is exceeded, without buffering the remainder of the response.

## Proposals and exports through the door (`limits`)

The server checks these numbers and the door's tool schemas are built from the same constants
(`src/limits.mjs`, `src/fcp/export.mjs`), so a client that honours the schema never stops short of
what the server takes. An agent reads them with `read("cut0://limits")`.

| Limit | Value | When exceeded | Remedy |
| --- | --- | --- | --- |
| Ranges in one version (`branches[].ranges`, `MOST_MEDIA_ITEMS`) | 2,000 ranges | Proposal refused | Split the version into scenes, or propose it in parts. |
| Media in one decision option (`decisions[].options[].media`, `MOST_MEDIA_ITEMS`) | 2,000 items | Proposal refused | Name fewer media in the option. |
| Shots one question is about (`about`, `held_about`, `MOST_ABOUT`) | 4 ranges | Proposal refused | Name the shots the question turns on. |
| Overlapping ranges in one clip | Allowed | Never refused | None needed. |
| Ranges in one export (`export_fcpxml`, `MOST_RANGES`) | 2,000 ranges | Refusal (413) | Export in parts. |
| Edits over a base in one export (`MOST_EDITS`) | 2,000 edits | Refusal (413) | Give a version (ranges) instead, or export in steps. |
