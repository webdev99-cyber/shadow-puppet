import http from "node:http";
import path from "node:path";
import express from "express";
import { bootstrap } from "@mercuryworkshop/proxy-bootstrap";

const PORT = Number(process.env.PORT || 3030);
const PUBLIC_DIR = new URL("./public", import.meta.url).pathname;
const TRUST_PROXY = process.env.RENDER === "true" || process.env.TRUST_PROXY === "true";

// The public site serves Shadow Puppet below /shadow-puppet on
// port8080.dpdns.org (a Cloudflare Worker forwards that path here). Locally
// BASE_PATH is empty, so the app runs at the root of http://localhost:3030.
function normalizeBasePath(value) {
  let base = String(value || "").trim();
  if (!base || base === "/") return "";
  if (!base.startsWith("/")) base = `/${base}`;
  base = base.replace(/\/+$/, "");
  if (!/^\/[A-Za-z0-9._~/-]+$/.test(base) || base.split("/").includes("..")) {
    throw new Error("BASE_PATH must be a simple URL path such as /shadow-puppet");
  }
  return base;
}

const BASE_PATH = normalizeBasePath(process.env.BASE_PATH);

// Every URL proxy-bootstrap hands to the browser must carry the public path
// prefix. The prefix also keeps the service worker scope and the Scramjet
// proxy URLs inside /shadow-puppet/ instead of taking over the whole site.
const bootstrapOptions = {
  swPath: `${BASE_PATH}/sw.js`,
  wispPath: `${BASE_PATH}/wisp/`,
  epoxyClientPath: `${BASE_PATH}/clients/epoxy-client.js`,
  libcurlClientPath: `${BASE_PATH}/clients/libcurl-client.js`,
  bareClientPath: `${BASE_PATH}/clients/bare-client.js`,
  bootstrapInitPath: `${BASE_PATH}/bootstrap-init.js`,
  scramjetControllerApiPath: `${BASE_PATH}/controller/controller.api.js`,
  scramjetControllerInjectPath: `${BASE_PATH}/controller/controller.inject.js`,
  scramjetControllerSwPath: `${BASE_PATH}/controller/controller.sw.js`,
  scramjetBundlePath: `${BASE_PATH}/scram/scramjet.js`,
  scramjetWasmPath: `${BASE_PATH}/scram/scramjet.wasm`,
  scramjetUtilsBundlePath: `${BASE_PATH}/scram/scramjet-utils.js`,
};

const { routeRequest, routeUpgrade } = await bootstrap(bootstrapOptions);
const app = express();
const server = http.createServer(app);
const requestsByAddress = new Map();
const socketsByAddress = new Map();

// browser.html is embedded by bookmarklets on arbitrary sites, so it must be
// frameable anywhere. It holds no private data: Shadow Puppet has no AI, no API
// keys and no accounts. Proxied page traffic still goes through the service
// worker on this origin.
const BROWSER_CSP = [
  `default-src 'self' data: blob:`,
  `script-src 'self' 'unsafe-inline' 'unsafe-eval' blob: data:`,
  `style-src 'self' 'unsafe-inline' https://fonts.googleapis.com`,
  `font-src 'self' data: https://fonts.gstatic.com`,
  `img-src 'self' data: blob: https:`,
  `connect-src 'self' https: wss: ws: data: blob:`,
  `frame-src 'self' blob: data:`,
  `object-src 'none'`,
  `base-uri 'self'`,
  `frame-ancestors *`,
].join("; ");

const SITE_CSP = [
  `default-src 'self'`,
  // 'unsafe-inline' lets visitors click the bookmarklet links right on the
  // install page (javascript: URLs are governed by script-src). The page has
  // no user-supplied content.
  `script-src 'self' 'unsafe-inline'`,
  `style-src 'self' https://fonts.googleapis.com`,
  `font-src 'self' https://fonts.gstatic.com`,
  `img-src 'self' data:`,
  `connect-src 'self'`,
  `object-src 'none'`,
  `base-uri 'none'`,
  `frame-ancestors 'none'`,
  `form-action 'none'`,
].join("; ");

app.disable("x-powered-by");
app.get("/health", (_req, res) => res.status(200).type("text/plain").send("ok"));

