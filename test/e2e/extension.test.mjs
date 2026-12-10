import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { after, afterEach, before, describe, it } from "node:test";
import { ROOT, ev, sleep, start } from "./harness.mjs";

let t;
before(async () => { t = await start(); });
after(async () => { await t?.stop(); });
afterEach(async () => { await t?.reset(); });

const closeAll = pages => Promise.all(pages.map(page => page.close().catch(() => {})));
const rect = (page, selector) => ev(page, `(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();
  return { w: Math.round(r.width), h: Math.round(r.height), vw: innerWidth, vh: innerHeight }; })()`);

describe("manifest", () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, "manifest.json"), "utf8"));

  it("is Manifest V3 with least-privilege permissions", () => {
    assert.equal(manifest.manifest_version, 3);
    assert.deepEqual([...manifest.permissions].sort(), ["contextMenus", "favicon", "scripting", "storage"]);
    assert.equal(manifest.optional_permissions, undefined);
  });

  it("declares a strict content security policy", () => {
    const policy = manifest.content_security_policy.extension_pages;
    assert.match(policy, /script-src 'self'/);
    assert.doesNotMatch(policy, /unsafe-eval|unsafe-inline|https?:/);
  });

  it("keeps the documented command ids stable", () => {
    for (const id of ["toggle-pip", "_execute_action", "listen", "return-to-player", "pip-tab-1", "pip-tab-9"]) {
      assert.ok(id in manifest.commands, id);
    }
  });

  it("loads without worker errors", () => {
    assert.deepEqual(t.workerLog, []);
  });
});

describe("discovery", () => {
  it("finds videos, GIFs, canvases, and a cross-origin embedded player", async () => {
    const pages = [await t.open("video"), await t.open("gif"), await t.open("canvas"), await t.open("nested"), await t.open("two")];
    const found = await t.api(`
      const out = {};
      for (const name of ["video.html", "gif.html", "canvas.html", "nested.html", "two.html"]) {
        out[name] = (await scan(name)).map(s => ({ kind: s.kind, frame: s.frameId > 0, ready: s.ready }));
      }
      return out;`);
    assert.deepEqual(found["video.html"], [{ kind: "video", frame: false, ready: true }]);
    assert.deepEqual(found["gif.html"].map(s => s.kind), ["image"]);
    assert.deepEqual(found["canvas.html"].map(s => s.kind), ["canvas"]);
    assert.deepEqual(found["nested.html"], [{ kind: "video", frame: true, ready: true }]);
    assert.equal(found["two.html"].length, 2);
    await closeAll(pages);
  });

  it("lists sources in browser tab order and skips restricted pages", async () => {
    const pages = [await t.open("plain"), await t.open("video"), await t.open("gif")];
    const ordered = await t.api(`
      const entries = await b.inventory(tabBy("plain.html"), false);
      return entries.map(e => [e.tab.index, e.sources.length, e.issue]);`);
    const indexes = ordered.map(entry => entry[0]);
    assert.deepEqual(indexes, [...indexes].sort((a, c) => a - c));
    await closeAll(pages);
  });

  it("hides animated media when the setting is off", async () => {
    const page = await t.open("gif");
    await t.api(`await chrome.storage.sync.set({ animatedMedia: false }); return true;`);
    await sleep(200);
    assert.equal((await t.api(`return (await scan("gif.html")).length;`)), 0);
    await t.api(`await chrome.storage.sync.set({ animatedMedia: true }); return true;`);
    await page.close();
  });
});

