// Page helpers that run in every frame and cost nothing until they are used:
// - floating the main video when you leave its tab (top frame only),
// - skip buttons in the floating window,
// - each site's remembered playback speed,
// - one video playing at a time,
// - catching up frames that load after a per-tab feature was switched on.
(() => {
  const KEY = Symbol.for("elsepane.media");
  if (globalThis[KEY]) return;

  const defaults = globalThis.elsepanePiPDefaults;
  const sanitize = globalThis.elsepanePiPSanitize;
  const isTop = window === window.top;
  const host = location.hostname.toLowerCase();
  const SPEEDS = "siteSpeeds";
  const MAX_SPEEDS = 200;
  // A change that follows a real click or key press within this time is the user's own choice.
  const INTENT_MS = 1500;

  let settings = { ...defaults };
  let lastInput = -Infinity;
  let applying = null;
  let speedsRead = null;
  let armed = null;

  const onSite = list => Boolean(host) && list.some(site => host === site || host.endsWith("." + site));
  const userIntent = () => performance.now() - lastInput < INTENT_MS;
  const noteInput = event => { if (event.isTrusted) lastInput = performance.now(); };
  addEventListener("pointerdown", noteInput, true);
  addEventListener("keydown", noteInput, true);

  // Floating on a tab switch ---------------------------------------------------

  function autoMode() {
    if (settings.autoFloat === "never" || onSite(settings.autoFloatSkip)) return "never";
    return settings.autoFloat;
  }

  function videos(root = document, found = []) {
    for (const video of root.querySelectorAll("video")) found.push(video);
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT);
    for (let node = walker.nextNode(); node && found.length < 64; node = walker.nextNode()) {
      if (node.shadowRoot) videos(node.shadowRoot, found);
    }
    return found;
  }

  // The video you were watching: playing, audible, and the largest on the page.
  function mainVideo() {
    let best = null;
    let bestArea = 0;
    for (const video of videos()) {
      if (video.paused || video.ended || video.readyState < 2 || !video.videoWidth) continue;
      if (video.muted || video.volume === 0) continue;
      const box = video.getBoundingClientRect();
      const area = Math.max(1, box.width * box.height);
      if (area > bestArea) {
        best = video;
        bestArea = area;
      }
    }
    return best;
  }

  async function floatOnLeave() {
    if (autoMode() !== "smart" || document.pictureInPictureElement) return;
    const video = mainVideo();
    if (!video) return;
    const blocked = video.getAttribute("disablepictureinpicture");
    if (blocked !== null && !settings.compatibility) return;
    const restore = () => {
      if (blocked !== null && !video.hasAttribute("disablepictureinpicture")) video.setAttribute("disablepictureinpicture", blocked);
    };
    try {
      if (blocked !== null) video.removeAttribute("disablepictureinpicture");
      await video.requestPictureInPicture();
      addSkipButtons(video);
      if (blocked !== null) video.addEventListener("leavepictureinpicture", restore, { once: true });
    } catch {
      restore(); // The browser declined. The page stays exactly as it was.
    }
  }

  // "smart" floats the main video, "never" blocks floating with a handler that
  // does nothing, and "browser" leaves the page and the browser to decide.
  function arm() {
    const session = navigator.mediaSession;
    if (!isTop || !session) return;
    const mode = autoMode();
    const want = mode === "browser" ? null : mode;
    if (want === armed) return;
    try {
      session.setActionHandler("enterpictureinpicture", want === "smart" ? floatOnLeave : want === "never" ? () => {} : null);
      armed = want;
    } catch {
      armed = null; // This browser has no automatic floating.
    }
  }

  // Skip buttons ---------------------------------------------------------------

  function addSkipButtons(video) {
    const session = navigator.mediaSession;
    if (!settings.pipSkipButtons || !session || !(video instanceof HTMLVideoElement)) return;
    const seek = offset => {
      const floating = document.pictureInPictureElement;
      const media = floating instanceof HTMLVideoElement ? floating : video;
      if (!media.isConnected || !media.seekable.length) return;
      const first = media.seekable.start(0);
      const last = media.seekable.end(media.seekable.length - 1);
      media.currentTime = Math.max(first, Math.min(last, media.currentTime + offset));
    };
    try {
      session.setActionHandler("seekbackward", details => seek(-(details?.seekOffset || settings.seekStep)));
      session.setActionHandler("seekforward", details => seek(details?.seekOffset || settings.seekStep));
    } catch { /* Seek actions are not supported here. */ }
  }

  // Remembered speed -----------------------------------------------------------

  function speeds() {
    speedsRead ??= chrome.storage.local.get(SPEEDS).then(stored => stored[SPEEDS] ?? {}, () => ({}));
    return speedsRead;
  }

  async function rememberSpeed(rate) {
    if (!settings.rememberSpeed || !host || !Number.isFinite(rate) || rate <= 0) return;
    try {
      const all = { ...((await chrome.storage.local.get(SPEEDS))[SPEEDS] ?? {}) };
      delete all[host];
      if (Math.abs(rate - 1) > 0.001) all[host] = Math.round(rate * 100) / 100;
      const hosts = Object.keys(all);
      for (const old of hosts.slice(0, Math.max(0, hosts.length - MAX_SPEEDS))) delete all[old];
      await chrome.storage.local.set({ [SPEEDS]: all });
      speedsRead = Promise.resolve(all);
    } catch { /* Storage is unavailable, so the speed is not remembered. */ }
  }

  async function restoreSpeed(media) {
    // Live streams and media that already run at a chosen speed are left alone.
    if (!settings.rememberSpeed || !host || media.playbackRate !== 1 || !Number.isFinite(media.duration)) return;
    const rate = (await speeds())[host];
    if (!rate || media.playbackRate !== 1) return;
    applying = media;
    media.playbackRate = rate;
  }

  addEventListener("ratechange", event => {
    const media = event.target;
    if (!(media instanceof HTMLMediaElement)) return;
    if (media === applying) {
      applying = null;
      return;
    }
    if (userIntent()) void rememberSpeed(media.playbackRate);
  }, true);

  // One at a time --------------------------------------------------------------

  let announced = -Infinity;
  addEventListener("playing", event => {
    const media = event.target;
    if (!(media instanceof HTMLMediaElement)) return;
    void restoreSpeed(media);
    if (!settings.oneAtATime || !userIntent() || media.muted || media.volume === 0) return;
    if (performance.now() - announced < 1000) return;
    announced = performance.now();
    chrome.runtime.sendMessage({ action: "playing" }).catch(() => {});
  }, true);

  // Settings -------------------------------------------------------------------

  chrome.storage.sync.get(defaults).then(values => { settings = sanitize(values); }, () => {}).finally(arm);
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === "local" && changes[SPEEDS]) speedsRead = Promise.resolve(changes[SPEEDS].newValue ?? {});
    if (area !== "sync") return;
    const next = { ...settings };
    for (const key of Object.keys(defaults)) if (changes[key]) next[key] = changes[key].newValue ?? defaults[key];
    settings = sanitize(next);
    arm();
  });

  // A frame that loads after a per-tab feature was switched on asks for it. The
  // flag is only set while some tab has a feature, so other pages send nothing.
  if (!isTop) {
    chrome.storage.local.get("featureFrames").then(stored => {
      if (stored.featureFrames) chrome.runtime.sendMessage({ action: "frame-ready" }).catch(() => {});
    }, () => {});
  }

  // Shared with the player code the extension injects into this same isolated world.
  globalThis[KEY] = {
    skipButtons: addSkipButtons,
    speedChanged: rate => void rememberSpeed(rate),
    mainVideo,
    autoMode,
    armed: () => armed,
    // Stream mode borrows the automatic picture-in-picture handler and hands it back.
    rearm: () => { armed = undefined; arm(); },
    floatOnLeave
  };
})();
