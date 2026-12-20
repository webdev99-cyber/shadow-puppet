/**
 * Shadow Puppet public-site proxy (Cloudflare Worker).
 *
 * Serves https://port8080.dpdns.org/shadow-puppet/* from the Render app at
 * https://shadow-puppet.onrender.com/shadow-puppet/* so the bookmarklets use
 * the Puppet Show domain instead of the onrender.com hostname.
 *
 * - HTTP requests and responses are streamed through with the path intact.
 * - WebSocket upgrades (the Wisp tunnel under /wisp/) are bridged between the
 *   client and Render with WebSocketPair.
 * - Render's free instance sleeps when idle, so retryable upstream failures
 *   (502/503/504/network) are retried briefly and browser navigations get a
 *   branded retry page instead of a bare error.
 */

const DEFAULT_UPSTREAM = "https://shadow-puppet.onrender.com";
const DEFAULT_PUBLIC_ORIGIN = "https://port8080.dpdns.org";
const RETRYABLE_STATUS = new Set([502, 503, 504]);
const HOP_BY_HOP = new Set([
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
]);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function config(env) {
  const upstream = new URL(env.UPSTREAM_ORIGIN || DEFAULT_UPSTREAM);
  const publicOrigin = (env.PUBLIC_ORIGIN || DEFAULT_PUBLIC_ORIGIN).replace(/\/+$/, "");
  return { upstream, publicOrigin };
}

function upstreamUrl(url, upstream) {
  const target = new URL(url.toString());
  target.protocol = upstream.protocol;
  target.hostname = upstream.hostname;
  target.port = upstream.port;
  return target;
}

function forwardedHeaders(request, url) {
  const headers = new Headers(request.headers);
  for (const name of HOP_BY_HOP) headers.delete(name);
  headers.delete("host");
  // Cloudflare sets the real client address; make sure Render's TRUST_PROXY
  // rate limiting sees the visitor, not this Worker.
  const client = request.headers.get("cf-connecting-ip");
  if (client) headers.set("x-forwarded-for", client);
  headers.set("x-forwarded-host", url.host);
  headers.set("x-forwarded-proto", url.protocol.replace(/:$/, ""));
  return headers;
}

function cleanResponseHeaders(headers, upstreamHost, publicOrigin) {
  const out = new Headers();
  for (const [name, value] of headers) {
    const lower = name.toLowerCase();
    if (HOP_BY_HOP.has(lower)) continue;
    // fetch() already decoded the body; keeping these would corrupt it.
    if (lower === "content-encoding" || lower === "content-length") continue;
    if (lower === "location") {
      out.set(name, rewriteLocation(value, upstreamHost, publicOrigin));
      continue;
    }
    out.append(name, value);
  }
  return out;
}

function rewriteLocation(value, upstreamHost, publicOrigin) {
  try {
    const parsed = new URL(value, `https://${upstreamHost}`);
    if (parsed.hostname === upstreamHost) return publicOrigin + parsed.pathname + parsed.search + parsed.hash;
  } catch {
    // Not a URL we understand; leave it alone.
  }
  return value;
}

