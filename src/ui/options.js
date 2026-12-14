import { browserShortcutsUrl, cleanSettings, defaults, getSettings, readLog } from "../core/browser.js";
import "./tips.js";

const form = document.getElementById("preferences");
const status = document.getElementById("save-status");
const normalizeHost = globalThis.elsepanePiPHost;
let current = { ...defaults };
let statusTimer;

const platform = navigator.userAgentData?.platform ?? navigator.platform;
if (/mac/i.test(platform)) document.getElementById("primary-option").textContent = "Control or Command + Shift";
document.getElementById("version").textContent = "Version " + chrome.runtime.getManifest().version;

function say(text, problem = false) {
  clearTimeout(statusTimer);
  status.textContent = text;
  status.classList.toggle("error", problem);
  if (text) statusTimer = setTimeout(() => { status.textContent = ""; }, problem ? 6000 : 2600);
}

// The row that was just changed confirms it was saved.
let changedRow = null;
function confirmRow() {
  const row = changedRow;
  changedRow = null;
  if (!row?.isConnected) return;
  row.removeAttribute("data-saved");
  void row.offsetWidth;
  row.setAttribute("data-saved", "true");
  setTimeout(() => row.removeAttribute("data-saved"), 900);
}

function field(name) {
  return form.elements.namedItem(name);
}

function show(settings) {
  for (const box of form.querySelectorAll('input[name="playerButtons"]')) box.checked = settings.playerButtons.includes(box.value);
  for (const [name, value] of Object.entries(settings)) {
    if (name === "playerButtons") continue;
    const input = field(name);
    if (!input) continue;
    if (input.type === "checkbox") input.checked = Boolean(value);
    else if (Array.isArray(value)) input.value = value.join("\n");
    else input.value = String(value);
  }
  field("numberModifier").disabled = !settings.enableTabShortcuts;
  field("fullscreenSites").disabled = settings.fullscreenMode !== "sites";
  field("autoFloatSkip").disabled = settings.autoFloat === "never";
}

async function showSpeeds() {
  const speeds = (await chrome.storage.local.get("siteSpeeds").catch(() => ({}))).siteSpeeds ?? {};
  const count = Object.keys(speeds).length;
  document.getElementById("speed-count").textContent = count
    ? `${count} ${count === 1 ? "site has" : "sites have"} a remembered speed. Kept on this device only.`
    : "No site has a remembered speed yet. Kept on this device only.";
  document.getElementById("forget-speeds").disabled = !count;
}

