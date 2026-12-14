import "./settings.js";
import { runInFrame } from "./player.js";

export const defaults = globalThis.elsepanePiPDefaults;
const sanitize = globalThis.elsepanePiPSanitize;

export const getSettings = async () => sanitize(await chrome.storage.sync.get(defaults));
export const cleanSettings = sanitize;

const messages = {
  "pip-open": "Picture-in-picture opened.",
  "pip-closed": "Picture-in-picture closed.",
  "mini-open": "Video docked to the page.",
  "mini-closed": "Video returned to the page.",
  "audio-track": "Audio only. The video track is off.",
  "audio-stream": "Audio only. The player is using an audio-only stream.",
  "video-hidden": "Picture hidden. The browser may still decode video.",
  "video-restored": "Video restored.",
  "gesture-prompt": "Press Enter on the source tab to continue.",
  "tab-missing": "No tab at that position in this window.",
  "tab-focused": "Source tab focused.",
  "no-active": "No video is floating right now.",
  "no-video": "No video found. Start a video, then refresh the list.",
  "not-ready": "This video hasn’t loaded yet. Start playback and try again.",
  "restricted": "The browser doesn’t allow access to this tab.",
  "stale": "The player changed. Refresh the list and try again.",
  "unsupported": "Picture-in-picture isn’t available in this browser or frame.",
  "policy": "This frame’s permissions policy blocks picture-in-picture.",
  "site-disabled": "This player opts out of picture-in-picture. Turn on Site compatibility in Settings to try it anyway.",
  "activation": "The browser needs a click on the source tab to start this.",
  "pip-rejected": "The browser declined picture-in-picture for this player.",
  "mini-unavailable": "This player can’t be docked. Docking needs a supported player in the top-level page.",
  "audio-unavailable": "This player has no audio-only path. Turn on Hide picture fallback in Settings to listen anyway.",
  "not-seekable": "This video can’t be seeked right now.",
  "speed-unavailable": "Audio-only streams play at their original speed.",
  "no-captions": "This player has no caption track to show.",
  "media-rejected": "The browser declined the playback change.",
  "boost-blocked": "This video’s audio comes from another site that doesn’t allow processing, so it can’t be boosted.",
  "boost-unavailable": "This player’s audio can’t be boosted. Protected, live-stream, and already-processed players are excluded.",
  "boost-silent": "No sound is reaching the booster. If the audio went quiet, reload the tab to restore it.",
  "tainted": "This source’s host blocks reading its pixels, so it can’t be floated.",
  "kind-unsupported": "That action works on videos only. GIFs and canvases can be floated or popped out.",
  "fill-open": "Video fills the window. Press Esc to exit.",
  "fullscreen-open": "Full screen. Press Esc to exit.",
  "snapshot-saved": "Saved the current frame to your downloads.",
  "snapshot-protected": "Protected video can’t be captured.",
  "sleep-on": "Sleep timer set. The sound fades out before playback stops.",
  "sleep-off": "Sleep timer off.",
  "sleep-live": "This video has no end to stop at. Choose a time instead.",
  "loop-a": "Loop start set. Set the end to start looping.",
  "loop-on": "Looping that section.",
  "loop-cleared": "Loop cleared.",
  "fullscreen-closed": "Left full screen.",
  "fullscreen-unavailable": "This page doesn’t allow full screen. Try Fill or Pop out instead.",
  "fullscreen-streaming": "Stream mode already fills the shared tab. End stream mode to use full screen.",
  "stream-open": "Stream mode on. Viewers see the full video, and your preview floats.",
  "stream-ready": "Stream mode on. Your preview opens when you switch tabs.",
  "stream-no-preview": "Stream mode on. This video can’t be mirrored, so there’s no preview. Viewers are unaffected.",
  "stream-closed": "Stream mode off.",
  "fill-closed": "Video returned to the page.",
  "fill-unavailable": "This player can’t fill the window. Try Pop out or Float instead.",
  "popout-open": "Popped out into its own window.",
  "popout-returned": "Returned to the browser window.",
  "popout-missing": "That tab isn’t popped out.",
  "popout-reopened": "The pop-out window closed, so its video reopened in its original tab.",
  "stay-live-on": "Stay live is on for this tab.",
  "stay-live-off": "Stay live is off for this tab.",
  "smooth-on": "Smooth fullscreen is on for this tab.",
  "smooth-off": "Smooth fullscreen is off for this tab.",
  "pinned": "Video pinned.",
  "unpinned": "Video unpinned.",
  "paused-others": "Paused other videos.",
  "paused-all": "Paused all videos.",
  "popout-live": "Popped out. It keeps playing even when other windows cover it.",
  "auto-float-on": "This site floats its video when you leave it.",
  "auto-float-off": "This site no longer floats when you leave it.",
  "busy": "Another player change is still in progress.",
  "timeout": "The page didn’t respond. Reload it and try again."
};

