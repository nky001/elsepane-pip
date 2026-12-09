// One tooltip for every control. It reads `data-tip` (text) and `data-hint`
// (a shortcut key shown as a key cap), or an element's `tipContent()` for
// richer content. It opens after a short delay, but at once while another
// tip was just open. It also opens on keyboard focus and never moves anything.

const OPEN_DELAY = 420;
const WARM_MS = 700;
const EDGE = 6;
const GAP = 8;

const tip = document.createElement("div");
tip.className = "tip";
tip.setAttribute("role", "tooltip");
tip.id = "tip";
tip.hidden = true;
document.body.append(tip);

let owner = null;
let timer = 0;
let closedAt = 0;

function lookup(node) {
  for (let element = node instanceof Element ? node : node?.parentElement; element && element !== document.body; element = element.parentElement) {
    if (element.tipContent || element.dataset?.tip) return element;
  }
  return null;
}

function fill(element) {
  const rich = element.tipContent?.();
  if (rich) {
    const box = document.createElement("div");
    box.className = "tip-rich";
    box.append(...[].concat(rich));
    tip.replaceChildren(box);
    return true;
  }
  const text = element.dataset.tip;
  if (!text) return false;
  const line = document.createElement("span");
  line.textContent = text;
  tip.replaceChildren(line);
  if (element.dataset.hint) {
    const key = document.createElement("kbd");
    key.textContent = element.dataset.hint;
    tip.append(key);
  }
  return true;
}

function place(element) {
  const box = element.getBoundingClientRect();
  tip.style.maxWidth = `${Math.min(280, innerWidth - EDGE * 2)}px`;
  tip.style.left = "0px";
  tip.style.top = "0px";
  const { width, height } = tip.getBoundingClientRect();
  const below = box.bottom + GAP + height <= innerHeight - EDGE;
  const top = below ? box.bottom + GAP : Math.max(EDGE, box.top - GAP - height);
  const left = Math.min(Math.max(EDGE, box.left + box.width / 2 - width / 2), innerWidth - width - EDGE);
  tip.style.left = `${Math.round(left)}px`;
  tip.style.top = `${Math.round(top)}px`;
}

function show(element) {
  if (!element.isConnected || !fill(element)) return;
  owner = element;
  tip.hidden = false;
  place(element);
  tip.dataset.open = "true";
  element.setAttribute("aria-describedby", tip.id);
}

function hide() {
  clearTimeout(timer);
  if (!owner) return;
  owner.removeAttribute("aria-describedby");
  owner = null;
  closedAt = performance.now();
  tip.dataset.open = "false";
  tip.hidden = true;
}

function schedule(element, immediate) {
  clearTimeout(timer);
  if (owner === element) return;
  hide();
  const warm = performance.now() - closedAt < WARM_MS;
  if (immediate || warm) show(element);
  else timer = setTimeout(() => show(element), OPEN_DELAY);
}

document.addEventListener("pointerover", event => {
  if (event.pointerType === "touch") return;
  const element = lookup(event.target);
  if (element) schedule(element, false);
  else hide();
});
document.addEventListener("pointerleave", hide);
document.addEventListener("pointerdown", hide, true);
document.addEventListener("focusin", event => {
  // Only keyboard focus opens a tip, so a click never leaves one behind.
  const element = lookup(event.target);
  if (element && event.target.matches(":focus-visible")) schedule(element, true);
});
document.addEventListener("focusout", hide);
document.addEventListener("keydown", event => { if (event.key === "Escape" && owner) { hide(); event.stopPropagation(); } }, true);
document.addEventListener("scroll", hide, true);
addEventListener("blur", hide);

// Keep an open tip current when its owner updates its own text.
export function refreshTip(element) {
  if (owner === element && fill(element)) place(element);
}
