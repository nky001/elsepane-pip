import {
  act, browserShortcutsUrl, cleanSettings, control, defaults, digitFor, focusTab, getSettings, inventory, isLive, isPinned,
  messageFor, nextSpeed, noSource, readFeatures, readPins, readSource, setFeature, SPEED_STEPS, smartVideo, togglePin, toggleStream
} from "../core/browser.js";
import { readPopouts } from "../core/windows.js";
import "./tips.js";

const $ = id => document.getElementById(id);
const extensionOrigin = chrome.runtime.getURL("");
const POLL_MS = 1500;

const ICONS = {
  play: ["M8 5.5v13l10-6.5z"],
  pause: ["M8.5 5v14M15.5 5v14"],
  volume: ["M4 9.5v5h3.5L12 18.5v-13L7.5 9.5H4z", "M15.5 9a4 4 0 0 1 0 6"],
  mute: ["M4 9.5v5h3.5L12 18.5v-13L7.5 9.5H4z", "M16 9.5l4.5 5M20.5 9.5l-4.5 5"],
  float: ["M3.5 5.5h17v13h-17z", "M12.5 12h6v4.5h-6z"],
  popout: ["M14 4.5h5.5V10", "M19.5 4.5l-8 8", "M10 6.5H5.5v12h12V14"],
  fill: ["M4 9V4h5", "M20 9V4h-5", "M4 15v5h5", "M20 15v5h-5"],
  dock: ["M3.5 5h17v14h-17z", "M3.5 9h17", "M14 14.5h3.5"],
  headphones: ["M4.5 14v-2a7.5 7.5 0 0 1 15 0v2", "M4.5 14H8v5H4.5z", "M16 14h3.5v5H16z"],
  captions: ["M3.5 6h17v12h-17z", "M7 11h3M14 11h3M7 14.5h6"],
  pin: ["M9 4.5h6l-1 5.5 3 3.5H7l3-3.5L9 4.5z", "M12 13.5v6"],
  tab: ["M13 5h6v6", "M19 5l-9 9", "M18 14v4a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h4"],
  refresh: ["M19 6v4.5h-4.5", "M5 18v-4.5h4.5", "M6.5 9a6.5 6.5 0 0 1 11-1.5L19 10.5M5 13.5l1.5 3A6.5 6.5 0 0 0 17.5 15"],
  settings: ["M4 7h16M4 17h16", "M9 4.5a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5z", "M15 14.5a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5z"],
  search: ["M10.5 5a5.5 5.5 0 1 1 0 11 5.5 5.5 0 0 1 0-11z", "M15 15l4 4"],
  image: ["M4 5h16v14H4z", "M4 16l5-5 4 4 3-3 4 4"],
  canvas: ["M4 4.5h16v15H4z", "M7.5 15.5l3-7 3 5 2-3 2 5"],
  video: ["M3.5 6h12v12h-12z", "M15.5 10l5-3v10l-5-3"],
  stream: ["M3.5 5.5h17v11h-17z", "M8 20h8M12 16.5V20", "M10.5 9l4 2-4 2z"],
  expand: ["M14 4.5h5.5V10", "M10 19.5H4.5V14", "M19.5 4.5L14 10", "M4.5 19.5L10 14"]
};

const state = {
  settings: defaults, origin: null, entries: [], sources: [], pins: [], features: {}, popouts: {}, popupWindows: new Set(),
  selectedKey: null, scope: "window", loading: false, busy: false, ready: false, windowOrder: new Map(),
  pane: (() => { try { return localStorage.getItem("elsepane.pane") ?? "playback"; } catch { return "playback"; } })()
};
let noticeTimer;

function icon(name) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  for (const d of ICONS[name] ?? []) {
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", d);
    svg.append(path);
  }
  return svg;
}

function h(tag, props = {}, ...children) {
  const element = document.createElement(tag);
  for (const [name, value] of Object.entries(props)) {
    if (value == null || value === false) continue;
    if (name === "class") element.className = value;
    else if (name === "text") element.textContent = value;
    else if (name === "tip") element.dataset.tip = value;
    else if (name === "hint") element.dataset.hint = value;
    else if (name.startsWith("on")) element.addEventListener(name.slice(2), value);
    else element.setAttribute(name, value === true ? "" : String(value));
  }
  element.append(...children.flat().filter(child => child != null && child !== false));
  return element;
}

const sourceOf = key => state.sources.find(source => source.key === key);
const entryOf = source => state.entries.find(entry => entry.tab.id === source.tabId);
const selected = () => sourceOf(state.selectedKey);
const isLocal = entry => entry.tab.windowId === state.origin?.windowId;
// A tab is popped out when it sits in its own small window, recorded or restored by the browser.
const popped = source => Boolean(state.popouts[source.tabId]) || state.popupWindows.has(entryOf(source)?.tab.windowId);

function hostOf(entry) {
  try {
    return new URL(entry.tab.url).hostname.replace(/^www\./, "") || "Local file";
  } catch {
    return "";
  }
}

function slotLabel(entry) {
  if (isLocal(entry)) return { text: String(entry.tab.index + 1), far: false };
  const order = state.windowOrder.get(entry.tab.windowId) ?? 0;
  return { text: String.fromCharCode(65 + Math.min(order, 25)) + (entry.tab.index + 1), far: true };
}

function faviconSrc(entry) {
  try {
    const url = new URL(chrome.runtime.getURL("/_favicon/"));
    url.searchParams.set("pageUrl", entry.tab.url);
    url.searchParams.set("size", "32");
    return url.href;
  } catch {
    return "";
  }
}