export function messageFor(result) {
  if (result?.code === "speed" && Number.isFinite(result.speed)) return `Speed ${result.speed}×`;
  return messages[result?.code] ?? "The player couldn’t complete the request.";
}

export const SPEED_STEPS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4];

// The next speed up or down from any current rate, including rates a site set itself.
export function nextSpeed(current, direction) {
  if (direction === 0) return 1;
  const rate = Number.isFinite(current) && current > 0 ? current : 1;
  const steps = direction > 0 ? SPEED_STEPS.filter(step => step > rate + 0.001) : SPEED_STEPS.filter(step => step < rate - 0.001).reverse();
  return steps[0] ?? (direction > 0 ? SPEED_STEPS.at(-1) : SPEED_STEPS[0]);
}

const OPENED = new Set(["pip-open", "mini-open", "audio-track", "audio-stream", "video-hidden"]);
export const isLive = source => Boolean(source?.native || source?.mini || source?.listen || source?.stream || source?.fill || source?.fullscreen);

// Diagnostics hold action names and result codes only. No URLs, titles, or page
// content are recorded, so a copied report is safe to attach to a public issue.
const LOG_KEY = "diagnostics";
const LOG_LIMIT = 40;
let logQueue = Promise.resolve();

export function record(action, result) {
  const entry = { at: new Date().toISOString(), action, ok: Boolean(result?.ok), code: result?.code ?? "none" };
  logQueue = logQueue.then(() => withState(async () => {
    const stored = (await chrome.storage.session.get(LOG_KEY))[LOG_KEY] ?? [];
    stored.push(entry);
    await chrome.storage.session.set({ [LOG_KEY]: stored.slice(-LOG_LIMIT) });
  })).catch(() => {});
  return logQueue;
}

export async function readLog() {
  try {
    return (await chrome.storage.session.get(LOG_KEY))[LOG_KEY] ?? [];
  } catch {
    return [];
  }
}

function accessible(tab) {
  return Number.isInteger(tab?.id) && !tab.discarded && /^(https?|file):/i.test(tab.url ?? "");
}

function withTimeout(promise, ms) {
  let timer;
  const expiry = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error("timeout")), ms);
  });
  return Promise.race([promise, expiry]).finally(() => clearTimeout(timer));
}

function execute(tabId, target, request, ms = 7000) {
  return withTimeout(chrome.scripting.executeScript({
    target: { tabId, ...target },
    func: runInFrame,
    args: [request],
    injectImmediately: true
  }), ms);
}

let animatedCache;
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "sync" && changes.animatedMedia) animatedCache = changes.animatedMedia.newValue ?? true;
});

export async function scanTab(tab, filter = {}) {
  if (!accessible(tab)) return { tab, sources: [], issue: "restricted" };
  const target = Number.isInteger(filter.frameId) ? { frameIds: [filter.frameId] } : { allFrames: true };
  try {
    animatedCache ??= (await getSettings()).animatedMedia;
    const frames = await execute(tab.id, target, { action: "scan", src: filter.src ?? null, animated: animatedCache });
    const sources = frames.flatMap(frame => (frame.result ?? []).map(player => ({
      ...player,
      tabId: tab.id,
      windowId: tab.windowId,
      frameId: frame.frameId,
      documentId: frame.documentId,
      title: player.label || tab.title || "Untitled video",
      key: [tab.id, frame.documentId, player.id].join("/")
    })));
    return { tab, sources: sources.sort((a, b) => b.score - a.score), issue: frames.length ? null : "restricted" };
  } catch {
    return { tab, sources: [], issue: "restricted" };
  }
}

