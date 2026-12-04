import test from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { createRequire } from "node:module"

const require = createRequire(import.meta.url)
const pluginDir = path.resolve(import.meta.dirname, "..")
const Model = require(path.join(pluginDir, "Model.js"))

test("neutralizeMarkup strips control chars, bounds length, and neutralizes markup-shaped input", () => {
  const tracker = '<img src="https://example.invalid/tracker"><b>Song</b>'
  const safe = Model.neutralizeMarkup(tracker)
  assert.ok(!safe.includes("<"), "must not contain raw '<'")
  assert.ok(!safe.includes(">"), "must not contain raw '>'")
  assert.ok(safe.includes("Song"), "keeps readable text")

  const withControls = "Hello\x00\x07\n\t  World"
  assert.equal(Model.neutralizeMarkup(withControls), "Hello World")

  const oversized = "A".repeat(500)
  const bounded = Model.neutralizeMarkup(oversized, 40)
  assert.ok(bounded.length <= 40)
  assert.ok(bounded.endsWith("…"))
})

test("formatBarTooltip neutralizes markup across title, artist, identity, and idle text", () => {
  const maliciousPlayer = {
    dbusName: "org.mpris.MediaPlayer2.evil",
    identity: '<a href="https://example.invalid">Player</a>',
    trackTitle: '<img src="https://example.invalid/pixel.png"> Track',
    trackArtist: "<script>alert(1)</script> Artist",
    isPlaying: true
  }
  const info = Model.extractPlayerInfo(maliciousPlayer)
  const tooltip = Model.formatBarTooltip(info, {
    idle: "<b>Idle</b>",
    trackWithArtist: "%1 — %2",
    withPlayer: "%1 (%2)"
  })

  assert.ok(!tooltip.includes("<"), `tooltip must neutralize '<': ${tooltip}`)
  assert.ok(!tooltip.includes(">"), `tooltip must neutralize '>': ${tooltip}`)
  assert.ok(tooltip.length <= Model.MAX_TOOLTIP_LEN)
  assert.ok(tooltip.includes("Track"))
  assert.ok(tooltip.includes("Artist"))
  assert.ok(tooltip.includes("Player"))

  const idleTooltip = Model.formatBarTooltip(Model.extractPlayerInfo(null), {
    idle: '<img src="https://example.invalid/idle"> Nothing'
  })
  assert.ok(!idleTooltip.includes("<"))
  assert.ok(!idleTooltip.includes(">"))
})

test("formatButtonTooltip neutralizes dynamic raise-player and action tooltips", () => {
  const tip = Model.formatButtonTooltip('Focus <img src="https://example.invalid/x">Spotify')
  assert.ok(!tip.includes("<"))
  assert.ok(!tip.includes(">"))
  assert.ok(tip.includes("Spotify"))
})

test("sanitizeArtUrl allows safe local file:// URLs and rejects remote/traversal/malformed URLs", () => {
  assert.equal(
    Model.sanitizeArtUrl("file:///tmp/album-cover.png"),
    "file:///tmp/album-cover.png"
  )
  assert.equal(
    Model.sanitizeArtUrl("file:///home/user/Music/cover%20art.jpg"),
    "file:///home/user/Music/cover%20art.jpg"
  )

  // Reject remote URLs, data/js URIs, traversal, query strings, control chars, oversized URLs
  assert.equal(Model.sanitizeArtUrl("https://example.invalid/tracker.png"), "")
  assert.equal(Model.sanitizeArtUrl("http://example.invalid/art.jpg"), "")
  assert.equal(Model.sanitizeArtUrl("javascript:alert(1)"), "")
  assert.equal(Model.sanitizeArtUrl("data:image/svg+xml,<svg/>"), "")
  assert.equal(Model.sanitizeArtUrl("file:///tmp/../../etc/passwd"), "")
  assert.equal(Model.sanitizeArtUrl("file:///tmp/%2e%2e/secret.png"), "")
  assert.equal(Model.sanitizeArtUrl("file:///tmp/art.png?leak=1"), "")
  assert.equal(Model.sanitizeArtUrl("file:///tmp/art\n.png"), "")
  assert.equal(Model.sanitizeArtUrl("file:///" + "a".repeat(2000)), "")
})

test("extractPlayerInfo bounds oversized strings and invalid numeric values", () => {
  const info = Model.extractPlayerInfo({
    dbusName: "org.mpris.MediaPlayer2.spotify",
    identity: "S".repeat(300),
    trackTitle: "T".repeat(500),
    trackArtist: "A".repeat(500),
    trackAlbum: "B".repeat(500),
    trackArtUrl: "https://example.invalid/cover.png",
    isPlaying: true,
    lengthSupported: true,
    length: Number.POSITIVE_INFINITY,
    positionSupported: true,
    position: -42,
    volumeSupported: true,
    volume: 99
  })

  assert.ok(info.title.length <= Model.MAX_TITLE_LEN)
  assert.ok(info.artist.length <= Model.MAX_ARTIST_LEN)
  assert.ok(info.album.length <= Model.MAX_ALBUM_LEN)
  assert.ok(info.identity.length <= Model.MAX_IDENTITY_LEN)
  assert.equal(info.artUrl, "")
  assert.equal(info.length, 0)
  assert.equal(info.lengthSupported, false)
  assert.equal(info.position, 0)
  assert.equal(info.volume, 1)
})

