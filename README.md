<picture>
  <source media="(prefers-color-scheme: dark)" srcset="brand/elsepane-dark.svg">
  <img src="brand/elsepane-light.svg" alt="elsepane" width="235">
</picture>

# elsepane PiP

Picture-in-picture and playback control for Chromium browsers. Float any video, control every video across your tabs from one panel, and keep playback going when you switch tabs, share a tab, or cover a window.

Part of the elsepane open-source projects by [niti.life](https://niti.life/). MIT licensed.

<p>
  <img src="media/player.png" width="560" alt="The floating player showing a lecture with captions. Its tools menu is open, with night mode on and skip silence playing a pause at 2.5x speed.">
  <img src="media/panel.png" width="216" alt="The toolbar panel controlling the same video: watch modes, volume boost, night mode, and skip silence.">
</p>

## Features

### Ways to watch

| Mode | What happens | How to leave |
| --- | --- | --- |
| **Float** | The video moves into a floating window with controls and captions. The page shows a placeholder where it was, so only one copy is visible. | Close the window, or **Bring it back** on the page. |
| **Stream** | For sharing a tab in a call. The tab keeps showing the full video to viewers, without a cursor or player controls, while you watch a copy in a floating window. | **End stream** in the panel, or Esc in the tab. |
| **Full screen** | Only the video, across the whole screen. Works for videos that have no full-screen button, such as a presentation in a video call. | Esc. |
| **Pop out** | The whole tab moves into its own small window. Several can be open at once. | **Return**, Esc, or close the window: the tab goes back where it was. |
| **Fill tab** | The video fills its tab without full screen, so switching tabs never ends it. | **Exit fill** in the corner, or Esc. |

### Floating

- Picture-in-picture for any video, including players embedded in frames, from the toolbar panel, a keyboard shortcut, or the context menu.
- A floating player with a seek bar, skip buttons, speed, volume and volume boost, and the video's captions, including captions a site draws itself. Captions can be resized, and the window remembers its size on each site. Sound and playback stay with the page's own player, so the site is never disturbed. The browser's basic window is available in Settings.
- Automatic picture-in-picture when you leave a tab that is playing video with sound, closing again when you return (Chrome 134 and later). It can be turned off for chosen sites or everywhere, which also blocks Chrome's built-in automatic floating.
- Pop-out windows: move a tab into its own small window with the video filling it. Any number can be open at once, they keep playing when covered by other windows, and each returns to its original tab position. Closing a pop-out window reopens its page in the original tab position and resumes the video where it was.
- Animated GIF, APNG, and canvas sources float the same way as video.

### Playback

- One panel lists every video in the current window or all windows, with play, mute, seek, volume, speed, and captions for each, without switching tabs.
- Playback speed from 0.25× to 4×, remembered per site.
- Volume boost up to 10×, with a limiter to prevent clipping and an optional voice-clarity filter.
- Optional one-at-a-time playback: starting a video with sound pauses audible video in other tabs.
- Pinning, global playback shortcuts, and audio-only listening.

### Listening and study tools

- **Skip silence** plays quiet stretches faster and returns to your speed the moment someone speaks, and shows how much time it saved. Useful for lectures, courses, and recorded meetings.
- **Night mode** evens out the sound, so quiet speech is easier to hear and sudden loud scenes stay comfortable.
- **Loop a section** between two points, for practising music, dance, or a language.
- **Sleep timer** after 15, 30, or 60 minutes, or at the end of the video. The sound fades out before it pauses, and the volume is put back for next time.
- **Save or copy a frame** as an image named after the page and the time in the video.
- In the floating player, **crop to fill** removes black bars and **mirror** flips the picture, for following a dance or workout.

In the floating player these sit behind the ⋯ button, and `N`, `S`, and `L` switch night mode, skip silence, and the loop. In the panel they are under Playback and Sound.

### Make it yours

Settings covers every behavior: which buttons the floating player's control bar shows, whether its controls hide, the skip length, how fast silence plays, the boost limit, automatic floating and the sites it skips, Stay live sites, pop-out size and corner, and the number-key shortcuts. Settings sync with your browser account and can be exported to a file.

### Background tabs and fullscreen

- **Stay live** stops a page from pausing or going blank while its tab is hidden, for example while the tab is being shared in a call. It can be enabled per tab or per site.
- **Stream mode** is for sharing a tab in Google Meet, Discord, Zoom, or any call that shares a tab. The video fills the shared tab, so viewers keep seeing it full size while you switch to other tabs or apps, and you keep watching through a floating preview. Stay live is turned on for the tab for as long as stream mode runs.
- **Fill window** and **smooth fullscreen** cover the browser window instead of entering fullscreen, so switching tabs does not interrupt playback for you or for anyone watching a shared tab.

All behavior is configurable from the Settings page.

## Installation

**From a release.** Download the ZIP from the latest [release](../../releases), extract it, then load the extracted folder as described below.

**From source.** Clone the repository. There is no build step.

To load it:

1. Open `chrome://extensions` (or `edge://extensions`) and enable **Developer mode**.
2. Select **Load unpacked** and choose the folder that contains `manifest.json`.
3. Reload any tabs that were already open.

Requires Chrome 119 or later. Automatic picture-in-picture requires Chrome 134 or later.

## Keyboard shortcuts

| Action | Default |
| --- | --- |
| Toggle picture-in-picture | Ctrl+Shift+E |
| Open the panel | Ctrl+Shift+Y |
| Toggle audio-only listening | Alt+A |
| Float the video in tab 1–9 | Ctrl+Shift+1–9 on a page, or 1–9 in the panel |

Further commands are available without a default key: next video, pop out, fill window, full screen, stream mode, stay live, smooth fullscreen, pin, play/pause, mute, seek, speed, volume boost, and pause all. Assign them at `chrome://extensions/shortcuts`. On macOS, Ctrl maps to Command.

Panel keys: arrow keys to move, Enter to float, P play/pause, M mute, L audio only, D dock, F full screen, W fill tab, S stream mode, O pop out, I pin, `[` and `]` speed, `\` normal speed, `/` filter.

## Permissions

| Permission | Purpose |
| --- | --- |
| `scripting` | Runs the player code in pages whose video you control. |
| Host access | Finds video in any tab and handles the optional page shortcuts. |
| `storage` | Stores settings and per-site speeds, and session state such as pins. |
| `contextMenus` | Adds the video context menu entries. |
| `favicon` | Shows site icons in the panel from the browser's local cache. |

The extension makes no network requests. See [PRIVACY.md](PRIVACY.md) and [SECURITY.md](SECURITY.md).

## Limitations

- Chrome only starts picture-in-picture after a user action on the video's own tab. Panel clicks and browser shortcuts qualify; a number shortcut pressed on another page switches to the video's tab and asks for one Enter press.
- Automatic picture-in-picture follows Chrome's rules: top-level page only, audible playback, and per-site permission or sufficient media engagement.
- Sharing a window or screen, rather than a tab, shows whatever is on screen. Stay live cannot change that; float or pop out the video instead.
- The floating player mirrors the video's frames. Protected (DRM) media, media from another site served without CORS, and players embedded in frames use the browser's basic window instead, which shows no captions.
- Stream mode's preview mirrors the video's frames, which the browser does not allow for protected (DRM) media or for media from another site served without CORS. Stream mode still keeps the shared tab full for viewers; there is just no preview. The preview reopens on its own when you leave the tab only for players in the top-level page.
- Volume boost only applies to media the extension can process without silencing it: same-origin, blob or MediaSource streams, and cross-origin media served with CORS. Protected (DRM) media is excluded.
- Players that style themselves with the `:fullscreen` selector may look different under smooth fullscreen.
- Browser policies, protected media, and site restrictions can still prevent picture-in-picture.

## Development

The extension has no runtime dependencies and no build step. Load the repository root as an unpacked extension and reload it after changes.

```
manifest.json
src/background/   service worker: commands, menus, messages, site rules
src/content/      content scripts: page shortcuts and page helpers
src/core/         shared logic; player.js is injected into pages and must stay self-contained
src/page/         scripts that run in a page's own JavaScript world
src/ui/           panel and Settings page
test/             end-to-end tests
scripts/          release packaging
```

End-to-end tests run against a real Chrome window:

```sh
cd test
npm install
npm test
```

Set `CHROME_PATH` if Chrome is not installed in a standard location.

`python scripts/package_extension.py` audits the sources and writes a reproducible ZIP to `dist/`. To publish a release, update the version in `manifest.json` and `CHANGELOG.md`, then push a matching tag such as `v3.3.0`. The release workflow builds the archive and attaches it to a GitHub release.

Contributions are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) first.

## Support

Email [hello@niti.life](mailto:hello@niti.life). When reporting a bug, include the support report from **Settings → Your data and support**. It contains no addresses or page content.

## License

[MIT](LICENSE)
