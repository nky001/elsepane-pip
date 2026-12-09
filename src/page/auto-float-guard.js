// Runs in the page's own world on sites where automatic floating is turned off.
// The browser floats a page on a tab switch only through the media session's
// "enterpictureinpicture" handler, or on its own when a page has none. A
// handler that does nothing blocks both, and the page cannot replace it.
(() => {
  const KEY = Symbol.for("elsepane.autoFloatGuard");
  const Session = globalThis.MediaSession;
  if (globalThis[KEY] || !Session?.prototype?.setActionHandler || !navigator.mediaSession) return;

  const ACTION = "enterpictureinpicture";
  const original = Session.prototype.setActionHandler;
  const ignore = () => {};
  const guarded = {
    setActionHandler(action, handler) {
      return original.call(this, action, action === ACTION ? ignore : handler);
    }
  }.setActionHandler;

  try {
    original.call(navigator.mediaSession, ACTION, ignore);
  } catch {
    return; // This browser has no automatic floating to block.
  }
  Object.defineProperty(Session.prototype, "setActionHandler", { value: guarded, writable: true, configurable: true });

  globalThis[KEY] = {
    stop() {
      if (Session.prototype.setActionHandler === guarded) {
        Object.defineProperty(Session.prototype, "setActionHandler", { value: original, writable: true, configurable: true });
      }
      try { original.call(navigator.mediaSession, ACTION, null); } catch { /* already gone */ }
      delete globalThis[KEY];
    }
  };
})();