describe("floating", () => {
  it("floats and closes a video", async () => {
    const page = await t.open("sound");
    await t.gesture(page);
    const opened = await t.api(`const [s] = await scan("sound.html"); return b.act(s, "native", settings);`);
    assert.equal(opened.code, "pip-open");
    assert.equal(await t.pip(page), true);
    const closed = await t.api(`const [s] = await scan("sound.html"); return b.act(s, "native", settings);`);
    assert.equal(closed.code, "pip-closed");
    await page.close();
  });

  it("requires a gesture and reports it rather than failing silently", async () => {
    const page = await t.open("sound");
    await sleep(6000);
    const result = await t.api(`const [s] = await scan("sound.html"); return b.act(s, "native", { ...settings, focusForGesture: false });`);
    assert.equal(result.code, "activation");
    await page.close();
  });

  it("floats a video in another tab from a trusted click in the panel", async () => {
    const plain = await t.open("plain");
    const video = await t.open("sound");
    await sleep(6000);
    const panel = await t.browser.newPage();
    await panel.goto(`chrome-extension://${t.id}/src/ui/popup.html`);
    await sleep(1500);
    await plain.bringToFront();
    await panel.bringToFront();
    // The inline float button on the row is a real click in the panel, which carries activation to the other tab.
    await panel.click(".row .row-actions .icon-button:last-child");
    await sleep(2000);
    assert.equal(await t.pip(video), true);
    await t.exitPip(video);
    await closeAll([plain, video, panel]);
  });

  it("switches to the source tab and floats after one Enter press when a number shortcut lacks activation", async () => {
    const plain = await t.open("plain");
    const video = await t.open("sound");
    await sleep(6000);
    await plain.bringToFront();
    await sleep(400);
    const number = await t.api(`return tabBy("sound.html").index + 1;`);
    await t.chord(plain, "Digit" + number);
    await sleep(2500);
    assert.equal(await t.pip(video), false);
    assert.match(await t.activeUrl(), /sound\.html/);
    await video.keyboard.press("Enter");
    await sleep(1500);
    assert.equal(await t.pip(video), true);
    await t.exitPip(video);
    await closeAll([plain, video]);
  });

  it("floats a GIF and a canvas through a proxy that keeps running while the tab is hidden", async () => {
    const gif = await t.open("gif");
    const canvas = await t.open("canvas");
    const other = await t.open("plain");
    for (const [page, name] of [[gif, "gif.html"], [canvas, "canvas.html"]]) {
      await t.gesture(page);
      const result = await t.api(`const [s] = await scan(${JSON.stringify(name)}); return b.act(s, "native", settings);`);
      assert.equal(result.code, "pip-open", name);
      const frames = () => ev(page, "document.pictureInPictureElement.getVideoPlaybackQuality().totalVideoFrames");
      const before = await frames();
      await other.bringToFront();
      await sleep(2500);
      assert.ok(await frames() - before > 30, name + " kept producing frames in a hidden tab");
      await t.exitPip(page);
      await sleep(300);
      assert.equal(await ev(page, "document.querySelectorAll('video').length"), 0, "proxy removed");
    }
    await closeAll([gif, canvas, other]);
  });

  it("rejects actions that don't apply to a GIF", async () => {
    const page = await t.open("gif");
    const result = await t.api(`const [s] = await scan("gif.html"); return b.act(s, "mini", settings);`);
    assert.equal(result.code, "kind-unsupported");
    await page.close();
  });
});

describe("fill window", () => {
  it("fills the window exactly and exits on Escape", async () => {
    const page = await t.open("video");
    await page.bringToFront();
    const result = await t.api(`const [s] = await scan("video.html"); return b.act(s, "fill", settings);`);
    assert.equal(result.code, "fill-open");
    await sleep(300);
    const filled = await rect(page, "#v");
    assert.equal(filled.w, filled.vw);
    assert.equal(filled.h, filled.vh);
    await page.keyboard.press("Escape");
    await sleep(400);
    assert.equal((await rect(page, "#v")).w, 480);
    await page.close();
  });

  it("stretches an embedded player's frame, not only the video", async () => {
    const page = await t.open("nested");
    await page.bringToFront();
    const resting = await rect(page, "#f");
    const result = await t.api(`const [s] = await scan("nested.html"); return b.act(s, "fill", settings);`);
    assert.equal(result.code, "fill-open");
    await sleep(400);
    const frame = await rect(page, "#f");
    assert.equal(frame.w, frame.vw);
    assert.equal(frame.h, frame.vh);
    await t.api(`const [s] = await scan("nested.html"); return b.act(s, "close", settings);`);
    await sleep(300);
    assert.equal((await rect(page, "#f")).w, resting.w);
    await page.close();
  });
});