export async function inventory(origin, allWindows, firstScan) {
  const tabs = await chrome.tabs.query(allWindows ? {} : { windowId: origin.windowId });
  // Popped-out tabs live in their own small windows and always belong in the list.
  if (!allWindows) {
    for (const tab of await chrome.tabs.query({ windowType: "popup" }).catch(() => [])) {
      if (!tabs.some(item => item.id === tab.id)) tabs.push(tab);
    }
  }
  // Scan the tab the user is on first so the panel can show it immediately.
  const scanOrder = [...tabs].sort((a, b) => Number(b.id === origin.id) - Number(a.id === origin.id));
  const entries = [];
  for (let start = 0; start < scanOrder.length; start += 8) {
    const batch = scanOrder.slice(start, start + 8);
    entries.push(...await Promise.all(batch.map(tab =>
      tab.id === origin.id && firstScan ? firstScan : scanTab(tab)
    )));
  }
  // Present in browser order: the current window first, then each other window by tab position.
  return entries.sort((a, b) =>
    Number(b.tab.windowId === origin.windowId) - Number(a.tab.windowId === origin.windowId) ||
    a.tab.windowId - b.tab.windowId || a.tab.index - b.tab.index
  );
}

export function smartVideo(sources, settings) {
  return sources.find(source => source.ready && !source.policy && (!source.disabled || settings.compatibility)) ??
    sources.find(source => source.ready) ?? sources[0];
}

// The video a global shortcut should control: whatever is floating or docked,
// then a pinned video, then the best playing source, then the best on the current tab.
export function activeSource(entries, origin, pins = []) {
  const all = entries.flatMap(entry => entry.sources).filter(source => source.kind === "video");
  return all.find(isLive) ??
    all.find(source => isPinned(source, pins)) ??
    [...all].filter(source => source.playing).sort((a, b) =>
      Number(b.tabId === origin?.id) - Number(a.tabId === origin?.id) || b.score - a.score)[0] ??
    all.filter(source => source.tabId === origin?.id).find(source => source.ready);
}

// A pin names a video by what it looks like rather than by a page-assigned id,
// so it still resolves after the player re-renders or the page reloads.
const PIN_KEY = "pins";

// Pins and per-tab choices are read, changed, and written back by the service
// worker and the panel alike, and several tabs can close at once. One lock,
// shared by every extension context, keeps those changes from overwriting each other.
export const withState = task => navigator.locks.request("elsepane-session-state", task);
// A pin names a video by kind, label, and shape. Pixel size is left out because
// players change it with quality, which would make an unpin miss.
const shape = source => source.width && source.height ? (source.width / source.height).toFixed(2) : "";
const fingerprint = source => [source.kind, source.label, shape(source)].join("|");

export const isPinned = (source, pins) => pins.some(pin => pin.tabId === source.tabId && pin.print === fingerprint(source));

export async function readPins() {
  try {
    return (await chrome.storage.session.get(PIN_KEY))[PIN_KEY] ?? [];
  } catch {
    return [];
  }
}

export function togglePin(source) {
  return withState(async () => {
    const pins = await readPins();
    const pinned = isPinned(source, pins);
    const next = pinned ? pins.filter(pin => !(pin.tabId === source.tabId && pin.print === fingerprint(source))) :
      [...pins, { tabId: source.tabId, print: fingerprint(source) }].slice(-12);
    await chrome.storage.session.set({ [PIN_KEY]: next });
    void record("pin", { ok: true, code: pinned ? "unpinned" : "pinned" });
    return { ok: true, code: pinned ? "unpinned" : "pinned" };
  });
}

export function dropTab(tabId) {
  return withState(async () => {
    const stored = await chrome.storage.session.get([PIN_KEY, FEATURE_KEY, STREAM_KEY]);
    const pins = (stored[PIN_KEY] ?? []).filter(pin => pin.tabId !== tabId);
    const features = { ...(stored[FEATURE_KEY] ?? {}) };
    const streams = { ...(stored[STREAM_KEY] ?? {}) };
    delete features[tabId];
    delete streams[tabId];
    await chrome.storage.session.set({ [PIN_KEY]: pins, [FEATURE_KEY]: features, [STREAM_KEY]: streams });
    await markFeatureFrames(features);
  });
}

// Frames read this flag before asking for per-tab features, so pages in tabs
// without any feature never wake the service worker.
export function markFeatureFrames(features) {
  return chrome.storage.local.set({ featureFrames: Object.keys(features).length > 0 }).catch(() => {});
}

// Per-tab page features run in the page's own world. They are idempotent, and
// each one can be switched off again without reloading the page.
const FEATURE_KEY = "tabFeatures";
export const FEATURES = {
  stayLive: { file: "src/page/stay-live.js", flag: "elsepane.stayLive", on: "stay-live-on", off: "stay-live-off" },
  smoothFullscreen: { file: "src/page/fullscreen.js", flag: "elsepane.fullscreen", on: "smooth-on", off: "smooth-off" }
};

export async function readFeatures() {
  try {
    return (await chrome.storage.session.get(FEATURE_KEY))[FEATURE_KEY] ?? {};
  } catch {
    return {};
  }
}

