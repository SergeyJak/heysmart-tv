# Independent Cinema player lab

Phase 1: a standalone HTML5 player with a fixed, public CC0 MDN demo catalog. It does not import server.mjs, use Filmix credentials, call Filmix, proxy media, or change any production route/service. No IPTV or TMDB configuration is used.

Run locally with Node 22+:

```sh
node --test experiments/cinema-player/lab.test.mjs
node experiments/cinema-player/lab.mjs
```

Open http://127.0.0.1:8898/. Test play/pause, seek, format change, retry, and returning to the catalog. For a physical TV on a trusted local network only, explicitly set CINEMA_LAB_HOST to the test computer's LAN IP and open that address in the TV browser. Do not expose this lab to the Internet or add it to Caddy/MSX production. The sample is directly loaded from https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.mp4 (and WebM variant). It is a short compatibility clip, not Filmix.

## Provider feasibility

Filmix publicly reports that interface API availability and video availability are independent (https://t.me/s/filmixuhd). The public PRO page mentions third-party players (https://filmix.gg/pro.html), but that alone does not establish authorization or a stable API contract for a custom client. No supported developer API documentation was found. Ask provider support for documented third-party playback/catalog access, licensing terms, account authorization, device limits, supported formats, and session expiry. Do not extract private app tokens, impersonate devices, bypass account restrictions, or add unverified stream endpoints.

Next gate: physical Samsung/LG/Android TV remote/playback compatibility and a documented authorized provider integration. Catalog search, episode/audio selection, profile history, native HLS/DASH and DRM are not implemented. Existing cinema metadata UI remains untouched. CI HTTP tests verify route boundaries, asset syntax and the demo catalog; actual media decoding and remote behavior require hardware testing.

## FXML investigation

Official references: https://wiki.forkbrowser.top/wiki/FXML and https://filmix.gg/consoles/fork-player. Filmix announced a second Fork portal at http://fork.filmix.dev in https://t.me/s/filmixuhd/100. Both public portal entry URLs could not be opened from the research environment; this does not establish a service outage. The actual Filmix response format, authorization requirements and supported third-party client contract remain unverified.

`fxml.mjs` implements a deliberately limited JSON-only parser for approved HTTPS origins, with data-only navigation and media links, size limits and tests. It does not interpret remote commands, HTML, request overrides, search hooks, or device identifiers; it is not wired into the player yet. It makes no network requests. Validate actual authorized portal compatibility before wiring an adapter into the launcher. Legacy XML and activation are not implemented.

## VPS observation (11 Dec 2026)

Both HTTPS portal roots returned HTTP 200, text/xml; charset=utf-8. Both had a channels root with one channel containing title, playlist_url and description. This confirms a legacy XML entry document, not the format of subsequent pages or a working login. Added an offline restricted legacy XML parser (`fxml-xml.mjs`) normalizing this flat structure through the existing JSON policy. It rejects DTDs, entities other than predefined/numeric character references, attributes, and nested markup. Tests use synthetic documents matching the observed tag structure, not an actual Filmix payload. Next: inspect the public entry link's origin and scheme without printing credentials or URL query values; verify provider authorization before following authenticated flows. No live portal requests or production integration added.

## Private playback preview

VPS observation: one activated catalog returned three plain HTTP MP4 options, and an HTTPS HEAD request for 720p returned HTTP 200, video/mp4 and advertised byte ranges. This is not a successful playback test. `node experiments/cinema-player/filmix-preview.mjs 'Film title'` uses the existing local activation, checks available quality options over HTTPS, and binds only to 127.0.0.1:8898. Open through a private SSH local port forward on port 8898 using the one-run link printed by the server. Do not share that link or publish the preview through Caddy, LAN or MSX. Video is loaded directly by the browser; no media is proxied, cached, downloaded by the VPS, or exposed publicly. Browser playback, seeking, possible IP restrictions and provider authorization for a custom client remain unverified. Stop with Ctrl+C. Tests use synthetic descriptors only.

## Private multi-film catalog (phase 2)

User confirmed successful browser playback, seeking and quality changes on 11 Dec 2026 after the initial HTTP 429 cooldown expired. No TV compatibility or provider permission for a custom client has been confirmed.

Run `node experiments/cinema-player/filmix-catalog.mjs` instead of the single-film preview, keeping the same private loopback SSH tunnel. The UI lists poster-bearing entries from the observed Films section as text cards, supports local title filtering, remote arrow navigation and local back history, and loads voice/quality pages only when selected. The selected MP4 receives a single HTTPS HEAD check before direct browser playback. No media proxy, automatic retries, external poster fetches, raw portal links in catalog responses, search hooks, genre browsing, series or public deployment. The session caches visited metadata in memory and blocks further provider requests after an observed server-side 429 until Retry-After (or a conservative fallback). Native browser media errors do not expose HTTP status to the player; there is no automatic retry and the user must observe any media Retry-After in developer tools. The dynamic private player permits HTTPS media origins in CSP; only server-validated selected sources are handed to the UI. Stop with Ctrl+C; never expose the lab publicly.

## Existing-device binding wizard

If the provider session expires, run `node experiments/cinema-player/filmix-bind.mjs` interactively on the VPS. The wizard uses the existing local device ID, displays the official activation code and account page when needed, and waits for manual confirmation. It makes one refresh request after confirmation and atomically replaces session.xml with mode 0600 only after receiving a valid Catalog entry. Cancellation, errors and rate limits retain the existing session; no new device IDs, automatic retries or playback requests. Do not reauthorize to evade a media rate limit: observe Retry-After independently. The observed four-character activation challenge is covered by synthetic tests; the new wizard still needs live validation when reauthorization is actually needed.