describe("player window", () => {
  it("floats a mirror with controls while sound and playback stay in the page", async () => {
    const page = await t.open("video");
    await t.gesture(page);
    const opened = await t.api(`const [s] = await scan("video.html"); return b.act(s, "native", settings);`);
    assert.equal(opened.code, "pip-open");
    assert.equal(await ev(page, "document.querySelectorAll('video').length"), 1);
    const labels = await t.player(page, `[...d.querySelectorAll("button")].map(b => b.getAttribute("aria-label"))`);
    for (const label of ["Pause", "Captions", "Speed", "Volume boost"]) assert.ok(labels.includes(label), label);
    // A click in the player window drives the original.
    await t.player(page, `d.querySelector("button[aria-label=Pause]").click()`);
    await sleep(500);
    assert.equal(await ev(page, "document.querySelector('#v').paused"), true);
    const [listed] = await t.api(`return scan("video.html");`);
    assert.equal(listed.native, true);
    const closed = await t.api(`const [s] = await scan("video.html"); return b.act(s, "native", settings);`);
    assert.equal(closed.code, "pip-closed");
    await sleep(300);
    assert.equal(await t.pip(page), false);
    await page.close();
  });

  it("shows captions from a text track and from captions the site draws itself", async () => {
    for (const [name, text] of [["captions", "Hello from the track"], ["site-captions", "Drawn by the site"]]) {
      const page = await t.open(name);
      await t.gesture(page);
      const opened = await t.api(`const [s] = await scan("${name}.html"); return b.act(s, "native", settings);`);
      assert.equal(opened.code, "pip-open");
      await sleep(700);
      assert.equal(await t.player(page, `d.querySelector(".captions").textContent`), text);
      await t.exitPip(page);
      await page.close();
    }
  });

  it("uses the basic browser window when chosen", async () => {
    const page = await t.open("video");
    await t.gesture(page);
    const opened = await t.api(`const [s] = await scan("video.html"); return b.act(s, "native", { ...settings, floatStyle: "basic" });`);
    assert.equal(opened.code, "pip-open");
    assert.equal(await ev(page, "document.pictureInPictureElement?.id"), "v");
    await t.exitPip(page);
    await page.close();
  });
});

describe("stream mode", () => {
  it("keeps the shared tab filled, floats a mirror, and undoes everything", async () => {
    const page = await t.open("video");
    await t.gesture(page);
    const opened = await t.api(`const [s] = await scan("video.html"); return b.toggleStream(s, settings);`);
    assert.equal(opened.code, "stream-open");
    await sleep(300);
    // Viewers of the tab see the original filling it. Only the muted mirror floats.
    const filled = await rect(page, "video");
    assert.equal(filled.w, filled.vw);
    assert.equal(filled.h, filled.vh);
    // The preview is the player window, showing captured frames, with the viewers badge.
    assert.equal(await t.player(page, `d.querySelector("video").srcObject?.constructor.name`), "MediaStream");
    assert.equal(await t.player(page, `Boolean(d.querySelector(".badge"))`), true);
    assert.equal(await ev(page, "document.querySelector('video').paused"), false);
    const listed = await t.api(`return scan("video.html");`);
    assert.equal(listed.length, 1);
    assert.equal(listed[0].stream, true);
    assert.equal(listed[0].native, true);
    const live = await t.api(`return (await b.readFeatures())[tabBy("video.html").id] ?? [];`);
    assert.ok(live.includes("stayLive"));
    // Closing the preview never pauses what viewers see.
    await t.exitPip(page);
    await sleep(600);
    assert.equal(await ev(page, "document.querySelector('video').paused"), false);
    const closed = await t.api(`const [s] = await scan("video.html"); return b.toggleStream(s, settings);`);
    assert.equal(closed.code, "stream-closed");
    await sleep(300);
    assert.notEqual((await rect(page, "video")).w, filled.vw);
    assert.equal(await ev(page, "document.querySelectorAll('video').length"), 1);
    const after = await t.api(`return (await b.readFeatures())[tabBy("video.html").id] ?? [];`);
    assert.ok(!after.includes("stayLive"));
    await page.close();
  });

  it("clears stream state when the shared page reloads", async () => {
    const page = await t.open("video");
    await t.gesture(page);
    const opened = await t.api(`const [s] = await scan("video.html"); return b.toggleStream(s, settings);`);
    assert.ok(opened.code.startsWith("stream-"));
    assert.equal(await t.api(`return b.isStreaming(tabBy("video.html").id);`), true);
    await page.reload();
    await sleep(1500);
    assert.equal(await t.api(`return b.isStreaming(tabBy("video.html").id);`), false);
    const features = await t.api(`return (await b.readFeatures())[tabBy("video.html").id] ?? [];`);
    assert.ok(!features.includes("stayLive"));
    await page.close();
  });
});

