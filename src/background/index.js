import {
  act, activeSource, applyFeaturesToFrame, control, dropTab, feedback, focusTab, getSettings, inventory, markFeatureFrames,
  nextSpeed, noSource, pauseOtherTabs, readFeatures, readPins, reapplyFeatures, releaseFrame, scanTab, setFeature, smartVideo, togglePin,
  endStream, isStreaming, toggleStream
} from "../core/browser.js";
import { syncSiteScripts } from "../core/sites.js";
import {
  fillWindow, forgetTab, forgetWindow, leaveWindowFullscreen, notePopoutTime, popOut, readPopouts, resumePopout, returnTab
} from "../core/windows.js";

const nativeMenu = "elsepane-pip-native";
const listenMenu = "elsepane-pip-listen";
const popoutMenu = "elsepane-pip-popout";
const LOCK_MS = 15000;
const SITE_KEYS = ["fullscreenMode", "fullscreenSites", "stayLiveSites", "autoFloat", "autoFloatSkip"];
let busySince = 0;

function createMenus() {
  chrome.contextMenus.removeAll(() => {
    chrome.contextMenus.create({ id: nativeMenu, title: "Toggle Picture-in-Picture", contexts: ["video"] });
    chrome.contextMenus.create({ id: listenMenu, title: "Listen to this video", contexts: ["video"] });
    chrome.contextMenus.create({ id: popoutMenu, title: "Pop out into its own window", contexts: ["video"] });
  });
}

async function applySiteRules() {
  await syncSiteScripts(await getSettings());
}

// Per-tab features live in session storage, which a restart or update clears.
const resetFeatureFrames = async () => markFeatureFrames(await readFeatures());

chrome.runtime.onInstalled.addListener(() => {
  createMenus();
  void applySiteRules();
  void resetFeatureFrames();
});
chrome.runtime.onStartup.addListener(() => {
  void applySiteRules();
  void resetFeatureFrames();
});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "sync" && SITE_KEYS.some(key => changes[key])) void applySiteRules();
});

chrome.tabs.onUpdated.addListener((tabId, change, tab) => {
  if (change.status === "loading" || change.status === "complete") void reapplyFeatures(tabId);
  if (change.status === "complete") void settleStream(tab);
  if (change.status === "complete") void resumePopout(tab);
});

// A reload or a new page ends stream mode inside the page. Its tab state goes with it.
async function settleStream(tab) {
  if (!(await isStreaming(tab.id))) return;
  const entry = await scanTab(tab).catch(() => null);
  if (entry && !entry.sources.some(source => source.stream)) await endStream(tab.id);
}
chrome.tabs.onRemoved.addListener(tabId => {
  void dropTab(tabId);
  void forgetTab(tabId);
  lastPlaying.delete(tabId);
});
chrome.windows.onRemoved.addListener(windowId => void forgetWindow(windowId));

// A command that arrives while another is still running is dropped, but the
// lock expires so one hung page can never disable shortcuts for good.
async function run(origin, operation) {
  if (busySince && Date.now() - busySince < LOCK_MS) return;
  busySince = Date.now();
  try {
    origin ??= (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0];
    if (!origin) return;
    const settings = getSettings();
    const result = await operation(origin, settings);
    const saved = await settings;
    // Player controls report their own state, so only changes of mode and failures get a notice.
    const announced = ["pip-open", "pip-closed", "tab-focused", "paused-all", "popout-open", "popout-live", "popout-returned", "speed",
      "stay-live-on", "stay-live-off", "smooth-on", "smooth-off", "pinned", "unpinned", "fill-open"];
    if (result && (!result.ok || announced.includes(result.code))) {
      await feedback(origin.id, result, saved);
    }
  } catch (error) {
    console.warn("elsepane PiP command failed", error);
  } finally {
    busySince = 0;
  }
}

async function onNumber(origin, settingsPromise, number, pageShortcut) {
  // Browser tab positions include tabs without videos and pinned tabs.
  const matches = number === origin.index + 1 ? Promise.resolve([origin]) :
    chrome.tabs.query({ windowId: origin.windowId, index: number - 1 });
  const entryPromise = matches.then(([target]) => target ? scanTab(target) : null);
  const [entry, settings] = await Promise.all([entryPromise, settingsPromise]);
  if (pageShortcut && !settings.enableTabShortcuts) return;
  if (!entry) return { ok: false, code: "tab-missing" };
  const source = entry.sources.find(video => video.native) ?? smartVideo(entry.sources, settings);
  return source ? act(source, "native", settings) : noSource(entry);
}

