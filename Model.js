var MAX_PLAYERS = 16
var MAX_SCAN_PLAYERS = 64
var MAX_TITLE_LEN = 160
var MAX_ARTIST_LEN = 120
var MAX_ALBUM_LEN = 120
var MAX_IDENTITY_LEN = 64
var MAX_KEY_LEN = 160
var MAX_TOOLTIP_LEN = 260
var MAX_RAW_TEXT_LEN = 1024
var MAX_ART_URL_LEN = 1024
var MAX_ART_BYTES = 2 * 1024 * 1024
var MAX_ART_DATA_URL_LEN = Math.ceil(MAX_ART_BYTES * 4 / 3) + 64
var MIN_LABEL_WIDTH = 60
var MAX_LABEL_WIDTH = 400
var DEFAULT_LABEL_WIDTH = 180
var MAX_DURATION_SEC = 86400 * 7

// Bound raw input before running regexes, then strip ASCII control chars,
// collapse whitespace, and cap string length.
function sanitizePlainText(value, maxLen) {
  if (value === undefined || value === null) return ""
  var limit = (typeof maxLen === "number" && isFinite(maxLen) && maxLen > 0) ? Math.floor(maxLen) : MAX_TITLE_LEN
  var raw = typeof value === "string" ? value : String(value)
  var rawCap = Math.min(MAX_RAW_TEXT_LEN, Math.max(limit * 4, 64))
  var wasRawCapped = raw.length > rawCap
  if (wasRawCapped) raw = raw.slice(0, rawCap)

  var text = raw
    .replace(/[\u0000-\u001F\u007F]/g, " ")
    .replace(/\s+/g, " ")
    .trim()

  if (!wasRawCapped && text.length <= limit) return text
  if (limit <= 1) return text.slice(0, limit)
  if (text.length === 0) return ""
  if (text.length < limit) return text + "\u2026"
  return text.slice(0, limit - 1).replace(/\s+$/, "") + "\u2026"
}

// Neutralize HTML/Qt rich-text markup before passing dynamic text to any
// shared component (tooltip, button tooltip, etc.) whose internal Text format
// the plugin does not control. Replacing '<' and '>' prevents Qt.mightBeRichText
// from promoting AutoText sinks to RichText while keeping text human-readable.
function neutralizeMarkup(value, maxLen) {
  var cleaned = sanitizePlainText(value, maxLen)
  if (!cleaned) return ""
  return cleaned.replace(/</g, "\u2039").replace(/>/g, "\u203A")
}