// Entries may be separated by new lines, commas, or spaces, and may be pasted
// as full addresses. Anything that is not a hostname is reported, not saved.
function parseSites(text) {
  const accepted = [];
  const rejected = [];
  for (const raw of text.split(/[\s,;]+/).filter(Boolean)) {
    let candidate = raw;
    try { candidate = new URL(/^[a-z]+:\/\//i.test(raw) ? raw : `https://${raw}`).hostname; } catch { /* kept as typed */ }
    const host = normalizeHost(candidate);
    if (host) accepted.push(host);
    else rejected.push(raw);
  }
  return { accepted: [...new Set(accepted)], rejected };
}

function describeCommands(commands) {
  const row = (label, shortcut) => {
    const item = document.createElement("div");
    const name = document.createElement("span");
    name.textContent = label;
    const key = document.createElement(shortcut ? "kbd" : "span");
    key.textContent = shortcut || "Not set";
    if (!shortcut) key.className = "unset";
    item.append(name, key);
    return item;
  };
  // Show shortcuts in the order the manifest declares them, which groups related actions.
  const order = Object.keys(chrome.runtime.getManifest().commands ?? {});
  const named = commands.filter(command => !/^pip-tab-\d$/.test(command.name))
    .sort((a, b) => order.indexOf(a.name) - order.indexOf(b.name));
  document.getElementById("commands").replaceChildren(...named.map(command =>
    row(command.name === "_execute_action" ? "Open the elsepane PiP panel" : command.description || command.name, command.shortcut)));
  document.getElementById("number-commands").replaceChildren(...commands
    .filter(command => /^pip-tab-\d$/.test(command.name))
    .map(command => row("Tab " + command.name.slice(-1), command.shortcut)));
}

async function refreshCommands() {
  try {
    describeCommands(await chrome.commands.getAll());
  } catch {
    say("Couldn’t read browser shortcut assignments.", true);
  }
}

async function save(values) {
  const next = cleanSettings({ ...current, ...values });
  try {
    await chrome.storage.sync.set(next);
    current = next;
    show(current);
    confirmRow();
    say("Saved");
  } catch {
    changedRow = null;
    say("Couldn’t save. Check your browser’s sync storage and try again.", true);
    show(current);
  }
}

form.addEventListener("submit", event => event.preventDefault());
form.addEventListener("change", event => {
  const input = event.target;
  const { name, type } = input;
  if (!Object.hasOwn(defaults, name)) return;
  changedRow = input.closest(".setting, .sites");
  if (name === "playerButtons") {
    return void save({ playerButtons: [...form.querySelectorAll('input[name="playerButtons"]:checked')].map(box => box.value) });
  }
  if (type === "checkbox") return void save({ [name]: input.checked });
  if (input.hasAttribute("data-sites")) {
    const { accepted, rejected } = parseSites(input.value);
    document.getElementById("note-" + name).textContent = rejected.length ? "Ignored, not a site name: " + rejected.join(", ") : "";
    return void save({ [name]: accepted });
  }
  if (type === "number") return void save({ [name]: Math.round(Number(input.value)) });
  void save({ [name]: input.hasAttribute("data-number") ? Number(input.value) : input.value });
});

document.getElementById("open-shortcuts").addEventListener("click", () =>
  void chrome.tabs.create({ url: browserShortcutsUrl() }));
// Reset asks twice in place, so there is no browser dialog and no accidental click.
const resetButton = document.getElementById("reset");
let resetTimer;
function disarmReset() {
  clearTimeout(resetTimer);
  resetButton.removeAttribute("data-armed");
  resetButton.textContent = "Reset settings";
}
resetButton.addEventListener("click", () => {
  if (resetButton.dataset.armed) {
    disarmReset();
    changedRow = resetButton.closest(".setting");
    void save({ ...defaults });
    return;
  }
  resetButton.dataset.armed = "true";
  resetButton.textContent = "Click again to reset";
  resetTimer = setTimeout(disarmReset, 4000);
});
resetButton.addEventListener("blur", disarmReset);

document.getElementById("forget-speeds").addEventListener("click", async () => {
  changedRow = document.getElementById("forget-speeds").closest(".setting");
  await chrome.storage.local.remove("siteSpeeds").catch(() => {});
  confirmRow();
  say("Remembered speeds cleared");
  void showSpeeds();
});

document.getElementById("export").addEventListener("click", () => {
  const blob = new Blob([JSON.stringify({ app: "elsepane-pip", version: 1, settings: current }, null, 2)], { type: "application/json" });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = "elsepane-pip-settings.json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  say("Backup downloaded");
});
document.getElementById("import").addEventListener("click", () => document.getElementById("import-file").click());
document.getElementById("import-file").addEventListener("change", async event => {
  const [file] = event.target.files;
  event.target.value = "";
  if (!file || file.size > 100_000) return say("That file isn’t a settings backup.", true);
  try {
    const data = JSON.parse(await file.text());
    if (data?.app !== "elsepane-pip" || typeof data.settings !== "object") throw new Error("not a backup");
    changedRow = document.getElementById("import").closest(".setting");
    await save(cleanSettings(data.settings));
    say("Settings imported");
  } catch {
    say("That file isn’t a settings backup.", true);
  }
});

document.getElementById("copy-report").addEventListener("click", async () => {
  const commands = await chrome.commands.getAll().catch(() => []);
  const report = {
    extension: "elsepane PiP " + chrome.runtime.getManifest().version,
    browser: navigator.userAgent,
    platform,
    settings: current,
    shortcuts: Object.fromEntries(commands.map(command => [command.name, command.shortcut || null])),
    recent: await readLog()
  };
  try {
    await navigator.clipboard.writeText(JSON.stringify(report, null, 2));
    const button = document.getElementById("copy-report");
    button.textContent = "Copied";
    button.dataset.state = "done";
    setTimeout(() => { button.textContent = "Copy report"; button.removeAttribute("data-state"); }, 1600);
    say("Report copied. It has no addresses or page content.");
  } catch {
    say("Couldn’t copy to the clipboard.", true);
  }
});

window.addEventListener("focus", () => void refreshCommands());
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes.siteSpeeds) void showSpeeds();
  if (area !== "sync") return;
  const next = { ...current };
  for (const key of Object.keys(defaults)) if (changes[key]) next[key] = changes[key].newValue ?? defaults[key];
  current = cleanSettings(next);
  show(current);
});

current = await getSettings().catch(() => ({ ...defaults }));
show(current);
void refreshCommands();
void showSpeeds();
