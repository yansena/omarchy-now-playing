var MAX_PLAYERS = 16
var MAX_TITLE_LEN = 160
var MAX_ARTIST_LEN = 120
var MAX_ALBUM_LEN = 120
var MAX_IDENTITY_LEN = 64
var MAX_KEY_LEN = 160
var MAX_TOOLTIP_LEN = 260
var MAX_ART_URL_LEN = 1024
var MIN_LABEL_WIDTH = 60
var MAX_LABEL_WIDTH = 400
var DEFAULT_LABEL_WIDTH = 180
var MAX_DURATION_SEC = 86400 * 7

// Strip ASCII control chars, collapse whitespace, and cap string length.
function sanitizePlainText(value, maxLen) {
  if (value === undefined || value === null) return ""
  var limit = (typeof maxLen === "number" && isFinite(maxLen) && maxLen > 0) ? Math.floor(maxLen) : MAX_TITLE_LEN
  var text = String(value)
    .replace(/[\u0000-\u001F\u007F]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
  if (text.length <= limit) return text
  if (limit <= 1) return text.slice(0, limit)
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

// Allow only safe local file:// artwork URLs. Rejects remote http(s) trackers,
// javascript/data URIs, control characters, and parent-directory traversal.
function sanitizeArtUrl(rawUrl) {
  if (typeof rawUrl !== "string") return ""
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
  var dbusName = String(player.dbusName || "").toLowerCase()
  var desktopEntry = String(player.desktopEntry || "").toLowerCase()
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

function orderedPlayers(players) {
  if (!players || typeof players.length !== "number") return []
  var list = []
  for (var i = 0; i < players.length; i++) {
    var p = players[i]
    if (!p) continue
    if (!hasAnyMetadata(p) && !playerCanControl(p)) continue
    list.push(p)
  }

  list.sort(function(a, b) {
    if (!!a.isPlaying !== !!b.isPlaying) return a.isPlaying ? -1 : 1
    if (hasTrackMetadata(a) !== hasTrackMetadata(b)) return hasTrackMetadata(a) ? -1 : 1
    if (isProxyPlayer(a) !== isProxyPlayer(b)) return isProxyPlayer(a) ? 1 : -1
    var la = sortLabel(a)
    var lb = sortLabel(b)
    if (la < lb) return -1
    if (la > lb) return 1
    return 0
  })

  if (list.length > MAX_PLAYERS) return list.slice(0, MAX_PLAYERS)
  return list
}

function selectActivePlayer(players, preferredKey) {
  var ordered = orderedPlayers(players)
  if (ordered.length === 0) return null

  var pref = sanitizePlainText(preferredKey, MAX_KEY_LEN)
  var preferred = null
  if (pref !== "") {
    for (var i = 0; i < ordered.length; i++) {
      if (playerKey(ordered[i]) === pref) {
        preferred = ordered[i]
        break
      }
    }
  }

  if (preferred && preferred.isPlaying) return preferred

  for (var j = 0; j < ordered.length; j++) {
    if (ordered[j].isPlaying) return ordered[j]
  }

  if (preferred) return preferred
  return ordered[0]
}

function extractPlayerInfo(player, fallbackPlayerName) {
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
  var album = sanitizePlainText(player.trackAlbum, MAX_ALBUM_LEN)
  var identity = sanitizePlainText(player.identity || player.desktopEntry || fallbackPlayerName || "", MAX_IDENTITY_LEN)
  var length = player.lengthSupported ? clampSeconds(player.length, MAX_DURATION_SEC) : 0
  var position = player.positionSupported ? clampSeconds(player.position, length > 0 ? length : MAX_DURATION_SEC) : 0

  return {
    hasPlayer: true,
    hasTrack: title !== "" || artist !== "",
    key: playerKey(player),
    title: title,
    artist: artist,
    album: album,
    identity: identity,
    artUrl: sanitizeArtUrl(player.trackArtUrl),
    isPlaying: !!player.isPlaying,
    canPlay: !!player.canPlay,
    canPause: !!player.canPause,
    canTogglePlaying: !!player.canTogglePlaying,
    canToggleOrPlayPause: canToggleOrPlayPause(player),
    canGoNext: !!player.canGoNext,
    canGoPrevious: !!player.canGoPrevious,
    canSeek: !!player.canSeek,
    canRaise: !!player.canRaise,
    positionSupported: !!player.positionSupported,
    lengthSupported: !!player.lengthSupported && length > 0,
    position: position,
    length: length,
    volumeSupported: !!player.volumeSupported,
    volume: clampVolume(player.volume),
    shuffleSupported: !!player.shuffleSupported,
    shuffle: !!player.shuffle,
    loopSupported: !!player.loopSupported,
    loopState: Number(player.loopState) || 0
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
    MAX_TITLE_LEN: MAX_TITLE_LEN,
    MAX_ARTIST_LEN: MAX_ARTIST_LEN,
    MAX_ALBUM_LEN: MAX_ALBUM_LEN,
    MAX_IDENTITY_LEN: MAX_IDENTITY_LEN,
    MAX_TOOLTIP_LEN: MAX_TOOLTIP_LEN,
    MAX_ART_URL_LEN: MAX_ART_URL_LEN,
    MIN_LABEL_WIDTH: MIN_LABEL_WIDTH,
    MAX_LABEL_WIDTH: MAX_LABEL_WIDTH,
    DEFAULT_LABEL_WIDTH: DEFAULT_LABEL_WIDTH,
    MAX_DURATION_SEC: MAX_DURATION_SEC,
    sanitizePlainText: sanitizePlainText,
    neutralizeMarkup: neutralizeMarkup,
    sanitizeArtUrl: sanitizeArtUrl,
    clampLabelWidth: clampLabelWidth,
    clampSeconds: clampSeconds,
    clampVolume: clampVolume,
    isProxyPlayer: isProxyPlayer,
    playerKey: playerKey,
    playerCanControl: playerCanControl,
    canToggleOrPlayPause: canToggleOrPlayPause,
    hasTrackMetadata: hasTrackMetadata,
    hasAnyMetadata: hasAnyMetadata,
    orderedPlayers: orderedPlayers,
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