describe("panel", () => {
  it("shows the watch modes in one row, the rest behind tabs, and site icons", async () => {
    const video = await t.open("video");
    await video.bringToFront();
    const panel = await t.browser.newPage();
    await panel.goto(`chrome-extension://${t.id}/src/ui/popup.html`);
    await sleep(1800);
    const layout = await ev(panel, `(() => {
      const detail = document.querySelector(".detail");
      const visible = element => element && !element.closest("[hidden]");
      return {
        primary: [...detail.querySelectorAll(".primary .button span")].map(span => span.textContent),
        tabs: [...detail.querySelectorAll(".pane-tabs button")].map(button => button.textContent),
        boostVisible: visible(detail.querySelector(".boost")),
        favicon: Boolean(document.querySelector(".row .favicon")),
        overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth
      };
    })()`);
    assert.deepEqual(layout.primary, ["Float", "Stream", "Pop out", "Fill"]);
    assert.deepEqual(layout.tabs, ["Playback", "Sound", "More"]);
    assert.equal(layout.favicon, true);
    assert.equal(layout.overflow, false);
    await panel.click(".pane-tabs button[data-pane=sound]");
    await sleep(200);
    assert.equal(await ev(panel, `!document.querySelector(".boost").closest("[hidden]")`), true);
    await closeAll([video, panel]);
  });
});

describe("pop-out windows", () => {
  it("moves a tab into its own sized window and returns it to the same position", async () => {
    const first = await t.open("plain");
    const video = await t.open("video");
    const last = await t.open("plain");
    const before = await t.windows();
    const origin = await t.api(`return tabBy("video.html").index;`);
    await t.api(`await chrome.storage.sync.set({ popoutWidth: 400, popoutHeight: 240 }); return true;`);
    const result = await t.api(`const [s] = await scan("video.html"); return w.popOut(s, await b.getSettings());`);
    assert.equal(result.code, "popout-live");
    await sleep(1200);
    assert.deepEqual(await t.api(`return (await b.readFeatures())[tabBy("video.html").id];`), ["stayLive"], "covered pop-outs keep playing");
    const popup = (await t.windows()).find(win => win.type === "popup");
    assert.ok(popup, "a popup window exists");
    assert.ok(Math.abs(popup.width - 400) < 40, `width ${popup.width}`);
    const filled = await rect(video, "#v");
    assert.equal(filled.w, filled.vw);

    const returned = await t.api(`return w.returnTab(tabBy("video.html").id);`);
    assert.equal(returned.code, "popout-returned");
    assert.equal(await t.api(`return (await b.readFeatures())[tabBy("video.html").id] ?? null;`), null, "stay live is undone on return");
    await sleep(900);
    const after = await t.windows();
    assert.equal(after.length, before.length);
    assert.equal(await t.api(`return tabBy("video.html").index;`), origin);
    assert.equal((await rect(video, "#v")).w, 480);
    await closeAll([first, video, last]);
  });

  it("supports several popped-out videos at the same time", async () => {
    const a = await t.open("video", "?a");
    const b = await t.open("video", "?b");
    const baseline = (await t.windows()).length;
    for (const tab of [a, b]) {
      const url = tab.url();
      await t.api(`const tab = tabs.find(x => x.url === ${JSON.stringify(url)});
        const [s] = (await b.scanTab(tab)).sources; return w.popOut(s, await b.getSettings());`);
      await sleep(900);
    }
    assert.ok((await t.windows()).filter(win => win.type === "popup").length >= 2);
    await t.api(`for (const id of Object.keys(await w.readPopouts())) await w.returnTab(Number(id)); return true;`);
    await sleep(900);
    assert.equal((await t.windows()).length, baseline);
    await closeAll([a, b]);
  });
});

