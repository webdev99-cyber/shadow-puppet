# Shadow Puppet

<img src="public/shadow-puppet.svg" width="92" height="92" alt="Shadow Puppet dog logo" align="right" />

A bookmarklet-launched web browser in deep purple. Click a bookmarklet on any page and
Shadow Puppet opens that page inside a proxied browser — floating over the site, in its own
small window, or automatically whichever works. No accounts, no settings, no AI.

Built on the same proxy framework as Puppet Master Light: Scramjet via
[`@mercuryworkshop/proxy-bootstrap`](https://www.npmjs.com/package/@mercuryworkshop/proxy-bootstrap),
with Wisp and libcurl underneath.

## Three bookmarklets

The install page generates all three; each is a self-contained `javascript:` link you drag to
your bookmarks bar.

| Bookmarklet | What it does |
| --- | --- |
| **Overlay** | Injects a resizable, draggable floating panel (open Shadow DOM host + `/browser.html` iframe) in the corner of the current page. Clicking the bookmarklet again closes it. If the site's CSP blocks the frame, the panel explains why and offers a button to open the same page in a popup window. |
| **Popup** | Opens `/browser.html?mode=popup` in a separate window named `shadow-puppet`. Works on every site, including pages that forbid embedded frames. Clicking the bookmarklet again reuses and re-navigates that window. |
| **Auto** | Tries Overlay first. If the host page's CSP fires a `securitypolicyviolation` for `frame-src` / `child-src` / `default-src`, or the browser shell does not send its `ready` handshake within 20 seconds, it closes the panel and opens the Popup instead. |

The browser itself has an address bar (URLs and search), back / forward / reload / home,
a live page title and status pill, and in overlay mode a title-bar drag grip, an "Open as
window" button, and a close button.

## How it works

- `public/index.html` + `public/index.css` + `public/index.js` — install page. `index.js`
  serializes the bookmarklet functions with `Function.prototype.toString()` and builds
  `javascript:` + `encodeURIComponent(...)` hrefs for the current origin, so each deployment
  produces bookmarklets pointing at itself. It also forwards legacy `/?goto=<url>` links to
  `/browser.html?src=<url>`.
- `public/browser.html` + `public/browser.css` + `public/browser.js` — the browser shell.
  `browser.js` starts `initBootstrap()`, creates a Scramjet frame on `#siteFrame`, and attaches
  `UrlWatcherPlugin` (real address updates for the address bar, back/forward, `pushState`) and
  `CatchEscapedLinksPlugin` (escaped links bounce through `/?goto=`).
- `server.js` — Express server that mounts the `proxy-bootstrap` request and WebSocket
  handlers, serves `public/`, and adds per-IP limits (600 HTTP requests/min, 12 concurrent
  Wisp sockets per client).
- CSP: `/browser.html` is served with `frame-ancestors *` and
  `Cross-Origin-Resource-Policy: cross-origin` so it can be embedded by bookmarklets on any
  site. It holds no private data. `index.html` and `credits.html` get a strict self-only CSP.
  The install page's policy allows `'unsafe-inline'` scripts only so the bookmarklet links can
  be clicked directly on the install page to try them.

Scramjet, the Scramjet controller and Scramjet Utils are downloaded from npm by
`proxy-bootstrap` into `node_modules/@mercuryworkshop/proxy-bootstrap/dist/.downloads` on
first boot, so startup needs outbound network access.

## Run locally

Requires Node.js 20 or newer.

```sh
npm install
npm start            # http://localhost:3030
PORT=8080 npm start  # pick another port
```

Health check: `GET /health` returns `ok`.

Bookmarklets always point at the origin of the install page they were dragged from. Drag them
from your live deployment (not from localhost) when you want to use them on the web. For local
testing, open the install page at `http://localhost:3030/` and click a bookmarklet right on the
page; browsers may also restrict public HTTPS pages from embedding `http://localhost` frames,
so use `localhost` host pages for local overlay tests.

## Deploy on Render

Create a new **Web Service** and point it at this repository (Render's Blueprint-style values):

| Setting | Value |
| --- | --- |
| Runtime | Node |
| Build Command | `npm install` |
| Start Command | `npm start` |
| Health Check Path | `/health` |
| Environment | `TRUST_PROXY=true` (optional; Render also sets `RENDER=true`) |

`PORT` is provided by Render automatically. The `TRUST_PROXY` / `RENDER` flag makes the per-IP
limits read the client address from `X-Forwarded-For` instead of Render's load balancer
socket. No API keys, secrets, or accounts are needed.

Notes for Render's free instance type: services spin down after a period of inactivity, and
the next visit pays a cold start (a few seconds, including the Scramjet tarball download when
the filesystem is fresh).

## Using the bookmarklets

1. Open your deployment's home page and show the bookmarks bar (`⌘⇧B` / `Ctrl+Shift+B`).
2. Drag **Overlay**, **Popup**, and/or **Auto** onto the bar.
3. Visit a site and click the bookmark. The page you are on opens inside Shadow Puppet.

Things to know:

- Pages load through Shadow Puppet's proxy, so cookies/logins from your original tab are not
  carried over; sign in again inside the panel or popup if the site needs it.
- Sites with a strict Content-Security-Policy can refuse to be framed. **Auto** or **Popup**
  handles those; **Overlay** shows the blocked message with an "Open in popup window" button.
- Clicking the **Overlay** or **Auto** bookmarklet while the panel is open closes it (toggle).
- Popups are user-gesture-initiated by the click, so the browser popup blocker normally allows
  them. If it does not, allow popups for the site and click again.

## Project layout

```
server.js                 Express + proxy-bootstrap server, CSP, rate limits, /health
public/
  index.html, index.css, index.js     install page and bookmarklet generators
  browser.html, browser.css, browser.js   browser shell
  shadow-puppet.svg                   dog logo / favicon
  credits.html, credits.css           third-party credits and licenses
  icon.png                            app icon
LICENSE                   GNU AGPL-3.0-only
```

## Credits and license

Shadow Puppet is licensed under the [GNU Affero General Public License v3.0 only](LICENSE)
(`AGPL-3.0-only`), matching the Scramjet framework it builds on. Third-party license texts are
listed at `/credits.html` and in the dependencies' own packages:

- [Scramjet](https://github.com/MercuryWorkshop/scramjet) and the Mercury Workshop Scramjet
  controller/utils packages — AGPL-3.0
- [proxy-bootstrap](https://www.npmjs.com/package/@mercuryworkshop/proxy-bootstrap), Wisp,
  libcurl-transport and bundled dependencies (libcurl.js etc.) — see `credits.html`
- [Express](https://expressjs.com/) — MIT
Sat Dec 19 20:04:08 PST 2026