function modeText(source) {
  if (source.stream) return source.native ? "Streaming, preview open" : "Streaming";
  if (source.native) return "Floating";
  if (source.fullscreen) return "Full screen";
  if (popped(source)) return "Popped out";
  if (source.fill) return "Filling window";
  if (source.mini) return "Docked";
  if (source.listen === "hidden") return "Picture hidden";
  if (source.listen) return "Audio only";
  if (source.kind === "image") return "GIF image";
  if (source.kind === "canvas") return "Canvas";
  if (!source.ready) return "Waiting for video";
  return source.playing ? "Playing" : "Paused";
}

function clock(seconds) {
  const total = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const rest = String(total % 60).padStart(2, "0");
  return hours ? `${hours}:${String(minutes).padStart(2, "0")}:${rest}` : `${minutes}:${rest}`;
}

function notice(text, problem = false) {
  clearTimeout(noticeTimer);
  const element = $("feedback");
  element.textContent = text;
  element.classList.toggle("error", problem);
  if (text) noticeTimer = setTimeout(() => notice(""), problem ? 7000 : 4500);
}

// The control that started an action shows it working, then confirms or flags the result.
let lastTrigger = null;
for (const type of ["click", "change"]) {
  document.addEventListener(type, event => {
    lastTrigger = event.target.closest?.("button, input.switch, select, input[type=range]") ?? null;
  }, true);
}

// Finds the same control again after the list is rebuilt: same row, same position.
function locate(element) {
  const host = element?.closest("[data-key], #live");
  if (!host) return () => null;
  const key = host.dataset.key ?? null;
  const index = [...host.querySelectorAll("button, input, select")].indexOf(element);
  return () => {
    const next = key ? $("list").querySelector(`[data-key="${CSS.escape(key)}"]`) : $("live");
    return next?.querySelectorAll("button, input, select")[index] ?? null;
  };
}

function settle(element, outcome) {
  if (!element) return;
  element.setAttribute("data-state", outcome);
  setTimeout(() => { if (element.getAttribute("data-state") === outcome) element.removeAttribute("data-state"); }, outcome === "error" ? 1400 : 650);
}

// A change to one player re-reads just that player. Anything that can move a
// tab or change what is floating rescans, since other rows may be affected.
async function commit(work, touch) {
  if (state.busy) return;
  state.busy = true;
  const trigger = lastTrigger?.isConnected ? lastTrigger : null;
  lastTrigger = null;
  trigger?.setAttribute("data-state", "busy");
  const where = locate(trigger);
  let outcome = "done";
  try {
    const result = await work();
    if (result && !result.ok) outcome = "error";
    if (result && (!result.ok || result.code !== "updated")) notice(messageFor(result), !result.ok);
  } catch {
    outcome = "error";
    notice("The browser couldn’t complete this change.", true);
  } finally {
    state.busy = false;
    settle(trigger, outcome);
    const live = touch && sourceOf(touch.key);
    if (live) {
      const update = await readSource(live).catch(() => null);
      if (update) Object.assign(live, update);
      patchRows();
    } else {
      await refresh({ quiet: true });
      // A rescan rebuilds the rows, so the result lands on the matching new control.
      if (trigger && !trigger.isConnected) settle(where(), outcome);
    }
  }
}

// Heavy window operations run in the service worker so they finish even if
// the browser closes this panel while the window opens.
function delegate(op, payload) {
  return chrome.runtime.sendMessage({ action: "op", op, ...payload });
}

const doControl = (source, command, value) => control(source, command, value);

// Rows ---------------------------------------------------------------------

function chipsFor(source, entry) {
  const chips = [];
  if (isPinned(source, state.pins)) chips.push(["Pinned", false, "Shortcuts and the next-video key use this video first"]);
  if (popped(source)) chips.push(["Own window", true, "This tab is in its own window. Return or closing that window puts it back"]);
  if (state.features[source.tabId]?.includes("stayLive")) chips.push(["Stay live", false, "This tab keeps playing and rendering while hidden"]);
  if (source.boost > 1) chips.push([`Boost ${Math.round(source.boost * 100)}%`, false, `Volume is boosted to ${Math.round(source.boost * 100)}%`]);
  if (source.frameId > 0) chips.push(["Embedded", false, "Plays inside an embedded frame on the page"]);
  return chips.map(([label, on, tip]) => h("span", { class: on ? "chip on" : "chip", text: label, tip }));
}

function rowTip(source, entry) {
  const place = slotLabel(entry);
  const host = hostOf(entry);
  const facts = [modeText(source)];
  if (source.width && source.height) facts.push(`${source.width}×${source.height}`);
  if (source.duration && Number.isFinite(source.duration)) facts.push(clock(source.duration));
  return [
    h("strong", { text: source.title || "Untitled" }),
    h("span", { text: `${host ? host + " · " : ""}${place.far ? `Window ${place.text[0]}, tab ${place.text.slice(1)}` : `Tab ${place.text}`}` }),
    h("span", { text: facts.join(" · ") }),
    h("span", { class: "tip-note", text: "Click for controls. Double-click to float." })
  ];
}

// The site's own icon, from the browser's favicon cache. A generic mark stands in when there is none.
function faviconFor(source) {
  const fallback = () => h("span", { class: "favicon favicon-fallback" }, icon(source.kind === "video" ? "video" : source.kind));
  const entry = entryOf(source);
  const url = entry ? faviconSrc(entry) : "";
  if (!url) return fallback();
  const image = h("img", { class: "favicon", src: url, alt: "", width: 16, height: 16 });
  image.addEventListener("error", () => image.replaceWith(fallback()), { once: true });
  return image;
}

