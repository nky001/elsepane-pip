// Runs in the page's own JavaScript world, so it has no extension APIs and no
// access to any extension data. It makes one document behave as though it is
// always visible and focused, which stops players that pause or blank their
// output when the tab is in the background. Everything it changes is undone by stop().
(() => {
  const key = Symbol.for("elsepane.stayLive");
  if (globalThis[key]) return;

  const undo = [];
  const define = (target, name, descriptor) => {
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
  };

  define(Document.prototype, "hidden", { get: () => false });
  define(Document.prototype, "visibilityState", { get: () => "visible" });
  define(Document.prototype, "webkitHidden", { get: () => false });
  define(Document.prototype, "webkitVisibilityState", { get: () => "visible" });
  define(Document.prototype, "hasFocus", { value() { return true; }, writable: true });

  // Page-level visibility and focus events are what players listen for. Events on
  // inner elements (an input losing focus, for instance) are left alone.
  const guarded = ["visibilitychange", "webkitvisibilitychange", "blur", "freeze"];
  const swallow = event => {
    if (event.isTrusted && (event.target === window || event.target === document)) {
      event.stopImmediatePropagation();
    }
  };
  for (const type of guarded) window.addEventListener(type, swallow, true);
  undo.push(() => {
    for (const type of guarded) window.removeEventListener(type, swallow, true);
  });

  // A held Web Lock keeps Chrome from freezing the page while it is hidden.
  let release;
  if (navigator.locks?.request) {
    navigator.locks.request("elsepane-stay-live", { mode: "shared" }, () => new Promise(resolve => {
      release = resolve;
    })).catch(() => {});
  }

  Object.defineProperty(globalThis, key, {
    configurable: true,
    value: Object.freeze({
      stop() {
        release?.();
        while (undo.length) undo.pop()();
        delete globalThis[key];
      }
    })
  });
})();
