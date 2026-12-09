# Security policy

## Reporting a vulnerability

Email [hello@niti.life](mailto:hello@niti.life) with the subject "elsepane PiP security", including the extension version, browser, and steps to reproduce. Do not open a public issue. Reports are acknowledged within five working days.

## Supported versions

Only the latest release receives fixes.

## Security model

- **No network.** The extension makes no network requests and loads no remote code. The extension-page content security policy is `script-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'`.
- **No page-controlled input reaches privileged code unchecked.** The service worker accepts messages only from the extension itself, validates their shape, and accepts only a fixed set of small, validated messages from its own content scripts.
- **Stored data is validated on every read.** Settings are checked against a schema, including site lists, before use, because storage can be edited and synced.
- **Minimal page footprint.** Playback code runs in an isolated world with a closed shadow DOM for its notices. The scripts that run in a page's own world (`src/page/`) hold no extension APIs, are idempotent, and are fully reversible.
- **Safe rendering.** Extension pages build their interface with DOM APIs. There is no `innerHTML` assignment, and the release script rejects it.
- **Volume boost refuses unsafe routing.** Web Audio routing cannot be undone for an element, so the extension declines any media it cannot verify as processable rather than risk silencing it.
- **Diagnostics hold no content.** The support report lists action names and result codes only. Remembered speeds are stored by site name on the device and never synced.
- **Reproducible releases.** `python scripts/package_extension.py` builds from an allowlist, audits the sources, and prints a SHA-256 so a published archive can be checked.

## Known limits

Page scripts can observe the effects of the page-world scripts, since they run in the same world. A hostile page can therefore detect that Stay live, Smooth fullscreen, or the automatic floating block is active on itself. They affect only that page.
