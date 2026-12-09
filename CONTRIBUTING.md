# Contributing

Bug reports, fixes, and improvements are welcome. For anything larger than a fix, open an issue first so the approach can be agreed before you invest time in it.

## Principles

- **No build step and no runtime dependencies.** The repository root must load as an unpacked extension.
- **Least privilege.** A new permission needs a clear user-facing reason, documented in the README and PRIVACY.md.
- **No remote code, `eval`, or `innerHTML` assignment.** The packaging script rejects them.
- **Treat pages as untrusted.** `src/core/player.js` is injected into pages and must stay self-contained. Scripts in `src/page/` run in the page's own world, have no extension APIs, and must be reversible.
- **Keep command IDs and setting keys stable.** Users have shortcuts and synced settings bound to them. New settings need a default and validation in `src/core/settings.js`.
- **Validate every message.** Check the sender and the shape of anything that arrives from a content script.

## Workflow

1. Make the change and try it with the repository loaded as an unpacked extension.
2. Run the end-to-end tests: `cd test && npm install && npm test`.
3. Add or update a test in `test/e2e/extension.test.mjs` for any change in behavior.
4. Run `python scripts/package_extension.py` and confirm the audit passes.
5. Add an entry to `CHANGELOG.md`.

## Manual checks

Automated tests cannot press browser-level shortcuts or use real streaming sites. When changing discovery, playback, or window handling, also check by hand:

- a video in a cross-origin frame
- a number shortcut that targets a background tab
- audio-only listening and restoring the picture
- a pop-out and its return
- a shortcut assigned in `chrome://extensions/shortcuts`

## Code style

Modern JavaScript modules, two-space indentation, and semicolons. Comments explain why, not what. Interface text uses sentence case and, when something fails, tells the user what to do next.

## Security issues

Do not open a public issue for a vulnerability. Follow [SECURITY.md](SECURITY.md).