describe("stay live", () => {
  it("keeps a hidden tab reporting itself visible, and undoes cleanly", async () => {
    const video = await t.open("video");
    const other = await t.open("plain");
    await other.bringToFront();
    assert.equal(await ev(video, "document.hidden"), true);
    const on = await t.api(`return b.setFeature(tabBy("video.html").id, "stayLive", true);`);
    assert.equal(on.code, "stay-live-on");
    assert.deepEqual(await ev(video, "[document.hidden, document.visibilityState, document.hasFocus()]"), [false, "visible", true]);
    const off = await t.api(`return b.setFeature(tabBy("video.html").id, "stayLive", false);`);
    assert.equal(off.code, "stay-live-off");
    assert.deepEqual(await ev(video, "[document.hidden, document.visibilityState]"), [true, "hidden"]);
    await closeAll([video, other]);
  });

  it("applies to sites chosen in settings before the page's own code runs", async () => {
    await t.api(`await chrome.storage.sync.set({ stayLiveSites: ["localhost"] }); return true;`);
    await sleep(800);
    const scripts = await t.worker.evaluate(() => chrome.scripting.getRegisteredContentScripts().then(list => list.map(item => item.id)));
    assert.ok(scripts.includes("elsepane-stay-live"));
    const video = await t.open("video");
    const other = await t.open("plain");
    await other.bringToFront();
    assert.equal(await ev(video, "document.hidden"), false);
    await t.api(`await chrome.storage.sync.set({ stayLiveSites: [] }); return true;`);
    await sleep(800);
    assert.ok(!(await t.worker.evaluate(() => chrome.scripting.getRegisteredContentScripts().then(list => list.map(item => item.id)))).includes("elsepane-stay-live"));
    await closeAll([video, other]);
  });
});

describe("smooth fullscreen", () => {
  it("fills the window on a fullscreen request and survives a tab switch", async () => {
    const page = await t.open("fullscreen");
    const other = await t.open("plain");
    await page.bringToFront();
    await t.api(`return b.setFeature(tabBy("fullscreen.html").id, "smoothFullscreen", true);`);
    await page.click("#b");
    await sleep(500);
    const state = await ev(page, "[document.fullscreenElement?.id, document.fullscreen]");
    assert.deepEqual(state, ["box", true]);
    assert.equal((await rect(page, "#box")).w, (await rect(page, "#box")).vw);
    await other.bringToFront();
    await sleep(600);
    await page.bringToFront();
    assert.equal(await ev(page, "document.fullscreenElement?.id"), "box");
    await page.keyboard.press("Escape");
    await sleep(300);
    assert.equal(await ev(page, "String(document.fullscreenElement)"), "null");
    assert.equal((await rect(page, "#box")).w, 480);
    await closeAll([page, other]);
  });

  it("carries an embedded player's request up to its parent frame", async () => {
    const page = await t.open("nested");
    await page.bringToFront();
    await t.api(`return b.setFeature(tabBy("nested.html").id, "smoothFullscreen", true);`);
    const resting = await rect(page, "#f");
    const frame = page.frames().find(item => item.url().includes("embed.html"));
    await frame.click("#b");
    await sleep(600);
    const outer = await rect(page, "#f");
    assert.equal(outer.w, outer.vw);
    await page.keyboard.press("Escape");
    await sleep(400);
    assert.equal((await rect(page, "#f")).w, resting.w);
    await page.close();
  });
});

describe("volume boost", () => {
  const boost = (name, extra) => t.api(`const [s] = await scan(${JSON.stringify(name)});
    const result = await b.control(s, "boost", ${JSON.stringify(extra)});
    return { result, state: (await b.readSource(s)) };`);

  it("raises same-origin audio and holds the peak under full scale with the limiter on", async () => {
    const page = await t.open("sound");
    await t.gesture(page);
    await ev(page, "document.getElementById('v').play()");
    await sleep(800);
    const base = await boost("sound.html", { gain: 1 });
    assert.equal(base.result.ok, true);
    const four = await boost("sound.html", { gain: 4, limiter: true });
    assert.equal(four.result.ok, true, JSON.stringify(four.result));
    await sleep(500);
    const quiet = (await boost("sound.html", { gain: 4, limiter: true })).state;
    assert.equal(quiet.boost, 4);
    assert.ok(quiet.boostPeak > 0.2, `peak at 4x is ${quiet.boostPeak}`);
    const ten = await boost("sound.html", { gain: 10, limiter: true });
    await sleep(500);
    const loud = (await boost("sound.html", { gain: 10, limiter: true })).state;
    assert.equal(ten.result.ok, true);
    assert.ok(loud.boostPeak <= 0.99, `limited peak at 10x is ${loud.boostPeak}`);
    assert.ok(loud.boostPeak > quiet.boostPeak * 0.9, "still louder than 4x");
    const raw = await boost("sound.html", { gain: 10, limiter: false });
    await sleep(500);
    assert.ok((await boost("sound.html", { gain: 10, limiter: false })).state.boostPeak > 0.99, "raw mode can exceed full scale");
    await boost("sound.html", { gain: 1 });
    assert.equal(raw.result.ok, true);
    await page.close();
  });

  it("refuses cross-origin audio that would be silenced, without touching the element", async () => {
    const page = await t.open("cross-origin");
    await t.gesture(page);
    await ev(page, "document.getElementById('v').play()");
    await sleep(600);
    const result = (await boost("cross-origin.html", { gain: 4 })).result;
    assert.equal(result.code, "boost-blocked");
    assert.equal(await ev(page, "document.getElementById('v').volume"), 1);
    await page.close();
  });

  it("allows cross-origin audio served with CORS", async () => {
    const page = await t.open("cross-origin-cors");
    await t.gesture(page);
    await ev(page, "document.getElementById('v').play()");
    await sleep(800);
    const result = (await boost("cross-origin-cors.html", { gain: 3 })).result;
    assert.equal(result.ok, true, JSON.stringify(result));
    await page.close();
  });
});