function buildRow(source) {
  const entry = entryOf(source);
  const slot = slotLabel(entry);
  const favicon = faviconFor(source);

  const title = h("span", { class: "row-title" });
  const sub = h("span", { class: "row-sub" });
  const slotName = slot.far ? `Window ${slot.text[0]}, tab ${slot.text.slice(1)}` : `Tab ${slot.text}`;
  const main = h("button", { type: "button", class: "row-main", "aria-expanded": "false" },
    h("span", { class: slot.far ? "slot far" : "slot", text: slot.text, "aria-label": slotName,
      tip: slot.far ? `${slotName}, in another window` : `${slotName}. Press ${slot.text} to float it`,
      hint: slot.far ? undefined : slot.text }),
    favicon,
    h("span", { class: "row-text" }, title, sub));
  main.addEventListener("click", () => selectSource(source.key, { toggle: true }));
  main.addEventListener("dblclick", () => void commit(() => floatOrClose(source)));

  const playButton = h("button", { type: "button", class: "icon-button", tip: "Play", hint: "P" });
  const muteButton = h("button", { type: "button", class: "icon-button", tip: "Mute", hint: "M" });
  const floatButton = h("button", { type: "button", class: "icon-button", tip: "Float this video", hint: "Enter" });
  playButton.addEventListener("click", () => void commit(() => doControl(source, "play"), source));
  muteButton.addEventListener("click", () => void commit(() => doControl(source, "mute"), source));
  floatButton.addEventListener("click", () => void commit(() => floatOrClose(source)));
  const actions = h("div", { class: "row-actions" });
  if (source.kind === "video") actions.append(playButton, muteButton);
  actions.append(floatButton);

  const progress = h("div", { class: "row-progress" }, h("i"));
  const li = h("li", { class: "row", "data-key": source.key }, h("div", { class: "row-head" }, main, actions), progress);
  let detail;

  li.patch = () => {
    const current = sourceOf(source.key) ?? source;
    const live = isLive(current);
    li.dataset.live = String(live);
    li.dataset.selected = String(state.selectedKey === current.key);
    main.setAttribute("aria-expanded", String(state.selectedKey === current.key));
    title.textContent = current.title;
    main.tipContent = () => rowTip(sourceOf(source.key) ?? current, entry);
    sub.replaceChildren(h("span", { class: "host", text: hostOf(entry) }), h("span", { class: "state", text: modeText(current) }),
      ...chipsFor(current, entry));
    playButton.replaceChildren(icon(current.playing ? "pause" : "play"));
    playButton.setAttribute("aria-label", current.playing ? "Pause" : "Play");
    playButton.dataset.tip = current.playing ? "Pause" : "Play";
    playButton.disabled = !current.ready || current.listen === "stream";
    muteButton.replaceChildren(icon(current.muted ? "mute" : "volume"));
    muteButton.setAttribute("aria-label", current.muted ? "Unmute" : "Mute");
    muteButton.dataset.tip = current.muted ? "Unmute" : "Mute";
    floatButton.replaceChildren(icon("float"));
    floatButton.setAttribute("aria-label", current.native ? "Close floating video" : "Float video");
    floatButton.dataset.tip = current.native ? "Close the floating video" : "Float this video";
    floatButton.setAttribute("aria-pressed", String(current.native));
    floatButton.disabled = !current.ready && !current.native;
    const fraction = current.duration && current.seekable ? Math.min(1, current.time / current.duration) : 0;
    progress.hidden = !fraction;
    progress.firstChild.style.setProperty("--progress", `${(fraction * 100).toFixed(1)}%`);
    const open = state.selectedKey === current.key;
    if (open && !detail) {
      detail = buildDetail(current);
      li.append(detail.element);
    } else if (!open && detail) {
      detail.element.remove();
      detail = null;
    }
    detail?.patch();
  };
  return li;
}

function floatOrClose(source) {
  return act(source, "native", state.settings);
}

// Detail panel ---------------------------------------------------------------

function modeButton(name, label, handler, tip, touch, hint) {
  const button = h("button", { type: "button", class: "button", tip, hint }, icon(name), h("span", { text: label }));
  button.addEventListener("click", () => void commit(handler, touch?.()));
  return button;
}

function siteOf(entry) {
  try {
    const url = new URL(entry?.tab.url);
    return /^https?:$/.test(url.protocol) ? url.hostname.toLowerCase() : "";
  } catch {
    return "";
  }
}

const skipsAutoFloat = site => state.settings.autoFloatSkip.some(item => site === item || site.endsWith("." + item));

// Each site can opt out of automatic floating without opening Settings.
async function setAutoFloat(site, on) {
  const host = globalThis.elsepanePiPHost(site);
  if (!host) return { ok: false, code: "restricted" };
  const rest = state.settings.autoFloatSkip.filter(item => !(host === item || host.endsWith("." + item)));
  const autoFloatSkip = on ? rest : [...rest, host];
  await chrome.storage.sync.set(cleanSettings({ ...state.settings, autoFloatSkip }));
  state.settings = { ...state.settings, autoFloatSkip };
  return { ok: true, code: on ? "auto-float-on" : "auto-float-off" };
}

function toggleRow(label, hint, handler) {
  const input = h("input", { type: "checkbox", class: "switch", role: "switch" });
  input.addEventListener("change", () => void commit(() => handler(input.checked)));
  const row = h("label", { class: "toggle" }, h("span", {}, h("strong", { text: label }), h("small", { text: hint })), input);
  return { row, input };
}

