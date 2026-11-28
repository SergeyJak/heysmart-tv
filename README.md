# HeySmart TV

Private family media launcher for Media Station X (Samsung, LG, Android TV). Node.js 22+, no third-party dependencies. Existing Tvtest gateway remains independent.

## Run
```sh
node --test
node server.mjs
```
On production set `PUBLIC_BASE_URL=https://tv.heysmart.lv`, bind to loopback and route `/msx/*` through existing Caddy. MSX start parameter: `tv.heysmart.lv`, HTTPS lock enabled. The home page is public and contains no private media URLs.

## Filmix
Set `FILMIX_ACTION` to the verified HTTPS action from the official Filmix MSX start descriptor (menu:, content: or link:). The launcher does not overwrite the MSX start parameter. No Filmix credentials belong in the repository. Actual descriptor and TV sign-in/back navigation need device testing. If the descriptor is a plugin action rather than a direct HTTPS URL, add targeted support after inspecting it.

## Private IPTV
Set `TV_PROFILES_FILE` to an absolute path outside the repo containing a JSON array of objects:
```json
[{"name":"Family","code":"<12 random decimal digits>","playlist":"/absolute/private/playlist.m3u"}]
```
Generate a separate code per profile with `node -e 'console.log(require("node:crypto").randomInt(100000000000,1000000000000))'`. Protect both files with chmod 600 and keep them readable only by the service user. Use authorized gateway-generated playlists containing HTTPS URLs on PUBLIC_BASE_URL's origin (other origins are filtered). Never use raw upstream provider URLs. The old TV_PLAYLIST_FILE flag is intentionally rejected to prevent publishing playlists by mistake.

TV → Television → Enter personal code. The server returns a categorized catalog only after a correct code via POST; no private URLs are returned by GET. Codes are not sent in URL queries. Global limit 12 attempts/minute, fail closed. This is preliminary access control, not persistent device pairing. An authorized MSX client necessarily receives gateway playback URLs and could retain them; revoke access in the gateway as well if needed. No public redistribution, do not commit actual codes or playlists.

## Next
- Confirm native artwork rendering, Filmix startup/back and authorized IPTV playback on actual TVs.
- Persistent device pairing/revocation, EPG, favorites, search, client playback recovery/telemetry.
