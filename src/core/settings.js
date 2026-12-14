// Shared by the service worker, extension pages, and the page-shortcut content
// script, so it is a plain script rather than a module.
(() => {
  const defaults = Object.freeze({
    enableTabShortcuts: true,
    numberModifier: "primary-shift",
    compatibility: true,
    listenFallback: true,
    focusForGesture: true,
    allWindows: false,
    showFeedback: true,
    pauseOthers: false,
    seekStep: 10,
    animatedMedia: true,
    popoutWidth: 480,
    popoutHeight: 270,
    popoutCorner: "bottom-right",
    popoutFocus: false,
    fillBrowserFullscreen: false,
    fullscreenMode: "off",
    fullscreenSites: Object.freeze([]),
    stayLiveSites: Object.freeze([]),
    boostMax: 10,
    boostLimiter: true,
    boostClarity: false,
    autoFloat: "browser",
    autoFloatSkip: Object.freeze([]),
    pipSkipButtons: true,
    rememberSpeed: true,
    oneAtATime: false,
    popoutStayLive: true,
    floatStyle: "player",
    playerControls: "auto",
    playerButtons: Object.freeze(["captions", "speed", "boost", "volume", "tools", "hide", "fullscreen"]),
    silenceSpeed: 2.5
  });

  const PLAYER_BUTTONS = defaults.playerButtons;

  const HOST = /^(?:\*\.)?(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$|^localhost$/;
  const MAX_SITES = 50;
  const range = (min, max) => value => Number.isInteger(value) && value >= min && value <= max;

  // A site entry is a bare hostname such as "example.com". Matching also covers
  // subdomains, so a leading "*." is accepted and normalised away.
  function normalizeHost(value) {
    if (typeof value !== "string") return null;
    const host = value.trim().toLowerCase().replace(/^\*\./, "");
    return HOST.test(host) ? host : null;
  }

  const rules = {
    numberModifier: value => ["primary-shift", "alt-shift"].includes(value),
    seekStep: value => [5, 10, 15, 30].includes(value),
    popoutWidth: range(240, 1280),
    popoutHeight: range(135, 720),
    popoutCorner: value => ["bottom-right", "bottom-left", "top-right", "top-left"].includes(value),
    fullscreenMode: value => ["off", "sites", "all"].includes(value),
    boostMax: range(2, 10),
    autoFloat: value => ["smart", "browser", "never"].includes(value),
    floatStyle: value => ["player", "basic"].includes(value),
    playerControls: value => ["auto", "hidden"].includes(value),
    silenceSpeed: value => [2, 2.5, 3, 3.5].includes(value)
  };

  const lists = new Set(["fullscreenSites", "stayLiveSites", "autoFloatSkip"]);

  // Storage is user-writable and syncs between devices, so every read is
  // validated against the defaults before it reaches playback code.
  function sanitize(saved) {
    const clean = {};
    for (const [key, fallback] of Object.entries(defaults)) {
      const value = saved?.[key];
      if (key === "playerButtons") {
        // Kept in the bar's own order whatever order they were stored in.
        clean[key] = Array.isArray(value) ? PLAYER_BUTTONS.filter(id => value.includes(id)) : [...fallback];
      } else if (lists.has(key)) {
        const hosts = Array.isArray(value) ? value.map(normalizeHost).filter(Boolean) : [];
        clean[key] = [...new Set(hosts)].slice(0, MAX_SITES);
      } else {
        const valid = typeof value === typeof fallback && (rules[key]?.(value) ?? true);
        clean[key] = valid ? value : fallback;
      }
    }
    return clean;
  }

  globalThis.elsepanePiPDefaults = defaults;
  globalThis.elsepanePiPSanitize = sanitize;
  globalThis.elsepanePiPHost = normalizeHost;
})();
