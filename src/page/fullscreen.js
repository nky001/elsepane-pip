// Runs in the page's own JavaScript world. Real browser fullscreen is tied to
// one tab: switching tabs ends it, and anything being shared or recorded
// flickers. This script answers a page's fullscreen request by stretching the
// element across the window instead, so tab switches never interrupt it.
// It has no extension APIs. Everything it changes is undone by stop().
(() => {
  const key = Symbol.for("elsepane.fullscreen");
  if (globalThis[key]) return;

  const FILL = {
    position: "fixed", inset: "0", width: "100%", height: "100%", margin: "0", padding: "0",
    "max-width": "none", "max-height": "none", "min-width": "0", "min-height": "0",
    "z-index": "2147483647", background: "#000", transform: "none", border: "0",
    "border-radius": "0", "object-fit": "contain", "box-sizing": "border-box"
  };
  const MESSAGE = "elsepane:fill";
  const undo = [];
  let active = null;

  function define(target, name, descriptor) {
    const original = Object.getOwnPropertyDescriptor(target, name);
    try {
      Object.defineProperty(target, name, {
        configurable: true, enumerable: original?.enumerable ?? true, ...descriptor
      });
    } catch {
      return;
    }
    undo.push(() => {
      if (original) Object.defineProperty(target, name, original);
      else delete target[name];
    });
  }

  function stretch(element) {
    const saved = Object.keys(FILL).map(name => [
      name, element.style.getPropertyValue(name), element.style.getPropertyPriority(name)
    ]);
    for (const [name, value] of Object.entries(FILL)) element.style.setProperty(name, value, "important");
    const hadPopover = element.hasAttribute("popover");
    let popover = false;
    if (!hadPopover && typeof element.showPopover === "function") {
      element.setAttribute("popover", "manual");
      try {
        element.showPopover();
        popover = true;
      } catch {
        element.removeAttribute("popover");
      }
    }
    const controls = element instanceof HTMLVideoElement && !element.controls;
    if (controls) element.controls = true;
    return () => {
      if (popover) {
        try { if (element.matches(":popover-open")) element.hidePopover(); } catch { /* already closed */ }
        element.removeAttribute("popover");
      }
      if (controls) element.controls = false;
      for (const [name, value, priority] of saved) {
        if (value) element.style.setProperty(name, value, priority);
        else element.style.removeProperty(name);
      }
    };
  }

  function announce(element) {
    const options = { bubbles: true, composed: true };
    for (const type of ["fullscreenchange", "webkitfullscreenchange"]) {
      element.dispatchEvent(new Event(type, options));
    }
    setTimeout(() => window.dispatchEvent(new Event("resize")), 0);
  }

  function relay(on) {
    if (window !== top) parent.postMessage({ [MESSAGE]: on }, "*");
  }

  function enter(element) {
    if (!(element instanceof HTMLElement)) return Promise.reject(new TypeError("Element is not fullscreen-capable"));
    if (active?.element === element) return Promise.resolve();
    if (active) exit();
    const restore = stretch(element);
    const watcher = new MutationObserver(() => { if (!element.isConnected) exit(); });
    watcher.observe(document, { childList: true, subtree: true });
    active = { element, restore, watcher };
    relay(true);
    announce(element);
    return Promise.resolve();
  }

  function exit() {
    if (!active) return Promise.resolve();
    const { element, restore, watcher } = active;
    active = null;
    watcher.disconnect();
    restore();
    relay(false);
    announce(element.isConnected ? element : document);
    return Promise.resolve();
  }

  // An embedded player asks its parent page to stretch the frame that holds it.
  const frames = new Map();
  function onMessage(event) {
    if (!event.data || typeof event.data[MESSAGE] !== "boolean" || event.source === window) return;
    const frame = Array.from(document.querySelectorAll("iframe, frame"))
      .find(candidate => candidate.contentWindow === event.source);
    if (!frame) return;
    if (event.data[MESSAGE]) {
      if (!frames.has(frame)) frames.set(frame, stretch(frame));
      relay(true);
    } else if (frames.has(frame)) {
      frames.get(frame)();
      frames.delete(frame);
      relay(false);
    }
  }
  window.addEventListener("message", onMessage);

  function onKey(event) {
    if (active && event.isTrusted && event.key === "Escape") {
      event.stopImmediatePropagation();
      exit();
    }
  }
  window.addEventListener("keydown", onKey, true);

  const request = function requestFullscreen() { return enter(this); };
  for (const name of ["requestFullscreen", "webkitRequestFullscreen", "webkitRequestFullScreen"]) {
    define(Element.prototype, name, { value: request, writable: true });
  }
  const leave = function exitFullscreen() { return exit(); };
  for (const name of ["exitFullscreen", "webkitExitFullscreen", "webkitCancelFullScreen"]) {
    define(Document.prototype, name, { value: leave, writable: true });
  }

  const original = name => Object.getOwnPropertyDescriptor(Document.prototype, name)?.get;
  const element = original("fullscreenElement");
  for (const name of ["fullscreenElement", "webkitFullscreenElement", "webkitCurrentFullScreenElement"]) {
    define(Document.prototype, name, { get() { return active ? active.element : element?.call(this) ?? null; } });
  }
  const flag = original("fullscreen");
  for (const name of ["fullscreen", "webkitIsFullScreen"]) {
    define(Document.prototype, name, { get() { return active ? true : flag?.call(this) ?? false; } });
  }
  for (const name of ["fullscreenEnabled", "webkitFullscreenEnabled"]) {
    define(Document.prototype, name, { get: () => true });
  }

  Object.defineProperty(globalThis, key, {
    configurable: true,
    value: Object.freeze({
      stop() {
        exit();
        for (const restore of frames.values()) restore();
        frames.clear();
        window.removeEventListener("message", onMessage);
        window.removeEventListener("keydown", onKey, true);
        while (undo.length) undo.pop()();
        delete globalThis[key];
      }
    })
  });
})();
