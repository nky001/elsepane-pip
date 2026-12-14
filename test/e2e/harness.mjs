// Drives a real Chromium with the unpacked extension loaded. Tests run in a
// visible browser window because picture-in-picture and window management
// have no headless equivalent.
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import puppeteer from "puppeteer-core";

const here = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = path.resolve(here, "../..");
const FIXTURES = path.resolve(here, "../fixtures");
export const PORT = 8765;
export const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

const pages = {
  "/plain.html": "<title>Plain page</title><h1>No video</h1><input id=t>",
  "/video.html": '<title>Video page</title><video id=v src="/clip.webm" muted loop autoplay playsinline width=480></video>',
  "/sound.html": '<title>Sound page</title><video id=v src="/clip.webm" controls loop width=480></video><p id=p>Click target area</p>',
  "/two.html": '<title>Two players</title><video src="/clip.webm" muted loop autoplay width=240></video><video src="/clip.webm" muted loop autoplay width=240></video>',
  "/gif.html": '<title>Gif page</title><img id=g src="/anim.gif" width=240 height=135>',
  "/canvas.html": `<title>Canvas page</title><canvas id=c width=400 height=225></canvas><script>
    const c=document.getElementById("c"),x=c.getContext("2d");let n=0;window.draws=0;
    (function f(){x.fillStyle="#123";x.fillRect(0,0,400,225);x.fillStyle="#fff";x.font="40px sans-serif";x.fillText(String(n++),20,100);window.draws++;requestAnimationFrame(f)})()</script>`,
  "/fullscreen.html": `<title>Fullscreen page</title><div id=box style="width:480px"><video id=v src="/clip.webm" muted loop autoplay width=480></video><button id=b onclick="document.getElementById('box').requestFullscreen()">Fullscreen</button></div>`,
  "/nested.html": '<title>Nested page</title><h1>Embed</h1><iframe id=f src="http://127.0.0.1:PORT/embed.html" width=520 height=300></iframe>',
  "/embed.html": `<title>Embedded player</title><body style="margin:0"><div id=box><video id=v src="/clip.webm" muted loop autoplay width=500></video></div><button id=b onclick="document.getElementById('box').requestFullscreen()">Fullscreen</button>`,
  "/cross-origin.html": '<title>Cross origin media</title><video id=v src="http://127.0.0.1:PORT/clip.webm" controls loop width=320></video>',
  "/captions.html": '<title>Captions page</title><video id=v src="/clip.webm" muted loop autoplay playsinline width=480><track kind=subtitles srclang=en label=English src="/subs.vtt" default></video>',
  "/site-captions.html": `<title>Site captions</title><div id=player style="position:relative;width:480px"><video id=v src="/clip.webm" muted loop autoplay playsinline width=480></video>
    <div class="caption-window" style="position:absolute;bottom:8px;left:0;right:0;text-align:center"><span class="ytp-caption-segment">Drawn by the site</span></div></div>`,
  "/live.html": `<title>Live call</title><video id=v autoplay muted playsinline width=480></video><script>
    const feed = color => { const c = document.createElement("canvas"); c.width = 320; c.height = 180; const x = c.getContext("2d");
      (function f() { x.fillStyle = color; x.fillRect(0, 0, 320, 180); x.fillStyle = "#fff"; x.fillText(String(performance.now()), 10, 90); requestAnimationFrame(f); })();
      return c.captureStream(30); };
    document.getElementById("v").srcObject = feed("#135");
    window.swap = () => { document.getElementById("v").srcObject = feed("#a31"); };</script>`,
  "/gap.html": `<title>Talk with pauses</title><video id=v width=320></video><script>
    window.build = async () => {
      const c = document.createElement("canvas"); c.width = 160; c.height = 90; const x = c.getContext("2d");
      (function f() { x.fillStyle = "#246"; x.fillRect(0, 0, 160, 90); x.fillStyle = "#fff"; x.fillText(String(performance.now() | 0), 10, 45); requestAnimationFrame(f); })();
      const ac = new AudioContext(); await ac.resume();
      const tone = ac.createOscillator(), level = ac.createGain(), out = ac.createMediaStreamDestination();
      level.gain.value = 0.5; tone.connect(level).connect(out); tone.start();
      const rec = new MediaRecorder(new MediaStream([...c.captureStream(15).getVideoTracks(), ...out.stream.getAudioTracks()]), { mimeType: "video/webm" });
      const parts = []; rec.ondataavailable = e => parts.push(e.data); rec.start();
      setTimeout(() => { level.gain.value = 0; }, 900);
      await new Promise(r => setTimeout(r, 4000)); rec.stop(); await new Promise(r => { rec.onstop = r; });
      const v = document.getElementById("v"); v.src = URL.createObjectURL(new Blob(parts, { type: "video/webm" }));
      await new Promise(r => { v.onloadeddata = r; }); return true;
    };</script>`,
  "/cross-origin-cors.html":'<title>CORS media</title><video id=v crossorigin=anonymous src="http://127.0.0.1:PORT/clip.webm" controls loop width=320></video>'
};

