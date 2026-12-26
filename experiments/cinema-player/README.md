# HeySmart Cinema Lab

Private, independent HTML5 cinema player prototype. This is a separate experiment, not a production launcher integration. No IPTV gateway, existing MSX/Filmix routes, Caddy configuration, or production service changes.

## Verified behavior

- Public CC0 demo: playback, pause, seek, format switching, remote navigation.
- On 11 Dec 2026 the user's activated Filmix session returned a legacy XML root catalog (90 entries), films section (103 entries), film details, voice options and three MP4 qualities.
- HTTPS HEAD for a 720p source returned 200, video/mp4 and advertised byte ranges. User confirmed actual private browser playback, seeking and quality changes after the initial 429 cooldown.
- A later film returned HTTP 429 with Retry-After 36000. The exact provider-side cause is unknown. A VPS HEAD success is not proof of client playback or permission.

## Start the isolated demo

Node 22+:

```sh
node --test experiments/cinema-player/*.test.mjs
node experiments/cinema-player/lab.mjs
```

Open http://127.0.0.1:8898/. The demo uses a fixed public CC0 sample; no provider credentials or requests. For physical TV compatibility testing of the public demo only, explicitly bind the lab to the test computer's LAN IP with CINEMA_LAB_HOST on a trusted network. Never publish the lab.

## Private catalog preview

Requires the existing local device ID in ~/.config/heysmart-cinema-lab/device-id and an activated session in session.xml. An absent session can be bound using the private UI. Only use an authorized existing device and respect the provider's account and device limits.

```sh
node experiments/cinema-player/filmix-catalog.mjs
```

The service binds to 127.0.0.1:8898. Open through a private SSH local port forward on port 8898 using the one-run link printed by the server. Keep that link private; do not expose the lab through Caddy, LAN or MSX. Stop with Ctrl+C.

The UI provides a film grid, readable descriptions, safe plain HTTPS poster descriptors, local title filtering, category browsing, generic nested season/episode navigation, voice and quality selection, remote arrow navigation and local back history. Normal catalog playback validates the selected HTTPS MP4 descriptor and public IPv4 DNS before direct browser playback. It sends no preliminary CDN HEAD; an explicit transport diagnostic may still perform HEAD. No proxy, caching or video download by the VPS. This reduces redundant requests, not provider restrictions. A successful DNS lookup does not prove playback availability or entitlement. Quality changes preserve playback position and controls hide after five seconds of playback.

Catalog pages load on demand and reuse the same Films section when opened via home or Categories. All live catalog, media HEAD, diagnostic and binding entry points share a per-directory request lock and cooldown. An observed HTTP 429 stops the active operation immediately, including multi-quality diagnostics; Retry-After is saved across processes and restarts. These tools do not retry or rotate devices.

Native HTML5 video errors do not expose HTTP status or Retry-After. A known decode error permits manual quality change, and an autoplay denial only prompts for Play. All other native errors and startup timeouts stop media without retry and persist a shared, open-ended hold (local HTTP 503 with no Retry-After). Closing the player or restarting the lab does not clear it. A known provider deadline stays in effect.

To classify an existing failure, inspect the **already recorded** video response in DevTools Network. Do not send a new request to discover the status. If it is 429, calculate the UTC deadline from the response time and its Retry-After, then record it locally:

```sh
node experiments/cinema-player/resolve-media-failure.mjs --until YYYY-MM-DDTHH:MM:SSZ
```

Only for a response independently confirmed **not** to be rate-limited, use `--confirmed-non-429` instead. Neither form sends a provider request or shortens an existing deadline. Reload the local lab after recording; never clear an unknown hold without evidence. If the browser says that storage was not confirmed, reload to submit the local report before classifying it. Do not rebind or change networks to resume during a provider limit.

The request lock deliberately fails closed if a process crashes mid-request or the cooldown cannot be saved. Stop all lab and diagnostic processes and verify any provider deadline before recovering a stale lock; do not delete either cooldown file to resume traffic.

Posters are shown only when the descriptor passes the conservative HTTPS image URL policy and the browser supports native lazy loading; otherwise text cards remain usable. Typing in the filter reuses the same cards rather than reassigning image URLs. Real poster URLs and nested series structure still need live validation. Typing filters the current list immediately and, once at least three characters are entered, submits a search after 800 ms without further input. Searches use the advertised root search entry and legacy FXML GET search parameter. There is no search button. Search results are cached in memory (20 recent queries), not automatically refreshed. Full-size poster descriptors are preferred only when explicitly supplied and valid; otherwise the original thumbnail remains.

## Device binding

Use the private UI button “Привязка Filmix”, enter the displayed code in the provider's account portal and select “Я ввёл код”. No automatic polling or registration. The existing device ID remains unchanged; a successfully confirmed session is stored atomically with mode 0600. A failed or cancelled activation retains the previous session. The CLI alternative is:

```sh
node experiments/cinema-player/filmix-bind.mjs
```

The new binding wizard has synthetic regression coverage, but still needs a real reauthorization test when necessary. Reauthorization must not be used to circumvent a media cooldown.

## Boundaries and next gate

Provider reference: https://wiki.forkbrowser.top/wiki/FXML and https://filmix.gg/consoles/fork-player. Filmix announced a second Fork portal at http://fork.filmix.dev in https://t.me/s/filmixuhd/100. Public documentation about third-party players alone does not establish a supported custom-client API or licensing/permission. Provider confirmation for this custom integration remains outstanding.

The restricted flat XML parser rejects DTDs, external entities, unsupported nested markup and attributes. An opt-in repair handles literal ampersands in provider text. Portal requests are restricted to the known HTTPS origin and /fork/ path, reject redirects, and enforce time/size bounds. Navigation IDs are opaque and browser responses do not contain raw portal URLs or activation tokens. Selected playback URLs are delivered only to the private session.

CI tests use synthetic documents and media fixtures, not the live provider. Before production integration: obtain provider confirmation, establish the reason for the recurring 429, validate real series/posters and binding, and verify playback/remote compatibility on Samsung, LG and Android TV. Live search compatibility, DRM, profile history and production deployment are not yet validated.

## 12 Dec playback observation

After the prior cooldown, the catalog and binding check succeeded, but the first browser MP4 GET returned 429 with Retry-After 3600 at 06:01:06 UTC. No seek or quality switch had been attempted. The previous normal-playback path sent a VPS HEAD before the browser GET. Whether the extra request contributes to the restriction is unconfirmed; the no-HEAD change must be tested only after the actual provider deadline and any other active limits have expired. Keep the same authorized session and network configuration. Do not retry on 429, rotate identities, or proxy media to circumvent a restriction.

## 13 Dec playback observation

After the no-HEAD change reached main, the user confirmed four consecutive film changes without HTTP 429. This is a positive observation, not proof of the underlying CDN rate-limit mechanism. Keep playback transport and existing cooldown behavior unchanged while developing catalog UI.

## Search results and image quality

Live search returned relevant results for Интерстеллар and Теория большого взрыва on 13 Dec. The submitted term remains visible when results arrive, and server results are not filtered again by that same term. Editing the input filters locally while the 800 ms debounce runs. Only one request is active and only the latest new term can follow a successful request. Errors and 429 cancel queued searches, with no automatic retries. Back, clearing the field, selecting a card, opening categories or binding cancel pending searches; restoring an earlier page does not trigger a new search. The catalog prefers explicitly provided full-size poster URLs, including a safe same-origin image from the existing description, using the thumbnail only when no valid larger descriptor is available. If an image request fails, the card stays readable without retrying or requesting a second image; the browser cannot distinguish HTTP 429 from other image errors. A late search response does not replace newer input. Small images are displayed at their natural size rather than enlarged into blurry posters. No guessed CDN paths or extra catalog/media requests. True high-resolution artwork depends on the descriptors Filmix supplies; real artwork availability still needs validation.

## Live search

The UI starts global search after 800 ms of idle input, with at least three characters. Intermediate terms are discarded; the last pending term may run after an in-flight request succeeds. Server-side cache and shared provider cooldown remain unchanged. No requests are initiated by restoring search history, and no search is retried automatically on failure. IME composition is respected. Real provider behavior under this lower-volume automatic search still needs user validation.

## Default playback quality

Selecting a film, episode or audio option that opens a pure quality list starts the highest recognized advertised resolution directly (4K / 2160p, FullHD (1080), 720p, 480p, 360p). Only that one opaque quality ID is requested. Mixed navigation/play pages remain explicit to avoid picking the wrong episode or audio track. The current quality button opens a sorted in-player menu, including the selected option, with remote arrow navigation and Back to dismiss. Explicit quality changes preserve the playback position. Returning from automatically started playback skips the intermediate quality page. No fallback or automatic retry after a failed stream, and no extra media probes. Actual high-resolution device compatibility still needs validation.

## Default audio / dubbing

Recognizable pure audio-option pages (e.g. Дубляж [1080, Чистый звук]) automatically select their first entry in provider order, then start the highest available quality. The audio button appears only if multiple audio choices exist. Switching audio fetches only the explicitly selected option's quality list and one chosen stream; the latest playback position is preserved and the quality menu is refreshed for that audio version. Back returns to the originating film or episode list. Unknown or mixed navigation pages remain manual so that seasons and episodes are never selected by inference. No provider probes, automatic retries or new playback transport. Real provider audio label variants and stream durations still require live validation.