function buildDetail(initial) {
  const source = () => sourceOf(initial.key) ?? initial;
  const video = initial.kind === "video";
  const element = h("div", { class: "detail" });
  const patchers = [];
  const panes = { playback: h("div", { class: "pane" }), sound: h("div", { class: "pane" }), more: h("div", { class: "pane" }) };

  if (video) {
    const seek = h("input", { type: "range", min: 0, max: 100, step: 1, value: 0, "aria-label": "Playback position", tip: "Drag to seek" });
    const time = h("span", { class: "time" });
    seek.addEventListener("input", () => { time.textContent = `${clock(Number(seek.value))} / ${clock(source().duration ?? 0)}`; });
    seek.addEventListener("change", () => void commit(() => doControl(source(), "seek", { absolute: Number(seek.value) }), source()));
    const seekLine = h("div", { class: "detail-line" }, seek, time);

    const volume = h("input", { type: "range", min: 0, max: 100, step: 1, value: 100, "aria-label": "Volume", tip: "Volume. Boost goes further, below" });
    const volumeOut = h("output", { text: "100" });
    volume.addEventListener("input", () => { volumeOut.textContent = volume.value; });
    volume.addEventListener("change", () => void commit(() => doControl(source(), "volume", Number(volume.value) / 100), source()));
    const volumeButton = h("button", { type: "button", class: "icon-button", tip: "Mute", hint: "M" });
    volumeButton.addEventListener("click", () => void commit(() => doControl(source(), "mute"), source()));
    const volumeLine = h("div", { class: "detail-line" }, volumeButton, volume, volumeOut);

    const speed = h("select", { "aria-label": "Playback speed", tip: "Playback speed. [ and ] step it, \\ resets. Remembered per site" });
    speed.addEventListener("change", () => void commit(() => doControl(source(), "speed", Number(speed.value)), source()));
    const back = h("button", { type: "button", class: "button", "aria-label": `Back ${state.settings.seekStep} seconds`, tip: `Skip back ${state.settings.seekStep} seconds`, text: `−${state.settings.seekStep}s` });
    const forward = h("button", { type: "button", class: "button", "aria-label": `Forward ${state.settings.seekStep} seconds`, tip: `Skip forward ${state.settings.seekStep} seconds`, text: `+${state.settings.seekStep}s` });
    back.addEventListener("click", () => void commit(() => doControl(source(), "seek", { offset: -state.settings.seekStep }), source()));
    forward.addEventListener("click", () => void commit(() => doControl(source(), "seek", { offset: state.settings.seekStep }), source()));
    const speedLine = h("div", { class: "detail-line" }, back, forward, h("span", { style: "flex:1" }), speed);

    // Loop a section, stop later, or keep a frame.
    const loopA = h("button", { type: "button", class: "button", text: "A", "aria-label": "Set loop start", tip: "Set where the loop starts: the current moment" });
    const loopB = h("button", { type: "button", class: "button", text: "B", "aria-label": "Set loop end", tip: "Set where the loop ends and start repeating the section" });
    const loopClear = h("button", { type: "button", class: "button", text: "Clear", tip: "Stop looping" });
    const loopText = h("span", { class: "tool-text" });
    loopA.addEventListener("click", () => void commit(() => doControl(source(), "loop", "a"), source()));
    loopB.addEventListener("click", () => void commit(() => doControl(source(), "loop", "b"), source()));
    loopClear.addEventListener("click", () => void commit(() => doControl(source(), "loop", "clear"), source()));
    const loopLine = h("div", { class: "detail-line tool" }, h("strong", { text: "Loop" }), loopText, loopA, loopB, loopClear);
    const sleep = h("select", { "aria-label": "Sleep timer", tip: "Stop playback later. The sound fades out over the last few seconds" },
      ...[["0", "Off"], ["15", "In 15 minutes"], ["30", "In 30 minutes"], ["60", "In 1 hour"], ["end", "At the end of this video"]]
        .map(([value, text]) => new Option(text, value)));
    sleep.addEventListener("change", () => void commit(() => doControl(source(), "sleep", sleep.value === "end" ? "end" : Number(sleep.value)), source()));
    const sleepText = h("span", { class: "tool-text" });
    const snapshot = h("button", { type: "button", class: "button", text: "Save frame", tip: "Save the current frame as an image in your downloads" });
    snapshot.addEventListener("click", () => void commit(() => doControl(source(), "snapshot"), source()));
    const sleepLine = h("div", { class: "detail-line tool" }, h("strong", { text: "Sleep" }), sleepText, sleep, snapshot);

    // Volume boost sits right under the volume slider, with one-tap levels.
    const boostMax = () => state.settings.boostMax;
    const level = h("input", { type: "range", min: 1, max: boostMax(), step: 0.25, value: 1, "aria-label": "Volume boost level",
      tip: "Drag past 100% to make quiet video louder" });
    const boostOut = h("output", { class: "boost-out", text: "Off" });
    const presetButtons = [1, 2, 4, 6, 10].map(gain => {
      const button = h("button", { type: "button", "aria-pressed": "false", text: gain === 1 ? "Off" : `${gain * 100}%`,
        tip: gain === 1 ? "Back to the video’s own volume" : `Boost the sound to ${gain * 100}%` });
      button.dataset.gain = String(gain);
      return button;
    });
    const presets = h("div", { class: "segmented boost-presets", role: "group", "aria-label": "Boost level" }, ...presetButtons);
    const limiter = h("input", { type: "checkbox", class: "switch", role: "switch", "aria-label": "Limiter" });
    const clarity = h("input", { type: "checkbox", class: "switch", role: "switch", "aria-label": "Voice clarity" });
    const night = h("input", { type: "checkbox", class: "switch", role: "switch", "aria-label": "Night mode" });
    const silence = h("input", { type: "checkbox", class: "switch", role: "switch", "aria-label": "Skip silence" });
    night.addEventListener("change", () => void commit(() => doControl(source(), "night", night.checked), source()));
    silence.addEventListener("change", () => void commit(() => doControl(source(), "silence", silence.checked), source()));
    const silenceSaved = h("span", { class: "tool-text" });
    const boostNote = h("p", { class: "boost-note" });
    const setBoost = gain => void commit(() => doControl(source(), "boost", {
      gain, limiter: limiter.checked, clarity: clarity.checked
    }), source());
    level.addEventListener("input", () => { boostOut.textContent = Number(level.value) === 1 ? "Off" : `${Math.round(level.value * 100)}%`; });
    level.addEventListener("change", () => setBoost(Number(level.value)));
    presets.addEventListener("click", event => {
      const button = event.target.closest("button[data-gain]");
      if (button) setBoost(Number(button.dataset.gain));
    });
    limiter.addEventListener("change", () => setBoost(Number(level.value)));
    clarity.addEventListener("change", () => setBoost(Number(level.value)));
    const option = (input, name, tip) => h("label", { class: "boost-option", tip }, input, h("span", { text: name }));
    const boostBlock = h("div", { class: "boost" },
      h("div", { class: "boost-head" }, h("strong", { text: "Volume boost" }), boostOut),
      presets,
      h("div", { class: "detail-line" }, level),
      h("div", { class: "boost-options" },
        option(limiter, "Limiter", "Compresses peaks so loud sounds stay clean instead of distorting"),
        option(clarity, "Voice clarity", "Trims low rumble and lifts speech. Helps quiet dialogue")),
      boostNote);
    const listening = h("div", { class: "boost" },
      h("div", { class: "boost-head" }, h("strong", { text: "Listening" }), silenceSaved),
      h("div", { class: "boost-options" },
        option(night, "Night mode", "Evens out loudness: quiet dialogue comes up and sudden loud scenes come down"),
        option(silence, "Skip silence", "Plays pauses and quiet stretches fast, and returns to your speed the moment someone speaks")));

    panes.playback.append(seekLine, speedLine, loopLine, sleepLine);
    panes.sound.append(volumeLine, boostBlock, listening);
    patchers.push(current => {
      seekLine.hidden = !current.duration || !current.seekable;
      seek.max = String(Math.ceil(current.duration ?? 1));
      if (document.activeElement !== seek) seek.value = String(Math.floor(current.time));
      time.textContent = `${clock(current.time)} / ${clock(current.duration ?? 0)}`;
      volumeButton.replaceChildren(icon(current.muted ? "mute" : "volume"));
      volumeButton.setAttribute("aria-label", current.muted ? "Unmute" : "Mute");
      volumeButton.dataset.tip = current.muted ? "Unmute" : "Mute";
      if (document.activeElement !== volume) {
        volume.value = String(Math.round((current.muted ? 0 : current.volume) * 100));
        volumeOut.textContent = volume.value;
      }
      for (const button of presetButtons) {
        const gain = Number(button.dataset.gain);
        button.hidden = gain > boostMax();
        button.setAttribute("aria-pressed", String(Math.abs(current.boost - gain) < 0.01));
      }
      level.max = String(boostMax());
      if (document.activeElement !== level) {
        level.value = String(Math.min(current.boost, boostMax()));
        boostOut.textContent = current.boost > 1 ? `${Math.round(current.boost * 100)}%` : "Off";
      }
      if (document.activeElement !== limiter) limiter.checked = current.boost > 1 ? current.boostLimiter : state.settings.boostLimiter;
      if (document.activeElement !== clarity) clarity.checked = current.boost > 1 ? current.boostClarity : state.settings.boostClarity;
      level.disabled = limiter.disabled = clarity.disabled = !current.canBoost;
      for (const button of presetButtons) button.disabled = !current.canBoost;
      boostNote.hidden = current.canBoost;
      boostNote.textContent = "This player can’t be boosted. Protected video and audio from another site are excluded.";
      back.disabled = forward.disabled = !current.seekable;
      if (document.activeElement !== night) night.checked = Boolean(current.night);
      if (document.activeElement !== silence) silence.checked = Boolean(current.skipSilence);
      night.disabled = silence.disabled = !current.canBoost;
      silenceSaved.textContent = current.skipSilence ? `Saved ${clock(current.silenceSaved ?? 0)}` : "";
      const looping = current.loopB !== null && current.loopB !== undefined;
      loopText.textContent = looping ? `${clock(current.loopA)}–${clock(current.loopB)}` : current.loopA !== null && current.loopA !== undefined ? `From ${clock(current.loopA)}` : "Off";
      loopA.setAttribute("aria-pressed", String(current.loopA != null && !looping));
      loopB.setAttribute("aria-pressed", String(looping));
      loopClear.disabled = current.loopA == null;
      loopA.disabled = loopB.disabled = !current.seekable;
      sleepText.textContent = current.sleep != null ? (current.sleep >= 60 ? `${Math.ceil(current.sleep / 60)} min left` : `${Math.ceil(current.sleep)} s left`) : "";
      if (document.activeElement !== sleep && current.sleep == null) sleep.value = "0";
      speed.disabled = current.listen === "stream";
      const values = [...new Set([...SPEED_STEPS, current.speed])].sort((a, b) => a - b);
      if (document.activeElement !== speed) {
        if (speed.options.length !== values.length) speed.replaceChildren(...values.map(value => new Option(`${value}×`, value)));
        speed.value = String(current.speed);
      }
    });
  }

  // The four ways to watch stay in one row. Everything else sits behind tabs.
  const primary = h("div", { class: "primary" });
  const buttons = {
    float: modeButton("float", "Float", () => floatOrClose(source()),
      "Moves the video into a floating window with controls and captions. The page shows where it went", undefined, "Enter")
  };
  if (video) {
    buttons.stream = modeButton("stream", "Stream", () => toggleStream(source(), state.settings),
      "For sharing this tab in a call. The tab keeps showing the full video to viewers, and you watch a copy in a floating window", undefined, "S");
  }
  buttons.popout = modeButton("popout", "Pop out", () => popped(source())
    ? delegate("return", { tabId: initial.tabId }) : delegate("popout", { source: source() }),
    "Moves the whole tab into its own small window. Return, Esc, or closing that window puts it back", undefined, "O");
  if (video) {
    buttons.full = modeButton("expand", "Full screen", () => act(source(), "fullscreen", state.settings),
      "Shows only the video, across the whole screen. Works for call presentations too. Esc leaves", undefined, "F");
  }
  primary.append(buttons.float, ...(video ? [buttons.stream, buttons.full] : []), buttons.popout);
  element.append(primary);

  const more = h("div", { class: "modes" });
  const extra = {
    pin: modeButton("pin", "Pin", () => togglePin(source()), "Keep this video at the top and let shortcuts use it first", undefined, "I"),
    tab: modeButton("tab", "Go to tab", () => focusTab(initial.tabId, initial.windowId), "Switch to the tab this video plays in")
  };
  if (video) {
    extra.fill = modeButton("fill", "Fill tab", () => delegate("fill", { source: source() }),
      "Fills this tab with the video, without full screen, so switching tabs never ends it. Esc brings the page back", undefined, "W");
    extra.dock = modeButton("dock", "Dock", () => act(source(), "mini", state.settings), "Dock a small player inside the page", undefined, "D");
    extra.listen = modeButton("headphones", "Audio only", () => act(source(), "listen", state.settings),
      "Hide the picture and keep the sound. Restore brings it back", undefined, "L");
    extra.captions = modeButton("captions", "Captions", () => doControl(source(), "captions"), "Show or hide the video’s captions", source);
  }
  const order = video ? ["fill", "dock", "listen", "captions", "pin", "tab"] : ["pin", "tab"];
  more.append(...order.map(name => extra[name]));
  panes.more.append(more);

  const toggles = h("div", { class: "toggles" });
  const stay = toggleRow("Stay live in the background", "Stops this page from pausing or blanking when you switch tabs, for example while sharing it.",
    on => setFeature(initial.tabId, "stayLive", on));
  const smooth = toggleRow("Smooth fullscreen", "Makes this page’s fullscreen button fill the window instead, so tab switches never interrupt it.",
    on => setFeature(initial.tabId, "smoothFullscreen", on));
  const site = siteOf(entryOf(initial));
  const leave = toggleRow("Never float on tab switch here", "Stops this site, and the browser, from floating its video when you switch to another tab.",
    on => setAutoFloat(site, !on));
  toggles.append(stay.row, smooth.row);
  if (site) toggles.append(leave.row);
  panes.more.append(toggles);

  // Videos get Playback, Sound and More. Images and canvases only have the More content.
  if (video) {
    const names = { playback: "Playback", sound: "Sound", more: "More" };
    const tabButtons = Object.entries(names).map(([key, label]) => {
      const button = h("button", { type: "button", "aria-pressed": "false", text: label, tip: {
        playback: "Position, skip and speed", sound: "Volume and volume boost", more: "Dock, audio only, captions, pin and page options"
      }[key] });
      button.addEventListener("click", () => showPane(key));
      button.dataset.pane = key;
      return button;
    });
    const showPane = key => {
      state.pane = key;
      try { localStorage.setItem("elsepane.pane", key); } catch { /* Storage can be unavailable. */ }
      for (const button of tabButtons) button.setAttribute("aria-pressed", String(button.dataset.pane === key));
      for (const [name, pane] of Object.entries(panes)) pane.hidden = name !== key;
    };
    element.append(h("div", { class: "segmented pane-tabs", role: "group", "aria-label": "Controls" }, ...tabButtons),
      panes.playback, panes.sound, panes.more);
    showPane(panes[state.pane] ? state.pane : "playback");
  } else {
    element.append(panes.more);
  }

  const label = (button, text) => { button.querySelector("span").textContent = text; };
  const patch = () => {
    const current = source();
    const isPopped = popped(current);
    const pinned = isPinned(current, state.pins);
    label(buttons.float, current.native ? (current.stream ? "Hide preview" : "Close float") : current.stream ? "Preview" : "Float");
    buttons.float.setAttribute("aria-pressed", String(current.native));
    buttons.float.disabled = !current.ready && !current.native;
    label(buttons.popout, isPopped ? "Return" : "Pop out");
    buttons.popout.setAttribute("aria-pressed", String(isPopped));
    label(extra.pin, pinned ? "Unpin" : "Pin");
    extra.pin.setAttribute("aria-pressed", String(pinned));
    if (video) {
      label(buttons.stream, current.stream ? "End stream" : "Stream");
      buttons.stream.setAttribute("aria-pressed", String(Boolean(current.stream)));
      buttons.stream.disabled = !current.stream && (!current.ready || !current.canStream);
      label(buttons.full, current.fullscreen ? "Exit full screen" : "Full screen");
      buttons.full.setAttribute("aria-pressed", String(Boolean(current.fullscreen)));
      buttons.full.disabled = Boolean(current.stream) || (!current.ready && !current.fullscreen);
      label(extra.fill, current.fill ? "Exit fill" : "Fill tab");
      extra.fill.setAttribute("aria-pressed", String(current.fill));
      extra.fill.disabled = (!current.canFill && !current.fill) || Boolean(current.stream);
      label(extra.dock, current.mini ? "Undock" : "Dock");
      extra.dock.setAttribute("aria-pressed", String(current.mini));
      extra.dock.disabled = !current.mini && (!current.ready || !current.canMini);
      label(extra.listen, current.listen ? "Restore" : current.canAudio ? "Audio only" : "Hide picture");
      extra.listen.setAttribute("aria-pressed", String(Boolean(current.listen)));
      extra.listen.disabled = !current.ready && !current.listen;
      extra.captions.setAttribute("aria-pressed", String(current.captionShowing));
      extra.captions.disabled = !current.captions;
    }
    const features = state.features[current.tabId] ?? [];
    stay.input.checked = features.includes("stayLive");
    smooth.input.checked = features.includes("smoothFullscreen");
    const never = state.settings.autoFloat === "never";
    leave.input.checked = never || skipsAutoFloat(site);
    leave.input.disabled = never;
    leave.row.querySelector("small").textContent = never
      ? "Already off for every site. Change it in Settings."
      : "Stops this site, and the browser, from floating its video when you switch to another tab.";
    for (const patcher of patchers) patcher(current);
  };
  return { element, patch };
}