function serve() {
  return http.createServer((request, response) => {
    const url = new URL(request.url, "http://x");
    if (url.pathname === "/subs.vtt") {
      response.writeHead(200, { "content-type": "text/vtt" });
      return response.end("WEBVTT\n\n00:00:00.000 --> 01:00:00.000\nHello from the track\n");
    }
    if (pages[url.pathname]) {
      response.writeHead(200, { "content-type": "text/html" });
      return response.end(pages[url.pathname].replaceAll("PORT", String(PORT)));
    }
    const file = path.join(FIXTURES, path.basename(url.pathname));
    if (!fs.existsSync(file)) {
      response.writeHead(404);
      return response.end();
    }
    const type = file.endsWith(".gif") ? "image/gif" : "video/webm";
    const size = fs.statSync(file).size;
    const headers = { "content-type": type, "accept-ranges": "bytes", "access-control-allow-origin": "*" };
    const range = /bytes=(\d*)-(\d*)/.exec(request.headers.range ?? "");
    if (range) {
      const start = Number(range[1] || 0);
      const end = Number(range[2] || size - 1);
      response.writeHead(206, { ...headers, "content-range": `bytes ${start}-${end}/${size}`, "content-length": end - start + 1 });
      return fs.createReadStream(file, { start, end }).pipe(response);
    }
    response.writeHead(200, { ...headers, "content-length": size });
    fs.createReadStream(file).pipe(response);
  });
}

function chromePath() {
  const candidates = [
    process.env.CHROME_PATH,
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium", "/usr/bin/chromium-browser"
  ];
  const found = candidates.find(candidate => candidate && fs.existsSync(candidate));
  if (!found) throw new Error("Chrome was not found. Set CHROME_PATH to a Chrome or Chromium executable.");
  return found;
}

const sessions = new WeakMap();

// page.evaluate grants user activation, which would hide the very browser rule
// these tests exist to check. This evaluates without it.
export async function ev(page, expression) {
  let session = sessions.get(page);
  if (!session) {
    session = await page.createCDPSession();
    sessions.set(page, session);
  }
  const { result, exceptionDetails } = await session.send("Runtime.evaluate", {
    expression, awaitPromise: true, returnByValue: true, userGesture: false
  });
  if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
  return result.value;
}

export async function start() {
  const server = serve();
  await new Promise(resolve => server.listen(PORT, resolve));
  const browser = await puppeteer.launch({
    executablePath: chromePath(), headless: false, pipe: true, enableExtensions: [ROOT],
    ignoreDefaultArgs: ["--enable-automation"],
    args: ["--no-first-run", "--no-default-browser-check"], defaultViewport: null
  });
  const target = await browser.waitForTarget(item => item.type() === "service_worker" && item.url().includes("background"), { timeout: 20000 });
  const worker = await target.worker();
  const id = new URL(target.url()).host;
  const workerLog = [];
  worker.on("console", message => { if (["error", "warning"].includes(message.type())) workerLog.push(message.text()); });

  const open = async (name, query = "") => {
    const page = await browser.newPage();
    await page.goto(`http://localhost:${PORT}/${name}.html${query}`);
    await sleep(700);
    return page;
  };
  const ext = await browser.newPage();
  await ext.goto(`chrome-extension://${id}/src/ui/options.html`);
  await sleep(500);

  // Runs `body` inside an extension page with the extension's own modules loaded.
  const api = body => ev(ext, `(async () => {
    const b = await import(chrome.runtime.getURL("src/core/browser.js"));
    const w = await import(chrome.runtime.getURL("src/core/windows.js"));
    const settings = await b.getSettings();
    const tabs = await chrome.tabs.query({});
    const tabBy = suffix => tabs.filter(x => x.url?.endsWith(suffix)).pop();
    const scan = async suffix => (await b.scanTab(tabBy(suffix))).sources;
    ${body}
  })()`);

  return {
    browser, worker, id, ext, api, open, workerLog,
    pip: page => ev(page, "!!document.pictureInPictureElement || !!window.documentPictureInPicture?.window").catch(error => "error: " + error.message),
    exitPip: page => ev(page, `(async () => {
      if (window.documentPictureInPicture?.window) { documentPictureInPicture.window.close(); return true; }
      return document.pictureInPictureElement ? document.exitPictureInPicture().then(() => true) : false;
    })()`).catch(() => false),
    // Reads from the player window, which belongs to the page.
    player: (page, expression) => ev(page, `(() => { const d = window.documentPictureInPicture?.window?.document; return d ? (${expression}) : null; })()`),
    // A trusted click gives the page transient user activation, as a person would.
    gesture: async page => {
      await page.bringToFront();
      await page.mouse.click(700, 500);
    },
    chord: async (page, key, modifiers = ["Control", "Shift"]) => {
      for (const modifier of modifiers) await page.keyboard.down(modifier);
      await page.keyboard.press(key);
      for (const modifier of [...modifiers].reverse()) await page.keyboard.up(modifier);
    },
    activeUrl: async () => {
      for (const page of await browser.pages()) {
        if (await ev(page, "document.visibilityState").catch(() => "") === "visible") return page.url();
      }
    },
    windows: () => worker.evaluate(async () => (await chrome.windows.getAll({ populate: true }))
      .map(win => ({ id: win.id, type: win.type, width: win.width, height: win.height, tabs: win.tabs.map(tab => tab.id) }))),
    // Leaves the browser as it started: one window, the extension page, no floating video.
    reset: async () => {
      for (const page of await browser.pages()) {
        if (page === ext || page.url() === "about:blank") continue;
        await ev(page, "document.pictureInPictureElement ? document.exitPictureInPicture() : 0").catch(() => {});
        await page.close().catch(() => {});
      }
      await ev(ext, "chrome.storage.session.clear()").catch(() => {});
      await sleep(250);
    },
    stop: async () => {
      await browser.close();
      server.close();
    }
  };
}
