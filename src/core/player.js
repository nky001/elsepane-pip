// This function is serialized by chrome.scripting and runs in the extension's
// isolated world. Its state belongs to one frame and dies with that document.
// It must stay self-contained: nothing outside this function is available to it.
export function runInFrame(request) {
  const key = Symbol.for("elsepane.pip.player.v4");
  const player = globalThis[key] ??= createPlayer();
  return player(request);

  function createPlayer() {
    const ids = new WeakMap();
    const owners = new WeakMap();
    const proxies = new WeakMap();
    const boosters = new WeakMap();
    let targets = new Map();
    let nextId = 0;
    let listen;
    let mini;
    let fill;
    let prompt;
    let working = false;
    const fail = (code, detail = "") => ({ ok: false, code, detail });
    const success = code => ({ ok: true, code });

    const FILL_STYLES = {
      position: "fixed", inset: "0", margin: "0", width: "100%", height: "100%", "max-width": "none",
      "max-height": "none", "min-width": "0", "min-height": "0", "aspect-ratio": "auto", background: "black",
      padding: "0", "box-sizing": "border-box",
      "border-radius": "0", border: "0", "box-shadow": "none", transform: "none", opacity: "1",
      visibility: "visible", "object-fit": "contain", "z-index": "2147483646"
    };
    const ANIMATED = /\.(?:gif|apng)(?:[?#]|$)|^data:image\/(?:gif|apng)/i;

    const visibleBox = (element, rect) => rect.width >= 16 && rect.height >= 16 &&
      (element.checkVisibility?.({ visibilityProperty: true, opacityProperty: true }) ?? true);

    function findVideos(root = document) {
      const videos = [];
      const roots = [root];
      while (roots.length && videos.length < 64) {
        const walker = document.createTreeWalker(roots.pop(), NodeFilter.SHOW_ELEMENT);
        for (let element = walker.nextNode(); element; element = walker.nextNode()) {
          if (element instanceof HTMLVideoElement) {
            videos.push(element);
            continue;
          }
          const shadow = element.shadowRoot ||
            (element instanceof HTMLElement ? chrome.dom?.openOrClosedShadowRoot(element) : null);
          if (shadow) roots.push(shadow);
        }
      }
      return videos;
    }

    // Animated GIF and APNG images and large canvases can be floated through a
    // captured proxy video. Only elements big enough to be worth watching are listed.
    function findVisuals() {
      const found = [];
      for (const image of document.images) {
        if (found.length >= 6) break;
        const rect = image.getBoundingClientRect();
        if (image.complete && ANIMATED.test(image.currentSrc) && rect.width >= 120 && rect.height >= 68 &&
            visibleBox(image, rect)) found.push(image);
      }
      let canvases = 0;
      for (const canvas of document.querySelectorAll("canvas")) {
        if (canvases >= 3) break;
        const rect = canvas.getBoundingClientRect();
        if (canvas.width >= 200 && canvas.height >= 112 && visibleBox(canvas, rect)) {
          found.push(canvas);
          canvases++;
        }
      }
      return found;
    }

    function nativeVideo() {
      let active = document.pictureInPictureElement;
      while (active && !(active instanceof HTMLVideoElement)) {
        const root = active.shadowRoot || chrome.dom?.openOrClosedShadowRoot(active);
        active = root?.pictureInPictureElement;
      }
      return active;
    }

    // The element the user sees floating: a proxy video stands in for its image or canvas.
    function floating() {
      const active = nativeVideo();
      return owners.get(active) ?? active;
    }

    function audioTracksOnly(video) {
      const stream = video.srcObject;
      return !video.mediaKeys && stream instanceof MediaStream
        ? stream.getAudioTracks().filter(track => track.readyState === "live" && track.enabled)
        : [];
    }

    function mediaFor(video) {
      return listen?.video === video && listen.audio ? listen.audio : video;
    }

    function hasEnabledAudio(video) {
      if (video.audioTracks) return Array.from(video.audioTracks).some(track => track.enabled);
      return video.webkitAudioDecodedByteCount > 0;
    }

    function kindOf(element) {
      return element instanceof HTMLVideoElement ? "video" : element instanceof HTMLCanvasElement ? "canvas" : "image";
    }

    function describe(element, active, policy, rect) {
      if (!ids.has(element)) ids.set(element, ++nextId);
      const kind = kindOf(element);
      const visible = visibleBox(element, rect);
      const onScreen = visible && rect.right > 0 && rect.bottom > 0 &&
        rect.left < innerWidth && rect.top < innerHeight;
      const base = {
        id: ids.get(element), kind, frameUrl: window === top ? "" : location.href,
        native: active === element, policy
      };
      if (kind !== "video") {
        const label = (element.getAttribute("aria-label") || element.alt || element.title || "").trim().slice(0, 100);
        const width = element.naturalWidth || element.width;
        const height = element.naturalHeight || element.height;
        return {
          ...base, label, width, height, ready: true, playing: false, score: 8 + Math.min(22, Math.log2(Math.max(1, width * height))) +
            (onScreen ? 12 : 0) + (base.native ? 500 : 0),
          mini: false, fill: false, listen: null, canMini: false, canFill: false, canAudio: false, disabled: false,
          muted: true, volume: 0, speed: 1, duration: null, time: 0, seekable: false, captions: false, captionShowing: false
        };
      }
      const video = element;
      const isMini = mini?.video === video;
      const isListen = listen?.video === video;
      const isFill = fill?.video === video;
      const media = mediaFor(video);
      const playing = !media.paused && !media.ended && media.readyState >= 2;
      const ready = video.readyState > 0 && video.videoWidth > 0;
      const fullscreen = video.getRootNode().fullscreenElement;
      let score = Math.min(22, Math.log2(Math.max(1, rect.width * rect.height)));
      if (ready) score += 25;
      if (visible) score += 35;
      if (onScreen) score += 12;
      if (playing) score += 85;
      if (playing && !media.muted && media.volume > 0) score += 24;
      if (fullscreen?.contains(video)) score += 160;
      if (base.native || isMini || isListen || isFill) score += 500;
      const popoverFree = typeof video.showPopover === "function" && !video.hasAttribute("popover");
      return {
        ...base, score, playing, ready,
        label: (video.getAttribute("aria-label") || video.title || "").trim().slice(0, 100),
        width: video.videoWidth, height: video.videoHeight,
        mini: isMini, fill: isFill, listen: isListen ? listen.kind : null,
        canMini: window === top && popoverFree,
        canFill: popoverFree,
        boost: boosters.get(video)?.level ?? 1,
        boostLimiter: boosters.get(video)?.limiterOn ?? true,
        boostClarity: boosters.get(video)?.clarity ?? false,
        boostPeak: boosters.has(video) ? outputPeak(boosters.get(video)) : 0,
        canBoost: !video.mediaKeys && !video.srcObject,
        canAudio: !video.mediaKeys && (audioTracksOnly(video).length > 0 ||
          (video.videoTracks?.selectedIndex >= 0 && hasEnabledAudio(video))),
        disabled: video.disablePictureInPicture,
        muted: media.muted || media.volume === 0, volume: media.volume, speed: media.playbackRate,
        duration: Number.isFinite(media.duration) ? media.duration : null,
        time: Number.isFinite(media.currentTime) ? media.currentTime : 0,
        seekable: media.seekable.length > 0,
        captions: Array.from(video.textTracks).some(track => ["captions", "subtitles"].includes(track.kind)),
        captionShowing: Array.from(video.textTracks).some(track => track.mode === "showing" &&
          ["captions", "subtitles"].includes(track.kind))
      };
    }

    function policyStatus() {
      if (document.featurePolicy?.allowsFeature("picture-in-picture") === false) return "policy";
      if (!document.pictureInPictureEnabled) return "unsupported";
      return null;
    }

    function restoreStyles(element, declarations) {
      const before = Object.entries(declarations).map(([name, value]) => {
        const previous = element.style.getPropertyValue(name);
        const priority = element.style.getPropertyPriority(name);
        element.style.setProperty(name, value, "important");
        return [name, element.style.getPropertyValue(name), previous, priority];
      });
      return () => {
        for (const [name, applied, previous, priority] of before) {
          if (element.style.getPropertyValue(name) !== applied ||
              element.style.getPropertyPriority(name) !== "important") continue;
          if (previous) element.style.setProperty(name, previous, priority);
          else element.style.removeProperty(name);
        }
      };
    }

    function createNotice(message, { action, cancel, corner = "top", duration = 0 } = {}) {
      const host = document.createElement("div");
      const root = host.attachShadow({ mode: "closed" });
      const style = new CSSStyleSheet();
      style.replaceSync([
        ":host{all:initial!important;position:fixed!important;inset:auto!important;z-index:2147483647!important;",
        "right:16px!important;margin:0!important;padding:0!important;background:transparent!important;border:0!important;",
        (corner === "top" ? "top:16px" : "bottom:16px"), "!important;max-width:calc(100vw - 32px)!important}",
        ".panel{display:flex;flex-wrap:wrap;align-items:center;gap:10px;padding:9px 10px 9px 14px;border-radius:12px;",
        "background:#0f0f11;color:#f4f4f5;border:1px solid #2e2e33;box-shadow:0 10px 32px #0006;",
        "font:500 13px/1.4 system-ui,'Segoe UI',sans-serif;letter-spacing:-.005em;box-sizing:border-box}",
        "button{font:inherit;font-weight:600;border:0;border-radius:8px;padding:6px 11px;cursor:pointer;",
        "background:#f4f4f5;color:#0f0f11}",
        "button:hover{background:#fff}",
        "button:disabled{opacity:.5;cursor:default}",
        "button:focus-visible{outline:2px solid #fff;outline-offset:2px}",
        "button.close{color:#d4d4d8;background:#232327}",
        "button.close:hover{background:#2e2e33}",
        "@media(prefers-reduced-motion:no-preference){.panel{animation:in 160ms ease-out}}",
        "@keyframes in{from{opacity:0;transform:translateY(-4px)}}"
      ].join(""));
      root.adoptedStyleSheets = [style];
      const panel = document.createElement("div");
      panel.className = "panel";
      const status = document.createElement("span");
      status.setAttribute("role", "status");
      status.textContent = message;
      panel.append(status);
      let timer;
      const remove = () => {
        clearTimeout(timer);
        host.remove();
      };
      function addButton(label, handler, className = "") {
        const button = document.createElement("button");
        button.type = "button";
        button.textContent = label;
        button.className = className;
        button.addEventListener("click", event => {
          if (!event.isTrusted) return;
          event.stopPropagation();
          handler();
        });
        panel.append(button);
        return button;
      }
      const accept = action && addButton(action.label, action.run);
      if (cancel) addButton(cancel.label, cancel.run ?? remove, "close");
      root.append(panel);
      document.documentElement.append(host);
      if (host.showPopover) {
        host.popover = "manual";
        try { host.showPopover(); } catch { host.removeAttribute("popover"); }
      }
      if (duration) timer = setTimeout(remove, duration);
      return {
        remove,
        focus: () => accept?.focus({ preventScroll: true }),
        setActionLabel: label => { if (accept) accept.textContent = label; },
        report: text => {
          status.textContent = text;
          if (accept) accept.disabled = true;
        }
      };
    }

    function watchRemoval(video, cleanup) {
      const observer = new MutationObserver(() => {
        if (!video.isConnected) cleanup();
      });
      const options = { childList: true, subtree: true };
      observer.observe(document, options);
      for (let root = video.getRootNode(); root instanceof ShadowRoot; root = root.host.getRootNode()) {
        observer.observe(root, options);
      }
      const events = new AbortController();
      const signal = events.signal;
      video.addEventListener("emptied", cleanup, { signal });
      window.addEventListener("pagehide", cleanup, { signal });
      return () => {
        observer.disconnect();
        events.abort();
      };
    }

    async function closeMini() {
      mini?.restore();
      return success("mini-closed");
    }

    async function openMini(video) {
      if (window !== top || !video.showPopover || video.hasAttribute("popover")) return fail("mini-unavailable");
      const restore = restoreStyles(video, {
        position: "fixed", inset: "auto 16px 16px auto", margin: "0", width: "min(420px, calc(100vw - 32px))",
        height: "auto", "max-height": "min(55vh, 320px)", "max-width": "none", "min-width": "0",
        "min-height": "0", "aspect-ratio": video.videoWidth + " / " + video.videoHeight,
        background: "black", "border-radius": "12px", border: "1px solid #616161",
        "box-shadow": "0 12px 40px #0008", transform: "none", opacity: "1", visibility: "visible",
        "object-fit": "contain"
      });
      const originalControls = video.getAttribute("controls");
      video.controls = true;
      video.popover = "manual";
      try {
        video.showPopover();
      } catch {
        video.removeAttribute("popover");
        if (originalControls === null) video.controls = false;
        restore();
        return fail("mini-unavailable");
      }
      const notice = createNotice("Video docked to this page", {
        cancel: { label: "Restore video", run: closeMini }
      });
      const restoreMini = () => {
        if (mini?.video !== video) return;
        mini = null;
        cleanup();
        notice.remove();
        if (video.getAttribute("popover") === "manual") {
          if (video.matches(":popover-open")) video.hidePopover();
          video.removeAttribute("popover");
        }
        if (originalControls === null && video.getAttribute("controls") === "") video.controls = false;
        restore();
        video.removeEventListener("toggle", onToggle);
        window.removeEventListener("keydown", onKey, true);
      };
      const onToggle = event => {
        if (event.newState === "closed") restoreMini();
      };
      const onKey = event => {
        if (event.isTrusted && event.key === "Escape") restoreMini();
      };
      const cleanup = watchRemoval(video, restoreMini);
      video.addEventListener("toggle", onToggle);
      window.addEventListener("keydown", onKey, true);
      mini = { video, restore: restoreMini };
      return success("mini-open");
    }

    // Fill mode stretches the video across the window instead of using browser
    // fullscreen. It is a normal page layout, so switching tabs never ends it
    // and anything capturing the tab keeps receiving frames.
    async function closeFill() {
      fill?.restore();
      return success("fill-closed");
    }

    async function openFill(video, options) {
      if (!video.showPopover || video.hasAttribute("popover")) return fail("fill-unavailable");
      const restoreLayout = restoreStyles(video, FILL_STYLES);
      const originalControls = video.getAttribute("controls");
      video.controls = true;
      video.popover = "manual";
      try {
        video.showPopover();
      } catch {
        video.removeAttribute("popover");
        if (originalControls === null) video.controls = false;
        restoreLayout();
        return fail("fill-unavailable");
      }
      const notice = createNotice(options.popout ? "Popped out. Press Esc to return the tab." : "Filling the window. Press Esc to exit.", {
        cancel: {
          label: options.popout ? "Return to browser" : "Restore video",
          run: () => (options.popout ? chrome.runtime.sendMessage({ action: "popout-return" }).catch(() => {}) : closeFill())
        },
        duration: 5000
      });
      const restoreFill = () => {
        if (fill?.video !== video) return;
        fill = null;
        cleanup();
        notice.remove();
        if (video.getAttribute("popover") === "manual") {
          if (video.matches(":popover-open")) video.hidePopover();
          video.removeAttribute("popover");
        }
        if (originalControls === null && video.getAttribute("controls") === "") video.controls = false;
        restoreLayout();
        video.removeEventListener("toggle", onToggle);
        window.removeEventListener("keydown", onKey, true);
        chrome.runtime.sendMessage({ action: "fill-closed", popout: Boolean(options.popout) }).catch(() => {});
      };
      const onToggle = event => {
        if (event.newState === "closed") restoreFill();
      };
      const onKey = event => {
        if (!event.isTrusted || event.key !== "Escape") return;
        if (options.popout) chrome.runtime.sendMessage({ action: "popout-return" }).catch(() => {});
        else restoreFill();
      };
      const cleanup = watchRemoval(video, restoreFill);
      video.addEventListener("toggle", onToggle);
      window.addEventListener("keydown", onKey, true);
      fill = { video, restore: restoreFill };
      return success("fill-open");
    }

    // Stretches the iframe that holds an embedded player so a filled video
    // covers the window and not just its own small frame.
    function stretchFrame(src, on) {
      const clean = value => String(value).split("#")[0];
      const frame = Array.from(document.querySelectorAll("iframe, frame")).find(candidate => {
        try {
          return clean(candidate.src) === clean(src) || clean(candidate.contentWindow.location.href) === clean(src);
        } catch {
          return clean(candidate.src) === clean(src);
        }
      });
      if (!frame) return fail("fill-unavailable");
      if (!on) {
        frame.elsepaneFillRestore?.();
        return success("fill-closed");
      }
      if (frame.elsepaneFillRestore) return success("fill-open");
      const restoreLayout = restoreStyles(frame, { ...FILL_STYLES, "object-fit": "fill" });
      frame.popover = "manual";
      try {
        frame.showPopover();
      } catch {
        frame.removeAttribute("popover");
        restoreLayout();
        return fail("fill-unavailable");
      }
      Object.defineProperty(frame, "elsepaneFillRestore", {
        configurable: true,
        value: () => {
          if (frame.matches(":popover-open")) frame.hidePopover();
          frame.removeAttribute("popover");
          restoreLayout();
          delete frame.elsepaneFillRestore;
        }
      });
      return success("fill-open");
    }

    function startListen(video, fallback) {
      const tracks = audioTracksOnly(video);
      if (tracks.length) return listenToStream(video, tracks);

      const track = video.mediaKeys ? null : video.videoTracks?.[video.videoTracks.selectedIndex];
      if (track && hasEnabledAudio(video)) {
        track.selected = false;
        if (video.videoTracks.selectedIndex === -1) {
          setupListen(video, "track", () => {
            if (video.videoTracks.selectedIndex === -1 && Array.from(video.videoTracks).includes(track)) {
              track.selected = true;
            }
          });
          return success("audio-track");
        }
      }
      if (!fallback) return fail("audio-unavailable");
      setupListen(video, "hidden");
      return success("video-hidden");
    }

    async function listenToStream(video, tracks) {
      const audio = new Audio();
      const wasPlaying = !video.paused && !video.ended;
      audio.volume = video.volume;
      audio.muted = video.muted;
      audio.srcObject = new MediaStream(tracks);
      let timeout;
      try {
        if (wasPlaying) {
          const expiry = new Promise((_, reject) => {
            timeout = setTimeout(() => reject(new Error("Audio stream start timed out")), 5000);
          });
          await Promise.race([audio.play(), expiry]);
        }
      } catch (error) {
        audio.pause();
        audio.srcObject = null;
        return fail(error.name === "NotAllowedError" ? "activation" : "audio-unavailable");
      } finally {
        clearTimeout(timeout);
      }
      if (!video.isConnected) {
        audio.pause();
        audio.srcObject = null;
        return fail("stale");
      }
      video.pause();
      setupListen(video, "stream", async resume => {
        const shouldPlay = resume && !audio.paused;
        video.muted = audio.muted;
        video.volume = audio.volume;
        audio.pause();
        audio.srcObject = null;
        if (shouldPlay) await video.play();
      }, audio);
      return success("audio-stream");
    }

    function setupListen(video, kind, restoreMedia, audio) {
      const restore = restoreStyles(video, { visibility: "hidden" });
      const media = audio ?? video;
      const playbackLabel = () => media.paused || media.ended ? "Play" : "Pause";
      const notice = createNotice(kind === "hidden" ? "Picture hidden. Playback continues." : "Audio only", {
        action: {
          label: playbackLabel(),
          run: () => control(video, "play").catch(() => notice.report("Playback couldn’t start."))
        },
        cancel: { label: "Restore video", run: () => closeListen().catch(() => {}) }
      });
      const events = new AbortController();
      for (const type of ["play", "pause", "ended"]) {
        media.addEventListener(type, () => notice.setActionLabel(playbackLabel()), { signal: events.signal });
      }
      const unwatch = watchRemoval(video, () => closeListen(false).catch(() => {}));
      const cleanup = () => {
        unwatch();
        events.abort();
      };
      listen = { video, kind, audio, notice, cleanup, restore, restoreMedia };
    }

    async function closeListen(resume = true) {
      if (!listen) return success("video-restored");
      const current = listen;
      listen = null;
      current.cleanup();
      current.notice.remove();
      current.restore();
      await current.restoreMedia?.(resume);
      return success("video-restored");
    }

    // An image or canvas has no video element of its own, so it is drawn onto a
    // canvas whose captured stream feeds a hidden proxy video. That video is
    // what the browser floats. The proxy and its drawing loop are torn down
    // as soon as the floating window closes.
    function canReadPixels(source) {
      const probe = document.createElement("canvas");
      probe.width = probe.height = 1;
      const context = probe.getContext("2d");
      try {
        context.drawImage(source, 0, 0, 1, 1);
        context.getImageData(0, 0, 1, 1);
        return true;
      } catch {
        return false;
      }
    }

    async function readableImage(image) {
      if (canReadPixels(image)) return { source: image, dispose() {} };
      // Retry with a CORS request. Hosts that allow it produce a readable copy.
      const copy = new Image();
      copy.crossOrigin = "anonymous";
      copy.src = image.currentSrc;
      await copy.decode().catch(() => {});
      if (!copy.naturalWidth || !canReadPixels(copy)) return null;
      // Animated images only advance while attached to the document.
      Object.assign(copy.style, { position: "fixed", left: "0", top: "0", width: "1px", height: "1px",
        opacity: "0", pointerEvents: "none" });
      document.documentElement.append(copy);
      return { source: copy, dispose: () => copy.remove() };
    }

    async function createProxy(element) {
      let canvas = element;
      let stopDrawing = () => {};
      let dispose = () => {};
      if (element instanceof HTMLImageElement) {
        if (!element.complete || !element.naturalWidth) return fail("not-ready");
        const readable = await readableImage(element);
        if (!readable) return fail("tainted");
        canvas = document.createElement("canvas");
        const scale = Math.min(1, 1920 / element.naturalWidth, 1080 / element.naturalHeight);
        canvas.width = Math.max(2, Math.round(element.naturalWidth * scale));
        canvas.height = Math.max(2, Math.round(element.naturalHeight * scale));
        const context = canvas.getContext("2d", { alpha: false });
        const paint = () => context.drawImage(readable.source, 0, 0, canvas.width, canvas.height);
        paint();
        const timer = setInterval(paint, 33);
        stopDrawing = () => clearInterval(timer);
        dispose = readable.dispose;
      }

      let stream;
      try {
        stream = canvas.captureStream(30);
      } catch {
        stopDrawing();
        dispose();
        return fail("tainted");
      }
      const video = document.createElement("video");
      video.muted = true;
      video.playsInline = true;
      video.srcObject = stream;
      Object.assign(video.style, { position: "fixed", left: "0", top: "0", width: "2px", height: "2px",
        opacity: "0", pointerEvents: "none" });
      document.documentElement.append(video);
      const teardown = () => {
        stopDrawing();
        dispose();
        for (const track of stream.getTracks()) track.stop();
        video.srcObject = null;
        video.remove();
        owners.delete(video);
        proxies.delete(element);
      };
      try {
        await video.play();
        for (let waited = 0; !video.videoWidth && waited < 2000; waited += 50) {
          await new Promise(resolve => setTimeout(resolve, 50));
        }
      } catch {
        teardown();
        return fail("not-ready");
      }
      if (!video.videoWidth) {
        teardown();
        return fail("not-ready");
      }
      owners.set(video, element);
      proxies.set(element, { video, teardown });
      video.addEventListener("leavepictureinpicture", teardown, { once: true });
      return { ok: true, video };
    }

    async function openNative(element, compatibility, skipButtons) {
      const policy = policyStatus();
      if (policy) return fail(policy);
      let video = element;
      if (!(element instanceof HTMLVideoElement)) {
        const proxy = await createProxy(element);
        if (!proxy.ok) return proxy;
        video = proxy.video;
      }
      if (!video.readyState || !video.videoWidth) return fail("not-ready");
      const original = video.getAttribute("disablepictureinpicture");
      if (video.disablePictureInPicture && !compatibility) return fail("site-disabled");
      const restore = () => {
        if (original !== null && !video.hasAttribute("disablepictureinpicture")) {
          video.setAttribute("disablepictureinpicture", original);
        }
      };

      try {
        if (original !== null) video.removeAttribute("disablepictureinpicture");
        await video.requestPictureInPicture();
        // Back and forward buttons for the floating window, through the page helper in this same world.
        if (skipButtons && element === video) globalThis[Symbol.for("elsepane.media")]?.skipButtons(video);
        if (original !== null) {
          if (nativeVideo() === video) video.addEventListener("leavepictureinpicture", restore, { once: true });
          else restore();
        }
        return success("pip-open");
      } catch (error) {
        restore();
        proxies.get(element)?.teardown();
        const codes = { NotAllowedError: "activation", SecurityError: "policy", NotSupportedError: "unsupported" };
        return fail(codes[error.name] ?? "pip-rejected");
      }
    }

    // Volume boost routes the element's sound through Web Audio: a high-pass and
    // presence stage (optional), a gain stage, then a limiter so extreme gain
    // squashes peaks instead of clipping them. Routing an element through Web
    // Audio cannot be undone, and cross-origin media without CORS then plays
    // as silence, so every check happens before the element is touched.
    function boostable(video) {
      if (video.mediaKeys || video.srcObject || (listen?.audio && listen.video === video)) return "boost-unavailable";
      const source = video.currentSrc;
      let trusted;
      try {
        trusted = !source || /^(?:blob|data):/i.test(source) || new URL(source, location.href).origin === location.origin;
      } catch {
        trusted = false;
      }
      return trusted || video.crossOrigin !== null ? null : "boost-blocked";
    }

    async function ensureBooster(video) {
      const existing = boosters.get(video);
      if (existing) return { ok: true, booster: existing };
      const problem = boostable(video);
      if (problem) return fail(problem);
      const Context = globalThis.AudioContext ?? globalThis.webkitAudioContext;
      if (!Context) return fail("boost-unavailable");
      const context = new Context({ latencyHint: "playback" });
      try { await context.resume(); } catch { /* handled by the state check below */ }
      if (context.state !== "running") {
        context.close().catch(() => {});
        return fail("activation");
      }
      let input;
      try {
        input = context.createMediaElementSource(video);
      } catch {
        context.close().catch(() => {});
        return fail("boost-unavailable");
      }
      const highpass = new BiquadFilterNode(context, { type: "highpass", frequency: 10, Q: 0.707 });
      const presence = new BiquadFilterNode(context, { type: "peaking", frequency: 3200, Q: 0.9, gain: 0 });
      const gain = new GainNode(context, { gain: 1 });
      const limiter = new DynamicsCompressorNode(context, { threshold: 0, knee: 0, ratio: 1, attack: 0.003, release: 0.12 });
      const ceiling = new GainNode(context, { gain: 0.98 });
      const meter = new AnalyserNode(context, { fftSize: 1024 });
      input.connect(highpass).connect(presence).connect(gain).connect(limiter).connect(ceiling).connect(context.destination);
      ceiling.connect(meter);
      const booster = {
        context, highpass, presence, gain, limiter, meter, level: 1, limiterOn: true, clarity: false,
        samples: new Float32Array(meter.fftSize)
      };
      boosters.set(video, booster);
      window.addEventListener("pagehide", () => context.close().catch(() => {}), { once: true });
      return { ok: true, booster };
    }

    // Loudest recent sample after the limiter, from 0 to 1.
    function outputPeak(booster) {
      booster.meter.getFloatTimeDomainData(booster.samples);
      let peak = 0;
      for (const sample of booster.samples) peak = Math.max(peak, Math.abs(sample));
      return peak;
    }

    function applyBoost(booster, level, limiterOn, clarity) {
      const now = booster.context.currentTime;
      booster.level = level;
      booster.limiterOn = limiterOn;
      booster.clarity = clarity;
      booster.gain.gain.setTargetAtTime(level, now, 0.015);
      booster.highpass.frequency.setTargetAtTime(clarity ? 90 : 10, now, 0.02);
      booster.presence.gain.setTargetAtTime(clarity ? 3 : 0, now, 0.02);
      booster.limiter.threshold.setTargetAtTime(limiterOn ? -2 : 0, now, 0.01);
      booster.limiter.ratio.setTargetAtTime(limiterOn ? 20 : 1, now, 0.01);
    }

    // When sound was expected but none reaches the meter, say so rather than fail silently.
    async function soundReaches(video, booster) {
      if (video.paused || video.muted || video.volume === 0 || video.readyState < 3) return true;
      const samples = new Uint8Array(booster.meter.fftSize);
      for (let waited = 0; waited < 900; waited += 150) {
        await new Promise(resolve => setTimeout(resolve, 150));
        booster.meter.getByteTimeDomainData(samples);
        if (samples.some(value => value !== 128)) return true;
      }
      return false;
    }

    async function control(video, command, value) {
      if (!(video instanceof HTMLVideoElement)) return fail("kind-unsupported");
      if (command === "boost") {
        const level = Math.max(1, Math.min(10, Number(value?.gain)));
        if (!Number.isFinite(level)) return fail("unknown");
        if (level === 1 && !boosters.has(video)) return success("updated");
        const made = await ensureBooster(video);
        if (!made.ok) return made;
        const fresh = made.booster.level === 1 && level > 1;
        applyBoost(made.booster, level, value?.limiter !== false, Boolean(value?.clarity));
        if (fresh && !(await soundReaches(video, made.booster))) {
          return fail("boost-silent");
        }
        return success("updated");
      }
      const media = mediaFor(video);
      switch (command) {
        case "play":
          if (media.paused || media.ended) await media.play();
          else media.pause();
          break;
        case "pause":
          media.pause();
          break;
        case "mute":
          if (media.muted || media.volume === 0) {
            media.muted = false;
            if (media.volume === 0) media.volume = 1;
          } else {
            media.muted = true;
          }
          break;
        case "volume": {
          const level = Math.max(0, Math.min(1, Number(value)));
          if (!Number.isFinite(level)) return fail("unknown");
          media.volume = level;
          media.muted = level === 0;
          break;
        }
        case "seek": {
          if (!media.seekable.length) return fail("not-seekable");
          const first = media.seekable.start(0);
          const last = media.seekable.end(media.seekable.length - 1);
          const time = value.absolute ?? (media.currentTime + value.offset);
          media.currentTime = Math.max(first, Math.min(last, time));
          break;
        }
        case "speed":
          if (listen?.audio && listen.video === video) return fail("speed-unavailable");
          if (!Number.isFinite(value) || value < 0.0625 || value > 16) return fail("unknown");
          media.playbackRate = value;
          globalThis[Symbol.for("elsepane.media")]?.speedChanged(value);
          break;
        case "captions": {
          const tracks = Array.from(video.textTracks).filter(track => ["captions", "subtitles"].includes(track.kind));
          const active = tracks.find(track => track.mode === "showing");
          if (!tracks.length) return fail("no-captions");
          if (active) active.mode = "disabled";
          else (tracks.find(track => track.mode === "hidden") ?? tracks[0]).mode = "showing";
          break;
        }
        default: return fail("unknown");
      }
      return success("updated");
    }

    async function leaveAll(except) {
      if (mini && mini.video !== except) await closeMini();
      if (fill && fill.video !== except) await closeFill();
      if (listen && listen.video !== except) await closeListen();
    }

    async function perform(element, options) {
      if (working) return fail("busy");
      working = true;
      const isVideo = element instanceof HTMLVideoElement;
      try {
        switch (options.action) {
          case "native":
            if (floating() === element) {
              await document.exitPictureInPicture();
              return success("pip-closed");
            }
            if (isVideo) {
              if (mini?.video === element) await closeMini();
              if (fill?.video === element) await closeFill();
              if (listen?.video === element) await closeListen();
            }
            return await openNative(element, options.compatibility, options.skipButtons !== false);
          case "mini":
            if (!isVideo) return fail("kind-unsupported");
            if (mini?.video === element) return await closeMini();
            await leaveAll(element);
            if (nativeVideo()) await document.exitPictureInPicture();
            return await openMini(element);
          case "fill":
            if (!isVideo) return fail("kind-unsupported");
            if (fill?.video === element) return await closeFill();
            await leaveAll(element);
            if (nativeVideo()) await document.exitPictureInPicture();
            return await openFill(element, options);
          case "listen":
            if (!isVideo) return fail("kind-unsupported");
            if (listen?.video === element) return await closeListen();
            if (listen) await closeListen();
            if (mini?.video === element) await closeMini();
            if (fill?.video === element) await closeFill();
            if (floating() === element) await document.exitPictureInPicture();
            return await startListen(element, options.listenFallback);
          case "close":
            if (floating() === element) {
              await document.exitPictureInPicture();
              return success("pip-closed");
            }
            if (mini?.video === element) return await closeMini();
            if (fill?.video === element) return await closeFill();
            if (listen?.video === element) return await closeListen();
            return fail("stale");
          case "control":
            return await control(element, options.command, options.value);
          default:
            return fail("unknown");
        }
      } catch (error) {
        return fail(error.name === "NotAllowedError" ? "activation" : "media-rejected");
      } finally {
        working = false;
      }
    }

    return options => {
      if (options.action === "notice") {
        prompt?.remove();
        prompt = createNotice(options.message, { duration: 3600 });
        return success("notice");
      }
      if (options.action === "frame-fill") return stretchFrame(options.src, options.on);
      if (options.action === "scan") {
        const active = floating();
        const elements = findVideos();
        if (options.animated) elements.push(...findVisuals());
        if (active && !elements.includes(active)) elements.push(active);
        const policy = policyStatus();
        const found = new Map();
        const players = elements.map(element => {
          const data = describe(element, active, policy, element.getBoundingClientRect());
          found.set(data.id, new WeakRef(element));
          return { ...data, matchesSource: Boolean(options.src && options.src === (element.currentSrc || element.src)) };
        });
        targets = found;
        return players.sort((a, b) => b.score - a.score);
      }
      const element = targets.get(options.id)?.deref();
      if (!element?.isConnected) return fail("stale");
      if (options.action === "read") {
        return { ok: true, media: describe(element, floating(), policyStatus(), element.getBoundingClientRect()) };
      }
      if (options.action === "prompt") {
        prompt?.remove();
        const listening = options.resume.action === "listen";
        const action = listening ? "Listen" : "Float video";
        prompt = createNotice(listening ? "Press Enter to listen to this video" : "Press Enter to float this video", {
          action: {
            label: action,
            run: async () => {
              const notice = prompt;
              const result = await perform(element, options.resume);
              if (result.ok) notice.remove();
              else notice.report("The browser still declined this playback request.");
            }
          },
          cancel: { label: "Dismiss" },
          duration: 18000
        });
        prompt.focus();
        return success("gesture-prompt");
      }
      return perform(element, options);
    };
  }
}