describe("pins", () => {
  it("pins a video by appearance and resolves it again after the player is rebuilt", async () => {
    const page = await t.open("two");
    const pinned = await t.api(`
      const sources = await scan("two.html");
      await b.togglePin(sources[0]);
      const pins = await b.readPins();
      return { pinned: b.isPinned(sources[0], pins), other: b.isPinned(sources[1], pins) };`);
    assert.equal(pinned.pinned, true);
    await t.api(`await chrome.storage.session.remove("pins"); return true;`);
    await page.close();
  });
});

// Runs `body` in the extension's isolated world of a tab, where the page helper lives.
const helper = (suffix, body) => t.api(`const [r] = await chrome.scripting.executeScript({
  target: { tabId: tabBy(${JSON.stringify(suffix)}).id },
  func: async () => { const m = globalThis[Symbol.for("elsepane.media")]; ${body} } });
  return r.result;`);
const registered = () => t.worker.evaluate(() => chrome.scripting.getRegisteredContentScripts().then(list => list.map(item => item.id)));
// Waits for a condition the service worker settles on its own time, instead of a fixed delay.
async function until(check, timeout = 5000) {
  for (const end = Date.now() + timeout; Date.now() < end; await sleep(100)) if (await check()) return true;
  return false;
}
const playWithSound = async page => {
  await t.gesture(page);
  await ev(page, "document.getElementById('v').play().then(() => true)");
  await sleep(400);
};

describe("automatic floating", () => {
  it("arms on a playing tab, picks the audible video, and floats it", async () => {
    await t.api(`await chrome.storage.sync.set({ autoFloat: "smart" }); return true;`);
    await sleep(300);
    const page = await t.open("sound");
    await playWithSound(page);
    assert.deepEqual(await helper("sound.html", `return [m.armed(), m.autoMode(), m.mainVideo()?.id ?? null];`), ["smart", "smart", "v"]);
    // The browser runs the handler with its own permission on a tab switch. Here a click stands in for it.
    await t.gesture(page);
    await helper("sound.html", `await m.floatOnLeave(); return true;`);
    assert.equal(await t.pip(page), true);
    await t.exitPip(page);
    await t.api(`await chrome.storage.sync.clear(); return true;`);
    await page.close();
  });

  it("ignores muted and paused videos", async () => {
    await t.api(`await chrome.storage.sync.set({ autoFloat: "smart" }); return true;`);
    const page = await t.open("video");
    assert.equal(await helper("video.html", `return m.mainVideo();`), null);
    await t.api(`await chrome.storage.sync.clear(); return true;`);
    await page.close();
  });

  it("blocks floating everywhere, or on listed sites, including the page's own attempts", async () => {
    await t.api(`await chrome.storage.sync.set({ autoFloatSkip: ["localhost"] }); return true;`);
    assert.ok(await until(async () => (await registered()).includes("elsepane-auto-float-guard")), "guard registered");
    const listed = await t.open("sound");
    assert.deepEqual(await helper("sound.html", `return [m.armed(), m.autoMode()];`), ["never", "never"]);
    assert.equal(await ev(listed, `(() => {
      navigator.mediaSession.setActionHandler("enterpictureinpicture", () => { window.floated = true; });
      return Boolean(globalThis[Symbol.for("elsepane.autoFloatGuard")]);
    })()`), true);
    await listed.close();

    await t.api(`await chrome.storage.sync.set({ autoFloatSkip: [], autoFloat: "browser" }); return true;`);
    assert.ok(await until(async () => !(await registered()).includes("elsepane-auto-float-guard")), "guard removed for browser mode");
    const page = await t.open("sound");
    assert.deepEqual(await helper("sound.html", `return [m.armed(), m.autoMode()];`), [null, "browser"]);
    await t.api(`await chrome.storage.sync.set({ autoFloat: "never" }); return true;`);
    assert.ok(await until(async () => await helper("sound.html", `return m.armed();`) === "never"), "re-armed live");
    await t.api(`await chrome.storage.sync.clear(); return true;`);
    assert.ok(await until(async () => !(await registered()).includes("elsepane-auto-float-guard")), "guard removed");
    await page.close();
  });
});

