import { act, control, inSource, readFeatures, record, releaseFrame, scanTab, setFeature, withState } from "./browser.js";

// The browser allows one native picture-in-picture window at a time. A popped-out
// tab is the way to keep several videos on screen: the tab moves into its own
// small window, and its video fills that window. The tab keeps playing as the
// same page, so nothing reloads, and "Return" puts it back where it came from.
const POPOUTS = "popouts";
const RESUME = "popoutResume";
const FULLSCREEN = "windowFullscreen";
const CASCADE = 36;

export async function readPopouts() {
  try {
    return (await chrome.storage.session.get(POPOUTS))[POPOUTS] ?? {};
  } catch {
    return {};
  }
}

const writePopouts = value => chrome.storage.session.set({ [POPOUTS]: value });

// Changes the stored pop-outs under the shared state lock, from a fresh read.
const updatePopouts = change => withState(async () => {
  const popouts = await readPopouts();
  const result = change(popouts);
  await writePopouts(popouts);
  return result;
});

function placement(origin, settings, count) {
  const { width, height } = { width: settings.popoutWidth, height: settings.popoutHeight };
  if (!Number.isFinite(origin?.left) || !Number.isFinite(origin?.width)) return { width, height };
  const right = origin.left + origin.width - width - 24;
  const bottom = origin.top + origin.height - height - 24;
  const left = origin.left + 24;
  const top = origin.top + 72;
  const cascade = (count % 6) * CASCADE;
  const corners = {
    "bottom-right": [right - cascade, bottom - cascade],
    "bottom-left": [left + cascade, bottom - cascade],
    "top-right": [right - cascade, top + cascade],
    "top-left": [left + cascade, top + cascade]
  };
  const [x, y] = corners[settings.popoutCorner] ?? corners["bottom-right"];
  return { width, height, left: Math.max(0, Math.round(x)), top: Math.max(0, Math.round(y)) };
}

export async function popOut(source, settings) {
  const popouts = await readPopouts();
  if (popouts[source.tabId]) return returnTab(source.tabId);
  let tab;
  let home;
  try {
    tab = await chrome.tabs.get(source.tabId);
    home = await chrome.windows.get(tab.windowId);
  } catch {
    return { ok: false, code: "stale" };
  }
  const bounds = placement(home, settings, Object.keys(popouts).length);
  let created;
  try {
    created = await chrome.windows.create({ tabId: tab.id, type: "popup", focused: settings.popoutFocus, ...bounds });
  } catch {
    return { ok: false, code: "restricted" };
  }
  // A window covered by others counts as hidden, and some players pause then.
  // Stay live keeps a popped-out video playing, and is undone on return.
  const liveAlready = (await readFeatures())[tab.id]?.includes("stayLive");
  const autoLive = settings.popoutStayLive && !liveAlready && (await setFeature(tab.id, "stayLive", true)).ok;
  await updatePopouts(popouts => {
    popouts[tab.id] = { windowId: tab.windowId, index: tab.index, popoutWindowId: created.id, autoLive, url: tab.url, time: null };
  });

  let result = { ok: true, code: autoLive ? "popout-live" : "popout-open" };
  if (source.kind === "video") {
    // The moved page needs a moment to attach to its new window before it can be restyled.
    await new Promise(resolve => setTimeout(resolve, 250));
    const filled = await act(source, "fill", { ...settings, pauseOthers: false }, { popout: true });
    if (!filled.ok) result = { ...result, detail: filled.code };
  }
  void record("popout", result);
  return result;
}

// A small window the extension did not record, such as one the browser restored
// after a restart, still goes back: into the browser window used last.
async function untrackedHome(tabId) {
  try {
    const tab = await chrome.tabs.get(tabId);
    const window = await chrome.windows.get(tab.windowId);
    if (window.type !== "popup") return null;
    const normal = await chrome.windows.getLastFocused({ windowTypes: ["normal"] });
    return { windowId: normal.id, index: -1, autoLive: false };
  } catch {
    return null;
  }
}

export async function returnTab(tabId) {
  const home = await updatePopouts(popouts => {
    const found = popouts[tabId];
    delete popouts[tabId];
    return found;
  }) ?? await untrackedHome(tabId);
  if (!home) return { ok: false, code: "popout-missing" };

  try {
    const tab = await chrome.tabs.get(tabId);
    const entry = await scanTab(tab);
    for (const source of entry.sources.filter(item => item.fill)) {
      await inSource(source, { action: "close" });
      if (source.frameId > 0 && source.frameUrl) await releaseFrame(tabId, source.frameUrl);
    }
    if (home.autoLive) await setFeature(tabId, "stayLive", false);
    let target = home.windowId;
    try {
      await chrome.windows.get(target);
    } catch {
      target = null;
    }
    if (target === null) {
      await chrome.windows.create({ tabId, focused: true });
    } else {
      await chrome.tabs.move(tabId, { windowId: target, index: home.index }).catch(() =>
        chrome.tabs.move(tabId, { windowId: target, index: -1 }));
      await chrome.tabs.update(tabId, { active: true });
      await chrome.windows.update(target, { focused: true }).catch(() => {});
    }
  } catch {
    return { ok: false, code: "stale" };
  }
  void record("popout-return", { ok: true, code: "popout-returned" });
  return { ok: true, code: "popout-returned" };
}