// Behind Render's proxy every socket comes from the load balancer, so read the
// forwarded client address there. Locally the socket address is used directly.
function clientAddress(req) {
  if (TRUST_PROXY) {
    const forwarded = req.headers["x-forwarded-for"];
    if (typeof forwarded === "string" && forwarded) {
      const first = forwarded.split(",")[0].trim();
      if (first) return first;
    }
  }
  return req.socket.remoteAddress || "unknown";
}

// Keep this public browser service from becoming an unlimited open relay.
// WebSocket capacity is capped per client IP; HTTP proxy calls share a short
// per-IP request budget. Render's edge provides the production rate limits.
function allowRequest(req, res, next) {
  const address = clientAddress(req);
  const now = Date.now();
  const state = requestsByAddress.get(address) || { start: now, count: 0 };
  if (now - state.start >= 60_000) {
    state.start = now;
    state.count = 0;
  }
  state.count += 1;
  requestsByAddress.set(address, state);
  if (state.count > 600) return res.status(429).type("text/plain").send("Browser request limit reached. Try again shortly.");
  return next();
}

setInterval(() => {
  const cutoff = Date.now() - 60_000;
  for (const [address, state] of requestsByAddress) {
    if (state.start < cutoff) requestsByAddress.delete(address);
  }
}, 60_000).unref();

if (BASE_PATH) {
  app.get("/", (_req, res) => res.redirect(302, `${BASE_PATH}/`));
  app.get(BASE_PATH, (req, res, next) => {
    // Express matches the trailing-slash form too; only the bare path should
    // redirect so /shadow-puppet/ is served directly (no redirect loop).
    if (req.path === `${BASE_PATH}/`) return next();
    const query = req.originalUrl.slice(req.path.length);
    res.redirect(301, `${BASE_PATH}/${query}`);
  });
}

app.use(allowRequest, (req, res, next) => {
  if (routeRequest(req, res)) return;
  return next();
});

app.use(BASE_PATH || "/", express.static(PUBLIC_DIR, {
  dotfiles: "deny",
  etag: true,
  fallthrough: false,
  index: "index.html",
  maxAge: "1h",
  setHeaders(res, filePath) {
    const name = path.basename(filePath);
    res.setHeader("X-Content-Type-Options", "nosniff");
    if (name === "browser.html") {
      res.setHeader("Content-Security-Policy", BROWSER_CSP);
      res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
      res.setHeader("Referrer-Policy", "no-referrer");
      res.setHeader("Cache-Control", "no-cache");
    } else if (name === "index.html" || name === "credits.html") {
      res.setHeader("Content-Security-Policy", SITE_CSP);
      res.setHeader("Referrer-Policy", "no-referrer");
      res.setHeader("Cache-Control", "no-cache");
    } else {
      res.setHeader("Referrer-Policy", "no-referrer");
      // App shell assets revalidate every load so deploys take effect at once.
      res.setHeader("Cache-Control", "no-cache");
    }
  },
}));

server.on("upgrade", (req, socket, head) => {
  // proxy-bootstrap's upgrade router only recognises /wisp/ paths, while the
  // public Worker forwards us at BASE_PATH/wisp/*. Strip the prefix for the
  // router and refuse any other upgrade path.
  if (BASE_PATH) {
    if (!req.url || !req.url.startsWith(`${BASE_PATH}/wisp/`)) {
      socket.destroy();
      return;
    }
    req.url = req.url.slice(BASE_PATH.length);
  }
  const address = clientAddress(req);
  const active = socketsByAddress.get(address) || 0;
  if (active >= 12) {
    socket.destroy();
    return;
  }
  socketsByAddress.set(address, active + 1);
  socket.once("close", () => {
    const remaining = Math.max(0, (socketsByAddress.get(address) || 1) - 1);
    if (remaining) socketsByAddress.set(address, remaining);
    else socketsByAddress.delete(address);
  });
  routeUpgrade(req, socket, head);
});

server.listen(PORT, "0.0.0.0", () => {
  console.log(`Shadow Puppet listening on ${PORT}${BASE_PATH || "/"}`);
});
