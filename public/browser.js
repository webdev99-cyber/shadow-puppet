const $ = (id) => document.getElementById(id);
// This page can live at the root (local development) or below a path prefix
// such as /shadow-puppet on the public Puppet Show site.
const BASE = location.pathname.replace(/\/[^/]*$/, "");
const ORIGIN = location.origin + BASE;
const HOME_URL = "https://www.google.com/";
const inFrame = window.parent !== window;
const params = new URLSearchParams(location.search);

let controller = null;
let frame = null;
let lastAddress = "";
let lastTitle = "Shadow Puppet";
let starting = false;
let bootstrapPromise = null;

function loadScript(src) {
  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = src;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error(`Failed to load script ${src}`));
    document.head.appendChild(script);
  });
}

// Mirrors @mercuryworkshop/proxy-bootstrap's client init, but passes the
// public path prefix to the controller so the service worker scope, frame
// prefixes and Scramjet asset paths all stay below BASE.
function initBrowser() {
  if (bootstrapPromise) return bootstrapPromise;
  bootstrapPromise = (async () => {
    const registration = await navigator.serviceWorker.register(`${BASE}/sw.js`, {
      type: "classic",
      updateViaCache: "none",
    });
    await navigator.serviceWorker.ready;
    let serviceworker = registration.active;
    if (!serviceworker) {
      if (registration.installing) {
        await new Promise((resolve) => {
          const worker = registration.installing;
          if (worker.state === "activated") return resolve();
          const onChange = () => {
            if (worker.state === "activated") {
              worker.removeEventListener("statechange", onChange);
              resolve();
            }
          };
          worker.addEventListener("statechange", onChange);
        });
        serviceworker = registration.active;
      } else if (registration.waiting) {
        await new Promise((resolve) => {
          navigator.serviceWorker.addEventListener("controllerchange", resolve, { once: true });
        });
        serviceworker = navigator.serviceWorker.controller;
      }
    }
    if (!serviceworker) throw new Error("No service worker found in registration");

    const scramjetPath = `${BASE}/scram/scramjet.js`;
    const injectPath = `${BASE}/controller/controller.inject.js`;
    const wasmPath = `${BASE}/scram/scramjet.wasm`;
    await loadScript(scramjetPath);
    await loadScript(`${BASE}/controller/controller.api.js`);
    await loadScript(`${BASE}/scram/scramjet-utils.js`);
    await loadScript(`${BASE}/clients/libcurl-client.js`);

    const wisp = `${location.protocol === "https:" ? "wss:" : "ws:"}//${location.host}${BASE}/wisp/`;
    const transport = new window.LibcurlTransport.LibcurlClient({ wisp });
    const { Controller } = window.$scramjetController;
    return new Controller({
      serviceworker,
      transport,
      config: {
            prefix: `${BASE}/~/${Math.random().toString(36).slice(2, 10)}/${Math.random().toString(36).slice(2, 10)}/`,
        scramjetPath,
        injectPath,
        wasmPath,
      },
    });
  })();
  return bootstrapPromise;
}

function postToParent(type, detail = {}) {
  if (!inFrame) return;
  try {
    window.parent.postMessage({ channel: "shadow-puppet", type, ...detail }, "*");
  } catch {
    /* The host page went away; nothing to report to. */
  }
}

