# Listen

The `listen` tool (scope `propose`) measures the sound of a clip while it plays on this Mac. See
[Listen to a clip](../how-to/listen-to-a-clip.md) for the set up and the owner's part.

## Request

| Field | Meaning |
| --- | --- |
| `project` | The project the numbers belong to. |
| `url` | A public http(s) page with the video, at most 2000 characters. |
| `start_s` | Where in the video to start, in seconds, 0 by default. |
| `seconds` | How long to listen: a whole number from 1 to 600. cut0 listens in real time. |
| `label` | What the clip is, in a few words, at most 120 characters. Searched by `find`. |
| `song` | `true` for a song that may go into the cut. Then it is also measured where somebody sings, where the full band comes in and where it can stop, and `cut0://song/<project>/<observation>` tells it at the seconds of the page. The voice is taken out in memory, by macOS, and only its level is kept, twenty times a second. |
| `id` | With nothing else: the status of a listen. A lane sees its own listens; a run's token sees its own project's alone, and another project's answers as one that does not exist. |

Where the owner turned on Listen to Songs for the film (Settings, Permissions: `agent.songs`), a request with `song: true` for a page of a site songs are on (`SONG_PAGES` in `src/listen.mjs`) starts at once, or when the listen before it is over, and its answer has `allowed_by`. Turned off, those that have not begun wait for a yes like any other.

An agent gives a page and a length, nothing else: cut0 chooses how to play it. A request returns
`{"id": "listen-<n>", "status": "waiting", "host", "consent", ...}`. `{"id"}` returns its status:
`waiting`, `running`, `done`, `silent`, `failed`, `stopped`, `declined` or `expired`, with a plain
`line`, and once done a `result`: the observation ids, the page title, `from_s` (where in the video
the sound measured starts), `heard_s`, `split`, `first_sound_s`, `music` and `integrated`. Without `--separate` the
sound is not split: `split` is false, `music` is null, and only the loudness of the whole is told. A listen of a page
that played in neither of cut0's own has `next`, the id of the listen cut0 then put to the owner
(see below); that one has `asked_by: "cut0"`, `after` and `browser`, and in the owner's browser
its result also has `muted_after_s` and `still_playing` (how long cut0 kept the browser muted after
the stretch, and whether it still made sound when cut0 let go). Ids never repeat.