// List -----------------------------------------------------------------------

function visibleSources() {
  const term = $("search").value.trim().toLocaleLowerCase();
  const matches = source => !term || [source.title, entryOf(source)?.tab.title, hostOf(entryOf(source))]
    .some(value => value?.toLocaleLowerCase().includes(term));
  const all = state.sources.filter(matches);
  return [...all.filter(source => isPinned(source, state.pins)), ...all.filter(source => !isPinned(source, state.pins))];
}

function renderList() {
  const list = $("list");
  const focusedKey = list.contains(document.activeElement) ? document.activeElement.closest("[data-key]")?.dataset.key : null;
  if (!state.ready) {
    list.replaceChildren(...[0, 1, 2].map(() => h("li", { class: "row skeleton", "aria-hidden": "true" },
      h("span", { class: "sk sk-slot" }), h("span", { class: "sk-lines" }, h("span", { class: "sk sk-a" }), h("span", { class: "sk sk-b" })))));
    $("empty").hidden = true;
    return;
  }
  const rows = visibleSources().map(source => {
    const li = buildRow(source);
    li.patch();
    return li;
  });
  list.replaceChildren(...rows);
  if (focusedKey) list.querySelector(`[data-key="${CSS.escape(focusedKey)}"] .row-main`)?.focus({ preventScroll: true });

  const empty = $("empty");
  empty.hidden = rows.length > 0;
  if (!rows.length) {
    const restricted = state.entries.find(entry => entry.tab.id === state.origin?.id)?.issue === "restricted";
    empty.replaceChildren(
      h("strong", { text: state.loading ? "Looking for videos" : state.sources.length ? "Nothing matches that filter" : "No videos found" }),
      h("span", { text: state.loading ? "Checking your open tabs." : state.sources.length ? "Clear the filter to see every video." :
        restricted ? "This page is restricted. Open a tab with a video, then refresh." :
        state.scope === "window" ? "Start a video in this window, or search all windows." : "Start a video in any tab, then refresh." }));
  }
  renderLive();
}