async function onMain(origin, settingsPromise, command) {
  const currentScan = scanTab(origin);
  if (command === "listen") {
    const [entry, settings] = await Promise.all([currentScan, settingsPromise]);
    const source = entry.sources.find(video => video.listen) ??
      entry.sources.find(video => video.kind === "video" && video.ready);
    return source ? act(source, "listen", settings) : noSource(entry);
  }

  const [entries, settings] = await Promise.all([inventory(origin, true, currentScan), settingsPromise]);
  const floating = entries.flatMap(entry => entry.sources).find(source => source.native);
  if (command === "return-to-player") {
    const source = floating ?? entries.flatMap(entry => entry.sources).find(video => video.mini || video.listen || video.fill);
    return source ? focusTab(source.tabId, source.windowId) : { ok: false, code: "no-active" };
  }
  if (floating) return act(floating, "close", settings);

  const current = entries.find(entry => entry.tab.id === origin.id);
  const currentVideo = smartVideo(current?.sources ?? [], settings);
  const ranked = entries.flatMap(entry => entry.sources).sort((a, b) =>
    Number(b.windowId === origin.windowId) - Number(a.windowId === origin.windowId) || b.score - a.score
  );
  const fallback = smartVideo(ranked, settings);
  const canOpen = currentVideo?.ready && !currentVideo.policy && (!currentVideo.disabled || settings.compatibility);
  const source = canOpen ? currentVideo : fallback;
  return source ? act(source, "native", settings) : noSource(current);
}

// Cycle the floating window through every ready video, in browser tab order.
async function onNext(origin, settingsPromise) {
  const [entries, settings] = await Promise.all([inventory(origin, true), settingsPromise]);
  const usable = entries.flatMap(entry => entry.sources).filter(source =>
    source.ready && !source.policy && (!source.disabled || settings.compatibility));
  if (!usable.length) return noSource(entries.find(entry => entry.tab.id === origin.id));
  const current = usable.findIndex(source => source.native);
  const next = usable[(current + 1) % usable.length];
  return act(next, next.native ? "close" : "native", settings);
}

// Playback shortcuts act on whatever is floating, then a pinned video, then the
// best playing video, and they work from any tab.
async function onPlayback(origin, settingsPromise, command) {
  const [entries, settings, pins] = await Promise.all([inventory(origin, true), settingsPromise, readPins()]);
  if (command === "pause-all") {
    const playing = entries.flatMap(entry => entry.sources).filter(source => source.playing);
    await Promise.all(playing.map(source => control(source, "pause")));
    return playing.length ? { ok: true, code: "paused-all" } : { ok: false, code: "no-video" };
  }
  const source = activeSource(entries, origin, pins);
  if (!source) return { ok: false, code: "no-video" };
  switch (command) {
    case "play-pause": return control(source, "play");
    case "mute": return control(source, "mute");
    case "boost-up":
    case "boost-down": {
      const step = command === "boost-up" ? 0.5 : -0.5;
      const gain = Math.max(1, Math.min(settings.boostMax, source.boost + step));
      return control(source, "boost", {
        gain, limiter: source.boost > 1 ? source.boostLimiter : settings.boostLimiter,
        clarity: source.boost > 1 ? source.boostClarity : settings.boostClarity
      });
    }
    case "speed-up":
    case "speed-down":
    case "speed-reset": {
      const speed = nextSpeed(source.speed, command === "speed-up" ? 1 : command === "speed-down" ? -1 : 0);
      const result = await control(source, "speed", speed);
      return result.ok ? { ...result, code: "speed", speed } : result;
    }
    case "seek-back": return control(source, "seek", { offset: -settings.seekStep });
    default: return control(source, "seek", { offset: settings.seekStep });
  }
}

async function onWindowing(origin, settingsPromise, command) {
  if (command === "pop-out" && (await readPopouts())[origin.id]) return returnTab(origin.id);
  if (command === "stay-live" || command === "smooth-fullscreen") {
    const name = command === "stay-live" ? "stayLive" : "smoothFullscreen";
    const enabled = (await readFeatures())[origin.id]?.includes(name);
    return setFeature(origin.id, name, !enabled);
  }
  const [entry, settings] = await Promise.all([scanTab(origin), settingsPromise]);
  const videos = entry.sources.filter(source => source.kind === "video");
  const source = videos.find(item => item.fullscreen || item.stream || item.fill || item.native) ??
    smartVideo(command === "pop-out" ? entry.sources : videos, settings);
  if (!source) return noSource(entry);
  if (command === "pin-video") return togglePin(source);
  if (command === "stream-mode") return toggleStream(source, settings);
  if (command === "fullscreen-video") return act(source, "fullscreen", settings);
  if (command === "pop-out") return popOut(source, settings);
  return fillWindow(source, settings);
}

