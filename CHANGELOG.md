# Changelog

All notable changes are listed here. The project follows [Semantic Versioning](https://semver.org/).

## 3.2.0

### Added
- Automatic picture-in-picture when leaving a tab that plays video with sound, closing on return. Modes: float the main video, defer to the browser (default), or never. "Never" and a per-site exclusion list also block Chrome's built-in automatic floating. The panel has a per-site switch.
- Playback speed remembered per site, whether set from the panel or the page. Live streams are not affected. Speed steps from 0.25× to 4×, with new commands and the `[`, `]`, and `\` keys in the panel.
- Optional one-at-a-time playback: starting audible video pauses audible video in other tabs, except tabs set to stay live.
- Seek backward and forward actions for the floating video, using the configured skip length.

### Changed
- Volume boost moved directly under the volume slider, with one-tap levels up to 1000% and its level shown as a percentage.
- Pop-out windows stay live while covered by other windows. This is reverted when the tab returns.

### Fixed
- Choosing a playback speed from the panel menu was undone by the next refresh.
- The panel rendered too narrow inside the toolbar popup, clipping its controls.
- Unpinning a video could fail after the player changed quality, because pins matched on pixel size.
- Stay live and smooth fullscreen now apply to frames added after the feature was enabled.
- The Settings page did not scroll with the mouse wheel over its option boxes.
- Panel and Settings text rendered at 75% of its intended size because of the browser's default extension page style.
- Closing several tabs at once, or changing pins and per-tab options from two places at once, could restore state that had just been removed.

## 3.1.0

### Added
- **Per-tab control.** The panel lists every video in every tab with live play, mute, seek, volume, speed, and captions, and a progress hairline on each row.
- **Pop out.** Move a tab into its own sized window with the video filling it, in any number, and return it to its original position.
- **Stay live.** Per tab or per site, keeps a page behaving as visible and focused, holds the tab awake, and stops it being discarded.
- **Fill window and smooth fullscreen.** Window-filling modes that survive tab switches, including embedded players, with an option to also hide browser controls.
- **GIF, APNG, and canvas sources** that float and pop out through a proxy video.
- **Volume boost** up to 10× with a limiter, an optional voice-clarity filter, and safeguards against cross-origin media that would play silently.
- **Pin**, and global shortcuts for play, mute, seek, boost, pause all, next video, pop out, fill, stay live, and pin.
- A support report, settings backup and restore, and validation of every stored setting.

### Changed
- A number shortcut for another tab now switches there and floats after one Enter press, instead of a button click.
- Redesigned panel and Settings page with keyboard navigation, light and dark themes, and reduced-motion support.
- Every control now has a tooltip that names the action and its shortcut, rows explain themselves on hover, and a control shows working, done, or failed after you use it. Settings confirm each change in place, and reset asks twice instead of using a browser dialog.
- Sources are ordered by browser tab position, and each row shows its tab number.
- A strict extension-page content security policy, and fewer permissions: `tabs` and `activeTab` are no longer requested.
- Release archives are built from an allowlist, audited, and reproducible.

### Fixed
- Switching tabs could leave the panel's list out of tab order.
- A hung page could keep every later shortcut from running.
- Unrelated files inside `src/` could be shipped in the release archive.

## 3.0.1

Initial public baseline.