function renderLive() {
  const seenTabs = new Set();
  const live = state.sources.filter(source => {
    if (isLive(source)) return true;
    if (!popped(source) || seenTabs.has(source.tabId)) return false;
    seenTabs.add(source.tabId);
    return true;
  });
  const strip = $("live");
  strip.hidden = !live.length;
  strip.replaceChildren(...live.slice(0, 3).map(source => h("div", { class: "live-line" },
    h("span", { class: "live-site" }, faviconFor(source), h("span", { class: "live-dot", "aria-hidden": "true" })),
    h("div", { class: "live-text" }, h("strong", { text: source.title }),
      h("span", { text: [hostOf(entryOf(source)), modeText(source)].filter(Boolean).join(", ") })),
    h("button", { type: "button", class: "icon-button", "aria-label": "Go to source tab", tip: "Go to the tab this plays in",
      onclick: () => void commit(() => focusTab(source.tabId, source.windowId)) }, icon("tab")),
    liveAction(source))));
}

// The one button that undoes what a video is doing, whatever mode it is in.
function liveAction(source) {
  const button = (text, tip, run) => h("button", { type: "button", class: "live-close", text, tip, onclick: () => void commit(run) });
  if (source.stream) return button("End stream", "Return the video to its page and stop the preview", () => toggleStream(source, state.settings));
  if (popped(source) && !source.native) {
    return button("Return", "Put this tab back in its browser window", () => delegate("return", { tabId: source.tabId }));
  }
  if (source.fullscreen) return button("Exit full screen", "Return the video to its page", () => act(source, "fullscreen", state.settings));
  if (source.fill && !source.native) return button("Exit fill", "Return the video to its place on the page", () => act(source, "close", state.settings));
  return button("Close", "Stop floating and return the video to its page", () => act(source, "close", state.settings));
}

