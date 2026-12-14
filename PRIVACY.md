# elsepane PiP privacy policy

elsepane PiP runs entirely inside your browser. It has no server, no account, no analytics, and no telemetry. It sends nothing about you, your tabs, or your media to niti.life or anyone else.

## What the extension reads

To list and control videos, it reads tab titles and addresses and inspects the pages you have open for video, animated image, and canvas elements. It uses that information only to label sources, match tab positions, and act on the source you choose. Page shortcuts listen for their configured key combination and ignore typing fields.

Automatic floating, remembered speeds, and One video at a time run in the page you are on. They notice when you click or press a key there, only to tell your own speed changes and video starts apart from a site's automatic ones. They never record what you clicked or typed.

When you use Volume boost, the video's audio is processed locally with the browser's Web Audio API. When you use Stay live or Smooth fullscreen, a small script changes how that page's own code sees visibility and fullscreen. Neither reads or transmits page content.

## What it stores

- **Settings** are saved in the browser's extension storage. If browser sync is on, your browser may sync them through your browser account.
- **Player window size and caption preferences** are the size you last gave the floating player on each site, stored by site name, and whether captions are on and how large. They stay on this device only and are never sent anywhere.
- **Remembered speeds** are the playback speed you chose on each site, stored by site name (for example `example.com 1.5×`) on this device only. They are never synced and never sent anywhere. Turn the feature off, or clear the list, in Settings.
- **Session state** (pinned videos, per-tab choices, popped-out windows with their page address and playback position so a closed one can be reopened, and a short list of recent action results) is kept in memory for the current browser session and is cleared when the browser closes.
- The **support report** you can copy from Settings contains the extension version, your settings, shortcut assignments, and action names with result codes. It never contains addresses, titles, or page content, and it leaves your browser only if you paste it somewhere.

## What it does not do

It does not collect browsing history, does not load remote code, does not inject advertising, and does not contact any server. Favicons in the panel come from the browser's local cache.

## Links

The Settings page links to the project website and to a support email address. Following those links is your choice.

Questions: [hello@niti.life](mailto:hello@niti.life).
