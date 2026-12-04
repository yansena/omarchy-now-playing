# Now Playing (`yansena.now-playing`)

An Omarchy shell bar widget and keyboard-navigable control panel for MPRIS media players.

![Now Playing bar widget and control panel](preview.png)

## Features

- **Bar widget:** Shows playback status icon (`󰏤` / `󰐊` / `󰝚`) and current track title (with optional artist), cleanly elided to `maxLabelWidth`.
- **Quick bar controls:**
  - **Left click:** Open / close the Now Playing control panel
  - **Middle click:** Toggle Play / Pause
  - **Right click:** Next track
  - **Scroll up / down:** Previous / Next track
- **Control panel (`KeyboardPanel`):**
  - Local album artwork, track title, artist, album, playback status, and focus-player button (when supported)
  - Interactive seek / progress slider with elapsed & total duration
  - Previous, Play / Pause, Next, Shuffle, and Repeat (Off / All / Track) controls
  - Per-player volume slider (when exposed by MPRIS)
  - Multi-player switcher when more than one MPRIS player is active
- **Theme, motion, & language native:**
  - Follows Omarchy themes, borders, fonts, and `omarchy toggle animations` live
  - Ships English (`en`) and Brazilian Portuguese (`pt-BR`) catalogs via `Commons.Translations`
  - Treats all MPRIS metadata as untrusted (enforces `Text.PlainText`, neutralizes markup in shared tooltips, bounds lengths/values, and restricts artwork to local `file://` URLs)

## Requirements

- Omarchy with `omarchy-shell` (Quickshell)
- Any MPRIS-compatible media player (browsers, Spotify, mpv, VLC, etc.) — no extra system packages or background daemons required.

## Install

```bash
omarchy plugin add https://github.com/yansena/omarchy-now-playing.git --enable
```

## Update

```bash
omarchy plugin update yansena.now-playing
```

## Remove

```bash
omarchy plugin remove yansena.now-playing
```

## Keyboard Shortcuts (Panel Open)

| Key | Action |
|-----|--------|
| `Space` / `Enter` | Play / Pause (or select highlighted player) |
| `Left` / `Right` (`h` / `l`) | Previous / Next track |
| `Up` / `Down` (`j` / `k`) | Navigate player list |
| `[` / `]` | Seek -5s / +5s |
| `s` | Toggle shuffle |
| `r` | Cycle repeat mode |
| `-` / `+` | Player volume down / up |
| `Tab` / `Shift+Tab` | Switch adjacent bar panel |
| `Esc` | Close panel |

## Configuration

```bash
# Move to another bar section (left, centerBegin, centerEnd, right, tray)
omarchy bar move yansena.now-playing --section right

# Adjust bar label width (60–400 px)
omarchy bar set yansena.now-playing maxLabelWidth 220 --json

# Show only the track title on the bar
omarchy bar set yansena.now-playing showArtist false --json

# Hide the widget when no media player is running
omarchy bar set yansena.now-playing hideWhenIdle true --json
```

## IPC

```bash
omarchy-shell yansena.now-playing toggle
omarchy-shell yansena.now-playing playPause
omarchy-shell yansena.now-playing next
omarchy-shell yansena.now-playing previous
omarchy-shell yansena.now-playing status
```

## Validation & Tests

```bash
omarchy plugin validate ~/.config/omarchy/plugins/yansena.now-playing
node --test ~/.config/omarchy/plugins/yansena.now-playing/tests/model.test.mjs
```

## License

[MIT](LICENSE)