function patchRows() {
  for (const li of $("list").children) li.patch?.();
  renderLive();
}

function selectSource(key, { toggle = false } = {}) {
  state.selectedKey = toggle && state.selectedKey === key ? null : key;
  patchRows();
}

// Data -----------------------------------------------------------------------

async function resolveOrigin() {
  let [origin] = await chrome.tabs.query({ active: true, currentWindow: true });
  // In a pop-out or a test tab, the panel's own extension page may be active.
  if (origin?.url?.startsWith(extensionOrigin)) {
    const tabs = await chrome.tabs.query({ currentWindow: true });
    origin = tabs.filter(tab => !tab.url?.startsWith(extensionOrigin))
      .sort((a, b) => b.lastAccessed - a.lastAccessed)[0] ?? origin;
  }
  return origin;
}

async function refresh({ quiet = false } = {}) {
  if (state.loading) return;
  state.loading = true;
  $("refresh").disabled = true;
  if (!quiet) renderList();
  try {
    state.origin ??= await resolveOrigin();
    if (!state.origin) throw new Error("missing active tab");
    const [entries, pins, features, popouts, popupWindows] = await Promise.all([
      inventory(state.origin, state.scope === "all"), readPins(), readFeatures(), readPopouts(),
      chrome.windows.getAll({ windowTypes: ["popup"] }).catch(() => [])
    ]);
    state.popupWindows = new Set(popupWindows.map(window => window.id));
    state.entries = entries;
    state.sources = entries.flatMap(entry => entry.sources);
    state.pins = pins;
    state.features = features;
    state.popouts = popouts;
    state.windowOrder = new Map();
    for (const entry of entries) {
      if (!isLocal(entry) && !state.windowOrder.has(entry.tab.windowId)) state.windowOrder.set(entry.tab.windowId, state.windowOrder.size + 1);
    }
    if (!sourceOf(state.selectedKey)) {
      const originEntry = entries.find(entry => entry.tab.id === state.origin.id);
      state.selectedKey = (state.sources.find(isLive) ?? smartVideo(originEntry?.sources ?? [], state.settings))?.key ?? null;
    }
  } catch {
    if (!quiet) notice("Couldn’t read your tabs. Try refreshing.", true);
  } finally {
    state.loading = false;
    state.ready = true;
    $("refresh").disabled = false;
    renderList();
  }
}