const playbackCommands = new Set([
  "play-pause", "mute", "seek-back", "seek-forward", "pause-all", "boost-up", "boost-down", "speed-up", "speed-down", "speed-reset"
]);
const windowingCommands = new Set(["pop-out", "fill-window", "fullscreen-video", "stream-mode", "stay-live", "smooth-fullscreen", "pin-video"]);

chrome.commands.onCommand.addListener((command, tab) => {
  const number = Number(/^pip-tab-([1-9])$/.exec(command)?.[1] || 0);
  void run(tab, (origin, settings) => {
    if (number) return onNumber(origin, settings, number, false);
    if (command === "next-video") return onNext(origin, settings);
    if (playbackCommands.has(command)) return onPlayback(origin, settings, command);
    if (windowingCommands.has(command)) return onWindowing(origin, settings, command);
    return onMain(origin, settings, command);
  });
});

const fromOwnPage = sender => sender.id === chrome.runtime.id && !sender.tab && sender.url?.startsWith(chrome.runtime.getURL(""));
const validSource = source => [source?.tabId, source?.windowId, source?.frameId, source?.id].every(Number.isInteger) &&
  typeof source.documentId === "string" && typeof source.kind === "string";

// Window operations started from the panel run here so they finish even if the browser closes the panel.
async function onOperation(message) {
  const settings = await getSettings();
  switch (message.op) {
    case "popout": return validSource(message.source) ? popOut(message.source, settings) : { ok: false, code: "stale" };
    case "fill": return validSource(message.source) ? fillWindow(message.source, settings) : { ok: false, code: "stale" };
    case "stream": return validSource(message.source) ? toggleStream(message.source, settings) : { ok: false, code: "stale" };
    case "return": return Number.isInteger(message.tabId) ? returnTab(message.tabId) : { ok: false, code: "stale" };
    default: return { ok: false, code: "unknown" };
  }
}

chrome.runtime.onMessage.addListener((message, sender, respond) => {
  if (message?.action === "op" && fromOwnPage(sender)) {
    onOperation(message).then(respond, () => respond({ ok: false, code: "stale" }));
    return true;
  }
  if (sender.id !== chrome.runtime.id || !sender.tab) return;
  if (message?.action === "number" && Number.isInteger(message.number) && message.number >= 1 && message.number <= 9) {
    run(sender.tab, (origin, settings) => onNumber(origin, settings, message.number, true)).then(() => respond());
    return true;
  }
  if (message?.action === "playing") {
    void onPlaying(sender.tab);
  } else if (message?.action === "frame-ready") {
    if (sender.frameId > 0 && typeof sender.documentId === "string") void applyFeaturesToFrame(sender.tab.id, sender.documentId);
  } else if (message?.action === "popout-time") {
    if (Number.isFinite(message.time) && message.time >= 0) void notePopoutTime(sender.tab.id, message.time, sender.tab.url);
  } else if (message?.action === "popout-return") {
    void returnTab(sender.tab.id);
  } else if (message?.action === "stream-closed") {
    void endStream(sender.tab.id);
    if (sender.frameId > 0 && sender.url) void releaseFrame(sender.tab.id, sender.url);
  } else if (message?.action === "fill-closed") {
    if (!message.popout) void leaveWindowFullscreen(sender.tab.windowId);
    if (sender.frameId > 0 && sender.url) void releaseFrame(sender.tab.id, sender.url);
  }
});

// "One video at a time": a video you start pauses audible videos in other tabs.
// The page only reports a start that follows your own click or key press.
const lastPlaying = new Map();
async function onPlaying(tab) {
  const now = Date.now();
  if (now - (lastPlaying.get(tab.id) ?? 0) < 1500) return;
  lastPlaying.set(tab.id, now);
  const settings = await getSettings();
  if (settings.oneAtATime) await pauseOtherTabs(tab).catch(() => {});
}

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (![nativeMenu, listenMenu, popoutMenu].includes(info.menuItemId)) return;
  void run(tab, async (origin, settingsPromise) => {
    const [entry, settings] = await Promise.all([
      scanTab(origin, { frameId: info.frameId ?? 0, src: info.srcUrl }),
      settingsPromise
    ]);
    const source = entry.sources.find(item => item.matchesSource) ??
      (entry.sources.length === 1 ? entry.sources[0] : null);
    if (!source) return noSource(entry);
    if (info.menuItemId === popoutMenu) return popOut(source, settings);
    return act(source, info.menuItemId === listenMenu ? "listen" : "native", settings);
  });
});