export async function fillWindow(source, settings) {
  const result = await act(source, "fill", settings);
  if (!result.ok) return result;
  if (result.code === "fill-open" && settings.fillBrowserFullscreen) await enterWindowFullscreen(source.windowId);
  if (result.code === "fill-closed") await leaveWindowFullscreen(source.windowId);
  return result;
}

// Where a popped-out tab's video is, so closing its window can reopen it there.
export function notePopoutTime(tabId, time, url) {
  return updatePopouts(popouts => {
    if (!popouts[tabId]) return;
    popouts[tabId].time = time;
    if (/^(?:https?|file):/i.test(url ?? "")) popouts[tabId].url = url;
  });
}

// Closing a pop-out window closes its tab with it, which would lose the video.
// The page reopens in its original window and position instead, and the video
// resumes where it was. Each record is taken once, whichever event arrives first.
async function reopen(match) {
  const homes = await updatePopouts(popouts => {
    const taken = [];
    for (const [tabId, home] of Object.entries(popouts)) {
      if (!match(Number(tabId), home)) continue;
      taken.push(home);
      delete popouts[tabId];
    }
    return taken;
  });
  for (const home of homes) {
    if (!/^(?:https?|file):/i.test(home.url ?? "")) continue;
    let windowId = home.windowId;
    try {
      await chrome.windows.get(windowId);
    } catch {
      windowId = undefined;
    }
    try {
      const tab = await chrome.tabs.create({ url: home.url, active: true, ...(windowId ? { windowId, index: home.index } : {}) });
      if (windowId) await chrome.windows.update(windowId, { focused: true }).catch(() => {});
      if (Number.isFinite(home.time) && home.time > 2) {
        await withState(async () => {
          const pending = (await chrome.storage.session.get(RESUME))[RESUME] ?? {};
          pending[tab.id] = home.time;
          await chrome.storage.session.set({ [RESUME]: pending });
        });
      }
      void record("popout-closed", { ok: true, code: "popout-reopened" });
    } catch { /* The page can't be reopened, for example a restricted page. */ }
  }
}

export function forgetWindow(windowId) {
  return reopen((tabId, home) => home.popoutWindowId === windowId);
}

export function forgetTab(tabId) {
  return reopen(id => id === tabId);
}

// The reopened page seeks its video back to where the pop-out was, once it is ready.
export async function resumePopout(tab) {
  const waiting = (await chrome.storage.session.get(RESUME).catch(() => ({})))[RESUME];
  if (!waiting || !(tab.id in waiting)) return;
  const time = await withState(async () => {
    const pending = (await chrome.storage.session.get(RESUME))[RESUME] ?? {};
    const value = pending[tab.id];
    if (value === undefined) return undefined;
    delete pending[tab.id];
    await chrome.storage.session.set({ [RESUME]: pending });
    return value;
  });
  if (time === undefined) return;
  for (let attempt = 0; attempt < 8; attempt++) {
    const entry = await scanTab(tab).catch(() => null);
    const video = entry?.sources.find(source => source.kind === "video" && source.ready && source.seekable && source.duration);
    if (video) {
      await control(video, "seek", { absolute: Math.min(time, video.duration - 1) });
      return;
    }
    await new Promise(resolve => setTimeout(resolve, 1500));
  }
}

// Browser fullscreen is a window state, so it survives switching tabs. It is
// only entered on request, and the previous state is restored when fill ends.
export async function enterWindowFullscreen(windowId) {
  try {
    const window = await chrome.windows.get(windowId);
    if (window.state === "fullscreen") return;
    const saved = (await chrome.storage.session.get(FULLSCREEN))[FULLSCREEN] ?? {};
    saved[windowId] = window.state ?? "normal";
    await chrome.storage.session.set({ [FULLSCREEN]: saved });
    await chrome.windows.update(windowId, { state: "fullscreen" });
  } catch { /* The window closed or cannot change state. */ }
}

export async function leaveWindowFullscreen(windowId) {
  try {
    const saved = (await chrome.storage.session.get(FULLSCREEN))[FULLSCREEN] ?? {};
    if (!(windowId in saved)) return;
    const state = saved[windowId];
    delete saved[windowId];
    await chrome.storage.session.set({ [FULLSCREEN]: saved });
    await chrome.windows.update(windowId, { state });
  } catch { /* The window closed. */ }
}
