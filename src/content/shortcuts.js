(() => {
  const defaults = globalThis.elsepanePiPDefaults;
  const sanitize = globalThis.elsepanePiPSanitize;
  const settings = { ...defaults };
  const sync = values => Object.assign(settings, sanitize({ ...settings, ...values }));

  chrome.storage.sync.get(defaults).then(sync).catch(() => {});
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "sync") return;
    const next = {};
    for (const key of ["enableTabShortcuts", "numberModifier"]) {
      if (changes[key]) next[key] = changes[key].newValue ?? defaults[key];
    }
    sync(next);
  });

  const typing = 'input, textarea, select, [role="textbox"], [role="searchbox"], [role="combobox"]';

  window.addEventListener("keydown", event => {
    if (!settings.enableTabShortcuts || !event.isTrusted || event.repeat || event.isComposing ||
        event.getModifierState("AltGraph")) return;

    const alt = settings.numberModifier === "alt-shift";
    const modifier = alt
      ? event.altKey && !event.ctrlKey && !event.metaKey
      : !event.altKey && event.ctrlKey !== event.metaKey;
    if (!event.shiftKey || !modifier) return;

    const digit = /^(?:Digit|Numpad)([1-9])$/.exec(event.code)?.[1];
    if (!digit) return;
    if (event.composedPath().some(node => node.isContentEditable || node.matches?.(typing))) return;

    event.preventDefault();
    event.stopImmediatePropagation();
    chrome.runtime.sendMessage({ action: "number", number: Number(digit) }).catch(() => {});
  }, { capture: true });
})();