async function injectFeature(tabId, name) {
  await chrome.scripting.executeScript({
    target: { tabId, allFrames: true }, files: [FEATURES[name].file], world: "MAIN", injectImmediately: true
  });
}

export async function setFeature(tabId, name, on) {
  const feature = FEATURES[name];
  if (!feature) return { ok: false, code: "unknown" };
  try {
    if (on) {
      await injectFeature(tabId, name);
    } else {
      await chrome.scripting.executeScript({
        target: { tabId, allFrames: true }, world: "MAIN", args: [feature.flag],
        func: flag => globalThis[Symbol.for(flag)]?.stop()
      });
    }
  } catch {
    // Turning off still clears the record: a page that can't be reached, such as
    // one mid-reload, no longer runs the feature anyway.
    if (on) return { ok: false, code: "restricted" };
  }
  // A tab that must keep rendering for a stream should also never be discarded.
  if (name === "stayLive") await chrome.tabs.update(tabId, { autoDiscardable: !on }).catch(() => {});
  await withState(async () => {
    const all = await readFeatures();
    const active = new Set(all[tabId] ?? []);
    if (on) active.add(name);
    else active.delete(name);
    all[tabId] = [...active];
    if (!all[tabId].length) delete all[tabId];
    await chrome.storage.session.set({ [FEATURE_KEY]: all });
    await markFeatureFrames(all);
  });
  void record("feature:" + name, { ok: true, code: on ? feature.on : feature.off });
  return { ok: true, code: on ? feature.on : feature.off };
}

// A frame created after a feature was switched on gets the tab's features too.
export async function applyFeaturesToFrame(tabId, documentId) {
  const active = (await readFeatures())[tabId] ?? [];
  for (const name of active) {
    await chrome.scripting.executeScript({
      target: { tabId, documentIds: [documentId] }, files: [FEATURES[name].file], world: "MAIN", injectImmediately: true
    }).catch(() => {});
  }
}

// A navigation replaces the page's world, so features chosen for a tab are applied again.
export async function reapplyFeatures(tabId) {
  const active = (await readFeatures())[tabId] ?? [];
  for (const name of active) await injectFeature(tabId, name).catch(() => {});
}

export async function focusTab(tabId, windowId) {
  try {
    await chrome.tabs.update(tabId, { active: true });
    await chrome.windows.update(windowId, { focused: true });
    return { ok: true, code: "tab-focused" };
  } catch {
    return { ok: false, code: "stale" };
  }
}

export async function inSource(source, request) {
  try {
    const [response] = await execute(source.tabId, { documentIds: [source.documentId] }, {
      ...request, id: source.id
    });
    return response?.result ?? { ok: false, code: "stale" };
  } catch (error) {
    return { ok: false, code: error?.message === "timeout" ? "timeout" : "stale" };
  }
}

export async function readSource(source) {
  const result = await inSource(source, { action: "read" });
  return result.media;
}

export async function control(source, command, value) {
  const result = await inSource(source, { action: "control", command, value });
  void record("control:" + command, result);
  return result;
}

// "One video at a time": pause audible videos in every other tab, except tabs
// kept live for a stream, which must never stop for viewers.
export async function pauseOtherTabs(tab) {
  const [entries, features] = await Promise.all([inventory({ id: tab.id, windowId: tab.windowId }, true), readFeatures()]);
  const others = entries.flatMap(entry => entry.sources).filter(source => source.tabId !== tab.id &&
    source.playing && !source.muted && !features[source.tabId]?.includes("stayLive"));
  await Promise.all(others.map(source => inSource(source, { action: "control", command: "pause" })));
  return { ok: true, code: "paused-others", count: others.length };
}

export async function pauseOthers(keep) {
  const entries = await inventory({ id: keep.tabId, windowId: keep.windowId }, true);
  const others = entries.flatMap(entry => entry.sources)
    .filter(source => source.key !== keep.key && source.playing && !isLive(source));
  await Promise.all(others.map(source => inSource(source, { action: "control", command: "pause" })));
  return { ok: true, code: "paused-others", count: others.length };
}