function normalizeAddress(value) {
  let url = String(value || "").trim();
  if (!url) throw new Error("Enter a website or search term.");
  if (!/^https?:\/\//i.test(url)) {
    if (/^(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/i.test(url)) url = `http://${url}`;
    else if (/^[\w-]+(\.[\w-]+)+(\/|$)/.test(url)) url = `https://${url}`;
    else url = `https://duckduckgo.com/?q=${encodeURIComponent(url)}`;
  }
  const parsed = new URL(url);
  if (!["http:", "https:"].includes(parsed.protocol) || parsed.username || parsed.password) {
    throw new Error("Only normal http and https web addresses are supported.");
  }
  return parsed;
}

function setStatus(text, connected = false) {
  const node = $("browserStatus");
  node.textContent = text;
  node.classList.toggle("connected", connected);
}

function setTitle(title) {
  lastTitle = title || "Shadow Puppet";
  $("pageTitle").textContent = lastTitle;
  document.title = lastTitle === "Shadow Puppet" ? lastTitle : `${lastTitle} — Shadow Puppet`;
}

function pageDocument() {
  try {
    return frame?.element?.contentDocument || null;
  } catch {
    return null;
  }
}

function titleFromPage() {
  const doc = pageDocument();
  if (doc?.title) return doc.title;
  try {
    return lastAddress ? new URL(lastAddress).hostname : "Shadow Puppet";
  } catch {
    return "Shadow Puppet";
  }
}

// Scramjet reports addresses as rewritten URLs of the form
// <origin><frame.prefix><encodeURIComponent(realUrl)>. Turn them back into the
// address a person would type.
function realAddress(url) {
  const raw = url?.href || String(url || "");
  try {
    const prefix = frame?.prefix;
    const index = prefix ? raw.indexOf(prefix) : -1;
    if (index !== -1) {
      const decoded = decodeURIComponent(raw.slice(index + prefix.length));
      if (/^https?:\/\//i.test(decoded)) return decoded;
    }
  } catch {
    /* fall through to the raw value */
  }
  return raw;
}

function announceAddress(url) {
  if (!url || !/^https?:\/\//i.test(url) || url === lastAddress) return;
  lastAddress = url;
  const input = $("address");
  if (document.activeElement !== input) input.value = url;
  setTitle(titleFromPage());
  setStatus("Ready", true);
  $("backButton").disabled = false;
  $("forwardButton").disabled = false;
  postToParent("navigation", { url, title: lastTitle });
}

function showStartError(error) {
  $("errorText").textContent = error?.message || String(error);
  $("errorPane").hidden = false;
  setStatus("Browser service error", false);
  postToParent("error", { error: $("errorText").textContent });
}

async function navigate(value) {
  if (!frame) throw new Error("The browser is still starting.");
  const parsed = normalizeAddress(value);
  lastAddress = parsed.href;
  const input = $("address");
  input.value = parsed.href;
  if (inFrame) setTitle(parsed.hostname);
  setStatus(`Loading ${parsed.hostname}…`);
  postToParent("navigation", { url: parsed.href, title: lastTitle });
  await frame.go(parsed.href);
  // The UrlWatcher callback reports the real address once the new document
  // starts. Navigating to the same address may not change it, so fall back to
  // Ready shortly after the navigation commits.
  setTimeout(() => {
    if (/^Loading/i.test($("browserStatus").textContent) && lastAddress === parsed.href) setStatus("Ready", true);
  }, 2000);
}

function navigateFromInput(value) {
  navigate(value).catch((error) => {
    setStatus(error.message || "Could not open that address", false);
  });
}

// The frame's own document.location is the rewritten proxy URL. Only the
// Scramjet UrlWatcher plugin knows the real address, so polling is limited
// to page-title updates.
function startPolling() {
  setInterval(() => {
    const doc = pageDocument();
    if (!doc) return;
    const title = doc.title || "";
    if (title && title !== lastTitle) {
      setTitle(title);
      if (/^Loading/i.test($("browserStatus").textContent)) setStatus("Ready", true);
      postToParent("navigation", { url: lastAddress, title });
    }
  }, 700);
}

function wireControls() {
  $("backButton").addEventListener("click", () => {
    try {
      frame?.back();
    } catch {
      /* ignore */
    }
  });
  $("forwardButton").addEventListener("click", () => {
    try {
      frame?.forward();
    } catch {
      /* ignore */
    }
  });
  $("reloadButton").addEventListener("click", () => {
    if (!frame) return;
    setStatus("Reloading…");
    try {
      frame.reload();
    } catch {
      /* ignore */
    }
    // Reloading does not change the URL, so UrlWatcher stays quiet; settle
    // the status once the fresh document has had time to come back.
    setTimeout(() => {
      if (/^Reloading/i.test($("browserStatus").textContent)) setStatus("Ready", true);
    }, 1800);
  });
  $("homeButton").addEventListener("click", () => navigateFromInput(HOME_URL));
  $("addressForm").addEventListener("submit", (event) => {
    event.preventDefault();
    navigateFromInput($("address").value);
  });
  $("retryButton").addEventListener("click", () => location.reload());

  window.addEventListener("keydown", (event) => {
    if ((event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === "l") {
      event.preventDefault();
      const input = $("address");
      input.focus();
      input.select();
    }
  });
}

function wireFrameMode() {
  if (!inFrame) return;
  document.body.classList.add("in-frame");
  $("dragGrip").hidden = false;
  $("modeNote").hidden = false;
  $("popoutButton").hidden = false;
  $("closeButton").hidden = false;

  $("closeButton").addEventListener("click", () => postToParent("close"));

  $("popoutButton").addEventListener("click", () => {
    const target = lastAddress || params.get("src") || HOME_URL;
    const popupUrl = `${ORIGIN}/browser.html?mode=popup&src=${encodeURIComponent(target)}`;
    const availW = screen.availWidth || 1280;
    const availH = screen.availHeight || 800;
    const w = Math.max(380, Math.min(560, availW - 40));
    const h = Math.max(480, Math.min(840, availH - 80));
    const left = Math.round((availW - w) / 2);
    const top = Math.round((availH - h) / 2);
    let popup = null;
    try {
      popup = window.open(popupUrl, "shadow-puppet", `popup=yes,width=${w},height=${h},left=${left},top=${top},resizable=yes,scrollbars=yes`);
    } catch {
      popup = null;
    }
    if (popup) {
      try {
        popup.focus();
      } catch {
        /* ignore */
      }
      postToParent("close");
    } else {
      postToParent("popout", { url: target });
    }
  });

  // Drag the floating panel by its title bar. The host page owns the outer
  // container; the panel reports pointer deltas and the host repositions it.
  const dragZone = $("dragZone");
  let drag = null;
  dragZone.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return;
    drag = { id: event.pointerId, x: event.screenX, y: event.screenY };
    try {
      dragZone.setPointerCapture(event.pointerId);
    } catch {
      /* ignore */
    }
    event.preventDefault();
  });
  dragZone.addEventListener("pointermove", (event) => {
    if (!drag || event.pointerId !== drag.id) return;
    const dx = event.screenX - drag.x;
    const dy = event.screenY - drag.y;
    if (!dx && !dy) return;
    drag.x = event.screenX;
    drag.y = event.screenY;
    postToParent("drag", { dx, dy });
  });
  const endDrag = (event) => {
    if (!drag || event.pointerId !== drag.id) return;
    drag = null;
    try {
      dragZone.releasePointerCapture(event.pointerId);
    } catch {
      /* ignore */
    }
  };
  dragZone.addEventListener("pointerup", endDrag);
  dragZone.addEventListener("pointercancel", endDrag);
}

async function start() {
  // Tell an embedding host page right away that this document loaded. The
  // "auto" bookmarklet uses this handshake to detect blocked frames.
  postToParent("ready");
  wireControls();
  wireFrameMode();

  if (starting) return;
  starting = true;

  // When launched without an explicit src parameter (e.g. opened directly from the portal),
  // default to Google instead of loading the current page or opening blank.
  const requested = params.get("src") || HOME_URL;
  let startUrl = HOME_URL;
  if (requested) {
    try {
      startUrl = normalizeAddress(requested).href;
    } catch {
      startUrl = HOME_URL;
    }
  }
  $("address").value = startUrl;
  lastAddress = startUrl;
  if (inFrame) setTitle(new URL(startUrl).hostname);
  setStatus("Starting browser…");
  postToParent("navigation", { url: startUrl, title: lastTitle });

  try {
    controller = await initBrowser();
    await controller.wait();
    const urlWatcher = new $scramjetUtils.UrlWatcherPlugin((url) => announceAddress(realAddress(url)));
    const catchEscapedLinks = new $scramjetUtils.CatchEscapedLinksPlugin(
      (url) => new URL(`${ORIGIN}/?goto=${encodeURIComponent(url.href)}`),
    );
    frame = controller.createFrame($("siteFrame"), { plugins: [urlWatcher, catchEscapedLinks] });
    $("backButton").disabled = false;
    $("forwardButton").disabled = false;
    setStatus(`Loading ${new URL(startUrl).hostname}…`);
    startPolling();
    await frame.go(startUrl);
  } catch (error) {
    starting = false;
    showStartError(error);
  }
}

start();
