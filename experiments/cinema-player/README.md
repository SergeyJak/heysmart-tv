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

Native HTML5 video errors do not expose HTTP status or Retry-After. Both private players stop the media load on failure. A native decode error offers manual quality change without a global pause. Network errors allow a manual retry after a short 30-second anti-burst pause; ambiguous failures and startup timeouts stop the attempt and require diagnosis, without automatic retries. The short local pause is recorded separately from an actual provider 429 and returned by the lab as HTTP 503 with Retry-After, not a provider rate-limit claim. Manual playback controls recheck the lab pause before loading or seeking. A browser autoplay denial only prompts for a Play press and does not record a pause. If the browser network panel shows a provider 429, observe its full Retry-After before further requests; the short local guard is not a substitute for that deadline. Existing stored deadlines are not shortened by the update. Do not clear the pause or rebind to continue testing during a provider limit.

The request lock deliberately fails closed if a process crashes mid-request or the cooldown cannot be saved. Stop all lab and diagnostic processes and verify any provider deadline before recovering a stale lock; do not delete either cooldown file to resume traffic.

Posters are shown only when the descriptor passes the conservative HTTPS image URL policy and the browser supports native lazy loading; otherwise text cards remain usable. Typing in the filter reuses the same cards rather than reassigning image URLs. Real poster URLs and nested series structure still need live validation. Search is local to the current loaded list; the provider search protocol has not been verified.

## Device binding

Use the private UI button “Привязка Filmix”, enter the displayed code in the provider's account portal and select “Я ввёл код”. No automatic polling or registration. The existing device ID remains unchanged; a successfully confirmed session is stored atomically with mode 0600. A failed or cancelled activation retains the previous session. The CLI alternative is:

```sh
node experiments/cinema-player/filmix-bind.mjs
```

The new binding wizard has synthetic regression coverage, but still needs a real reauthorization test when necessary. Reauthorization must not be used to circumvent a media cooldown.

## Boundaries and next gate

Provider reference: https://wiki.forkbrowser.top/wiki/FXML and https://filmix.gg/consoles/fork-player. Filmix announced a second Fork portal at http://fork.filmix.dev in https://t.me/s/filmixuhd/100. Public documentation about third-party players alone does not establish a supported custom-client API or licensing/permission. Provider confirmation for this custom integration remains outstanding.

The restricted flat XML parser rejects DTDs, external entities, unsupported nested markup and attributes. An opt-in repair handles literal ampersands in provider text. Portal requests are restricted to the known HTTPS origin and /fork/ path, reject redirects, and enforce time/size bounds. Navigation IDs are opaque and browser responses do not contain raw portal URLs or activation tokens. Selected playback URLs are delivered only to the private session.

CI tests use synthetic documents and media fixtures, not the live provider. Before production integration: obtain provider confirmation, establish the reason for the recurring 429, validate real series/posters and binding, and verify playback/remote compatibility on Samsung, LG and Android TV. Global provider search, DRM, profile history and production deployment are explicitly out of scope for this experimental PR.

## 12 Dec playback observation

After the prior cooldown, the catalog and binding check succeeded, but the first browser MP4 GET returned 429 with Retry-After 3600 at 06:01:06 UTC. No seek or quality switch had been attempted. The previous normal-playback path sent a VPS HEAD before the browser GET. Whether the extra request contributes to the restriction is unconfirmed; the no-HEAD change must be tested only after the actual provider deadline and any other active limits have expired. Keep the same authorized session and network configuration. Do not retry on 429, rotate identities, or proxy media to circumvent a restriction.