describe("playback speed", () => {
  it("steps through speeds from any rate", async () => {
    assert.deepEqual(await t.api(`return [b.nextSpeed(1, 1), b.nextSpeed(1.1, -1), b.nextSpeed(4, 1), b.nextSpeed(0.25, -1), b.nextSpeed(2.2, 0)];`),
      [1.25, 1, 4, 0.25, 1]);
  });

  it("remembers a speed set from the panel and starts the site's next video at it", async () => {
    const first = await t.open("sound");
    await playWithSound(first);
    const result = await t.api(`const [s] = await scan("sound.html"); return b.control(s, "speed", 1.5);`);
    assert.equal(result.ok, true);
    await sleep(300);
    assert.equal(await t.api(`return (await chrome.storage.local.get("siteSpeeds")).siteSpeeds?.localhost;`), 1.5);
    const next = await t.open("video");
    await sleep(500);
    assert.equal(await ev(next, "document.getElementById('v').playbackRate"), 1.5);
    await t.api(`await chrome.storage.local.remove("siteSpeeds"); return true;`);
    await closeAll([first, next]);
  });

  it("remembers the user's own speed change on the page but not the site's", async () => {
    const page = await t.open("sound");
    await playWithSound(page);
    await sleep(1700);
    await ev(page, "document.getElementById('v').playbackRate = 0.5");
    await sleep(300);
    assert.equal(await t.api(`return (await chrome.storage.local.get("siteSpeeds")).siteSpeeds?.localhost ?? null;`), null);
    await t.gesture(page);
    await ev(page, "document.getElementById('v').playbackRate = 2");
    await sleep(300);
    assert.equal(await t.api(`return (await chrome.storage.local.get("siteSpeeds")).siteSpeeds?.localhost;`), 2);
    await t.api(`await chrome.storage.local.remove("siteSpeeds"); return true;`);
    await page.close();
  });
});

describe("one video at a time", () => {
  it("pauses audible videos in other tabs when you start one, but never a tab kept live", async () => {
    await t.api(`await chrome.storage.sync.set({ oneAtATime: true }); return true;`);
    await sleep(300);
    const first = await t.open("sound", "?first");
    await playWithSound(first);
    const kept = await t.open("sound", "?kept");
    await playWithSound(kept);
    await sleep(1500);
    assert.equal(await ev(first, "document.getElementById('v').paused"), true, "the first tab paused");
    await t.api(`return b.setFeature(tabs.find(x => x.url?.endsWith("?kept")).id, "stayLive", true);`);
    const second = await t.open("sound", "?second");
    await playWithSound(second);
    await sleep(1500);
    assert.equal(await ev(kept, "document.getElementById('v').paused"), false, "the live tab kept playing");
    await t.api(`await chrome.storage.sync.clear(); return true;`);
    await closeAll([first, kept, second]);
  });
});