Refused: a project that does not exist, any field but these, `seconds` outside 1 to 600, a label
that looks like a file path or name, macOS older than 14.2, a
second request from a lane while one of its own waits or runs, and a sixth while five wait (cut0's
own ask about the owner's browser waits under the same cap of five). A page that a
sign-in, a consent page, a bot check, an age check or the player's own error blocks fails with what
blocked it.

## Pages cut0 opens

Public http and https pages only. Before the owner is asked, and again when the listen starts,
cut0 refuses, with one answer for all of them:

- an address on this Mac or the local network, in any form: loopback, private, link-local,
  carrier-grade NAT, unique-local, site-local, multicast, reserved and documentation ranges,
  `0.0.0.0` and `::`, local-use NAT64 (`64:ff9b:1::/48`), `::ffff:0:0/96` and Teredo, IPv6 forms
  that carry one of those (mapped, NAT64, 6to4), and every address of this Mac's own interfaces.
  Decimal, octal, hex and short forms of an address, and every written form of an IPv6 address
  (short or full), are read as the address they name;
- a name without a dot, `localhost`, and names under `.local`, `.localhost`, `.localdomain`,
  `.internal`, `.home.arpa`, `.lan`, `.home` and `.corp`;
- a name that resolves to any such address;
- an address with a user name or password, and every scheme but http and https.

Hosts are compared in one normal form: lower case, punycode for a name in another script, and one
final dot removed, so `localhost.` is localhost. cut0's own ports are on loopback, so they are
refused with the rest.

When the listen starts, the rule is: nothing a page does makes either engine send a packet, TCP
or UDP, to anything but cut0's proxy. The proxy listens on 127.0.0.1 only, on a port of its own,
for one listen and only while it runs, and serves only requests that carry that listen's own
secret as proxy credentials, which only the two engines hold (on the player's standard input and
over Chrome's DevTools pipe, never in an argument). Unauthenticated sockets are capped separately
(32 of the 256 connection slots, evicting the oldest idle unauthenticated socket) with a 2 s
handshake timeout and close immediately on auth failure, so an unauthenticated local process cannot
stall an authenticated listen. It checks every field before use and answers
anything malformed with an error, so no request can end the daemon. It resolves each name itself
and connects to the address it checked, so a name that answers with a local address, at once or
a moment later (DNS rebinding), reaches nothing. In each engine:

- **cut0's Chrome** sends every connection, loopback included, through the proxy: page, frames,
  workers, pop-ups, WebSockets and the rest. Held in the engine itself, before any page loads:
  - WebRTC by the profile's own preference, written before Chrome starts
    (`webrtc.ip_handling_policy` `disable_non_proxied_udp`): no address of this Mac is gathered, no
    UDP is sent and nothing is announced by mDNS. A WebRTC peer could be reached only through the
    proxy, which checks it. The command-line switch for the same policy does nothing in headless
    Chrome, so cut0 does not rely on it.
  - QUIC by `--disable-quic`, so no HTTP/3 and no WebTransport.
  - DNS by `--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1` (the proxy's own
    address), so Chrome resolves no name itself; every name goes to the proxy.
  DevTools watches every request of the page, its frames and its workers (shared and service
  workers included), so a main-frame navigation to such an address ends the listen, and the proxy
  connects only to a host DevTools saw one of them ask for. Chrome's own requests (sign-in,
  updates, optimization hints and the like) never appear there, so they go nowhere, even once
  Chrome holds the proxy's secret. Downloads are denied and other tabs closed.
- **cut0's player** sends requests for names through the same proxy. WebKit does not send
  loopback, local names or private addresses to a proxy, so the player blocks those by their text
  before they go: loopback and every private, link-local, shared, reserved, documentation and
  multicast IPv4 range, every IPv6 literal, `localhost`, local and single-label names, any host
  ending in a dot, and any address with a user name. Its navigation check refuses a navigation,
  redirect or frame to such an address, resolving the name. Held in WebKit itself, for every frame
  and worker: WebRTC, WebTransport and DNS prefetch are turned off by WebKit's own feature switches
  (`PeerConnectionEnabled`, `WebTransportEnabled`, `LinkDNSPrefetchEnabled`). If this Mac's WebKit
  cannot turn one of them off, the player does not play.

How it is proved: one page served on 127.0.0.1 tries every network API a page has (fetch, XHR,
WebSocket, WebTransport, EventSource, a beacon, an image, and WebRTC with STUN and TURN servers and
a remote peer) at every loopback form, from the main frame, a blank frame, a srcdoc frame, two
sandboxed frames, a worker, a shared worker and a service worker. A UDP and a TCP logger listen on
127.0.0.1 and on `::1`. In each engine, no logger receives a packet; macOS's own per-socket counts
(`nettop`) for every process of the engine show no UDP byte sent anywhere, the local network
included; and every TCP connection the engine holds is to the proxy (for the player, also to the
test page itself, which WebKit reaches directly). Chrome is also left idle for 60 s after a page
has made it hold the secret: no logger gets a packet, it sends no UDP, and of what it tries by
itself (`clients2.google.com`, `www.gstatic.com`, `www.google.com`, `accounts.google.com` and
`optimizationguide-pa.googleapis.com` on the last run) nothing is a host the proxy would connect
to. Checked by hand without the switches, the same
page sent WebRTC over UDP to the loggers and mDNS to the local network from Chrome, and QUIC and
WebRTC to the loggers from the player. Not seen by these counts: a name the system resolver
(`mDNSResponder`) is asked for on an engine's behalf. Neither engine asks it for a name of the
page's: Chrome resolves nothing itself, and WebKit sends names to the proxy and prefetches none.

A page that goes to such an address while cut0 listens ends the listen with the same one answer,
also when the page first looks stalled. A move to `0.0.0.0` makes no request in the player.

What remains open: in cut0's player, an address the engine canonicalises into a form the text
rules do not name would go straight out; the forms tried (decimal, octal, hex, short, mapped) all
came back as the dotted address and were blocked. A page can still send requests to public
addresses of its choosing, through the proxy, as any page can. No public page has yet been played
through either engine: every test of them uses pages served on this Mac. The ask about the
owner's own browser is tested with stand-in tools only, never the owner's browser.

## What is measured

Every time counts from the start of the sound measured (`from_s` in the video).

| Number | Meaning |
| --- | --- |
| `first_sound_s` | The start of the first 100 ms block of the mix above -70 LUFS. |
| `music.settled_lufs` | The median of the music's momentary loudness at or above its 95th percentile minus 10 dB. |
| `music.entry_s` | The end of the first of 10 momentary values in a row within 20 dB of settled. |
| `music.rise_s` | From entry to the first of 10 in a row within 2 dB of settled. |
| `music.entries` | Every entry: after the music was out for 10 values in a row, with its rise and when it leaves. |
| `music.under_voices_db` | Integrated speech minus integrated music, from the end of the rise to the end. |
| `music.under_voices_and_effects_db` | The same with speech and effects together. |
| `integrated` | Integrated loudness of the mix and of each stem (BS.1770, gated at -70 LUFS and 10 LU under). |

Loudness follows ITU-R BS.1770: K-weighting, 100 ms blocks, momentary loudness over 400 ms every
100 ms. The `listen.loudness` observation holds that series for the mix, speech, music and effects
(`t0` 0.4 s, `step` 0.1 s) and the loudness of each whole second (`seconds`).

## How

- **Order**: cut0 plays the page in its own player; where it does not play there, in a headless
  Chrome of its own. If it plays in neither, cut0 itself puts a new listen to the owner: the same
  page in the owner's default browser, named before the yes. An agent cannot ask for the owner's
  browser; the owner can also choose it in `cut0 listen-check --browser`.
- **Player**: `cut0-listen play --max <s> --proxy 127.0.0.1:<port> -- <url>`, with the proxy's
  secret as the first line on its standard input, a WKWebView in a non-activating panel titled
  "cut0 is listening" that takes no clicks and no focus, with a non-persistent data store, the
  default user agent and autoplay allowed for that view. It denies the microphone, camera,
  location, notifications, pop-ups, new windows, dialogs and downloads. It starts as a process
  macOS holds responsible for itself, so the WebKit processes that play its sound are tied to it
  alone. It reads the page's state (time, pause, end, an ad, the player's error) and presses
  nothing. It ends by its own timer after `--max` seconds, which no page can change, and when its
  standard input closes, so it ends with the daemon.
