// Registers the page-world scripts for the sites a user listed in Settings. The
// browser injects them at document start in every frame of a matching site, so
// they are in place before the page's own code runs.
const GROUPS = [
  {
    id: "elsepane-stay-live", file: "src/page/stay-live.js",
    hosts: settings => settings.stayLiveSites
  },
  {
    id: "elsepane-smooth-fullscreen", file: "src/page/fullscreen.js",
    hosts: settings => settings.fullscreenMode === "all" ? ["*"] : settings.fullscreenMode === "sites" ? settings.fullscreenSites : []
  },
  {
    // Keeps a page from floating itself when you switch tabs, including the browser's own automatic floating.
    id: "elsepane-auto-float-guard", file: "src/page/auto-float-guard.js",
    hosts: settings => settings.autoFloat === "never" ? ["*"] : settings.autoFloatSkip
  }
];

function patterns(hosts) {
  if (hosts.includes("*")) return ["http://*/*", "https://*/*"];
  return hosts.flatMap(host => [`*://${host}/*`, `*://*.${host}/*`]);
}

let queue = Promise.resolve();

export function syncSiteScripts(settings) {
  queue = queue.then(async () => {
    // Unregistering an id that does not exist rejects the whole call, so only existing ones are named.
    const registered = await chrome.scripting.getRegisteredContentScripts({ ids: GROUPS.map(group => group.id) });
    if (registered.length) await chrome.scripting.unregisterContentScripts({ ids: registered.map(script => script.id) });
    const scripts = GROUPS.map(group => ({ group, matches: patterns(group.hosts(settings)) }))
      .filter(item => item.matches.length)
      .map(({ group, matches }) => ({
        id: group.id, js: [group.file], matches, allFrames: true, matchOriginAsFallback: true,
        runAt: "document_start", world: "MAIN", persistAcrossSessions: true
      }));
    if (scripts.length) await chrome.scripting.registerContentScripts(scripts);
  }).catch(error => console.warn("elsepane PiP site scripts failed", error));
  return queue;
}