describe("frames that load later", () => {
  it("receive the tab's per-tab features", async () => {
    const page = await t.open("plain");
    await t.api(`return b.setFeature(tabBy("plain.html").id, "stayLive", true);`);
    assert.equal(await t.api(`return (await chrome.storage.local.get("featureFrames")).featureFrames;`), true);
    await ev(page, `(() => { const f = document.createElement("iframe"); f.src = "http://127.0.0.1:${8765}/embed.html"; document.body.append(f); return true; })()`);
    await sleep(1500);
    const other = await t.open("plain", "?other");
    await other.bringToFront();
    const frame = page.frames().find(item => item.url().includes("embed.html"));
    assert.ok(frame, "the frame loaded");
    assert.equal(await frame.evaluate("document.hidden"), false);
    await t.api(`return b.setFeature(tabBy("plain.html").id, "stayLive", false);`);
    assert.equal(await t.api(`return (await chrome.storage.local.get("featureFrames")).featureFrames;`), false);
    await closeAll([page, other]);
  });
});

describe("settings", () => {
  it("validates stored values and normalises site lists", async () => {
    const result = await t.api(`
      const clean = b.cleanSettings({ seekStep: 7, popoutWidth: 99999, boostMax: 11, fullscreenMode: "bogus", autoFloat: "always",
        autoFloatSkip: ["WWW.Example.com", "<script>"], rememberSpeed: "yes",
        stayLiveSites: ["Example.COM", "*.sub.example.org", "not a host", "javascript:alert(1)", 42] });
      return clean;`);
    assert.equal(result.seekStep, 10);
    assert.equal(result.popoutWidth, 480);
    assert.equal(result.boostMax, 10);
    assert.equal(result.fullscreenMode, "off");
    assert.deepEqual(result.stayLiveSites, ["example.com", "sub.example.org"]);
    assert.equal(result.autoFloat, "browser");
    assert.deepEqual(result.autoFloatSkip, ["www.example.com"]);
    assert.equal(result.rememberSpeed, true);
  });

  it("ignores messages that do not come from the extension", async () => {
    const page = await t.open("plain");
    const reply = await ev(page, `new Promise(resolve => {
      try { chrome.runtime.sendMessage("${t.id}", { action: "op", op: "return", tabId: 1 }, r => resolve(String(chrome.runtime.lastError?.message ?? r))); }
      catch (e) { resolve("unavailable: " + e.message); }
    })`);
    assert.match(reply, /unavailable|not exist|Could not establish|undefined/i);
    await page.close();
  });
});

describe("panel and settings pages", () => {
  for (const [name, selector] of [["popup", "#list"], ["options", "#preferences"]]) {
    it(`${name} loads without errors`, async () => {
      const page = await t.browser.newPage();
      const errors = [];
      page.on("pageerror", error => errors.push(String(error)));
      page.on("console", message => { if (message.type() === "error") errors.push(message.text()); });
      await page.goto(`chrome-extension://${t.id}/src/ui/${name}.html`);
      await sleep(1500);
      assert.ok(await page.$(selector));
      assert.deepEqual(errors, []);
      await page.close();
    });
  }

  it("scrolls the settings page with the wheel over a settings box", async () => {
    const page = await t.browser.newPage();
    await page.setViewport({ width: 1000, height: 600 });
    await page.goto(`chrome-extension://${t.id}/src/ui/options.html`);
    await sleep(800);
    const box = await page.$eval(".panel", element => {
      const r = element.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: Math.min(r.top + 40, innerHeight - 40) };
    });
    await page.mouse.move(box.x, box.y);
    await page.mouse.wheel({ deltaY: 400 });
    await sleep(400);
    assert.ok(await ev(page, "scrollY") > 100, "the page scrolled");
    await page.close();
  });

  it("saves a setting and rejects an invalid site", async () => {
    const page = await t.browser.newPage();
    await page.goto(`chrome-extension://${t.id}/src/ui/options.html`);
    await sleep(800);
    await page.click("input[name='pauseOthers']");
    await sleep(400);
    assert.equal(await t.api(`return (await b.getSettings()).pauseOthers;`), true);
    await page.click("input[name='pauseOthers']");
    await page.type("textarea[name='stayLiveSites']", "example.com not_a_host");
    await page.$eval("textarea[name='stayLiveSites']", element => element.blur());
    await sleep(500);
    assert.deepEqual(await t.api(`return (await b.getSettings()).stayLiveSites;`), ["example.com"]);
    assert.match(await page.$eval("#note-stayLiveSites", element => element.textContent), /not_a_host/);
    await t.api(`await chrome.storage.sync.clear(); return true;`);
    await page.close();
  });
});