- **cut0's Chrome**: Google Chrome from `/Applications`, headless, with a new throwaway profile,
  driven over a DevTools pipe (`--remote-debugging-pipe`) whose other end only the daemon holds:
  when the daemon is gone, Chrome reads the end of the pipe and quits, in about a tenth of a
  second. A guard process (`src/listen-guard.mjs`) leads a process group of its own with Chrome in
  it, so a signal to the daemon's group (the terminal closed, Ctrl-C, a kill of the group) reaches
  neither; it ends the group and removes the profile when the daemon goes (its standard input
  closes), at its own time limit, or when Chrome exits. cut0 also ends the group itself when the
  listen ends, whether or not the guard is still there, and removes the profile only once Chrome
  is gone. If the guard or Chrome ends during a listen, the listen ends at once and keeps nothing.
  Profile folders left behind (the daemon and the guard killed together) are removed at the next
  listen once their Chrome is gone. It waits out an ad, presses the player's own skip button where
  one shows, and seeks to `start_s`.
- **Nothing heard aloud**: the player or Chrome first opens a silent page of cut0's own, so its
  sound process is known to Core Audio; cut0 taps it by process id, and only once the tap is up
  does the page load. Samples count from when the video plays. The capture process leads a detached
  process group of its own, so even a SIGKILL to the daemon's group leaves it alive to read stdout
  EOF and keep the tap on until every tapped process is gone, up to 2 s. If the daemon ends or crashes, or
  the terminal closes or Ctrl-C reaches the daemon's group (SIGHUP, SIGINT), the capture keeps the
  tap on until every tapped process is gone, up to 2 s, so it never lets go before the player or
  Chrome has stopped. On Ctrl-C, a stop or the terminal closing, the daemon ends a listen first,
  page before tap. Tested by a stand-in daemon in a group of its own: SIGHUP and SIGINT to the
  group, SIGKILL of the group, and SIGKILL of the daemon and the guard at the same instant leave no
  process of either engine, and a muted tap of anything left would hear it. When the stretch is heard, or a
  pause, an ad, an end, a stall or a stop comes, cut0 closes the player or Chrome while the tap is
  still up, then ends the tap, and only then is the sound split. A probe on a tone page measured
  the first sample heard at 8 ms into the media and the player gone 9 ms after it was told to quit,
  with the tap up 310 ms longer; one tap buffer is about 10 ms.
- **Capture**: a Core Audio process tap of cut0's player or Chrome by its process id, with every
  process under it or that macOS holds it responsible for, found again whenever the list of audio
  processes changes; or, in the owner's browser or the owner's CLI, of an app by its bundle id with
  its helper processes (each process macOS holds the app responsible for, and those under it whose
  bundle id starts with the app's). The tapped processes are muted while tapped. The tool is
  `tools/listen/cut0-listen.swift`, built with `swiftc` when the daemon starts with `--separate`,
  or at the owner's first yes. A page that plays while every sample heard for 3 s is zero fails
  with the permission line, naming the app macOS asks about: macOS gives silence, not an error,
  when System Audio Recording is not allowed.
- **Separation**: Bandit-v2 (code Apache-2.0, weights CC BY-SA 4.0), run locally by
  `tools/separate/separate_stream.py`, on 24 s windows every 16 s. Of each window only its middle is
  kept, 4 s in from each inner edge.
- **Nothing kept but numbers**: the sound passes through pipes and memory only.
- **Kept**: an extractor run `cut0.listen` with the request (the page's host, not its address) and
  the owner's event, and the observations `listen.music` and `listen.loudness`, class D, which
  name the page by its host. The full address is in the owner's `listen_decision` event, class P,
  and in the listen's status for the lane that asked. The activity log keeps the host and a hash
  of the address. They are about the project, not an asset, so `find` lists the newest of each per
  project: read older ones by the ids `listen` gave. Ended listens past the last 50 are let go from
  memory; their status is then read from the activity log.
