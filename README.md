# HeySmart TV

Private family media launcher for Media Station X (Samsung, LG, Android TV).

The existing Tvtest gateway remains independent. No credentials, subscription URLs or private playlists belong in this public repository.

## MVP

Native MSX layout with large rounded TV and Filmix tiles, built-in remote focus and native playback for authorized M3U channels. No third-party dependencies. Requires Node.js 22+.

```sh
node server.mjs
node --test
```

For a TV on a trusted private LAN, replace the example IP with the computer's LAN address:

```sh
HOST=0.0.0.0 PUBLIC_BASE_URL=http://192.168.1.10:8080 node server.mjs
```

In Media Station X, Settings → Start Parameter → Setup, enter `192.168.1.10:8080`. See the [MSX docs](https://benzac-de.github.io/msx-knowledge-base/overview/quick-start-guide.html).

Optional environment variables:
- `FILMIX_URL`: verified HTTPS TV web app URL; the card opens it using MSX's link action. Actual Filmix launch and sign-in need device validation.
- `TV_PLAYLIST_FILE`: absolute path to an authorized, private M3U export from Tvtest (outside the repo).
- `TV_PRIVATE_NETWORK=1`: required when using a playlist file. This is an acknowledgement, not authentication. Only bind on a trusted LAN/firewalled network; never expose the playlist endpoints publicly. The MSX client receives playback URLs.
- `MSX_ORIGIN`: override the CORS origin for a tested MSX client if needed; do not use a wildcard with private content.

Start with a small authorized test playlist. No changes to the Tvtest gateway, no VPS deployment in this PR. Before public hosting add authenticated device pairing, per-profile access, and avoid exposing source credentials.

## Next
- Grouped channels, search, logos, EPG and favorites.
- Device pairing and per-profile gateway access.
- Playback recovery/telemetry and actual Samsung/LG/Android TV acceptance tests.
