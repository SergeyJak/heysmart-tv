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
