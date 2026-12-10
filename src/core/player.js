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
    let stream;
    let doc;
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
      if (doc) return doc.video;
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
          mini: false, fill: false, listen: null, stream: false, streamPreview: false,
          canMini: false, canFill: false, canStream: false, canAudio: false, disabled: false,
          muted: true, volume: 0, speed: 1, duration: null, time: 0, seekable: false, captions: false, captionShowing: false
        };
      }
      const video = element;
      const isMini = mini?.video === video;
      const isListen = listen?.video === video;
      const isStream = stream?.video === video;
      const isFill = fill?.video === video && !isStream;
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
      if (base.native || isMini || isListen || isFill || isStream) score += 500;
      const popoverFree = typeof video.showPopover === "function" && !video.hasAttribute("popover");
      return {
        ...base, score, playing, ready,
        label: (video.getAttribute("aria-label") || video.title || "").trim().slice(0, 100),
        width: video.videoWidth, height: video.videoHeight,
        mini: isMini, fill: isFill, listen: isListen ? listen.kind : null,
        stream: isStream, streamPreview: isStream && Boolean(stream.mirror), player: doc?.video === video,
        canMini: window === top && popoverFree,
        canFill: popoverFree,
        canStream: popoverFree,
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

    function watchRemoval(video, cleanup, { emptied = true } = {}) {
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
      if (emptied) video.addEventListener("emptied", cleanup, { signal });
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
      // A quiet fill is what viewers of a shared tab see: no notice and no forced controls.
      if (!options.quiet) video.controls = true;
      video.popover = "manual";
      try {
        video.showPopover();
      } catch {
        video.removeAttribute("popover");
        if (originalControls === null) video.controls = false;
        restoreLayout();
        return fail("fill-unavailable");
      }
      const notice = options.quiet ? { remove() {} } : createNotice(options.popout ? "Popped out. Press Esc to return the tab." : "Filling the window. Press Esc to exit.", {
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
        if (options.onClose) options.onClose();
        else chrome.runtime.sendMessage({ action: "fill-closed", popout: Boolean(options.popout) }).catch(() => {});
      };
      const onToggle = event => {
        if (event.newState === "closed") restoreFill();
      };
      const onKey = event => {
        if (!event.isTrusted || event.key !== "Escape") return;
        if (options.popout) chrome.runtime.sendMessage({ action: "popout-return" }).catch(() => {});
        else restoreFill();
      };
      // Stream mode outlives the player moving to its next video.
      const cleanup = watchRemoval(video, restoreFill, { emptied: !options.quiet });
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

    // Stream mode is for sharing a tab in a call. The tab shows the video filling
    // the window, which is what viewers receive, and that never changes while you
    // work elsewhere. You watch a muted mirror of the same frames in the floating
    // window, so the original never leaves the page. Switching tabs reopens the
    // mirror through the browser's automatic picture-in-picture.
    function createMirror(video) {
      if (video.mediaKeys) return null; // Protected video captures as black frames.
      let captured;
      try {
        captured = video.captureStream();
      } catch {
        return null; // Media from another site without CORS cannot be captured.
      }
      const mirror = document.createElement("video");
      mirror.muted = true;
      mirror.playsInline = true;
      mirror.disableRemotePlayback = true;
      mirror.srcObject = captured;
      Object.assign(mirror.style, { position: "fixed", left: "0", top: "0", width: "2px", height: "2px",
        opacity: "0", pointerEvents: "none" });
      document.documentElement.append(mirror);
      return { mirror, captured };
    }

    async function showMirror(state) {
      const { mirror, video } = state;
      if (!mirror) return fail("stream-no-preview");
      if (doc?.video === video) return success("pip-open");
      if (state.options.player !== false) {
        const opened = await openPlayer(video, { ...state.options, captured: state.captured, stream: true });
        if (opened) return opened;
      }
      if (nativeVideo() === mirror) return success("pip-open");
      try {
        if (mirror.paused) await mirror.play();
        for (let waited = 0; !mirror.videoWidth && waited < 1500; waited += 50) {
          await new Promise(resolve => setTimeout(resolve, 50));
        }
        await mirror.requestPictureInPicture();
        globalThis[Symbol.for("elsepane.media")]?.skipButtons(video);
        return success("pip-open");
      } catch (error) {
        return fail(error.name === "NotAllowedError" ? "activation" : "pip-rejected");
      }
    }

    async function openStream(video, options = {}) {
      let release = () => {};
      const opened = await openFill(video, { quiet: true, onClose: () => release() });
      if (!opened.ok) return opened;
      const made = createMirror(video);
      const state = { video, options, mirror: made?.mirror ?? null, captured: made?.captured ?? null };
      const session = window === top ? navigator.mediaSession : null;
      // The mirror follows the original's play state, and its own buttons drive the original.
      const onPause = () => { if (!state.mirror.paused) state.mirror.pause(); };
      const onPlay = () => { if (state.mirror.paused) state.mirror.play().catch(() => {}); };
      // Closing the floating window pauses the mirror too. That must never pause what
      // viewers see, so a pause only reaches the original while the mirror is floating.
      const mirrorPause = () => setTimeout(() => {
        if (stream !== state || video.paused) return;
        if (nativeVideo() === state.mirror) video.pause();
        else state.mirror.play().catch(() => {});
      }, 200);
      const mirrorPlay = () => { if (video.paused && nativeVideo() === state.mirror) video.play().catch(() => {}); };
      // A player that moves to its next video ends the captured tracks. Capture again
      // so the preview follows, without touching what viewers see.
      const onLoaded = () => {
        if (!state.mirror || state.captured.getVideoTracks().some(track => track.readyState === "live")) return;
        try {
          const next = video.captureStream();
          for (const track of state.captured.getTracks()) track.stop();
          state.captured = next;
          state.mirror.srcObject = next;
          if (doc?.video === video) doc.setStream(next);
          if (!video.paused) state.mirror.play().catch(() => {});
        } catch { /* The new source cannot be captured. The preview keeps its last frame. */ }
      };
      if (state.mirror) {
        owners.set(state.mirror, video);
        video.addEventListener("loadeddata", onLoaded);
        video.addEventListener("pause", onPause);
        video.addEventListener("play", onPlay);
        state.mirror.addEventListener("pause", mirrorPause);
        state.mirror.addEventListener("play", mirrorPlay);
        try {
          session?.setActionHandler("enterpictureinpicture", () => void showMirror(state));
        } catch { /* This browser has no automatic picture-in-picture. */ }
      }
      release = () => {
        if (stream !== state) return;
        stream = null;
        if (state.mirror) {
          video.removeEventListener("pause", onPause);
          video.removeEventListener("play", onPlay);
          video.removeEventListener("loadeddata", onLoaded);
          state.mirror.removeEventListener("pause", mirrorPause);
          state.mirror.removeEventListener("play", mirrorPlay);
          if (nativeVideo() === state.mirror) document.exitPictureInPicture().catch(() => {});
          if (doc?.video === video) doc.close();
          for (const track of state.captured.getTracks()) track.stop();
          state.mirror.srcObject = null;
          state.mirror.remove();
          owners.delete(state.mirror);
          try {
            session?.setActionHandler("enterpictureinpicture", null);
          } catch { /* Nothing was registered. */ }
          globalThis[Symbol.for("elsepane.media")]?.rearm?.();
        }
        if (fill?.video === video) fill.restore();
        chrome.runtime.sendMessage({ action: "stream-closed" }).catch(() => {});
      };
      state.release = release;
      stream = state;
      if (!state.mirror) return success("stream-no-preview");
      const shown = await showMirror(state);
      return success(shown.ok ? "stream-open" : "stream-ready");
    }

    async function closeStream() {
      stream?.release();
      return success("stream-closed");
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

    // The player window ---------------------------------------------------------
    // A document picture-in-picture window holds a muted mirror of the video with
    // real controls and the page's captions. Sound and playback stay with the
    // original element in the page, so the site's own player is never moved.
    const CAPTION_SELECTOR = [
      ".ytp-caption-segment", ".player-timedtext-text-container", ".vjs-text-track-cue", ".jw-text-track-cue",
      ".shaka-text-container span", ".plyr__caption", ".atvwebplayersdk-captions-text", ".dss-subtitle-renderer-line",
      "[class*='caption-text' i]", "[class*='captions-text' i]", "[class*='subtitle-text' i]"
    ].join(",");
    const PLAYER_ICONS = {
      play: ["M8 5.5v13l10-6.5z"], pause: ["M8.5 5v14M15.5 5v14"],
      back: ["M11 7L6 12l5 5", "M18 7l-5 5 5 5"], forward: ["M13 7l5 5-5 5", "M6 7l5 5-5 5"],
      volume: ["M4 9.5v5h3.5L12 18.5v-13L7.5 9.5H4z", "M15.5 9a4 4 0 0 1 0 6"],
      mute: ["M4 9.5v5h3.5L12 18.5v-13L7.5 9.5H4z", "M16 9.5l4.5 5M20.5 9.5l-4.5 5"],
      captions: ["M3.5 6h17v12h-17z", "M7 11h3M14 11h3M7 14.5h6"]
    };
    const PLAYER_CSS = `
      :root { color-scheme: dark; }
      html, body { margin: 0; height: 100%; overflow: hidden; background: #000; color: #f4f4f5;
        font: 13px/1.3 system-ui, -apple-system, "Segoe UI", sans-serif; -webkit-font-smoothing: antialiased; }
      body { cursor: default; }
      body.idle { cursor: none; }
      video { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: contain; background: #000; }
      .captions { position: absolute; left: 5%; right: 5%; bottom: 7%; text-align: center; pointer-events: none;
        transition: bottom 160ms ease-out; }
      body.show .captions { bottom: calc(96px + 2%); }
      .captions span { white-space: pre-line; background: rgba(0, 0, 0, .8); padding: .08em .4em; line-height: 1.4;
        -webkit-box-decoration-break: clone; box-decoration-break: clone;
        font-size: calc(var(--caption-scale, 1) * clamp(14px, 4.4vw, 34px)); font-weight: 500; }
      .ui { opacity: 0; transition: opacity 160ms ease-out; }
      body.show .ui { opacity: 1; }
      .top { position: absolute; top: 0; left: 0; right: 0; display: flex; align-items: center; gap: 8px; padding: 10px 12px; }
      .badge { display: inline-flex; align-items: center; gap: 6px; padding: 3px 9px; border-radius: 999px;
        background: rgba(0, 0, 0, .66); font-size: 11.5px; font-weight: 650; }
      .badge i { width: 7px; height: 7px; border-radius: 50%; background: currentColor; }
      .badge.always { opacity: 1; }
      .controls { position: absolute; left: 0; right: 0; bottom: 0; display: grid; gap: 4px; padding: 30px 10px 8px;
        background: linear-gradient(to top, rgba(0, 0, 0, .82), rgba(0, 0, 0, 0)); }
      .line { display: flex; align-items: center; gap: 2px; min-width: 0; }
      .seek { flex: 1; min-width: 0; margin: 0 4px; height: 18px; accent-color: #f4f4f5; cursor: pointer; }
      .volume { width: 74px; accent-color: #f4f4f5; cursor: pointer; }
      .time { padding: 0 4px; font-size: 11.5px; font-variant-numeric: tabular-nums; opacity: .86; white-space: nowrap; }
      .spacer { flex: 1; }
      button { appearance: none; display: inline-grid; place-items: center; min-width: 32px; height: 32px; padding: 0;
        border: 0; border-radius: 7px; color: inherit; background: transparent; font: inherit; font-weight: 650;
        cursor: pointer; transition: background-color 120ms ease-out, color 120ms ease-out; }
      button.text { padding: 0 8px; font-size: 12px; font-variant-numeric: tabular-nums; }
      button:hover { background: rgba(255, 255, 255, .16); }
      button:active { background: rgba(255, 255, 255, .26); }
      button[aria-pressed="true"] { color: #000; background: #f4f4f5; }
      button:disabled { opacity: .4; cursor: default; background: transparent; }
      :focus-visible { outline: 2px solid #f4f4f5; outline-offset: 1px; }
      svg { width: 18px; height: 18px; fill: none; stroke: currentColor; stroke-width: 1.8;
        stroke-linecap: round; stroke-linejoin: round; }
      .note { position: absolute; top: 10px; right: 12px; max-width: 70%; padding: 6px 10px; border-radius: 8px;
        background: rgba(0, 0, 0, .8); font-size: 12px; opacity: 0; transition: opacity 160ms ease-out; pointer-events: none; }
      .note.on { opacity: 1; }
      @media (max-width: 420px) { .wide { display: none; } }
      @media (max-width: 300px) { .roomy { display: none; } }
      @media (prefers-reduced-motion: reduce) { * { transition: none !important; } }
    `;

    const canPlayer = () => window === top && typeof globalThis.documentPictureInPicture?.requestWindow === "function";
    const siteKey = () => location.hostname || "local";
    const clock = seconds => {
      const total = Math.max(0, Math.floor(seconds || 0));
      const hours = Math.floor(total / 3600);
      const rest = `${String(Math.floor((total % 3600) / 60)).padStart(hours ? 2 : 1, "0")}:${String(total % 60).padStart(2, "0")}`;
      return hours ? `${hours}:${rest}` : rest;
    };

    // The page's player area: the largest ancestor that still hugs the video.
    function playerBox(video) {
      const area = rect => rect.width * rect.height;
      const own = video.getBoundingClientRect();
      let box = video.parentElement;
      for (let node = box, depth = 0; node && depth < 6; node = node.parentElement, depth++) {
        if (area(node.getBoundingClientRect()) > area(own) * 1.6 + 1) break;
        box = node;
      }
      return box;
    }

    // Captions come from the video's text tracks, or from the site's own caption
    // overlay when the site draws captions itself.
    function captionText(video, box) {
      for (const track of video.textTracks) {
        if (!["captions", "subtitles"].includes(track.kind) || track.mode === "disabled") continue;
        const cues = Array.from(track.activeCues ?? []);
        if (cues.length) return cues.map(cue => String(cue.text ?? "").replace(/<[^>]*>/g, "")).join("\n").trim();
        if (track.mode === "showing") return "";
      }
      if (!box?.isConnected) return "";
      const found = Array.from(box.querySelectorAll(CAPTION_SELECTOR)).filter(element =>
        !element.querySelector(CAPTION_SELECTOR) && (element.checkVisibility?.() ?? true));
      return [...new Set(found.map(element => element.innerText.trim()).filter(text => text && text.length < 400))].join("\n");
    }

    function closeFloatingNow() {
      if (doc) doc.close();
      return nativeVideo() ? document.exitPictureInPicture().catch(() => {}) : Promise.resolve();
    }

    // Returns null when this video can't be mirrored, so the caller uses native picture-in-picture.
    async function openPlayer(video, options = {}) {
      if (!canPlayer() || video.mediaKeys || !video.videoWidth) return null;
      let captured = options.captured ?? null;
      const owned = !captured;
      if (!captured) {
        try {
          captured = video.captureStream();
        } catch {
          return null;
        }
      }
      const stopOwned = () => { if (owned) for (const track of captured.getTracks()) track.stop(); };
      const stored = await chrome.storage.local.get(["playerSizes", "playerCaptions"]).catch(() => ({}));
      const saved = stored.playerSizes?.[siteKey()];
      const prefs = { captions: stored.playerCaptions?.on ?? true, scale: stored.playerCaptions?.scale ?? 1 };
      const ratio = video.videoWidth / video.videoHeight || 16 / 9;
      const width = Math.round(Math.max(240, Math.min(1600, saved?.width ?? 480)));
      const height = Math.round(Math.max(135, Math.min(1200, saved?.height ?? width / ratio)));
      if (doc) doc.close();
      if (nativeVideo()) await document.exitPictureInPicture().catch(() => {});
      let pip;
      try {
        pip = await globalThis.documentPictureInPicture.requestWindow({ width, height });
      } catch (error) {
        stopOwned();
        if (error.name === "NotAllowedError") return fail("activation");
        return null;
      }

      const d = pip.document;
      d.title = document.title || "elsepane PiP";
      const sheet = new pip.CSSStyleSheet();
      sheet.replaceSync(PLAYER_CSS);
      d.adoptedStyleSheets = [sheet];
      const make = (tag, props = {}, ...children) => {
        const element = d.createElement(tag);
        for (const [name, value] of Object.entries(props)) {
          if (name === "class") element.className = value;
          else if (name === "text") element.textContent = value;
          else element.setAttribute(name, value);
        }
        element.append(...children);
        return element;
      };
      const glyph = name => {
        const svg = d.createElementNS("http://www.w3.org/2000/svg", "svg");
        svg.setAttribute("viewBox", "0 0 24 24");
        svg.setAttribute("aria-hidden", "true");
        for (const path of PLAYER_ICONS[name]) {
          const shape = d.createElementNS("http://www.w3.org/2000/svg", "path");
          shape.setAttribute("d", path);
          svg.append(shape);
        }
        return svg;
      };
      const button = (label, content, extra = "") => {
        const element = make("button", { type: "button", "aria-label": label, title: label, class: extra });
        element.append(content);
        return element;
      };

      const view = make("video", { muted: "", autoplay: "", playsinline: "" });
      view.muted = true;
      view.srcObject = captured;
      view.play().catch(() => {});
      const captionLine = make("span");
      const captions = make("div", { class: "captions", "aria-live": "off" }, captionLine);
      const note = make("div", { class: "note", role: "status" });
      const badge = make("span", { class: "badge", title: "Viewers of the shared tab see the full video" }, make("i"), "Live to viewers");
      const top = make("div", { class: "top ui" });
      if (options.stream) top.append(badge);

      const step = options.seekStep ?? 10;
      const play = button("Play", glyph("play"));
      const back = button(`Back ${step} seconds`, glyph("back"), "roomy");
      const forward = button(`Forward ${step} seconds`, glyph("forward"), "roomy");
      const seek = make("input", { type: "range", class: "seek", min: "0", max: "1", step: "0.1", value: "0", "aria-label": "Position" });
      const time = make("span", { class: "time" });
      const mute = button("Mute", glyph("volume"));
      const volume = make("input", { type: "range", class: "volume wide", min: "0", max: "1", step: "0.05", "aria-label": "Volume" });
      const speed = button("Speed", "1×", "text");
      const boost = button("Volume boost", "Boost", "text wide");
      const cc = button("Captions", glyph("captions"));
      const size = button("Caption size", "Aa", "text roomy");
      const controls = make("div", { class: "controls ui" },
        make("div", { class: "line" }, seek),
        make("div", { class: "line" }, play, back, forward, time, make("span", { class: "spacer" }), cc, size, speed, boost, mute, volume));
      d.body.append(view, captions, top, controls, note);

      let noteTimer;
      const say = text => {
        pip.clearTimeout(noteTimer);
        note.textContent = text;
        note.classList.add("on");
        noteTimer = pip.setTimeout(() => note.classList.remove("on"), 2600);
      };
      const run = async (command, value) => {
        const result = await control(video, command, value);
        if (!result.ok) say({ activation: "Click once in the video’s tab, then try again.", "boost-blocked": "This site’s audio can’t be boosted.",
          "boost-unavailable": "This video can’t be boosted.", "boost-silent": "No sound is reaching the booster.",
          "not-seekable": "This video can’t be seeked.", "no-captions": "This video has no caption track." }[result.code] ?? "That didn’t work on this player.");
        update();
        return result;
      };
      const savePrefs = () => chrome.storage.local.set({ playerCaptions: { on: prefs.captions, scale: prefs.scale } }).catch(() => {});

      play.addEventListener("click", () => void run("play"));
      back.addEventListener("click", () => void run("seek", { offset: -step }));
      forward.addEventListener("click", () => void run("seek", { offset: step }));
      seek.addEventListener("input", () => { time.textContent = `${clock(Number(seek.value))} / ${clock(video.duration)}`; });
      seek.addEventListener("change", () => void run("seek", { absolute: Number(seek.value) }));
      mute.addEventListener("click", () => void run("mute"));
      volume.addEventListener("input", () => void run("volume", Number(volume.value)));
      const SPEEDS = [0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3];
      speed.addEventListener("click", event => {
        const current = mediaFor(video).playbackRate;
        const index = SPEEDS.findIndex(value => value > current + 0.001);
        const next = event.shiftKey ? [...SPEEDS].reverse().find(value => value < current - 0.001) ?? SPEEDS.at(-1) : SPEEDS[index] ?? SPEEDS[0];
        void run("speed", next);
      });
      const BOOSTS = [1, 2, 4, 6, 10].filter(level => level <= (options.boostMax ?? 10));
      boost.addEventListener("click", () => {
        const current = boosters.get(video)?.level ?? 1;
        const next = BOOSTS.find(level => level > current + 0.01) ?? 1;
        void run("boost", { gain: next, limiter: options.boostLimiter !== false, clarity: Boolean(options.boostClarity) });
      });
      cc.addEventListener("click", () => {
        prefs.captions = !prefs.captions;
        const tracks = Array.from(video.textTracks).filter(track => ["captions", "subtitles"].includes(track.kind));
        if (prefs.captions && tracks.length && !tracks.some(track => track.mode !== "disabled")) void run("captions");
        void savePrefs();
        update();
      });
      size.addEventListener("click", () => {
        const scales = [0.8, 1, 1.25, 1.5];
        prefs.scale = scales[(scales.indexOf(prefs.scale) + 1) % scales.length];
        void savePrefs();
        update();
      });

      // Controls show on movement and while paused, and fade after a short rest.
      let idleTimer;
      const wake = () => {
        d.body.classList.add("show");
        d.body.classList.remove("idle");
        pip.clearTimeout(idleTimer);
        idleTimer = pip.setTimeout(() => {
          if (mediaFor(video).paused || controls.matches(":hover") || controls.contains(d.activeElement)) return;
          d.body.classList.remove("show");
          d.body.classList.add("idle");
        }, 2200);
      };
      d.addEventListener("pointermove", wake);
      d.addEventListener("pointerdown", wake);
      d.addEventListener("focusin", wake);
      view.addEventListener("dblclick", () => void run("play"));
      d.addEventListener("keydown", event => {
        if (event.ctrlKey || event.metaKey || event.altKey || event.target.matches?.("input")) return;
        const keys = {
          " ": () => run("play"), k: () => run("play"), m: () => run("mute"), c: () => cc.click(),
          ArrowLeft: () => run("seek", { offset: -step }), ArrowRight: () => run("seek", { offset: step }),
          ArrowUp: () => run("volume", Math.min(1, mediaFor(video).volume + 0.1)),
          ArrowDown: () => run("volume", Math.max(0, mediaFor(video).volume - 0.1)),
          "[": () => run("speed", [...SPEEDS].reverse().find(value => value < mediaFor(video).playbackRate - 0.001) ?? SPEEDS[0]),
          "]": () => run("speed", SPEEDS.find(value => value > mediaFor(video).playbackRate + 0.001) ?? SPEEDS.at(-1))
        };
        const handler = keys[event.key] ?? keys[event.key.toLowerCase()];
        if (!handler) return;
        event.preventDefault();
        wake();
        void handler();
      });

      let box = playerBox(video);
      let ticks = 0;
      let lastCaption = null;
      function update() {
        const media = mediaFor(video);
        const playing = !media.paused && !media.ended;
        play.replaceChildren(glyph(playing ? "pause" : "play"));
        play.setAttribute("aria-label", playing ? (options.stream ? "Pause for everyone" : "Pause") : (options.stream ? "Play for everyone" : "Play"));
        play.title = play.getAttribute("aria-label");
        const seekable = Number.isFinite(media.duration) && media.seekable.length > 0;
        seek.disabled = back.disabled = forward.disabled = !seekable;
        if (seekable) {
          seek.max = String(media.duration);
          if (d.activeElement !== seek) seek.value = String(media.currentTime);
          time.textContent = `${clock(media.currentTime)} / ${clock(media.duration)}`;
        } else {
          time.textContent = "Live";
        }
        const muted = media.muted || media.volume === 0;
        mute.replaceChildren(glyph(muted ? "mute" : "volume"));
        mute.setAttribute("aria-label", muted ? "Unmute" : "Mute");
        if (d.activeElement !== volume) volume.value = String(muted ? 0 : media.volume);
        speed.textContent = `${Math.round(media.playbackRate * 100) / 100}×`;
        const level = boosters.get(video)?.level ?? 1;
        boost.textContent = level > 1 ? `${Math.round(level * 100)}%` : "Boost";
        boost.setAttribute("aria-pressed", String(level > 1));
        boost.disabled = Boolean(video.mediaKeys || video.srcObject);
        cc.setAttribute("aria-pressed", String(prefs.captions));
        size.hidden = !prefs.captions;
        d.documentElement.style.setProperty("--caption-scale", String(prefs.scale));
        if (!playing) wake();
      }
      const tick = () => {
        if (!video.isConnected) return state.close();
        if (++ticks % 20 === 0) box = playerBox(video);
        const text = prefs.captions ? captionText(video, box) : "";
        if (text !== lastCaption) {
          lastCaption = text;
          captionLine.textContent = text;
          captions.hidden = !text;
        }
        if (ticks % 2 === 0) update();
      };
      const timer = pip.setInterval(tick, 200);

      // A player that moves to its next video ends the captured tracks: capture again.
      const setStream = next => {
        captured = next;
        view.srcObject = next;
        view.play().catch(() => {});
      };
      const onLoaded = () => {
        if (!owned || captured.getVideoTracks().some(track => track.readyState === "live")) return;
        try {
          const next = video.captureStream();
          for (const track of captured.getTracks()) track.stop();
          setStream(next);
        } catch { /* The new source can't be captured. The window keeps its last frame. */ }
      };
      video.addEventListener("loadeddata", onLoaded);

      let sizeTimer;
      pip.addEventListener("resize", () => {
        pip.clearTimeout(sizeTimer);
        sizeTimer = pip.setTimeout(async () => {
          const all = (await chrome.storage.local.get("playerSizes").catch(() => ({}))).playerSizes ?? {};
          all[siteKey()] = { width: pip.innerWidth, height: pip.innerHeight };
          const keys = Object.keys(all);
          for (const key of keys.slice(0, Math.max(0, keys.length - 100))) delete all[key];
          await chrome.storage.local.set({ playerSizes: all }).catch(() => {});
        }, 400);
      });

      const state = {
        video, window: pip, setStream,
        close: () => {
          if (doc !== state) return;
          doc = null;
          pip.clearInterval(timer);
          pip.clearTimeout(idleTimer);
          pip.clearTimeout(noteTimer);
          video.removeEventListener("loadeddata", onLoaded);
          window.removeEventListener("pagehide", state.close);
          view.srcObject = null;
          stopOwned();
          if (!pip.closed) pip.close();
        }
      };
      // The tick closes the window when the video leaves the page.
      window.addEventListener("pagehide", state.close);
      pip.addEventListener("pagehide", () => state.close(), { once: true });
      doc = state;
      update();
      tick();
      wake();
      return success("pip-open");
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
      if (stream && stream.video !== except) await closeStream();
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
              await closeFloatingNow();
              return success("pip-closed");
            }
            if (stream?.video === element) return await showMirror(stream);
            if (isVideo) {
              if (mini?.video === element) await closeMini();
              if (fill?.video === element) await closeFill();
              if (listen?.video === element) await closeListen();
              if (options.player !== false) {
                const opened = await openPlayer(element, options);
                if (opened) return opened;
              }
            }
            return await openNative(element, options.compatibility, options.skipButtons !== false);
          case "mini":
            if (!isVideo) return fail("kind-unsupported");
            if (mini?.video === element) return await closeMini();
            if (stream?.video === element) await closeStream();
            await leaveAll(element);
            await closeFloatingNow();
            return await openMini(element);
          case "fill":
            if (!isVideo) return fail("kind-unsupported");
            if (fill?.video === element) return await closeFill();
            await leaveAll(element);
            await closeFloatingNow();
            return await openFill(element, options);
          case "stream":
            if (!isVideo) return fail("kind-unsupported");
            if (stream?.video === element) return await closeStream();
            await leaveAll(element);
            if (fill?.video === element) await closeFill();
            await closeFloatingNow();
            return await openStream(element, options);
          case "listen":
            if (!isVideo) return fail("kind-unsupported");
            if (listen?.video === element) return await closeListen();
            if (listen) await closeListen();
            if (stream?.video === element) await closeStream();
            if (mini?.video === element) await closeMini();
            if (fill?.video === element) await closeFill();
            if (floating() === element) await closeFloatingNow();
            return await startListen(element, options.listenFallback);
          case "close":
            if (floating() === element) {
              await closeFloatingNow();
              return success("pip-closed");
            }
            if (stream?.video === element) return await closeStream();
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
        // Mirrors and proxies stand in for another element, so they are never listed themselves.
        const elements = findVideos().filter(element => !owners.has(element));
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