// Allow only safe local file:// artwork URLs. Rejects oversized inputs before
// trimming/decoding, remote http(s) trackers, javascript/data URIs, control
// characters, and parent-directory traversal.
function sanitizeArtUrl(rawUrl) {
  if (typeof rawUrl !== "string") return ""
  if (rawUrl.length === 0 || rawUrl.length > MAX_ART_URL_LEN + 16) return ""
  var url = rawUrl.trim()
  if (url.length === 0 || url.length > MAX_ART_URL_LEN) return ""
  if (/[\u0000-\u001F\u007F\s]/.test(url)) return ""
  if (!/^file:\/\/\//.test(url)) return ""
  if (/[?#]/.test(url)) return ""

  var decoded = url
  try {
    decoded = decodeURIComponent(url)
  } catch (e) {
    return ""
  }
  if (/[\u0000-\u001F\u007F]/.test(decoded)) return ""
  if (/(^|[\\/])\.\.([\\/]|$)/.test(decoded)) return ""
  return url
}

// Convert a validated file:/// artwork URL to a decoded local filesystem path
// for stat verification without invoking a shell.
function artFilePath(rawUrl) {
  var url = sanitizeArtUrl(rawUrl)
  if (!url) return ""
  try {
    var path = decodeURIComponent(url.slice("file://".length))
    if (!path || path.charAt(0) !== "/") return ""
    if (/[\u0000-\u001F\u007F]/.test(path)) return ""
    if (/(^|[\\/])\.\.([\\/]|$)/.test(path)) return ""
    return path
  } catch (e) {
    return ""
  }
}

// Validate bounded raster data: URI emitted by bin/load-artwork.py from a
// single opened file descriptor (eliminates TOCTOU between check and decode).
function sanitizeArtDataUrl(rawDataUrl, maxLen) {
  if (typeof rawDataUrl !== "string") return ""
  var cap = (typeof maxLen === "number" && isFinite(maxLen) && maxLen > 0)
    ? Math.floor(maxLen)
    : MAX_ART_DATA_URL_LEN
  if (rawDataUrl.length === 0 || rawDataUrl.length > cap) return ""
  if (!/^data:image\/(png|jpeg|webp|gif|bmp);base64,[A-Za-z0-9+/]+=*$/.test(rawDataUrl)) return ""
  return rawDataUrl
}

function clampLabelWidth(value) {
  var n = Number(value)
  if (!isFinite(n)) return DEFAULT_LABEL_WIDTH
  return Math.round(Math.max(MIN_LABEL_WIDTH, Math.min(MAX_LABEL_WIDTH, n)))
}

function clampSeconds(value, maxVal) {
  var n = Number(value)
  if (!isFinite(n) || n <= 0) return 0
  var upper = (typeof maxVal === "number" && isFinite(maxVal) && maxVal > 0)
    ? Math.min(maxVal, MAX_DURATION_SEC)
    : MAX_DURATION_SEC
  return Math.min(n, upper)
}

function clampVolume(value) {
  var n = Number(value)
  if (!isFinite(n)) return 0
  return Math.max(0, Math.min(1, n))
}

function isProxyPlayer(player) {
  if (!player) return false
  var dbusName = sanitizePlainText(player.dbusName, MAX_KEY_LEN).toLowerCase()
  var desktopEntry = sanitizePlainText(player.desktopEntry, MAX_IDENTITY_LEN).toLowerCase()
  return dbusName.indexOf("playerctld") !== -1 || desktopEntry === "playerctld"
}

function playerKey(player) {
  if (!player) return ""
  var raw = player.dbusName || player.desktopEntry || player.identity || (player.uniqueId !== undefined ? String(player.uniqueId) : "")
  return sanitizePlainText(raw, MAX_KEY_LEN)
}

function playerCanControl(player) {
  return !!(player && (player.canTogglePlaying || player.canPlay || player.canPause || player.canGoNext || player.canGoPrevious))
}

function canToggleOrPlayPause(player) {
  return !!(player && (player.canTogglePlaying || player.canPlay || player.canPause))
}

function hasTrackMetadata(player) {
  if (!player) return false
  return sanitizePlainText(player.trackTitle, 8) !== "" || sanitizePlainText(player.trackArtist, 8) !== ""
}

function hasAnyMetadata(player) {
  if (!player) return false
  return hasTrackMetadata(player)
    || sanitizePlainText(player.identity, 8) !== ""
    || sanitizePlainText(player.desktopEntry, 8) !== ""
}

function sortLabel(player) {
  if (!player) return ""
  return sanitizePlainText(player.trackTitle || player.identity || player.desktopEntry || player.dbusName || "", MAX_TITLE_LEN).toLowerCase()
}

// Cap raw MPRIS player collection before connecting observers or scanning.
function boundedPlayerList(players, maxCount) {
  if (!players || typeof players.length !== "number") return []
  var cap = (typeof maxCount === "number" && isFinite(maxCount) && maxCount > 0)
    ? Math.floor(maxCount)
    : MAX_SCAN_PLAYERS
  var count = Math.min(players.length, cap)
  var out = []
  for (var i = 0; i < count; i++) {
    if (players[i]) out.push(players[i])
  }
  return out
}

function makeCandidate(player) {
  return {
    player: player,
    isPlaying: !!player.isPlaying,
    hasTrack: hasTrackMetadata(player),
    isProxy: isProxyPlayer(player),
    label: sortLabel(player)
  }
}

function compareCandidates(a, b) {
  if (a.isPlaying !== b.isPlaying) return a.isPlaying ? -1 : 1
  if (a.hasTrack !== b.hasTrack) return a.hasTrack ? -1 : 1
  if (a.isProxy !== b.isProxy) return a.isProxy ? 1 : -1
  if (a.label < b.label) return -1
  if (a.label > b.label) return 1
  return 0
}

// Bounded top-K selection over at most MAX_SCAN_PLAYERS entries.
// Precomputes metadata keys once per player and never sorts more than MAX_PLAYERS items.
function orderedPlayers(players) {
  if (!players || typeof players.length !== "number") return []
  var scanLimit = Math.min(players.length, MAX_SCAN_PLAYERS)
  var top = []

  for (var i = 0; i < scanLimit; i++) {
    var p = players[i]
    if (!p) continue
    if (!hasAnyMetadata(p) && !playerCanControl(p)) continue

    var candidate = makeCandidate(p)
    if (top.length === MAX_PLAYERS && compareCandidates(candidate, top[top.length - 1]) >= 0) {
      continue
    }

    var insertAt = top.length
    while (insertAt > 0 && compareCandidates(candidate, top[insertAt - 1]) < 0) {
      insertAt -= 1
    }
    top.splice(insertAt, 0, candidate)
    if (top.length > MAX_PLAYERS) top.pop()
  }

  var result = []
  for (var j = 0; j < top.length; j++) result.push(top[j].player)
  return result
}

// Single-pass bounded count without sorting (used by IPC status while panel is closed).
function countPlayers(players) {
  if (!players || typeof players.length !== "number") return 0
  var scanLimit = Math.min(players.length, MAX_SCAN_PLAYERS)
  var count = 0
  for (var i = 0; i < scanLimit; i++) {
    var p = players[i]
    if (!p) continue
    if (!hasAnyMetadata(p) && !playerCanControl(p)) continue
    count += 1
    if (count >= MAX_PLAYERS) return MAX_PLAYERS
  }
  return count
}

// Single O(N) linear scan over at most MAX_SCAN_PLAYERS entries with zero sorting.
function selectActivePlayer(players, preferredKey) {
  if (!players || typeof players.length !== "number") return null
  var scanLimit = Math.min(players.length, MAX_SCAN_PLAYERS)
  var pref = sanitizePlainText(preferredKey, MAX_KEY_LEN)

  var preferred = null
  var bestPlaying = null
  var bestOverall = null

  for (var i = 0; i < scanLimit; i++) {
    var p = players[i]
    if (!p) continue
    if (!hasAnyMetadata(p) && !playerCanControl(p)) continue

    if (pref !== "" && !preferred && playerKey(p) === pref) {
      preferred = p
      if (p.isPlaying) return p
    }

    var candidate = makeCandidate(p)
    if (candidate.isPlaying) {
      if (!bestPlaying || compareCandidates(candidate, bestPlaying) < 0) {
        bestPlaying = candidate
      }
    }
    if (!bestOverall || compareCandidates(candidate, bestOverall) < 0) {
      bestOverall = candidate
    }
  }

  if (bestPlaying) return bestPlaying.player
  if (preferred) return preferred
  return bestOverall ? bestOverall.player : null
}

function extractPlayerInfo(player, fallbackPlayerName, includePanelDetails) {
  var detailed = includePanelDetails !== false
  if (!player) {
    return {
      hasPlayer: false,
      hasTrack: false,
      key: "",
      title: "",
      artist: "",
      album: "",
      identity: "",
      artUrl: "",
      isPlaying: false,
      canPlay: false,
      canPause: false,
      canTogglePlaying: false,
      canToggleOrPlayPause: false,
      canGoNext: false,
      canGoPrevious: false,
      canSeek: false,
      canRaise: false,
      positionSupported: false,
      lengthSupported: false,
      position: 0,
      length: 0,
      volumeSupported: false,
      volume: 0,
      shuffleSupported: false,
      shuffle: false,
      loopSupported: false,
      loopState: 0
    }
  }

  var title = sanitizePlainText(player.trackTitle, MAX_TITLE_LEN)
  var artist = sanitizePlainText(player.trackArtist, MAX_ARTIST_LEN)
  var album = detailed ? sanitizePlainText(player.trackAlbum, MAX_ALBUM_LEN) : ""
  var identity = sanitizePlainText(player.identity || player.desktopEntry || fallbackPlayerName || "", MAX_IDENTITY_LEN)
  var length = (detailed && player.lengthSupported) ? clampSeconds(player.length, MAX_DURATION_SEC) : 0
  var position = (detailed && player.positionSupported) ? clampSeconds(player.position, length > 0 ? length : MAX_DURATION_SEC) : 0

  return {
    hasPlayer: true,
    hasTrack: title !== "" || artist !== "",
    key: playerKey(player),
    title: title,
    artist: artist,
    album: album,
    identity: identity,
    artUrl: detailed ? sanitizeArtUrl(player.trackArtUrl) : "",
    isPlaying: !!player.isPlaying,
    canPlay: !!player.canPlay,
    canPause: !!player.canPause,
    canTogglePlaying: !!player.canTogglePlaying,
    canToggleOrPlayPause: canToggleOrPlayPause(player),
    canGoNext: !!player.canGoNext,
    canGoPrevious: !!player.canGoPrevious,
    canSeek: detailed && !!player.canSeek,
    canRaise: detailed && !!player.canRaise,
    positionSupported: detailed && !!player.positionSupported,
    lengthSupported: detailed && !!player.lengthSupported && length > 0,
    position: position,
    length: length,
    volumeSupported: detailed && !!player.volumeSupported,
    volume: detailed ? clampVolume(player.volume) : 0,
    shuffleSupported: detailed && !!player.shuffleSupported,
    shuffle: detailed && !!player.shuffle,
    loopSupported: detailed && !!player.loopSupported,
    loopState: detailed ? (Number(player.loopState) || 0) : 0
  }
}

function formatBarLabel(info, showArtist) {
  if (!info || !info.hasPlayer) return ""
  if (info.title && info.artist && showArtist !== false) {
    return sanitizePlainText(info.title + " \u00B7 " + info.artist, MAX_TITLE_LEN)
  }
  return info.title || info.artist || info.identity || ""
}

function formatTrackSummary(info, strings) {
  if (!info || !info.hasPlayer) return ""
  var title = neutralizeMarkup(info.title, MAX_TITLE_LEN)
  var artist = neutralizeMarkup(info.artist, MAX_ARTIST_LEN)
  if (title && artist) {
    var tmpl = strings && typeof strings.trackWithArtist === "string" ? strings.trackWithArtist : "%1 \u2014 %2"
    return tmpl.replace("%1", title).replace("%2", artist)
  }
  return title || artist || neutralizeMarkup(info.identity, MAX_IDENTITY_LEN)
}

// Safe formatter for the shared bar tooltip sink (bar.showTooltip / WidgetButton.tooltipText).
function formatBarTooltip(info, strings) {
  var idle = neutralizeMarkup(strings && strings.idle ? strings.idle : "Now Playing", MAX_TOOLTIP_LEN)
  if (!info || !info.hasPlayer) return idle

  var summary = formatTrackSummary(info, strings)
  var identity = neutralizeMarkup(info.identity, MAX_IDENTITY_LEN)
  if (!summary) return identity || idle

  if (identity && summary !== identity) {
    var tmpl = strings && typeof strings.withPlayer === "string" ? strings.withPlayer : "%1 (%2)"
    return neutralizeMarkup(tmpl.replace("%1", summary).replace("%2", identity), MAX_TOOLTIP_LEN)
  }
  return neutralizeMarkup(summary, MAX_TOOLTIP_LEN)
}

// Safe formatter for Button.tooltipText sinks that interpolate dynamic metadata.
function formatButtonTooltip(text) {
  return neutralizeMarkup(text, MAX_TOOLTIP_LEN)
}

function formatTime(seconds, formatNumberFn) {
  var total = Math.floor(clampSeconds(seconds, MAX_DURATION_SEC))
  var hours = Math.floor(total / 3600)
  var mins = Math.floor((total % 3600) / 60)
  var secs = total % 60
  var fmt = typeof formatNumberFn === "function"
    ? formatNumberFn
    : function(n) { return String(n) }

  var secStr = (secs < 10 ? fmt(0) : "") + fmt(secs)
  if (hours > 0) {
    var minStr = (mins < 10 ? fmt(0) : "") + fmt(mins)
    return fmt(hours) + ":" + minStr + ":" + secStr
  }
  return fmt(mins) + ":" + secStr
}

function nextLoopState(currentState, loopEnum) {
  var noneVal = loopEnum && loopEnum.None !== undefined ? loopEnum.None : 0
  var trackVal = loopEnum && loopEnum.Track !== undefined ? loopEnum.Track : 1
  var playlistVal = loopEnum && loopEnum.Playlist !== undefined ? loopEnum.Playlist : 2

  if (currentState === noneVal) return playlistVal
  if (currentState === playlistVal) return trackVal
  return noneVal
}

function statusPayload(info, playerCount) {
  return JSON.stringify({
    hasPlayer: !!(info && info.hasPlayer),
    hasTrack: !!(info && info.hasTrack),
    playing: !!(info && info.isPlaying),
    title: info ? info.title : "",
    artist: info ? info.artist : "",
    album: info ? info.album : "",
    identity: info ? info.identity : "",
    position: info ? Math.round(info.position) : 0,
    length: info ? Math.round(info.length) : 0,
    playerCount: Math.max(0, Math.min(MAX_PLAYERS, Number(playerCount) || 0))
  })
}

if (typeof module !== "undefined") {
  module.exports = {
    MAX_PLAYERS: MAX_PLAYERS,
    MAX_SCAN_PLAYERS: MAX_SCAN_PLAYERS,
    MAX_TITLE_LEN: MAX_TITLE_LEN,
    MAX_ARTIST_LEN: MAX_ARTIST_LEN,
    MAX_ALBUM_LEN: MAX_ALBUM_LEN,
    MAX_IDENTITY_LEN: MAX_IDENTITY_LEN,
    MAX_TOOLTIP_LEN: MAX_TOOLTIP_LEN,
    MAX_RAW_TEXT_LEN: MAX_RAW_TEXT_LEN,
    MAX_ART_URL_LEN: MAX_ART_URL_LEN,
    MAX_ART_BYTES: MAX_ART_BYTES,
    MAX_ART_DATA_URL_LEN: MAX_ART_DATA_URL_LEN,
    MIN_LABEL_WIDTH: MIN_LABEL_WIDTH,
    MAX_LABEL_WIDTH: MAX_LABEL_WIDTH,
    DEFAULT_LABEL_WIDTH: DEFAULT_LABEL_WIDTH,
    MAX_DURATION_SEC: MAX_DURATION_SEC,
    sanitizePlainText: sanitizePlainText,
    neutralizeMarkup: neutralizeMarkup,
    sanitizeArtUrl: sanitizeArtUrl,
    artFilePath: artFilePath,
    sanitizeArtDataUrl: sanitizeArtDataUrl,
    clampLabelWidth: clampLabelWidth,
    clampSeconds: clampSeconds,
    clampVolume: clampVolume,
    isProxyPlayer: isProxyPlayer,
    playerKey: playerKey,
    playerCanControl: playerCanControl,
    canToggleOrPlayPause: canToggleOrPlayPause,
    hasTrackMetadata: hasTrackMetadata,
    hasAnyMetadata: hasAnyMetadata,
    boundedPlayerList: boundedPlayerList,
    orderedPlayers: orderedPlayers,
    countPlayers: countPlayers,
    selectActivePlayer: selectActivePlayer,
    extractPlayerInfo: extractPlayerInfo,
    formatBarLabel: formatBarLabel,
    formatTrackSummary: formatTrackSummary,
    formatBarTooltip: formatBarTooltip,
    formatButtonTooltip: formatButtonTooltip,
    formatTime: formatTime,
    nextLoopState: nextLoopState,
    statusPayload: statusPayload
  }
}
