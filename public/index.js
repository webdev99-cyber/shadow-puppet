(() => {
  // The app can be served at the root (local development) or below a path
  // prefix such as /shadow-puppet on the public Puppet Show site. BASE is ""
  // at the root and "/shadow-puppet" below it.
  const BASE = location.pathname.replace(/\/[^/]*$/, "");
  const ORIGIN = location.origin + BASE;

  // Escaped proxied links land on <BASE>/?goto=<url>. Hand them to the browser
  // page.
  const params = new URLSearchParams(location.search);
  const goto = params.get("goto");
  if (goto && /^https?:\/\//i.test(goto)) {
    location.replace(`${BASE}/browser.html?src=${encodeURIComponent(goto)}`);
    return;
  }

  // ── Bookmarklet sources ────────────────────────────────────────────────
  // These functions are serialized with Function.prototype.toString() and
  // injected into arbitrary pages as javascript: bookmarks, so each one must
  // stay fully self-contained (no references to anything outside its body).



  function shadowPopupBookmarklet(O) {
        function genSid() {
      var chars = "abcdefghijklmnopqrstuvwxyz0123456789";
      var p1 = "", p2 = "";
      for (var i = 0; i < 32; i++) p1 += chars.charAt(Math.floor(Math.random() * chars.length));
      for (var i = 0; i < 32; i++) p2 += chars.charAt(Math.floor(Math.random() * chars.length));
      return p1 + "/" + p2;
    }
    var sw = screen.availWidth || 1280;
    var sh = screen.availHeight || 800;
    var w = Math.max(380, Math.min(560, sw - 40));
    var h = Math.max(480, Math.min(840, sh - 80));
    var left = Math.round((sw - w) / 2);
    var top = Math.round((sh - h) / 2);
    var url = O + "/browser.html?mode=popup&src=" + encodeURIComponent(location.href) + "&sid=" + genSid();
    var p = window.open(url, "shadow-puppet", "popup=yes,width=" + w + ",height=" + h + ",left=" + left + ",top=" + top + ",resizable=yes,scrollbars=yes");
    if (p) {
      try { p.focus(); } catch (e) {}
    } else {
      alert("Shadow Puppet popup was blocked. Allow popups for this site and click the bookmarklet again.");
    }
  }

  function shadowOverlayBookmarklet(O, auto) {
        function genSid() {
      var chars = "abcdefghijklmnopqrstuvwxyz0123456789";
      var p1 = "", p2 = "";
      for (var i = 0; i < 32; i++) p1 += chars.charAt(Math.floor(Math.random() * chars.length));
      for (var i = 0; i < 32; i++) p2 += chars.charAt(Math.floor(Math.random() * chars.length));
      return p1 + "/" + p2;
    }
    var ID = "__shadow_puppet_root__";
    var existing = document.getElementById(ID);
    if (existing) { existing.remove(); return; }

    var ORIGIN = new URL(O).origin;
    var vw = window.innerWidth || document.documentElement.clientWidth || 1024;
    var vh = window.innerHeight || document.documentElement.clientHeight || 768;
    var w = Math.max(320, Math.min(500, vw - 24));
    var h = Math.max(380, Math.min(720, vh - 24));
    var source = location.href;
    var ended = false;
    var handshake = false;
    var timer = 0;

    var host = document.createElement("div");
    host.id = ID;
    host.style.cssText =
      "position:fixed!important;right:16px!important;bottom:16px!important;left:auto!important;top:auto!important;" +
      "width:" + w + "px!important;height:" + h + "px!important;min-width:300px!important;min-height:320px!important;" +
      "max-width:calc(100vw - 16px)!important;max-height:calc(100vh - 16px)!important;" +
      "z-index:2147483647!important;display:block!important;visibility:visible!important;opacity:1!important;" +
      "margin:0!important;padding:0!important;border:1px solid rgba(167,139,250,.38)!important;border-radius:16px!important;" +
      "overflow:hidden!important;resize:both!important;background:#0a0b09!important;box-sizing:border-box!important;" +
      "box-shadow:0 24px 70px rgba(0,0,0,.65),0 0 0 1px rgba(0,0,0,.5)!important;transform:none!important;float:none!important;";

    var sh = host.attachShadow({ mode: "open" });
    var frame = document.createElement("iframe");
    frame.title = "Shadow Puppet";
    frame.setAttribute("allow", "fullscreen; autoplay; clipboard-read; clipboard-write; camera; microphone; geolocation");
    frame.setAttribute("allowfullscreen", "");
    frame.style.cssText = "display:block!important;width:100%!important;height:100%!important;border:0!important;margin:0!important;background:#0a0b09!important;";
    sh.appendChild(frame);

    function detach() {
      clearTimeout(timer);
      window.removeEventListener("message", onMessage);
      window.removeEventListener("securitypolicyviolation", onViolation);
    }
    function remove() {
      if (ended) return;
      ended = true;
      detach();
      if (host.parentNode) host.remove();
    }
    function popupFeatures() {
      var sw = screen.availWidth || 1280;
      var shh = screen.availHeight || 800;
      var pw = Math.max(380, Math.min(560, sw - 40));
      var ph = Math.max(480, Math.min(840, shh - 80));
      return "popup=yes,width=" + pw + ",height=" + ph + ",left=" + Math.round((sw - pw) / 2) + ",top=" + Math.round((shh - ph) / 2) + ",resizable=yes,scrollbars=yes";
    }
    function openPopup(url) {
      var p = null;
      try {
        p = window.open(O + "/browser.html?mode=popup&src=" + encodeURIComponent(url) + "&sid=" + genSid(), "shadow-puppet", popupFeatures());
      } catch (e) {}
      if (p) { try { p.focus(); } catch (e) {} }
      return p;
    }
    function popupBlockedMessage() {
      alert("Shadow Puppet popup was blocked. Allow popups for this site and click the bookmarklet again.");
    }
    function onBlocked() {
      if (ended) return;
      if (auto) {
        ended = true;
        detach();
        if (host.parentNode) host.remove();
        if (!openPopup(source)) popupBlockedMessage();
        return;
      }
      // Overlay-only: keep the panel in place, explain the block and offer a
      // click-to-open popup (a real click is allowed to open a window).
      ended = true;
      detach();
      while (sh.firstChild) sh.removeChild(sh.firstChild);
      var box = document.createElement("div");
      box.style.cssText = "display:flex;height:100%;width:100%;flex-direction:column;align-items:center;justify-content:center;gap:10px;padding:22px;text-align:center;background:radial-gradient(circle at 50% 32%,#1b132b,#0a0b09 74%);color:#eef2ea;font:13px/1.5 Manrope,ui-sans-serif,system-ui,sans-serif;box-sizing:border-box;";
      var title = document.createElement("strong");
      title.textContent = "This site blocks floating panels";
      title.style.cssText = "font-size:15px;letter-spacing:-.01em;font-weight:800;";
      var note = document.createElement("span");
      note.textContent = "Its security policy does not allow Shadow Puppet to open inside this page.";
      note.style.cssText = "max-width:280px;color:#9aa596;font-size:12px;";
      var btn = document.createElement("button");
      btn.type = "button";
      btn.textContent = "Open in popup window";
      btn.style.cssText = "margin-top:4px;padding:10px 16px;border:0;border-radius:999px;background:#a78bfa;color:#180e2a;font:800 12px Manrope,ui-sans-serif,system-ui,sans-serif;cursor:pointer;";
      btn.addEventListener("click", function () {
        if (host.parentNode) host.remove();
        if (!openPopup(source)) popupBlockedMessage();
      });
      box.appendChild(title);
      box.appendChild(note);
      box.appendChild(btn);
      sh.appendChild(box);
    }
    function onMessage(e) {
      if (e.source !== frame.contentWindow || e.origin !== ORIGIN) return;
      var d = e.data || {};
      if (d.channel !== "shadow-puppet") return;
      if (d.type === "ready") {
        if (!handshake) { handshake = true; clearTimeout(timer); }
        return;
      }
      if (!handshake) return;
      if (d.type === "close") { remove(); return; }
      if (d.type === "popout") {
        var target = typeof d.url === "string" && /^https?:\/\//i.test(d.url) ? d.url : source;
        remove();
        if (!openPopup(target)) popupBlockedMessage();
        return;
      }
      if (d.type === "drag" && typeof d.dx === "number" && typeof d.dy === "number") {
        var r = host.getBoundingClientRect();
        var nx = Math.min(Math.max(r.left + d.dx, 56 - r.width), (window.innerWidth || vw) - 56);
        var ny = Math.min(Math.max(r.top + d.dy, 0), (window.innerHeight || vh) - 44);
        host.style.setProperty("left", nx + "px", "important");
        host.style.setProperty("top", ny + "px", "important");
        host.style.setProperty("right", "auto", "important");
        host.style.setProperty("bottom", "auto", "important");
      }
    }
    function onViolation(e) {
      if (ended || handshake) return;
      var dir = e.effectiveDirective || e.violatedDirective || "";
      if (!/^(frame-src|child-src|default-src)$/.test(dir)) return;
      var uri = e.blockedURI || "";
      if (uri && uri.indexOf(ORIGIN) !== 0) return;
      onBlocked();
    }

    window.addEventListener("message", onMessage);
    window.addEventListener("securitypolicyviolation", onViolation);
    if (auto) timer = setTimeout(function () { if (!handshake) onBlocked(); }, 20000);
    (document.documentElement || document.body).appendChild(host);
    frame.src = O + "/browser.html?mode=overlay&src=" + encodeURIComponent(source) + "&sid=" + genSid();
  }

  // ── Bookmarklet link generation ────────────────────────────────────────

  function bookmarkletHref(fn, args) {
    const call = `(${fn.toString()})(${args.map((value) => JSON.stringify(value)).join(",")})`;
    return `javascript:${encodeURIComponent(call)}`;
  }

  const BOOKMARKLETS = {
    "bm-overlay": () => bookmarkletHref(shadowOverlayBookmarklet, [ORIGIN, false]),
    "bm-popup": () => bookmarkletHref(shadowPopupBookmarklet, [ORIGIN]),
    "bm-auto": () => bookmarkletHref(shadowOverlayBookmarklet, [ORIGIN, true]),
  };

  function wire() {
    for (const [id, build] of Object.entries(BOOKMARKLETS)) {
      const link = document.getElementById(id);
      if (link) link.setAttribute("href", build());
    }

    for (const button of document.querySelectorAll(".copy[data-copy]")) {
      const original = button.textContent;
      let resetTimer = 0;
      button.addEventListener("click", async () => {
        const link = document.getElementById(button.dataset.copy);
        if (!link) return;
        const text = link.getAttribute("href") || "";
        let ok = false;
        try {
          await navigator.clipboard.writeText(text);
          ok = true;
        } catch {
          // Clipboard API needs a secure context; fall back to a selection copy.
          try {
            const helper = document.createElement("textarea");
            helper.value = text;
            helper.setAttribute("readonly", "");
            helper.style.cssText = "position:fixed;left:-9999px;top:0;opacity:0;";
            document.body.appendChild(helper);
            helper.select();
            ok = document.execCommand("copy");
            helper.remove();
          } catch {
            ok = false;
          }
        }
        button.textContent = ok ? "Copied" : "Copy failed";
        button.classList.toggle("done", ok);
        clearTimeout(resetTimer);
        resetTimer = setTimeout(() => {
          button.textContent = original;
          button.classList.remove("done");
        }, 1800);
      });
    }
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", wire);
  else wire();
})();
