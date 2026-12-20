import http from "node:http";
import path from "node:path";
import express from "express";
import { bootstrap } from "@mercuryworkshop/proxy-bootstrap";

const PORT = Number(process.env.PORT || 3030);
const PUBLIC_DIR = new URL("./public", import.meta.url).pathname;
const TRUST_PROXY = process.env.RENDER === "true" || process.env.TRUST_PROXY === "true";

const { routeRequest, routeUpgrade } = await bootstrap();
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
  `style-src 'self' 'unsafe-inline'`,
  `font-src 'self' data:`,
  `img-src 'self' data: blob: https:`,
  `connect-src 'self' https: wss: ws:`,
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
  `style-src 'self'`,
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

app.use(allowRequest, (req, res, next) => {
  if (routeRequest(req, res)) return;
  return next();
});

app.use(express.static(PUBLIC_DIR, {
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
  console.log(`Shadow Puppet listening on ${PORT}`);
});