export async function act(source, action, settings, extra = {}) {
  const request = {
    action, compatibility: settings.compatibility, listenFallback: settings.listenFallback, skipButtons: settings.pipSkipButtons,
    player: settings.floatStyle !== "basic", playerControls: settings.playerControls, playerButtons: settings.playerButtons, seekStep: settings.seekStep, boostMax: settings.boostMax,
    boostLimiter: settings.boostLimiter, boostClarity: settings.boostClarity, ...extra
  };
  let result = await inSource(source, request);
  if (result.code === "activation" && settings.focusForGesture && ["native", "listen", "fullscreen"].includes(action)) {
    // Chrome only starts picture-in-picture from a click or key press on the
    // source page. Bring that tab forward and ask for one Enter press there.
    const prompt = await inSource(source, { action: "prompt", resume: request });
    if (prompt.ok) {
      const focused = await focusTab(source.tabId, source.windowId);
      if (focused.ok) result = prompt;
    }
  }
  const stretch = { "fill-open": true, "stream-open": true, "stream-ready": true, "stream-no-preview": true,
    "fill-closed": false, "stream-closed": false }[result.code];
  if (["fill", "stream", "close"].includes(action) && source.frameId > 0 && source.frameUrl && result.ok && stretch !== undefined) {
    // An embedded player fills its frame, so the frame itself is stretched in the parent page.
    try {
      await execute(source.tabId, { frameIds: [0] }, {
        action: "frame-fill", src: source.frameUrl, on: stretch
      });
    } catch { /* The parent page is unreachable, so the player fills its own frame only. */ }
  }
  void record(action, result);
  if (result.ok && settings.pauseOthers && OPENED.has(result.code)) void pauseOthers(source).catch(() => {});
  return result;
}

// Stream mode keeps the shared tab rendering with Stay live. When stream mode
// switched Stay live on, ending stream mode switches it off again.
const STREAM_KEY = "streamLive";

// Stay live is switched on before the preview opens: the floating window takes
// focus, and the toolbar panel that started this may close at that moment.
export async function toggleStream(source, settings) {
  if (source.stream) {
    const result = await act(source, "stream", settings);
    if (result.ok) await endStream(source.tabId);
    return result;
  }
  const hadLive = Boolean((await readFeatures())[source.tabId]?.includes("stayLive"));
  const live = hadLive ? { ok: true } : await setFeature(source.tabId, "stayLive", true);
  await setStreaming(source.tabId, { ownsLive: !hadLive && live.ok });
  const result = await act(source, "stream", settings);
  if (!result.ok) await endStream(source.tabId);
  return result;
}

function setStreaming(tabId, value) {
  return withState(async () => {
    const all = (await chrome.storage.session.get(STREAM_KEY))[STREAM_KEY] ?? {};
    const before = all[tabId];
    if (value) all[tabId] = value;
    else delete all[tabId];
    await chrome.storage.session.set({ [STREAM_KEY]: all });
    return before;
  });
}

export async function isStreaming(tabId) {
  try {
    return Boolean(((await chrome.storage.session.get(STREAM_KEY))[STREAM_KEY] ?? {})[tabId]);
  } catch {
    return false;
  }
}

// Stay live goes first and the stream record last, so nothing ever sees stream
// mode ended while the Stay live it turned on is still running.
export async function endStream(tabId) {
  let current;
  try {
    current = ((await chrome.storage.session.get(STREAM_KEY))[STREAM_KEY] ?? {})[tabId];
  } catch { /* Session storage is unavailable: nothing to undo. */ }
  if (current?.ownsLive) await setFeature(tabId, "stayLive", false).catch(() => {});
  await setStreaming(tabId, null);
}

// An embedded player that closes its own fill mode (Esc, removal) must release the parent frame too.
export async function releaseFrame(tabId, frameUrl) {
  try {
    await execute(tabId, { frameIds: [0] }, { action: "frame-fill", src: frameUrl, on: false });
  } catch { /* The page is gone. */ }
}

export function noSource(entry) {
  return { ok: false, code: entry?.issue ?? "no-video" };
}

export async function feedback(tabId, result, settings) {
  if (!settings.showFeedback || !tabId || result.code === "gesture-prompt") return;
  // A tab in stream mode is what viewers see, so notices never appear on it.
  if (await isStreaming(tabId)) return;
  try {
    await execute(tabId, { frameIds: [0] }, { action: "notice", message: messageFor(result) });
  } catch {
    // Special browser pages cannot display an in-page notice.
  }
}

export function browserShortcutsUrl() {
  const brands = navigator.userAgentData?.brands ?? [];
  return brands.some(brand => brand.brand === "Microsoft Edge") || /\bEdg\//.test(navigator.userAgent)
    ? "edge://extensions/shortcuts" : "chrome://extensions/shortcuts";
}

export function digitFor(event) {
  return Number(/^(?:Digit|Numpad)([1-9])$/.exec(event.code)?.[1] || 0);
}
