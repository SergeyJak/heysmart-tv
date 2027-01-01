# HeySmart TV

Private family media launcher for Media Station X (Samsung, LG, Android TV). Node.js 22+, no third-party dependencies. Existing Tvtest gateway remains independent.

## Run
```sh
node --test
python3 -B -m unittest discover -s tools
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

TV → Television → Enter personal code. The first login uses a correct code via POST. Later visits use an opaque 256-bit session cookie, valid for up to 180 days. The cookie is HttpOnly, Secure and scoped to `/msx/`. The server includes `SameSite=None` except for Chromium 51–66, which rejects that attribute. This includes webOS TV 4.x. The server stores only a hash of the session token in owner-only files in TV_PROFILES_FILE.sessions, alongside the profiles file; no new environment variable or migration is needed. Unauthenticated GET returns only the login page. Codes are never sent in URL queries. Global login limit 12 attempts/minute. The legacy catalog has 'Сменить профиль' to revoke the current session; this remains available in fallback mode. Changing a profile's code/name/playlist path invalidates its sessions; removing the sessions directory revokes all sessions. MSX must support third-party cookies and its documented user: action; if cookies are disabled or cleared, code entry remains available. CORS credentials are enabled for the configured exact MSX_ORIGIN (default https://msx.benzac.de); do not configure an untrusted origin. An authorized MSX client necessarily receives gateway playback URLs and could retain them; revoke access in the gateway as well if needed. No public redistribution, do not commit actual codes or playlists.

## Next
- Confirm native artwork rendering, Filmix startup/back and authorized IPTV playback on actual TVs.
- Validate persistent sessions, favorites, EPG, paged search and playback recovery on actual TVs.

## Favorites and recent selections (0.4.0)
Open a channel's context menu (Menu key) to add it to favorites or choose "Смотреть и запомнить". Ordinary OK uses the existing authenticated remember-and-play server action before starting the native player. The channel menu also offers direct native playback as a fallback (without recording history). Reopening a category fetches its current order: most recently watched channels first, then the remaining playlist order. OK and Back in native playback explicitly fetch the current channel's category, with that channel focused; this does not depend on an implicit related content page. Viewing history is internal and no longer appears as a separate category or on the launcher. Preferences are saved atomically per profile under TV_PROFILES_FILE.preferences (owner-only). Up to 5000 recently watched channels and 100 favorites are retained. Session cookies are required. Native lists no longer load an HTML interaction plugin. Native lists use one row per template group (unless the 1024-group limit requires more), enable CSS animation and avoid speculative page preloading. Ready actions use the structured MSX data action to avoid splitting nested command strings. Guide updates are deferred by 350 ms. The remote's repeat rate is controlled by MSX, not by the server. Actual scroll speed and playback must be verified on physical TVs. CH+/CH− are the built-in MSX fast-scroll alternative; a custom virtualized client is needed if native held-arrow navigation is inadequate. Do not treat server tests as evidence of device animation performance.

## Current programme (optional)
Use the existing cabinet's trusted local XMLTV or gzip file. Run:
```sh
python3 tools/epg_index.py /path/to/cabinet.xml.gz /path/to/private/epg-index.json
```
Add an optional `epgIndex` absolute path to the corresponding profile object in profiles.json. Give each distinct playlist its own index file. Rebuild the index periodically (e.g. every 30 minutes) from that cabinet's XMLTV file. The index retains up to 100 current or upcoming programmes per channel within a six-hour window, including optional descriptions and channel icons. Rebuild existing indexes to display these fields. Channel numbers use tvg-chno when supplied or the original category position otherwise; recent sorting does not change them. The launcher matches the M3U tvg-id to the XMLTV channel ID and displays “Нет данных EPG” when the current programme is missing or expired.

## Guide navigation and search (0.5.0)
The channel list reserves the left six grid units, with a focus-driven EPG preview on the right. Current programme titles, end time and live progress use XMLTV timestamps in Europe/Riga. Preview shows up to five upcoming/current entries as of catalog load. The legacy native catalog refreshes on re-entry. The web TV updates programme details and progress automatically, using the loaded schedule and refreshing it every five minutes while visible. Search is a top-level tile using the official MSX input plugin (Russian/English keyboards, authenticated paged results). Favorite is available from channel options (Menu, yellow shortcut on supported remotes). Native video actions and session files are unchanged.

For existing gateway playlists with a same-host HTTPS XMLTV link in the M3U header, run on VPS as the service user:
```sh
python3 tools/refresh_profile_epg.py ~/.config/heysmart-tv/profiles.json --profile Sergey --configure
```
This writes a private index and configures its path, without printing subscription URLs or restarting either service. The web TV picks up the updated EPG on its next background refresh (within five minutes while visible); the native catalog needs to be reopened. For periodic refresh, run the same command without --configure every 30 minutes. If the header lacks a matching URL, use the local XMLTV procedure above. Do not copy EPG between cabinets. Rebuild failures preserve the old index.

For a batch refresh, omit `--profile`. Periodic runs skip profiles without an index. If an individual feed fails, the command processes the remaining profiles and returns a nonzero exit status.

## Search compatibility (0.5.1)
Search opens through an authenticated native MSX server action. It issues a random, in-memory, search-only grant for 10 minutes, bound to the existing profile session. Opening a new search replaces the previous grant for that session. This permits the input plugin to list matching channel names even when its HTTP requests do not carry the main application's cookie. Without the native session, results contain no stream URLs and use the authenticated native remember/play action instead. Playback and favorites still require a valid session and profile membership. Grants expire on logout, code rotation, process restart or timeout. Do not log full search request URLs. No configuration migration needed. Physical TV verification of the plugin-to-native playback transition is required.

The channel list and EPG panel use dark local artwork, MSX black surfaces and teal progress indicators; category gradients are toned down. No change to native channel layout or playback from categories.

## Native live search (0.6.0)
The Search tile opens a native MSX two-column screen with a Russian, English and numeric keyboard on the left and three taller live channel suggestions on the right. Each remote key sends an authenticated action to the launcher and reloads the same content, using a stable flag and item IDs to restore focus. No separate submit is needed. Search by partial channel name, use the paging controls for additional results, and press OK on a result to play and remember it. Menu (or the yellow shortcut where supported) toggles favorites directly from results. Clear shows up to five recent queries that led to playback. Queries are held in bounded, per-session memory for up to 24 hours of inactivity; they are lost on launcher restart or logout. Channel favorites and viewing history remain persistent per profile.

Opening native search enables the MSX application's global Rounded Style setting (MSX 0.1.156+), which can also affect other MSX screens. The keyboard uses native focus navigation; smoothness and focus retention must be verified on real TVs. "Другой ввод" opens the previous input plugin as a fallback. No new server settings are needed. The native search does not issue plugin grants or expose channel URLs in the search page; playback and favorite actions verify the current session and channel membership.

### Search polish (0.6.1)
The compressed search grid now uses a nine-column keyboard area with alphabetical Russian and English rows, a separate number pad and three double-height result cards per page. The query and result count are separate single-line fields, and key labels are vertically centered. A local PNG replaces the SVG search backdrop to improve compatibility with TV browsers. Physical TV rendering still needs verification. No authentication, playback or EPG changes.

## Midnight (0.7.0)
A shared theme module defines the graphite and teal palette, a locally generated PNG backdrop, and hero artwork. No external image dependencies for the UI itself; channel logos remain optional. Channel rows without logos and the EPG overlay now use solid native colors instead of decorative images that caused light bands on TV. Categories use local illustrated genre covers. The sign-in card uses the live TV landscape, and search results and channel rows share the teal programme start time. The launcher shows the Riga time at load, and up to three recently played channels when the native session cookie is available. The recent tiles expose no stream URL; playback still requires authentication. The regular IPTV catalog remains available if the launcher cannot receive a cookie.

The hero SVGs include a finite, subtle 8-second glow cycle repeated twice; unsupported SVG animation displays the static artwork. The two launcher controls enable CSS transitions, rounded style and execution feedback or disable native transitions and execution feedback. These are global MSX settings and can affect Filmix too; disabling native transitions does not disable the separate finite SVG glow. No extra animation processes, polls, gateway calls or services. Physical TV compatibility and actual appearance must be checked after deployment.

### Channel playback
While watching IPTV, press OK or Back to open the channel list at the current channel. Press Down to open the channel card with the current XMLTV programme when available. Choose «В избранное» or press the yellow key on supported remotes to toggle the favourite while playback continues. Back from the channel card opens the channel list. The live channel stays visible behind the channel list. Leaving the list for the IPTV categories stops playback. Categories, search, sign-in and the home screen show the standard Midnight background. CH+/CH− switch channels during playback started from a list.

## TV access codes for the administrator

The private browser page at `https://tv.heysmart.lv/msx/admin/` shows the profiles with valid codes. Each code is fetched on demand. The browser prompts for username `admin` and a separate randomly generated password.

