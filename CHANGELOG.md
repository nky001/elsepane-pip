# Changelog

All notable changes are listed here. The project follows [Semantic Versioning](https://semver.org/).

## 3.4.0

### Added
- Full screen for any video, including presentations in video calls that offer no full-screen button: from the panel, the `F` panel key, the floating player, and a new `fullscreen-video` command. The pointer hides while it rests, and Esc leaves.
- The floating player can hide its controls entirely: the hide button or `H` in the window, or "Player window controls" in Settings. `F` in the window switches to full screen.
- Pop-outs are listed in the panel from any window, including pop-out windows the browser restored itself, and each can be returned.
- Skip silence: quiet stretches play faster, up to 3.5×, and return to your speed when speech resumes. The time saved is shown.
- Night mode, which evens out loud and quiet sound.
- Loop a section between two points.
- Sleep timer for 15, 30, or 60 minutes or the end of the video, with the sound fading out before it pauses.
- Save a frame as an image, or copy it from the floating player.
- Crop to fill and mirror in the floating player.
- These tools are behind a ⋯ menu in the floating player, and under Playback and Sound in the panel. In the floating player, `N` switches night mode, `S` skips silence, and `L` sets a loop: start, end, then clear.
- Choose which buttons the floating player's control bar shows, in Settings under Player window. Buttons left out still work from their keys.
- Choose how fast Skip silence plays the quiet parts, from 2× to 3.5×.

### Changed
- Speed and Boost in the floating player open pickers instead of stepping through values. Speed has presets from 0.5× to 4×, steps of 0.05×, and a slider, and the scroll wheel over it changes speed. Boost has its levels plus the limiter and voice clarity.
- The floating player's control bar fits narrow windows: the volume slider, time, caption size, and hide button make room first, and every action keeps its key.
- Settings has a Player window section, and the Volume boost section is now Sound and listening.
- Floating a video covers the original on the page with a "Playing in the floating window" panel and a Bring it back button, so only one copy is visible. Stream mode still shows the original, which is what viewers see.
- Controls in the floating player appear on pointer movement, fade after a short rest, and hide at once when the pointer leaves the window. The pointer hides with them.
- Stream mode removes the video's own controls and the pointer from the shared tab while it runs.
- Fill and pop-out show a small Exit fill or Return to browser control on pointer movement instead of a notice, and the pointer hides while it rests.
- The panel's main row is now Float, Stream, Full screen, and Pop out. Fill tab moved to More, with the `W` key.
- The panel's "now playing" strip covers every mode, each with its own way back: Close, End stream, Exit full screen, Return, or Exit fill.

### Fixed
- Video calls and screen shares, such as in Google Meet, froze or stuttered in the floating window. Their own stream is now shown directly instead of being copied, and the window follows the call when the site switches streams.
- Floating windows could freeze on a frame after a player changed its source. They now recover by themselves.
- Closing a pop-out window lost the video. The page now reopens in its original tab position and resumes where it was.
- A player call that never finished could leave every later action reporting that another change was in progress. Every wait now has a time limit.
- Ending stream mode while the shared page reloaded could leave Stay live marked as on in the panel.

## 3.3.0

### Added
- Stream mode, for sharing a tab in a call. The video fills the shared tab, so viewers see it full size and unchanged while you switch tabs or apps. You watch a muted mirror of the same frames in the floating window, which reopens on its own when you leave the tab. Stay live is turned on for the tab and switched off again when stream mode ends. Closing the preview never pauses what viewers see. Available from the panel, the `S` panel key, and a new `stream-mode` command.
- While a tab is in stream mode, no in-page notice is ever shown on it. The preview follows the player to its next video, and Dock or Audio only end stream mode first. Reloading the page clears stream mode and its Stay live.
- A floating player window with a seek bar, skip buttons, speed, volume, and volume boost, plus the video's captions: from caption tracks, or read from the captions the site draws itself, such as on YouTube. Captions can be turned off and resized, and the window remembers its size for each site. Space, arrow keys, `M`, `C`, `[`, and `]` work inside it. The browser's basic window remains available in Settings, and is used automatically for protected media and embedded players.
- In stream mode, the preview is the player window. It marks that viewers see the full video, and its play button pauses or resumes for everyone.
- Site icons in the "now floating" strip.

### Changed
- Long status lines in the video list wrap instead of clipping their labels.
- The video panel shows the four ways to watch (Float, Stream, Pop out, Fill) in one row, with the remaining controls grouped under Playback, Sound, and More. The last tab used is remembered.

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