function errorPage(publicPath) {
  const safePath = publicPath.replace(/[&<>"']/g, "");
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="theme-color" content="#0a0b09">
<title>Shadow Puppet is waking up</title>
<style>
  :root { color-scheme: dark; }
  * { box-sizing: border-box; }
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; padding: 24px;
    background: radial-gradient(ellipse 70% 50% at 50% 20%, rgba(167,139,250,.14), transparent 70%), #0a0b09;
    color: #eef2ea; font-family: "Manrope", system-ui, -apple-system, "Segoe UI", sans-serif; text-align: center; }
  main { max-width: 440px; }
  img { width: 72px; height: 72px; border-radius: 18px; box-shadow: 0 16px 38px -18px rgba(167,139,250,.65), 0 0 0 1px rgba(238,242,234,.11); }
  h1 { margin: 22px 0 10px; font-size: 26px; font-weight: 800; letter-spacing: -0.03em; }
  p { margin: 0 0 22px; color: #9aa596; font-size: 14px; line-height: 1.65; }
  a { display: inline-flex; align-items: center; min-height: 42px; padding: 0 20px; border-radius: 999px;
    background: #a78bfa; color: #180e2a; font-weight: 800; font-size: 13px; text-decoration: none; }
  span { display: block; margin-top: 14px; color: #69735f; font: 11px/1.5 "DM Mono", ui-monospace, monospace; }
</style>
</head>
<body>
<main>
  <img src="${safePath}shadow-puppet.svg" alt="">
  <h1>Shadow Puppet is waking up</h1>
  <p>The browser service sleeps when it is idle and can take up to a minute to start again. This page retries on its own.</p>
  <a href="${safePath}">Try again now</a>
  <span>Bookmarklets work again once this loads.</span>
</main>
<script>setTimeout(function () { location.reload(); }, 5000);</script>
</body>
</html>`;
}

async function proxyHttp(request, url, env) {
  const { upstream, publicOrigin } = config(env);
  const target = upstreamUrl(url, upstream);
  const method = request.method.toUpperCase();
  const hasBody = method !== "GET" && method !== "HEAD";
  // Only safe/idempotent requests are retried: a streamed body cannot be replayed.
  const attempts = hasBody ? 1 : 4;

  let upstreamResponse = null;
  let lastError = null;
  for (let attempt = 0; attempt < attempts; attempt++) {
    if (attempt > 0) await sleep(1500 * attempt);
    try {
      const init = {
        method,
        headers: forwardedHeaders(request, url),
        redirect: "manual",
      };
      if (hasBody) init.body = request.body;
      const response = await fetch(target.toString(), init);
      if (RETRYABLE_STATUS.has(response.status)) {
        try {
          await response.body?.cancel();
        } catch {}
        lastError = new Error(`Upstream responded with HTTP ${response.status}`);
        if (attempt < attempts - 1) continue;
        upstreamResponse = null;
        break;
      }
      upstreamResponse = response;
      lastError = null;
      break;
    } catch (error) {
      lastError = error;
    }
  }

  if (!upstreamResponse) {
    const wantsHtml = method === "GET" && (request.headers.get("accept") || "").includes("text/html");
    if (wantsHtml) {
      const base = url.pathname.replace(/[^/]*$/, "");
      return new Response(errorPage(base), {
        status: 503,
        headers: {
          "content-type": "text/html; charset=utf-8",
          "cache-control": "no-store",
          "retry-after": "5",
        },
      });
    }
    return new Response("Shadow Puppet is unavailable right now. Please try again shortly.\n", {
      status: 502,
      headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
    });
  }

  const headers = cleanResponseHeaders(upstreamResponse.headers, upstream.host, publicOrigin);
  const nullBody = method === "HEAD" || upstreamResponse.status === 204 || upstreamResponse.status === 304;
  return new Response(nullBody ? null : upstreamResponse.body, {
    status: upstreamResponse.status,
    statusText: upstreamResponse.statusText,
    headers,
  });
}

async function upstreamWebSocket(request, target) {
  const headers = new Headers();
  headers.set("Upgrade", "websocket");
  for (const name of ["sec-websocket-protocol", "origin", "user-agent", "cookie"]) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }
  const client = request.headers.get("cf-connecting-ip");
  if (client) headers.set("x-forwarded-for", client);
  return fetch(target.toString(), { method: "GET", headers });
}

async function proxyWebSocket(request, url, env) {
  const { upstream } = config(env);
  const target = upstreamUrl(url, upstream);

  let upstreamResponse = null;
  let lastError = null;
  const attempts = 5;
  for (let attempt = 0; attempt < attempts; attempt++) {
    if (attempt > 0) await sleep(1000 * attempt);
    try {
      const response = await upstreamWebSocket(request, target);
      if (response.status === 101 && response.webSocket) {
        upstreamResponse = response;
        lastError = null;
        break;
      }
      try {
        await response.body?.cancel();
      } catch {}
      upstreamResponse = response;
      lastError = new Error(`Upstream refused WebSocket upgrade with HTTP ${response.status}`);
    } catch (error) {
      lastError = error;
    }
  }

  const upstreamSocket = upstreamResponse?.webSocket;
  if (!upstreamSocket) {
    return new Response(lastError ? String(lastError.message || lastError) : "WebSocket upstream unavailable", {
      status: 502,
      headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
    });
  }

  const pair = new WebSocketPair();
  const [clientSocket, serverSocket] = Object.values(pair);
  serverSocket.accept();
  upstreamSocket.accept();

  const closeBoth = (code, reason) => {
    try {
      serverSocket.close(code, reason);
    } catch {}
    try {
      upstreamSocket.close(code, reason);
    } catch {}
  };

  serverSocket.addEventListener("message", (event) => {
    try {
      upstreamSocket.send(event.data);
    } catch {
      closeBoth(1011, "relay failed");
    }
  });
  upstreamSocket.addEventListener("message", (event) => {
    try {
      serverSocket.send(event.data);
    } catch {
      closeBoth(1011, "relay failed");
    }
  });
  serverSocket.addEventListener("close", (event) => {
    try {
      upstreamSocket.close(event.code, event.reason);
    } catch {}
  });
  upstreamSocket.addEventListener("close", (event) => {
    try {
      serverSocket.close(event.code, event.reason);
    } catch {}
  });
  const onError = () => closeBoth(1011, "upstream error");
  serverSocket.addEventListener("error", onError);
  upstreamSocket.addEventListener("error", onError);

  return new Response(null, { status: 101, webSocket: clientSocket });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const upgrade = (request.headers.get("Upgrade") || "").toLowerCase();
    if (upgrade === "websocket") return proxyWebSocket(request, url, env);
    return proxyHttp(request, url, env);
  },
};