async function poll() {
  if (document.hidden || state.loading || state.busy || !state.ready) return;
  const targets = state.sources.filter(source => source.kind === "video").slice(0, 12);
  const updates = await Promise.all(targets.map(source => readSource(source).catch(() => null)));
  if (state.busy || state.loading) return;
  targets.forEach((source, index) => { if (updates[index]) Object.assign(source, updates[index]); });
  patchRows();
}

// Input ----------------------------------------------------------------------

function setScope(scope) {
  state.scope = scope;
  $("scope-window").setAttribute("aria-pressed", String(scope === "window"));
  $("scope-all").setAttribute("aria-pressed", String(scope === "all"));
  void refresh();
}

$("refresh").append(icon("refresh"));
$("settings").append(icon("settings"));
$("search-icon").append(icon("search"));
$("refresh").addEventListener("click", () => void refresh());
$("settings").addEventListener("click", () => void chrome.runtime.openOptionsPage());
$("shortcuts").addEventListener("click", () => void chrome.tabs.create({ url: browserShortcutsUrl() }));
$("search").addEventListener("input", () => {
  $("search").parentElement.dataset.filled = String(Boolean($("search").value));
  renderList();
});
$("scope-window").addEventListener("click", () => setScope("window"));
$("scope-all").addEventListener("click", () => setScope("all"));

const typing = "input, select, textarea, [contenteditable]";

document.addEventListener("keydown", event => {
  if (!state.ready || event.repeat || event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return;
  const target = event.target;
  const rows = [...$("list").querySelectorAll(".row-main")];
  if (event.key === "/" && !target.matches(typing)) {
    event.preventDefault();
    $("search").focus();
    return;
  }
  if (event.key === "Escape" && target === $("search") && $("search").value) {
    $("search").value = "";
    $("search").parentElement.dataset.filled = "false";
    renderList();
    return;
  }
  if (["ArrowDown", "ArrowUp"].includes(event.key) && !target.matches("input[type=range], select")) {
    const index = rows.indexOf(document.activeElement);
    const next = rows[event.key === "ArrowDown" ? Math.min(rows.length - 1, index + 1) : Math.max(0, index - 1)];
    if (next) {
      event.preventDefault();
      next.focus();
    }
    return;
  }
  if (target.matches(typing) || event.shiftKey) return;

  const digit = digitFor(event);
  if (digit) {
    event.preventDefault();
    const entry = state.entries.find(item => isLocal(item) && item.tab.index === digit - 1);
    const source = entry?.sources.find(item => item.native) ?? smartVideo(entry?.sources ?? [], state.settings);
    if (!source) {
      notice(messageFor(entry ? noSource(entry) : { code: "tab-missing" }), true);
      return;
    }
    selectSource(source.key);
    void commit(() => floatOrClose(source));
    return;
  }

  const focused = document.activeElement?.closest?.("[data-key]");
  const source = (focused && sourceOf(focused.dataset.key)) ?? selected();
  if (!source) return;
  const keys = {
    p: () => doControl(source, "play"),
    m: () => doControl(source, "mute"),
    l: () => act(source, "listen", state.settings),
    d: () => act(source, "mini", state.settings),
    f: () => act(source, "fullscreen", state.settings),
    w: () => delegate("fill", { source }),
    s: () => toggleStream(source, state.settings),
    o: () => popped(source) ? delegate("return", { tabId: source.tabId }) : delegate("popout", { source }),
    i: () => togglePin(source),
    "[": () => doControl(source, "speed", nextSpeed(source.speed, -1)),
    "]": () => doControl(source, "speed", nextSpeed(source.speed, 1)),
    "\\": () => doControl(source, "speed", 1)
  };
  const handler = keys[event.key.toLowerCase()];
  const key = event.key.toLowerCase();
  if (handler && (source.kind === "video" || ["o", "i"].includes(key))) {
    event.preventDefault();
    void commit(handler, ["p", "m", "[", "]", "\\"].includes(key) ? source : undefined);
  } else if (event.key === "Enter" && target.classList.contains("row-main")) {
    event.preventDefault();
    void commit(() => floatOrClose(source));
  }
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "sync") return;
  const next = { ...state.settings };
  for (const key of Object.keys(defaults)) if (changes[key]) next[key] = changes[key].newValue ?? defaults[key];
  state.settings = next;
  patchRows();
});

try {
  state.settings = await getSettings();
} catch {
  // The defaults are usable if settings can't load.
}
state.scope = state.settings.allWindows ? "all" : "window";
$("scope-window").setAttribute("aria-pressed", String(state.scope === "window"));
$("scope-all").setAttribute("aria-pressed", String(state.scope === "all"));
setInterval(() => void poll(), POLL_MS);
void refresh();