test("orderedPlayers prioritizes playing, track metadata, non-proxy, and caps player count", () => {
  const proxyPlaying = {
    dbusName: "org.mpris.MediaPlayer2.playerctld",
    desktopEntry: "playerctld",
    trackTitle: "Proxy Song",
    isPlaying: true
  }
  const realPlaying = {
    dbusName: "org.mpris.MediaPlayer2.spotify",
    identity: "Spotify",
    trackTitle: "Real Song",
    isPlaying: true
  }
  const pausedWithTrack = {
    dbusName: "org.mpris.MediaPlayer2.firefox",
    identity: "Firefox",
    trackTitle: "Paused Video",
    isPlaying: false
  }
  const emptyPlayer = {
    dbusName: "org.mpris.MediaPlayer2.empty",
    isPlaying: false
  }

  const ordered = Model.orderedPlayers([emptyPlayer, pausedWithTrack, proxyPlaying, realPlaying])
  assert.equal(ordered.length, 3)
  assert.equal(ordered[0].dbusName, realPlaying.dbusName)
  assert.equal(ordered[1].dbusName, proxyPlaying.dbusName)
  assert.equal(ordered[2].dbusName, pausedWithTrack.dbusName)

  const many = Array.from({ length: 40 }, (_, i) => ({
    dbusName: `org.mpris.MediaPlayer2.p${i}`,
    identity: `Player ${i}`,
    trackTitle: `Track ${i}`,
    isPlaying: false
  }))
  assert.equal(Model.orderedPlayers(many).length, Model.MAX_PLAYERS)
})

test("selectActivePlayer respects preferred player when playing or when all paused", () => {
  const a = { dbusName: "org.mpris.MediaPlayer2.a", identity: "A", trackTitle: "One", isPlaying: false }
  const b = { dbusName: "org.mpris.MediaPlayer2.b", identity: "B", trackTitle: "Two", isPlaying: false }

  assert.equal(Model.selectActivePlayer([a, b], Model.playerKey(b)), b)

  const aPlaying = { ...a, isPlaying: true }
  assert.equal(Model.selectActivePlayer([aPlaying, b], Model.playerKey(b)), aPlaying)
})

test("formatTime and nextLoopState handle edge cases and locale number formatting", () => {
  assert.equal(Model.formatTime(0), "0:00")
  assert.equal(Model.formatTime(-10), "0:00")
  assert.equal(Model.formatTime(NaN), "0:00")
  assert.equal(Model.formatTime(65), "1:05")
  assert.equal(Model.formatTime(3661), "1:01:01")
  assert.equal(Model.formatTime(125, (n) => `[${n}]`), "[2]:[0][5]")

  const enumObj = { None: 0, Track: 1, Playlist: 2 }
  assert.equal(Model.nextLoopState(enumObj.None, enumObj), enumObj.Playlist)
  assert.equal(Model.nextLoopState(enumObj.Playlist, enumObj), enumObj.Track)
  assert.equal(Model.nextLoopState(enumObj.Track, enumObj), enumObj.None)
})

test("QML UI safety and motion audit: no bare Text elements and all animation durations use Style.duration()", () => {
  const panelQml = fs.readFileSync(path.join(pluginDir, "Panel.qml"), "utf8")
  const plainTextQml = fs.readFileSync(path.join(pluginDir, "PlainText.qml"), "utf8")

  // PlainText must enforce Text.PlainText
  assert.match(plainTextQml, /textFormat:\s*Text\.PlainText/)

  // Panel.qml must not declare bare Text { ... } elements (use PlainText instead)
  assert.equal(/\bText\s*\{/.test(panelQml), false, "Panel.qml must use PlainText instead of bare Text")

  // Every animation duration in Panel.qml must go through Style.duration(...)
  const durationMatches = [...panelQml.matchAll(/duration:\s*([^\n;}]+)/g)]
  for (const m of durationMatches) {
    assert.match(m[1].trim(), /^Style\.duration\(/, `Bare duration found: ${m[0]}`)
  }

  // Must not read Omarchy's internal I18n.t() catalog
  assert.equal(/\bI18n\.tn?\s*\(/.test(panelQml), false, "Plugin must use strings.t()/tn(), not Commons.I18n.t()")
})

test("i18n catalogs contain every key referenced by Panel.qml", () => {
  const panelQml = fs.readFileSync(path.join(pluginDir, "Panel.qml"), "utf8")
  const en = JSON.parse(fs.readFileSync(path.join(pluginDir, "i18n/en.json"), "utf8"))
  const ptBr = JSON.parse(fs.readFileSync(path.join(pluginDir, "i18n/pt-BR.json"), "utf8"))

  const usedKeys = new Set([...panelQml.matchAll(/strings\.tn?\(\s*"([^"]+)"/g)].map((m) => m[1]))
  assert.ok(usedKeys.size > 0, "expected translation keys in Panel.qml")

  for (const key of usedKeys) {
    assert.ok(Object.prototype.hasOwnProperty.call(en, key), `missing key '${key}' in i18n/en.json`)
    assert.ok(Object.prototype.hasOwnProperty.call(ptBr, key), `missing key '${key}' in i18n/pt-BR.json`)
  }
})