On a systemd VPS, create the root-only administrator password file once:

```sh
sudo install -d -m 0700 /etc/heysmart-tv
sudo sh -c 'umask 077; set -C; openssl rand -hex 32 > /etc/heysmart-tv/tv-admin-password'
sudo cat /etc/heysmart-tv/tv-admin-password
```

Save the output as the admin password in your password manager. Run `sudo systemctl edit heysmart-tv.service` and add this service override:

```ini
[Service]
LoadCredential=tv-admin-password:/etc/heysmart-tv/tv-admin-password
Environment=TV_ADMIN_PASSWORD_FILE=%d/tv-admin-password
```

Restart the service with `sudo systemctl restart heysmart-tv.service`. The existing HTTPS route for `/msx/*` serves the admin page. Preserve the browser's `Authorization` and `Origin` headers in the proxy. The admin page is disabled when `TV_ADMIN_PASSWORD_FILE` is unset.


## Primary TV interface (0.9.0)
Open `https://tv.heysmart.lv/msx/web-tv` in a TV web browser or desktop browser. This is **not an MSX interaction plugin**. In MSX, select Television directly to launch the primary web client using the in-app link action. At the category root, Back returns to the previous MSX page. From the first category, press Up to reach the header. Actual MSX device navigation, link validation, cookies, remote and playback still require physical testing. The legacy native TV catalog is deprecated and retained as a rollback option. Enter the existing family profile code if the browser has no session cookie. No new VPS service or configuration is required if the /msx/* route already reaches the launcher.

Up/down moves one row per tap; hold starts after 240 ms and ramps from 6 to 16 rows per second using elapsed time, not OS key repeat. Release, blur and a lost-key watchdog stop movement. Eight visible rows use twelve recycled DOM nodes; fractional transforms avoid page jumps. Programme descriptions update after hold ends. OK selects a channel. Left from the channel list returns directly to categories (including search results); in the header, Left still navigates sorting controls. Back retains its previous behavior. During playback OK displays a translucent channel guide on top of the uninterrupted picture, with a shared Riga-time three-hour programme grid, half-hour ticks, a current-time marker and programme cells sized by actual start/end times; the ordinary channel catalog is unchanged. Up/Down navigate the current category (or search results), Back closes that list, and OK tunes the highlighted channel (or simply closes the list for the current channel). Back outside the overlay still exits playback to the category. The player allows 60 seconds for the gateway to warm up and playback to start. For a longer gateway buffer, set `TV_PLAYBACK_STARTUP_TIMEOUT_SECONDS` in the launcher service environment and restart the service. After playback begins advancing, 12 seconds without progress triggers a retry. On error or timeout, the player releases the media source. Press OK on «Повторить» to reconnect or Back to return to the list. Playback depends on the browser's native HLS support. Unsupported devices can use the legacy fallback. The web client remains hosted inside MSX; the gateway and Filmix are unchanged. Device playback compatibility still requires verification.

Tests: `node --test`, `python3 -B -m unittest discover -s tools`, and Chromium UI smoke test in CI (synthetic data, not real HLS playback). Physical TV smoke test remains required.


### Favorites and channel information (0.8.5)
TV Lab shows the profile's existing favorites as the first category, even when empty. During playback press Down to open a persistent channel information panel with current programme, time and available description. OK toggles the current channel's favorite status; Up or Back closes the panel without interrupting playback. With the information panel closed, OK opens the translucent channel overlay; Back closes the overlay without stopping the stream. Back directly from playback still exits to the full channel list. Favorites share the existing native MSX profile preferences and are persisted on the server. The panel requests fresh EPG on opening; if unavailable it retains the loaded catalog snapshot. Scroll engine, acceleration and native player behavior are unchanged.

### EPG description coverage (0.8.7)
Rebuild configured profile indexes using `python3 tools/refresh_profile_epg.py ~/.config/heysmart-tv/profiles.json`. The refresh reports how many current programme records contain descriptions. Nonempty Russian XMLTV descriptions are preferred when multiple language fields exist. Identical duplicate programme records may supply a missing description; unrelated titles or broadcast times never do. The source gateway may omit descriptions, so coverage is not guaranteed. The playback information panel no longer has a Close button; Up and Back still dismiss it.

### TV Lab header and search (0.8.8)
From the first row of a category or channel list, press Up to focus the header. The categories header contains only the Search button with a magnifying glass icon; channel lists additionally show the sort control. Back from the category screen returns to MSX when launched from MSX. The catalog loads automatically on entry; there is no manual refresh button. OK activates, Down or Back restores list focus. Holding Up in a list still stops at its first row. Search offers centered, uniform ЙЦУКЕН/QWERTY keyboard rows, a numeric layout, space, delete, clear, live name matches and a full virtualized result list. Use Right from the last key in a row to reach the result preview, or select Find to open all matches. OK plays a result; returning from playback preserves the result list, and Back returns to the keyboard and then the originating list. Search runs locally on the authenticated catalog; no new remote service or endpoint. Native MSX and the scroll engine are unchanged.

### Channel sorting (0.8.10)
In channel lists (including favorites and search results), the top segmented control offers Recent (default), alphabetic, and channel number order. Press Up on the first row to focus the active sort button, Left/Right to choose a mode or Search, OK to activate, and Down to return. The sort preference applies throughout the current TV Lab session; each new launch defaults to Recent. The existing server-side profile history persists channel selections. A successful play request also updates the client history, so returning to the list immediately places the last opened channel first in Recent mode. Alphabetic and number modes retain their ordering and focus the played channel on return. Original channel numbers never change. The scroll engine, gateway and native MSX remain unchanged.

### Legacy fallback
The default Television tile now opens `link:<PUBLIC_BASE_URL>/msx/web-tv?from=msx` directly. The native JSON catalog is deprecated, not removed. To temporarily restore the old launcher behavior, set `TV_NATIVE_FALLBACK=1` in the heysmart-tv service environment and restart that service, then reopen MSX. Remove the flag to return to the primary interface. Existing profiles, cookies, favorites, viewing history, EPG indexes and gateway are unchanged. No migration or configuration change is required for the normal upgrade. The old catalog's profile-switch action is available in fallback mode.

### EPG coverage audit
Run `node tools/audit-epg.mjs ~/.config/heysmart-tv/profiles.json` on the VPS before and after refreshing the guide indexes. Read-only; reports per-profile and category current EPG coverage, description coverage among current programmes and up to 30 missing-channel examples per reason. No access codes, playlist URLs or tokens are printed. Run using the service user's file permissions. No restart is required.

### Gateway device identity
Set `"playbackDevice": "sergey"` only on the Sergey entry in private profiles.json. The server adds `device=sergey` to matching same-origin gateway channel manifests after assigning channel IDs. Both web and native playback use the tagged URL. Other profiles, source playlist, authentication, preferences and EPG paths are unchanged. Use the gateway multi-output pilot for independent channels on a shared cabinet. Do not assign the same explicit identity to two TVs. Reopen playback after the configuration change.

### Samsung playback comparison
The launcher shows only Television and Filmix. The compatible native player is still available via `TV_NATIVE_FALLBACK=1` or the existing authenticated `/msx/tv.json` endpoint. No gateway configuration, EPG, authentication or stream transcoding changes.


### Kino Lab (standalone HTTPS experiment)
The MSX launcher shows only Television and Filmix. The standalone DRM demo at `/msx/kino-lab` is disabled by default; to run it in a test environment, set `KINO_LAB_ENABLED=1` and use an HTTPS public base URL. This does not add a launcher tile. The demo plays public sample media directly from sample hosts and does not use Kinopoisk credentials or proxy media. No changes to the IPTV gateway or Caddy are required.

### Киноафиша (Cinema)
On an HTTPS launcher, set the server-side TMDB API Read Access Token in the
`TMDB_READ_TOKEN` environment variable to show the separate cinema tile. Do not
put this token in a URL, a GitHub file, chat, or client code. Without the token,
the launcher remains a two-tile menu. This uses TMDB's weekly movie and series
trends plus popular films with a primary release date in the past 60 days.
Rankings and recent releases do **not** imply streaming availability in Latvia
or in Filmix. No playback, private profile data or Filmix searches are used.
See [TMDB attribution and API terms](https://developer.themoviedb.org/docs/faq).
This configuration is for non-commercial use; commercial use requires the
appropriate TMDB licence.

The launcher fetches the three feeds together on demand, coalesces concurrent
requests, caches results for six hours and retains a readable snapshot for
up to 48 hours after a provider failure. The browser only receives the display
fields. Arrow keys move the focus; OK opens the film card, and Back returns
to the same tile. Verify MSX focus/Back on physical TVs before rollout.
After changing configuration or deploying, restart only `heysmart-tv.service`
when convenient. Do not restart IPTV, Caddy, or change Filmix configuration.

### Web TV resume after standby
If the TV browser hides the player and later becomes visible, or restores a cached player page, return to the channel list with the last played channel selected and release the old media source. On TV browsers that only report focus, a long focus loss with no video progress also returns to the list. A brief focus loss or ordinary playback failure does not change the normal playback controls.

### Automatic web TV recovery
A recoverable player failure shows “Повторить (3)” and restarts the same stream automatically after a three-second countdown. OK retries immediately; returning to the channel list or hiding the app cancels the countdown. Three consecutive automatic retries without real playback progress are allowed; afterwards or if the browser requires a user gesture, manual retry stays available. Every successful playback-progress event resets the retry budget. No extra play API call or gateway configuration change.
