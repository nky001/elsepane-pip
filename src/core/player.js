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
    const silences = new WeakMap();
    const loops = new WeakMap();
    const sleeps = new WeakMap();
    let targets = new Map();
    let nextId = 0;
    let listen;
    let mini;
    let fill;
    let stream;
    let doc;
    let prompt;
    let working = 0;
    const fail = (code, detail = "") => ({ ok: false, code, detail });
    const success = code => ({ ok: true, code });
    // Browser media calls can stall on some players. Every wait has a limit, so
    // one stuck call never leaves the video or the panel unusable.
    const timed = (promise, ms) => {
      let timer;
      const limit = new Promise((_, reject) => {
        timer = setTimeout(() => reject(Object.assign(new Error("timeout"), { name: "TimeoutError" })), ms);
      });
      return Promise.race([promise, limit]).finally(() => clearTimeout(timer));
    };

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
          mini: false, fill: false, listen: null, stream: false, streamPreview: false, fullscreen: false,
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
        fullscreen: fullscreen === video,
        canMini: window === top && popoverFree,
        canFill: popoverFree,
        canStream: popoverFree,
        boost: boosters.get(video)?.level ?? 1,
        boostLimiter: boosters.get(video)?.limiterOn ?? true,
        boostClarity: boosters.get(video)?.clarity ?? false,
        boostPeak: boosters.has(video) ? outputPeak(boosters.get(video)) : 0,
        canBoost: !video.mediaKeys && !video.srcObject,
        night: boosters.get(video)?.nightOn ?? false,
        skipSilence: silences.has(video), silenceSaved: silences.get(video)?.saved ?? 0,
        loopA: loops.get(video)?.a ?? null, loopB: loops.get(video)?.b ?? null,
        sleep: sleeps.has(video) ? sleepLeft(video) : null,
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

    // A small control in the corner of a filled video. It appears when the mouse
    // moves and fades with the cursor, so it never sits over what you are watching.
    function exitControl(label, run) {
      const host = document.createElement("div");
      const root = host.attachShadow({ mode: "closed" });
      const style = new CSSStyleSheet();
      style.replaceSync([
        ":host{all:initial!important;position:fixed!important;inset:auto!important;top:14px!important;right:14px!important;",
        "z-index:2147483647!important;margin:0!important;padding:0!important;border:0!important;background:transparent!important}",
        "button{display:flex;align-items:center;gap:10px;padding:8px 8px 8px 13px;border:1px solid #2e2e33;border-radius:10px;",
        "font:600 13px/1 system-ui,'Segoe UI',sans-serif;color:#f4f4f5;background:rgba(15,15,17,.88);cursor:pointer;",
        "opacity:0;transition:opacity 160ms ease-out,background-color 120ms ease-out}",
        ":host(.on) button,button:focus-visible{opacity:1}",
        "button:hover{background:#0f0f11}",
        "button:focus-visible{outline:2px solid #fff;outline-offset:2px}",
        "kbd{font:600 11px/1 system-ui,sans-serif;padding:4px 6px;border-radius:6px;background:#2e2e33;color:#d4d4d8}",
        "@media(prefers-reduced-motion:reduce){button{transition:none}}"
      ].join(""));
      root.adoptedStyleSheets = [style];
      const button = document.createElement("button");
      button.type = "button";
      const text = document.createElement("span");
      text.textContent = label;
      const key = document.createElement("kbd");
      key.textContent = "Esc";
      button.append(text, key);
      button.addEventListener("click", event => {
        if (!event.isTrusted) return;
        event.stopPropagation();
        run();
      });
      root.append(button);
      document.documentElement.append(host);
      host.popover = "manual";
      try { host.showPopover(); } catch { host.removeAttribute("popover"); }
      return {
        show: on => host.classList.toggle("on", on),
        hovered: () => host.matches(":hover"),
        remove: () => host.remove()
      };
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
      const originalCursor = [video.style.getPropertyValue("cursor"), video.style.getPropertyPriority("cursor")];
      // A quiet fill is what viewers of a shared tab see: no notice, no player
      // controls, and no cursor over the picture.
      if (options.quiet) video.controls = false;
      else video.controls = true;
      const setCursor = shown => video.style.setProperty("cursor", shown ? "auto" : "none", "important");
      setCursor(!options.quiet);
      video.popover = "manual";
      try {
        video.showPopover();
      } catch {
        video.removeAttribute("popover");
        if (originalControls === null) video.controls = false;
        restoreLayout();
        return fail("fill-unavailable");
      }
      const leave = () => (options.popout ? chrome.runtime.sendMessage({ action: "popout-return" }).catch(() => {}) : closeFill());
      const exit = options.quiet ? null : exitControl(options.popout ? "Return to browser" : "Exit fill", leave);
      let idle;
      const rest = () => {
        if (exit?.hovered()) return;
        exit?.show(false);
        setCursor(false);
      };
      const activity = () => {
        if (options.quiet) return;
        exit.show(true);
        setCursor(true);
        clearTimeout(idle);
        idle = setTimeout(rest, 1600);
      };
      const away = event => { if (!event.relatedTarget) rest(); };
      // A popped-out tab reports where playback is, so closing its window can reopen it at the same moment.
      let reported = 0;
      const report = () => {
        if (!options.popout || Date.now() - reported < 4000) return;
        reported = Date.now();
        chrome.runtime.sendMessage({ action: "popout-time", time: video.currentTime }).catch(() => {});
      };
      const restoreFill = () => {
        if (fill?.video !== video) return;
        fill = null;
        cleanup();
        clearTimeout(idle);
        exit?.remove();
        window.removeEventListener("pointermove", activity, true);
        document.removeEventListener("pointerout", away, true);
        video.removeEventListener("timeupdate", report);
        if (video.getAttribute("popover") === "manual") {
          if (video.matches(":popover-open")) video.hidePopover();
          video.removeAttribute("popover");
        }
        if (originalControls === null && video.getAttribute("controls") === "") video.controls = false;
        if (originalControls !== null && !video.hasAttribute("controls")) video.setAttribute("controls", originalControls);
        if (originalCursor[0]) video.style.setProperty("cursor", originalCursor[0], originalCursor[1]);
        else video.style.removeProperty("cursor");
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
      window.addEventListener("pointermove", activity, true);
      document.addEventListener("pointerout", away, true);
      video.addEventListener("timeupdate", report);
      activity();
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

    // Real fullscreen for the video element alone: the whole screen, no page
    // around it, and the browser's own Esc to leave. This works for players that
    // offer no fullscreen of their own, such as a presentation in a video call.
    async function openFullscreen(video) {
      const root = video.getRootNode();
      if ((root.fullscreenElement ?? document.fullscreenElement) === video) {
        await timed(document.exitFullscreen(), 3000);
        return success("fullscreen-closed");
      }
      if (!document.fullscreenEnabled) return fail("fullscreen-unavailable");
      if (document.fullscreenElement) await timed(document.exitFullscreen(), 3000).catch(() => {});
      await timed(video.requestFullscreen({ navigationUI: "hide" }), 4000);
      // The pointer hides while it rests, as in any full-screen player.
      let idle;
      const show = () => {
        video.style.removeProperty("cursor");
        clearTimeout(idle);
        idle = setTimeout(() => video.style.setProperty("cursor", "none", "important"), 1600);
      };
      const done = () => {
        if (document.fullscreenElement === video) return;
        clearTimeout(idle);
        video.style.removeProperty("cursor");
        video.removeEventListener("pointermove", show);
        document.removeEventListener("fullscreenchange", done);
      };
      video.addEventListener("pointermove", show);
      document.addEventListener("fullscreenchange", done);
      show();
      return success("fullscreen-open");
    }

    // Stream mode is for sharing a tab in a call. The tab shows the video filling
    // the window, which is what viewers receive, and that never changes while you
    // work elsewhere. You watch a muted mirror of the same frames in the floating
    // window, so the original never leaves the page. Switching tabs reopens the
    // mirror through the browser's automatic picture-in-picture.
    function createMirror(video) {
      if (video.mediaKeys) return null; // Protected video captures as black frames.
      // A video call or screen share already is a stream: show it directly. Copying
      // it again costs a second render path and freezes when the site swaps streams.
      const shared = video.srcObject instanceof MediaStream;
      let captured;
      try {
        captured = shared ? video.srcObject : video.captureStream();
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
      return { mirror, captured, shared };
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
        if (mirror.paused) await timed(mirror.play(), 3000);
        for (let waited = 0; !mirror.videoWidth && waited < 1500; waited += 50) {
          await new Promise(resolve => setTimeout(resolve, 50));
        }
        await timed(mirror.requestPictureInPicture(), 5000);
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
      const state = { video, options, mirror: made?.mirror ?? null, captured: made?.captured ?? null, shared: Boolean(made?.shared) };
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
        if (!state.mirror) return;
        if (state.shared) {
          if (video.srcObject instanceof MediaStream && video.srcObject !== state.captured) {
            state.captured = video.srcObject;
            state.mirror.srcObject = state.captured;
            if (doc?.video === video) doc.setStream(state.captured);
          }
          return;
        }
        if (state.captured.getVideoTracks().some(track => track.readyState === "live")) return;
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
        video.addEventListener("loadstart", onLoaded);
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
          video.removeEventListener("loadstart", onLoaded);
          state.mirror.removeEventListener("pause", mirrorPause);
          state.mirror.removeEventListener("play", mirrorPlay);
          if (nativeVideo() === state.mirror) document.exitPictureInPicture().catch(() => {});
          if (doc?.video === video) doc.close();
          if (!state.shared) for (const track of state.captured.getTracks()) track.stop();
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
        await timed(video.requestPictureInPicture(), 5000);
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
      captions: ["M3.5 6h17v12h-17z", "M7 11h3M14 11h3M7 14.5h6"],
      expand: ["M4 9V4h5", "M20 9V4h-5", "M4 15v5h5", "M20 15v5h-5"],
      more: ["M4.7 12a1.3 1.3 0 1 0 2.6 0a1.3 1.3 0 1 0-2.6 0", "M10.7 12a1.3 1.3 0 1 0 2.6 0a1.3 1.3 0 1 0-2.6 0", "M16.7 12a1.3 1.3 0 1 0 2.6 0a1.3 1.3 0 1 0-2.6 0"],
      hide: ["M4 4l16 16", "M9.9 5.6A9.6 9.6 0 0 1 12 5.4c5 0 8.5 4.6 8.5 6.6 0 .9-.7 2.3-2 3.6", "M6.3 7.6C4.6 8.9 3.5 10.6 3.5 12c0 2 3.5 6.6 8.5 6.6 1.6 0 3-.4 4.2-1.1", "M10 10.2a2.6 2.6 0 0 0 3.7 3.6"]
    };
    const PLAYER_CSS = `
      :root { color-scheme: dark; }
      html, body { margin: 0; height: 100%; overflow: hidden; background: #000; color: #f4f4f5;
        font: 13px/1.3 system-ui, -apple-system, "Segoe UI", sans-serif; -webkit-font-smoothing: antialiased; }
      body { cursor: default; }
      body.idle, body.idle * { cursor: none !important; }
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
      .volume { flex: 0 1 74px; width: 74px; min-width: 44px; accent-color: #f4f4f5; cursor: pointer; }
      .line > button, .time { flex: none; }
      .line > [hidden], .line > .volume[hidden] { display: none !important; }
      .item .key { margin-inline-start: 8px; font-weight: 500; opacity: .5; font-size: 11.5px; }
      @media (max-width: 640px) { .volume { display: none; } }
      @media (max-width: 470px) { .time { display: none; } }
      .time { padding: 0 4px; font-size: 11.5px; font-variant-numeric: tabular-nums; opacity: .86; white-space: nowrap; }
      .spacer { flex: 1; }
      button { appearance: none; display: inline-grid; place-items: center; min-width: 32px; height: 32px; padding: 0;
        border: 0; border-radius: 7px; color: inherit; background: transparent; font: inherit; font-weight: 650;
        cursor: pointer; transition: background-color 120ms ease-out, color 120ms ease-out; }
      button.text { padding: 0 8px; font-size: 12px; font-variant-numeric: tabular-nums; }
      button:hover { background: rgba(255, 255, 255, .16); }
      button:active { background: rgba(255, 255, 255, .26); }
      button[aria-expanded="true"] { background: rgba(255, 255, 255, .2); }
      button[aria-pressed="true"] { color: #000; background: #f4f4f5; }
      button:disabled { opacity: .4; cursor: default; background: transparent; }
      :focus-visible { outline: 2px solid #f4f4f5; outline-offset: 1px; }
      svg { width: 18px; height: 18px; fill: none; stroke: currentColor; stroke-width: 1.8;
        stroke-linecap: round; stroke-linejoin: round; }
      .menu { position: absolute; right: 10px; bottom: 88px; display: grid; gap: 2px; min-width: 214px;
        max-height: calc(100vh - 104px); overflow-y: auto; padding: 6px; border: 1px solid #2e2e33; border-radius: 11px;
        background: rgba(15, 15, 17, .95); font-size: 12.5px; }
      .menu[hidden] { display: none; }
      .item { display: flex; align-items: center; justify-content: space-between; gap: 14px; width: 100%; height: 32px;
        padding: 0 10px; font-weight: 600; text-align: start; }
      .item .state { font-weight: 500; opacity: .62; font-variant-numeric: tabular-nums; }
      .item[aria-checked="true"] { background: rgba(255, 255, 255, .12); }
      .item[aria-checked="true"] .state { opacity: 1; }
      .group { display: flex; align-items: center; gap: 2px; height: 32px; padding-inline-start: 10px; font-weight: 600; }
      .group span { flex: 1; }
      .group button { min-width: 30px; height: 28px; padding: 0 7px; font-size: 12px; }
      .rule { height: 1px; margin: 3px 4px; background: #2e2e33; }
      .picker { min-width: 236px; }
      .stepper { display: flex; align-items: center; gap: 2px; height: 34px; padding-inline-start: 10px; font-weight: 600; }
      .stepper .label { flex: 1; }
      .stepper output { min-width: 52px; text-align: center; font-variant-numeric: tabular-nums; }
      .stepper button { min-width: 30px; height: 28px; font-size: 15px; }
      .presets { display: grid; grid-template-columns: repeat(5, 1fr); gap: 2px; }
      .presets button { min-width: 0; height: 30px; font-size: 12px; font-variant-numeric: tabular-nums; }
      .fine { width: calc(100% - 20px); margin: 6px 10px 4px; accent-color: #f4f4f5; cursor: pointer; }
      .note { position: absolute; top: 10px; right: 12px; max-width: 70%; padding: 6px 10px; border-radius: 8px;
        background: rgba(0, 0, 0, .8); font-size: 12px; opacity: 0; transition: opacity 160ms ease-out; pointer-events: none; }
      .note.on { opacity: 1; }
      @media (max-width: 420px) { .wide, .compact { display: none; } }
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

    // While the player window shows a video, the page covers the original with a
    // plain panel, as the browser does for its own picture-in-picture. Only one
    // copy is ever visible, and the site's own player is left untouched.
    function coverVideo(video, onReturn) {
      const host = document.createElement("div");
      const root = host.attachShadow({ mode: "closed" });
      const style = new CSSStyleSheet();
      style.replaceSync([
        // Position comes through custom properties: inline styles can't override these :host rules.
        ":host{all:initial!important;position:fixed!important;z-index:2147483645!important;display:none!important;",
        "left:var(--x)!important;top:var(--y)!important;width:var(--w)!important;height:var(--h)!important;",
        "box-sizing:border-box!important;margin:0!important;padding:0!important;border:0!important}",
        ":host(.on){display:block!important}",
        ".panel{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;",
        "background:#0f0f11;color:#d4d4d8;font:500 13px/1.4 system-ui,'Segoe UI',sans-serif;text-align:center;padding:12px;box-sizing:border-box}",
        "button{font:600 12.5px/1 system-ui,'Segoe UI',sans-serif;border:0;border-radius:8px;padding:8px 12px;cursor:pointer;",
        "color:#0f0f11;background:#f4f4f5}",
        "button:hover{background:#fff}",
        "button:focus-visible{outline:2px solid #fff;outline-offset:2px}",
        ".small span{display:none}"
      ].join(""));
      root.adoptedStyleSheets = [style];
      const panel = document.createElement("div");
      panel.className = "panel";
      const text = document.createElement("span");
      text.textContent = "Playing in the floating window";
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = "Bring it back";
      button.addEventListener("click", event => {
        if (!event.isTrusted) return;
        event.stopPropagation();
        onReturn();
      });
      panel.append(text, button);
      root.append(panel);
      document.documentElement.append(host);
      let frame = 0;
      const place = () => {
        frame = 0;
        const rect = video.getBoundingClientRect();
        const shown = video.isConnected && rect.width >= 40 && rect.height >= 30 &&
          rect.bottom > 0 && rect.right > 0 && rect.top < innerHeight && rect.left < innerWidth;
        host.classList.toggle("on", shown);
        if (!shown) return;
        for (const [name, value] of [["--x", rect.left], ["--y", rect.top], ["--w", rect.width], ["--h", rect.height]]) {
          host.style.setProperty(name, `${Math.round(value)}px`);
        }
        panel.classList.toggle("small", rect.width < 220 || rect.height < 110);
      };
      const schedule = () => { frame ||= requestAnimationFrame(place); };
      window.addEventListener("scroll", schedule, { capture: true, passive: true });
      window.addEventListener("resize", schedule, { passive: true });
      place();
      return {
        place,
        remove: () => {
          cancelAnimationFrame(frame);
          window.removeEventListener("scroll", schedule, { capture: true });
          window.removeEventListener("resize", schedule);
          host.remove();
        }
      };
    }

    function closeFloatingNow() {
      if (doc) doc.close();
      return nativeVideo() ? document.exitPictureInPicture().catch(() => {}) : Promise.resolve();
    }

    // Returns null when this video can't be mirrored, so the caller uses native picture-in-picture.
    async function openPlayer(video, options = {}) {
      if (!canPlayer() || video.mediaKeys || !video.videoWidth) return null;
      // A call or screen share is already a stream, so the window shows it directly.
      const shared = !options.captured && video.srcObject instanceof MediaStream;
      let captured = options.captured ?? (shared ? video.srcObject : null);
      const owned = !options.captured && !shared;
      if (!captured) {
        try {
          captured = video.captureStream();
        } catch {
          return null;
        }
      }
      const stopOwned = () => { if (owned) for (const track of captured.getTracks()) track.stop(); };
      const stored = await timed(chrome.storage.local.get(["playerSizes", "playerCaptions"]), 1500).catch(() => ({}));
      const saved = stored.playerSizes?.[siteKey()];
      const prefs = { captions: stored.playerCaptions?.on ?? true, scale: stored.playerCaptions?.scale ?? 1 };
      const ratio = video.videoWidth / video.videoHeight || 16 / 9;
      const width = Math.round(Math.max(240, Math.min(1600, saved?.width ?? 480)));
      const height = Math.round(Math.max(135, Math.min(1200, saved?.height ?? width / ratio)));
      if (doc) doc.close();
      if (nativeVideo()) await document.exitPictureInPicture().catch(() => {});
      let pip;
      try {
        pip = await timed(globalThis.documentPictureInPicture.requestWindow({ width, height }), 5000);
      } catch (error) {
        stopOwned();
        if (error.name === "NotAllowedError") return fail("activation");
        return null;
      }
      const controlsMode = () => options.playerControls === "hidden" ? "hidden" : "auto";
      let hiddenControls = controlsMode() === "hidden";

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
      const size = button("Caption size", "Aa", "text compact");
      const hide = button("Hide controls (H)", glyph("hide"), "compact");
      const full = button("Full screen (F)", glyph("expand"));
      const more = button("More tools", glyph("more"));
      more.setAttribute("aria-haspopup", "menu");
      more.setAttribute("aria-expanded", "false");
      const controls = make("div", { class: "controls ui" },
        make("div", { class: "line" }, seek),
        make("div", { class: "line" }, play, back, forward, time, make("span", { class: "spacer" }), cc, size, speed, boost, mute, volume, more, hide, full));
      d.body.append(view, captions, top, controls, note);
      // Buttons left out in Settings stay reachable from their keys.
      const shown = new Set(Array.isArray(options.playerButtons) ? options.playerButtons : ["captions", "speed", "boost", "volume", "tools", "hide", "fullscreen"]);
      for (const [id, elements] of [["captions", [cc, size]], ["speed", [speed]], ["boost", [boost]], ["volume", [mute, volume]],
        ["tools", [more]], ["hide", [hide]], ["fullscreen", [full]]]) {
        if (!shown.has(id)) for (const element of elements) element.hidden = true;
      }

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

      // Tools live behind one menu so the control bar stays short.
      const item = (label, onClick, key) => {
        const element = make("button", { type: "button", class: "item", role: "menuitemcheckbox", "aria-checked": "false", ...(key ? { "aria-keyshortcuts": key } : {}) },
          make("span", {}, label, ...(key ? [make("span", { class: "key", "aria-hidden": "true", text: key })] : [])), make("span", { class: "state" }));
        element.addEventListener("click", onClick);
        return element;
      };
      const small = (label, title, onClick) => {
        const element = make("button", { type: "button", title, "aria-label": title, text: label });
        element.addEventListener("click", onClick);
        return element;
      };
      const view_ = { crop: false, mirror: false };
      const SLEEPS = [0, 15, 30, 60, "end"];
      const nightItem = item("Night mode", () => void run("night", !boosters.get(video)?.nightOn), "N");
      const silenceItem = item("Skip silence", () => void run("silence", !silences.has(video)), "S");
      const loopA = small("A", "Set loop start here (L)", () => void run("loop", "a"));
      const loopB = small("B", "Set loop end here and start looping (L)", () => void run("loop", "b"));
      const loopClear = small("Clear", "Stop looping (L)", () => void run("loop", "clear"));
      const loopGroup = make("div", { class: "group", role: "group", "aria-label": "Loop a section" }, make("span", { text: "Loop" }), loopA, loopB, loopClear);
      const sleepItem = item("Sleep timer", () => {
        const current = sleeps.get(video)?.at;
        const index = current === undefined ? 0 : current === "end" ? 4 : SLEEPS.indexOf(sleeps.get(video).minutes ?? 0);
        const next = SLEEPS[(index + 1) % SLEEPS.length];
        void run("sleep", next).then(result => { if (result.ok && sleeps.get(video)) sleeps.get(video).minutes = next; });
      });
      const cropItem = item("Crop to fill", () => { view_.crop = !view_.crop; view.style.objectFit = view_.crop ? "cover" : "contain"; update(); });
      const mirrorItem = item("Mirror", () => { view_.mirror = !view_.mirror; view.style.transform = view_.mirror ? "scaleX(-1)" : ""; update(); });
      const saveItem = item("Save frame", () => void run("snapshot").then(result => { if (result.ok) say("Saved to your downloads."); }));
      const copyItem = item("Copy frame", async () => {
        const image = await frameImage(video);
        if (!image.ok) return say("This video’s frames can’t be copied.");
        try {
          await pip.navigator.clipboard.write([new pip.ClipboardItem({ "image/png": image.blob })]);
          say("Frame copied.");
        } catch {
          say("Copying isn’t allowed here. Use Save frame instead.");
        }
      });
      for (const element of [saveItem, copyItem]) element.setAttribute("role", "menuitem");
      const menu = make("div", { class: "menu", role: "menu", hidden: "" },
        nightItem, silenceItem, make("div", { class: "rule" }), loopGroup, sleepItem, make("div", { class: "rule" }),
        cropItem, mirrorItem, make("div", { class: "rule" }), saveItem, copyItem);

      // Speed and boost open pickers, so you choose a value instead of stepping through them.
      const SPEED_PRESETS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4];
      const rate = value => Math.round(Math.min(4, Math.max(0.25, value)) * 100) / 100;
      const speedValue = make("output", { "aria-live": "polite" });
      const slower = small("\u2212", "Slower by 0.05\u00d7", () => void run("speed", rate(mediaFor(video).playbackRate - 0.05)));
      const faster = small("+", "Faster by 0.05\u00d7", () => void run("speed", rate(mediaFor(video).playbackRate + 0.05)));
      const presetButtons = SPEED_PRESETS.map(value => small(`${value}\u00d7`, `Play at ${value}\u00d7`, () => void run("speed", value)));
      const fine = make("input", { type: "range", class: "fine", min: "0.25", max: "4", step: "0.05", "aria-label": "Speed" });
      fine.addEventListener("input", () => void run("speed", rate(Number(fine.value))));
      const speedPop = make("div", { class: "menu picker", role: "dialog", "aria-label": "Playback speed", hidden: "" },
        make("div", { class: "stepper" }, make("span", { class: "label", text: "Speed" }), slower, speedValue, faster),
        make("div", { class: "presets" }, ...presetButtons), fine);

      const BOOST_LEVELS = [1, 2, 4, 6, 10].filter(level => level <= (options.boostMax ?? 10));
      const boostWith = changes => {
        const current = boosters.get(video);
        return run("boost", { gain: current?.level ?? 1, limiter: current ? current.limiterOn : options.boostLimiter !== false,
          clarity: current ? current.clarity : Boolean(options.boostClarity), ...changes });
      };
      const boostButtons = BOOST_LEVELS.map(level => small(level === 1 ? "Off" : `${level * 100}%`,
        level === 1 ? "No boost" : `Boost to ${level * 100}%`, () => void boostWith({ gain: level })));
      const limiterItem = item("Limiter", () => void boostWith({ limiter: !(boosters.get(video)?.limiterOn ?? options.boostLimiter !== false) }));
      const clarityItem = item("Voice clarity", () => void boostWith({ clarity: !(boosters.get(video)?.clarity ?? Boolean(options.boostClarity)) }));
      const boostPop = make("div", { class: "menu picker", role: "dialog", "aria-label": "Volume boost", hidden: "" },
        make("div", { class: "stepper" }, make("span", { class: "label", text: "Volume boost" })),
        make("div", { class: "presets" }, ...boostButtons), make("div", { class: "rule" }), limiterItem, clarityItem);

      const popups = [[menu, more], [speedPop, speed], [boostPop, boost]];
      for (const [, opener] of popups.slice(1)) {
        opener.setAttribute("aria-haspopup", "dialog");
        opener.setAttribute("aria-expanded", "false");
      }
      const anyOpen = () => popups.some(([pop]) => !pop.hidden);
      const setMenu = (open, which = menu) => {
        for (const [pop, opener] of popups) {
          const show = open && pop === which;
          pop.hidden = !show;
          opener.setAttribute("aria-expanded", String(show));
        }
        if (open) update();
      };
      for (const [pop, opener] of popups) {
        opener.addEventListener("click", event => {
          event.stopPropagation();
          setMenu(pop.hidden, pop);
        });
      }
      d.addEventListener("click", event => {
        if (anyOpen() && !popups.some(([pop]) => pop.contains(event.target))) setMenu(false);
      });
      speed.addEventListener("wheel", event => {
        event.preventDefault();
        void run("speed", rate(mediaFor(video).playbackRate + (event.deltaY < 0 ? 0.25 : -0.25)));
      }, { passive: false });
      d.body.append(menu, speedPop, boostPop);

      play.addEventListener("click", () => void run("play"));
      back.addEventListener("click", () => void run("seek", { offset: -step }));
      forward.addEventListener("click", () => void run("seek", { offset: step }));
      seek.addEventListener("input", () => { time.textContent = `${clock(Number(seek.value))} / ${clock(video.duration)}`; });
      seek.addEventListener("change", () => void run("seek", { absolute: Number(seek.value) }));
      mute.addEventListener("click", () => void run("mute"));
      volume.addEventListener("input", () => void run("volume", Number(volume.value)));
      const SPEEDS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4];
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

      // Controls appear when the pointer moves over the window and fade after a
      // short rest, or as soon as the pointer leaves. "Hide controls" keeps them
      // away entirely until H is pressed again.
      let idleTimer;
      const sleep = force => {
        if (!force && (anyOpen() || controls.matches(":hover") || controls.contains(d.activeElement))) return;
        if (force) setMenu(false);
        d.body.classList.remove("show");
        d.body.classList.add("idle");
      };
      const wake = () => {
        pip.clearTimeout(idleTimer);
        d.body.classList.remove("idle");
        if (hiddenControls) {
          d.body.classList.remove("show");
          idleTimer = pip.setTimeout(() => d.body.classList.add("idle"), 1200);
          return;
        }
        d.body.classList.add("show");
        idleTimer = pip.setTimeout(() => sleep(false), 1500);
      };
      const setHidden = value => {
        hiddenControls = value;
        chrome.storage.sync.set({ playerControls: value ? "hidden" : "auto" }).catch(() => {});
        if (value) {
          sleep(true);
          say("Controls hidden. Press H to show them.");
        } else {
          wake();
        }
      };
      hide.addEventListener("click", () => setHidden(true));
      // Full screen brings the video back to its page and fills the screen with it.
      const goFull = async () => {
        if (options.stream) return say("Stream mode already shows viewers the full video.");
        try {
          await timed(video.requestFullscreen({ navigationUI: "hide" }), 4000);
          state.close();
        } catch {
          say("Click once in the video’s tab, then press F there.");
        }
      };
      full.addEventListener("click", () => void goFull());
      d.addEventListener("pointermove", wake);
      d.addEventListener("pointerdown", wake);
      d.addEventListener("focusin", event => { if (event.target.matches?.(":focus-visible")) wake(); });
      d.documentElement.addEventListener("pointerleave", () => { pip.clearTimeout(idleTimer); sleep(true); });
      view.addEventListener("dblclick", () => void run("play"));
      d.addEventListener("keydown", event => {
        if (event.ctrlKey || event.metaKey || event.altKey || event.target.matches?.("input")) return;
        if (event.key === "Escape" && anyOpen()) {
          event.preventDefault();
          const opener = popups.find(([pop]) => !pop.hidden)[1];
          setMenu(false);
          opener.focus();
          return;
        }
        const keys = {
          " ": () => run("play"), k: () => run("play"), m: () => run("mute"), c: () => cc.click(),
          h: () => setHidden(!hiddenControls), f: () => goFull(),
          n: () => run("night", !boosters.get(video)?.nightOn).then(result => result.ok && say(boosters.get(video)?.nightOn ? "Night mode on" : "Night mode off")),
          s: () => run("silence", !silences.has(video)).then(result => result.ok && say(silences.has(video) ? "Skipping silence" : "Skip silence off")),
          l: () => {
            const loop = loops.get(video);
            const point = !loop ? "a" : loop.b == null ? "b" : "clear";
            return run("loop", point).then(result => result.ok && say({ "loop-a": "Loop start set. Press L at the end.", "loop-on": "Looping", "loop-cleared": "Loop cleared" }[result.code] ?? ""));
          },
          ArrowLeft: () => run("seek", { offset: -step }), ArrowRight: () => run("seek", { offset: step }),
          ArrowUp: () => run("volume", Math.min(1, mediaFor(video).volume + 0.1)),
          ArrowDown: () => run("volume", Math.max(0, mediaFor(video).volume - 0.1)),
          "[": () => run("speed", [...SPEEDS].reverse().find(value => value < mediaFor(video).playbackRate - 0.001) ?? SPEEDS[0]),
          "]": () => run("speed", SPEEDS.find(value => value > mediaFor(video).playbackRate + 0.001) ?? SPEEDS.at(-1))
        };
        const handler = keys[event.key] ?? keys[event.key.toLowerCase()];
        if (!handler) return;
        event.preventDefault();
        if (!["h", "f"].includes(event.key.toLowerCase())) wake();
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
        if (!speedPop.hidden) {
          const current = Math.round(media.playbackRate * 100) / 100;
          speedValue.textContent = `${current}\u00d7`;
          if (d.activeElement !== fine) fine.value = String(current);
          SPEED_PRESETS.forEach((value, index) => presetButtons[index].setAttribute("aria-pressed", String(Math.abs(value - current) < 0.001)));
          slower.disabled = current <= 0.25;
          faster.disabled = current >= 4;
        }
        if (!boostPop.hidden) {
          const booster = boosters.get(video);
          BOOST_LEVELS.forEach((value, index) => boostButtons[index].setAttribute("aria-pressed", String(Math.abs(value - level) < 0.01)));
          const limiterOn = booster ? booster.limiterOn : options.boostLimiter !== false;
          const clarityOn = booster ? booster.clarity : Boolean(options.boostClarity);
          limiterItem.setAttribute("aria-checked", String(limiterOn));
          limiterItem.querySelector(".state").textContent = limiterOn ? "On" : "Off";
          clarityItem.setAttribute("aria-checked", String(clarityOn));
          clarityItem.querySelector(".state").textContent = clarityOn ? "On" : "Off";
        }
        if (!menu.hidden) {
          const mark = (element, on, state) => {
            element.setAttribute("aria-checked", String(on));
            element.querySelector(".state").textContent = state;
          };
          const audio = !(video.mediaKeys || video.srcObject);
          nightItem.disabled = silenceItem.disabled = !audio;
          mark(nightItem, Boolean(boosters.get(video)?.nightOn), audio ? (boosters.get(video)?.nightOn ? "On" : "Off") : "Unavailable");
          const silence = silences.get(video);
          mark(silenceItem, Boolean(silence), !audio ? "Unavailable" : silence ? `Saved ${clock(silence.saved)}` : "Off");
          const loop = loops.get(video);
          loopA.setAttribute("aria-pressed", String(loop?.a != null && loop.b == null));
          loopB.setAttribute("aria-pressed", String(loop?.b != null));
          loopClear.disabled = !loop;
          loopGroup.querySelector("span").textContent = loop?.b != null ? `Loop ${clock(loop.a)}–${clock(loop.b)}` : loop ? `Loop from ${clock(loop.a)}` : "Loop";
          const left = sleepLeft(video);
          mark(sleepItem, sleeps.has(video), sleeps.has(video) ? (sleeps.get(video).at === "end" ? "End of video" : `${Math.ceil((left ?? 0) / 60)} min`) : "Off");
          mark(cropItem, view_.crop, view_.crop ? "On" : "Off");
          mark(mirrorItem, view_.mirror, view_.mirror ? "On" : "Off");
        }
        size.hidden = !prefs.captions || !shown.has("captions");
        d.documentElement.style.setProperty("--caption-scale", String(prefs.scale));
      }
      const tick = () => {
        if (!video.isConnected) return state.close();
        if (++ticks % 20 === 0) box = playerBox(video);
        if (ticks % 5 === 0) refresh();
        cover?.place();
        const text = prefs.captions ? captionText(video, box) : "";
        if (text !== lastCaption) {
          lastCaption = text;
          captionLine.textContent = text;
          captions.hidden = !text;
        }
        if (ticks % 2 === 0) update();
      };
      const timer = pip.setInterval(tick, 200);

      // Sites swap streams and sources under a playing video: a call changes who
      // is speaking, a player moves to its next video. The window follows each change
      // instead of freezing on the last frame.
      const setStream = next => {
        captured = next;
        view.srcObject = next;
        view.play().catch(() => {});
      };
      const refresh = () => {
        if (shared) {
          if (video.srcObject instanceof MediaStream && video.srcObject !== captured) setStream(video.srcObject);
          return;
        }
        if (!owned || captured.getVideoTracks().some(track => track.readyState === "live")) return;
        try {
          const next = video.captureStream();
          for (const track of captured.getTracks()) track.stop();
          setStream(next);
        } catch { /* The new source can't be captured. The window keeps its last frame. */ }
      };
      const onLoaded = () => refresh();
      video.addEventListener("loadeddata", onLoaded);
      video.addEventListener("loadstart", onLoaded);
      if (view.paused) view.play().catch(() => {});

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

      // Stream mode keeps the original visible on purpose: it is what viewers see.
      const cover = options.stream ? null : coverVideo(video, () => state.close());
      const state = {
        video, window: pip, setStream,
        close: () => {
          if (doc !== state) return;
          doc = null;
          pip.clearInterval(timer);
          pip.clearTimeout(idleTimer);
          pip.clearTimeout(noteTimer);
          video.removeEventListener("loadeddata", onLoaded);
          video.removeEventListener("loadstart", onLoaded);
          window.removeEventListener("pagehide", state.close);
          cover?.remove();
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
      if (hiddenControls) say("Controls hidden. Press H to show them.");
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
      // Night mode: a gentle compressor with make-up gain lifts quiet dialogue and
      // tames sudden loud passages. Off, it passes sound through unchanged.
      const night = new DynamicsCompressorNode(context, { threshold: 0, knee: 12, ratio: 1, attack: 0.008, release: 0.3 });
      const makeup = new GainNode(context, { gain: 1 });
      // Skip silence listens to the source itself, before any boost.
      const probe = new AnalyserNode(context, { fftSize: 2048 });
      const gain = new GainNode(context, { gain: 1 });
      const limiter = new DynamicsCompressorNode(context, { threshold: 0, knee: 0, ratio: 1, attack: 0.003, release: 0.12 });
      const ceiling = new GainNode(context, { gain: 0.98 });
      const meter = new AnalyserNode(context, { fftSize: 1024 });
      input.connect(probe);
      input.connect(highpass).connect(presence).connect(night).connect(makeup).connect(gain).connect(limiter).connect(ceiling).connect(context.destination);
      ceiling.connect(meter);
      const booster = {
        context, highpass, presence, gain, limiter, meter, night, makeup, probe, level: 1, limiterOn: true, clarity: false,
        nightOn: false, samples: new Float32Array(meter.fftSize), probeSamples: new Float32Array(probe.fftSize)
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
      booster.limiter.threshold.setTargetAtTime(limiterOn || booster.nightOn ? -2 : 0, now, 0.01);
      booster.limiter.ratio.setTargetAtTime(limiterOn || booster.nightOn ? 20 : 1, now, 0.01);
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

    function applyNight(booster, on) {
      const now = booster.context.currentTime;
      booster.nightOn = on;
      booster.night.threshold.setTargetAtTime(on ? -30 : 0, now, 0.05);
      booster.night.ratio.setTargetAtTime(on ? 5 : 1, now, 0.05);
      booster.makeup.gain.setTargetAtTime(on ? 2.4 : 1, now, 0.05);
      // Make-up gain needs a ceiling, so night mode always keeps the limiter on.
      booster.limiter.threshold.setTargetAtTime(on || booster.limiterOn ? -2 : 0, now, 0.01);
      booster.limiter.ratio.setTargetAtTime(on || booster.limiterOn ? 20 : 1, now, 0.01);
    }

    // Skip silence plays quiet stretches fast and returns to your speed the moment
    // sound comes back. Above 4x the browser mutes audio, so the fast speed stays
    // below that, or the return of sound could never be heard.
    function setSkipSilence(video, booster, on, speed = 2.5) {
      const existing = silences.get(video);
      if (!on) {
        if (!existing) return;
        clearInterval(existing.timer);
        if (existing.fast) video.playbackRate = existing.base;
        silences.delete(video);
        return;
      }
      if (existing) return;
      const state = { base: video.playbackRate, fast: false, quietSince: 0, saved: 0, last: performance.now() };
      const slow = () => {
        state.fast = false;
        video.playbackRate = state.base;
      };
      state.timer = setInterval(() => {
        const now = performance.now();
        const elapsed = (now - state.last) / 1000;
        state.last = now;
        if (!video.isConnected) return setSkipSilence(video, booster, false);
        if (video.paused || video.ended || video.muted || video.volume === 0 || video.seeking) {
          if (state.fast) slow();
          state.quietSince = 0;
          return;
        }
        if (!state.fast && Math.abs(video.playbackRate - state.base) > 0.001) state.base = video.playbackRate;
        booster.probe.getFloatTimeDomainData(booster.probeSamples);
        let sum = 0;
        for (const sample of booster.probeSamples) sum += sample * sample;
        const quiet = Math.sqrt(sum / booster.probeSamples.length) < 0.008;
        if (state.fast) state.saved += elapsed * (video.playbackRate / state.base - 1);
        if (quiet) {
          state.quietSince ||= now;
          if (!state.fast && now - state.quietSince > 350) {
            state.fast = true;
            video.playbackRate = Math.min(3.5, Math.max(speed, state.base * 1.25));
          }
        } else {
          state.quietSince = 0;
          if (state.fast) slow();
        }
      }, 80);
      silences.set(video, state);
    }

    // A-B loop repeats one section. The check runs often, so the jump back lands
    // close to the end point instead of a quarter second late.
    function setLoop(video, point) {
      const current = loops.get(video) ?? { a: null, b: null, timer: 0 };
      const media = mediaFor(video);
      if (point === "clear") {
        clearInterval(current.timer);
        loops.delete(video);
        return success("loop-cleared");
      }
      if (point === "a") current.a = media.currentTime;
      if (point === "b") current.b = media.currentTime;
      current.a ??= 0;
      if (current.b !== null && current.b < current.a + 0.5) [current.a, current.b] = [Math.min(current.a, current.b), Math.max(current.a, current.b)];
      if (current.b !== null && current.b - current.a < 0.5) current.b = null;
      clearInterval(current.timer);
      if (current.b !== null) {
        current.timer = setInterval(() => {
          if (!video.isConnected) return setLoop(video, "clear");
          if (!media.paused && media.currentTime >= current.b - 0.04) media.currentTime = current.a;
        }, 40);
      }
      loops.set(video, current);
      return success(current.b === null ? "loop-a" : "loop-on");
    }

    // The sleep timer fades the sound out over its last seconds, pauses, and puts
    // the volume back, so the next play starts at the level you left.
    const FADE_MS = 8000;
    function sleepLeft(video) {
      const timer = sleeps.get(video);
      if (!timer) return null;
      if (timer.at === "end") {
        const media = mediaFor(video);
        return Number.isFinite(media.duration) ? Math.max(0, (media.duration - media.currentTime) / (media.playbackRate || 1)) : null;
      }
      return Math.max(0, (timer.at - Date.now()) / 1000);
    }
    function setSleep(video, minutes) {
      const existing = sleeps.get(video);
      const media = mediaFor(video);
      if (existing) {
        clearInterval(existing.timer);
        if (existing.volume !== null) media.volume = existing.volume;
        sleeps.delete(video);
      }
      if (!minutes) return success("sleep-off");
      if (minutes === "end" && !Number.isFinite(media.duration)) return fail("sleep-live");
      if (minutes !== "end" && !(Number.isFinite(minutes) && minutes > 0 && minutes <= 600)) return fail("unknown");
      const timer = { at: minutes === "end" ? "end" : Date.now() + minutes * 60000, volume: null };
      timer.timer = setInterval(() => {
        if (!video.isConnected) return setSleep(video, 0);
        const left = sleepLeft(video);
        if (left === null) return;
        const ms = left * 1000;
        if (ms <= FADE_MS && !media.paused) {
          timer.volume ??= media.volume;
          media.volume = Math.max(0, timer.volume * (ms / FADE_MS));
        }
        if (ms <= 120 || (timer.at === "end" && media.ended)) {
          media.pause();
          setSleep(video, 0);
        }
      }, 200);
      sleeps.set(video, timer);
      return success("sleep-on");
    }

    // A still of the current frame, saved as an image named after the page and time.
    async function frameImage(video) {
      if (video.mediaKeys) return fail("snapshot-protected");
      if (!video.videoWidth) return fail("not-ready");
      const canvas = document.createElement("canvas");
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      canvas.getContext("2d").drawImage(video, 0, 0);
      try {
        const blob = await new Promise((resolve, reject) => canvas.toBlob(value => value ? resolve(value) : reject(new Error("empty")), "image/png"));
        return { ok: true, blob };
      } catch {
        return fail("tainted");
      }
    }
    async function saveFrame(video) {
      const image = await frameImage(video);
      if (!image.ok) return image;
      const total = Math.floor(mediaFor(video).currentTime);
      const stamp = `${Math.floor(total / 60)}m${String(total % 60).padStart(2, "0")}s`;
      const title = (document.title || location.hostname || "video").replace(/[\\/:*?"<>|]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 60);
      const url = URL.createObjectURL(image.blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `${title} ${stamp}.png`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 20000);
      return success("snapshot-saved");
    }

    async function control(video, command, value) {
      if (!(video instanceof HTMLVideoElement)) return fail("kind-unsupported");
      if (command === "night" || command === "silence") {
        const made = await ensureBooster(video);
        if (!made.ok) return made;
        if (command === "night") applyNight(made.booster, Boolean(value));
        else {
          const stored = await timed(chrome.storage.sync.get("silenceSpeed"), 1500).catch(() => ({}));
          setSkipSilence(video, made.booster, Boolean(value), [2, 2.5, 3, 3.5].includes(stored.silenceSpeed) ? stored.silenceSpeed : 2.5);
        }
        return success("updated");
      }
      if (command === "loop") return setLoop(video, ["a", "b", "clear"].includes(value) ? value : "clear");
      if (command === "sleep") return setSleep(video, value === "end" ? "end" : Number(value) || 0);
      if (command === "snapshot") return saveFrame(video);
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
          if (media.paused || media.ended) await timed(media.play(), 5000);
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
      if (working && performance.now() - working < 12000) return fail("busy");
      working = performance.now();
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
          case "fullscreen":
            if (!isVideo) return fail("kind-unsupported");
            if (floating() === element) await closeFloatingNow();
            if (mini?.video === element) await closeMini();
            if (fill?.video === element) await closeFill();
            if (stream?.video === element) return fail("fullscreen-streaming");
            return await openFullscreen(element);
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
        return fail(error.name === "NotAllowedError" ? "activation" : error.name === "TimeoutError" ? "timeout" : "media-rejected");
      } finally {
        working = 0;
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
        const verb = { listen: ["Listen", "listen to"], fullscreen: ["Full screen", "show full screen"] }[options.resume.action] ?? ["Float video", "float"];
        const action = verb[0];
        prompt = createNotice(`Press Enter to ${verb[1]} this video`, {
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
