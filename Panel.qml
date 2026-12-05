import QtQuick
import Quickshell
import Quickshell.Io
import Quickshell.Services.Mpris
import qs.Commons
import qs.Commons as Commons
import qs.Ui
import "Model.js" as Model

Panel {
  id: root
  moduleName: "yansena.now-playing"
  ipcTarget: "yansena.now-playing"
  manageIpc: false

  Commons.Translations {
    id: strings
    directory: Qt.resolvedUrl("i18n")
  }

  // ---- layout & theme tokens
  readonly property bool vertical: bar ? bar.vertical : false
  readonly property int barSize: bar ? bar.barSize : Style.bar.sizeHorizontal
  readonly property color foreground: bar ? bar.foreground : Commons.Color.foreground
  readonly property color dim: Qt.darker(foreground, 1.45)
  readonly property color fainter: Qt.darker(foreground, 1.85)
  readonly property string fontFamily: bar ? bar.fontFamily : Style.font.family

  // ---- user settings (validated and bounded)
  readonly property int maxLabelWidth: Model.clampLabelWidth(setting("maxLabelWidth", Model.DEFAULT_LABEL_WIDTH))
  readonly property bool showArtist: setting("showArtist", true) !== false
  readonly property bool hideWhenIdle: setting("hideWhenIdle", false) === true

  // ---- reactive MPRIS state (bounded & coalesced)
  readonly property var allPlayers: Mpris.players ? Mpris.players.values : []
  readonly property var observedPlayers: Model.boundedPlayerList(allPlayers)
  property string preferredPlayerKey: ""
  property int stateVersion: 0
  property real livePosition: 0
  property real wheelRemainder: 0

  // Verified raster artwork data URI read from a single opened file descriptor
  // by bin/load-artwork.py (regular file, <= MAX_ART_BYTES, verified magic bytes).
  // Only populated while the panel is open and cleared immediately on close.
  readonly property string artLoaderScript: Model.artFilePath(String(Qt.resolvedUrl("bin/load-artwork.py")))
  property string verifiedArtDataUrl: ""
  property string checkedArtUrl: ""
  property int artCheckSeq: 0
  property bool artCheckQueued: false

  // Keyboard cursor over the player switcher list (-1 means transport focus).
  property bool cursorActive: false
  property int playerCursor: -1

  // Single O(N) bounded scan — no sorting required to track the active player.
  readonly property var activePlayer: {
    var _ = stateVersion
    return Model.selectActivePlayer(allPlayers, preferredPlayerKey)
  }

  // Bounded top-K player switcher list — only computed while the panel is open.
  readonly property var players: {
    if (!opened) return []
    var _ = stateVersion
    return Model.orderedPlayers(allPlayers)
  }

  readonly property var activeInfo: {
    var _ = stateVersion
    return Model.extractPlayerInfo(activePlayer, strings.t("panel.unknownPlayer"), opened)
  }

  readonly property string candidateArtUrl: opened ? activeInfo.artUrl : ""
  readonly property bool hasPlayer: activeInfo.hasPlayer
  readonly property bool hasTrack: activeInfo.hasTrack
  readonly property bool showBarTrigger: hasPlayer || !hideWhenIdle

  readonly property string barGlyph: !hasPlayer ? "󰝚" : (activeInfo.isPlaying ? "󰏤" : "󰐊")
  readonly property string barLabel: Model.formatBarLabel(activeInfo, showArtist)
  readonly property string barTooltip: Model.formatBarTooltip(activeInfo, {
    idle: strings.t("tooltip.idle"),
    trackWithArtist: strings.t("tooltip.trackWithArtist"),
    withPlayer: strings.t("tooltip.withPlayer")
  })

  readonly property string statusText: !hasPlayer ? strings.t("panel.nothingPlaying")
    : activeInfo.isPlaying ? strings.t("panel.playing")
    : (activePlayer && activePlayer.playbackState === MprisPlaybackState.Stopped
        ? strings.t("panel.stopped")
        : strings.t("panel.paused"))

  readonly property string playPauseTooltip: Model.formatButtonTooltip(
    activeInfo.isPlaying ? strings.t("action.pause") : strings.t("action.play")
  )
  readonly property string shuffleTooltip: Model.formatButtonTooltip(
    activeInfo.shuffle ? strings.t("action.shuffleOn") : strings.t("action.shuffleOff")
  )
  readonly property string loopGlyph: activeInfo.loopState === MprisLoopState.Track ? "󰑘" : "󰑖"
  readonly property string loopTooltip: Model.formatButtonTooltip(
    activeInfo.loopState === MprisLoopState.Track ? strings.t("action.loopTrack")
    : activeInfo.loopState === MprisLoopState.Playlist ? strings.t("action.loopPlaylist")
    : strings.t("action.loopNone")
  )
  readonly property string volumeGlyph: activeInfo.volume <= 0.001 ? "󰝟"
    : activeInfo.volume < 0.5 ? "󰖀"
    : "󰕾"

  visible: showBarTrigger
  implicitWidth: showBarTrigger ? barButton.implicitWidth : 0
  implicitHeight: showBarTrigger ? barButton.implicitHeight : 0

  function bumpState() {
    stateVersion += 1
  }

  function scheduleStateRefresh() {
    if (!stateCoalesceTimer.running) stateCoalesceTimer.start()
  }

  function syncPosition() {
    if (!opened || !activePlayer || !activeInfo.positionSupported) {
      livePosition = 0
      return
    }
    livePosition = Model.clampSeconds(activePlayer.position, activeInfo.length)
  }

  function clearArtwork() {
    artCheckSeq += 1
    artCheckQueued = false
    verifiedArtDataUrl = ""
    checkedArtUrl = ""
  }

  function requestArtCheck() {
    var candidate = candidateArtUrl
    if (!opened || candidate === "") {
      clearArtwork()
      return
    }
    if (candidate === checkedArtUrl) return

    artCheckSeq += 1
    verifiedArtDataUrl = ""

    if (artCheckProc.running) {
      artCheckQueued = true
      return
    }

    var filePath = Model.artFilePath(candidate)
    if (filePath === "" || artLoaderScript === "") {
      checkedArtUrl = candidate
      return
    }

    artCheckProc.pendingSeq = artCheckSeq
    artCheckProc.pendingUrl = candidate
    artCheckProc.command = ["/usr/bin/python3", artLoaderScript, filePath, String(Model.MAX_ART_BYTES)]
    artCheckProc.running = true
  }

  onCandidateArtUrlChanged: requestArtCheck()

  onActivePlayerChanged: {
    if (opened) {
      syncPosition()
      if (players.length <= 1) playerCursor = -1
    }
  }

  onOpenedChanged: {
    if (opened) {
      stateCoalesceTimer.stop()
      cursorActive = false
      playerCursor = -1
      bumpState()
      syncPosition()
      requestArtCheck()
    } else {
      clearArtwork()
      livePosition = 0
    }
  }

  // Coalesce bursts of MPRIS property signals into at most one update per 50ms.
  Timer {
    id: stateCoalesceTimer
    interval: 50
    repeat: false
    onTriggered: root.bumpState()
  }

  // Open the local artwork path once, enforce S_ISREG + MAX_ART_BYTES + raster
  // magic bytes on that exact fd, and emit a bounded data: URI for Qt to decode
  // directly (no second open of the path, so no TOCTOU). Never runs while closed.
  Process {
    id: artCheckProc
    property int pendingSeq: 0
    property string pendingUrl: ""

    onRunningChanged: {
      if (!running && root.artCheckQueued) {
        root.artCheckQueued = false
        Qt.callLater(root.requestArtCheck)
      }
    }

    stdout: StdioCollector {
      onStreamFinished: {
        if (!root.opened) return
        if (artCheckProc.pendingSeq !== root.artCheckSeq) return
        if (artCheckProc.pendingUrl !== root.candidateArtUrl) return

        root.checkedArtUrl = artCheckProc.pendingUrl
        root.verifiedArtDataUrl = Model.sanitizeArtDataUrl(text)
      }
    }
  }

  // Observe only bar-relevant signals on a bounded set of MPRIS players.
  Instantiator {
    model: root.observedPlayers
    delegate: Connections {
      required property var modelData
      target: modelData

      function onIsPlayingChanged() { root.scheduleStateRefresh() }
      function onTrackTitleChanged() { root.scheduleStateRefresh() }
      function onTrackArtistChanged() { root.scheduleStateRefresh() }
      function onIdentityChanged() { root.scheduleStateRefresh() }
      function onDesktopEntryChanged() { root.scheduleStateRefresh() }
      function onCanPlayChanged() { root.scheduleStateRefresh() }
      function onCanPauseChanged() { root.scheduleStateRefresh() }
      function onCanTogglePlayingChanged() { root.scheduleStateRefresh() }
    }
  }

  // Panel-only signals on the active player are only observed while open.
  Connections {
    target: root.opened ? root.activePlayer : null

    function onPlaybackStateChanged() { root.scheduleStateRefresh(); root.syncPosition() }
    function onTrackAlbumChanged() { root.scheduleStateRefresh() }
    function onTrackArtUrlChanged() { root.scheduleStateRefresh() }
    function onLoopStateChanged() { root.scheduleStateRefresh() }
    function onShuffleChanged() { root.scheduleStateRefresh() }
    function onVolumeChanged() { root.scheduleStateRefresh() }
    function onPositionChanged() { root.syncPosition() }
    function onLengthChanged() { root.scheduleStateRefresh(); root.syncPosition() }
    function onCanGoNextChanged() { root.scheduleStateRefresh() }
    function onCanGoPreviousChanged() { root.scheduleStateRefresh() }
    function onCanSeekChanged() { root.scheduleStateRefresh() }
    function onCanRaiseChanged() { root.scheduleStateRefresh() }
  }

  // Only ticks while the panel is open and media is actively playing.
  Timer {
    id: positionTimer
    interval: 1000
    repeat: true
    running: root.opened && root.activeInfo.isPlaying && root.activeInfo.lengthSupported
    onTriggered: root.syncPosition()
  }

  // ---- playback actions
  function togglePlayPause() {
    var p = activePlayer
    if (!p) return false
    if (p.isPlaying && p.canPause) {
      p.pause()
      return true
    }
    if (!p.isPlaying && p.canPlay) {
      p.play()
      return true
    }
    if (p.canTogglePlaying) {
      p.togglePlaying()
      return true
    }
    return false
  }

  function nextTrack() {
    var p = activePlayer
    if (!p || !p.canGoNext) return false
    p.next()
    return true
  }

  function previousTrack() {
    var p = activePlayer
    if (!p || !p.canGoPrevious) return false
    p.previous()
    return true
  }

  function seekTo(seconds) {
    var p = activePlayer
    if (!p || !p.canSeek || !activeInfo.lengthSupported) return false
    var target = Model.clampSeconds(seconds, activeInfo.length)
    p.position = target
    livePosition = target
    return true
  }

  function seekBy(deltaSeconds) {
    if (!activeInfo.lengthSupported) return false
    return seekTo(livePosition + deltaSeconds)
  }

  function toggleShuffle() {
    var p = activePlayer
    if (!p || !p.shuffleSupported) return false
    p.shuffle = !p.shuffle
    return true
  }

  function cycleLoop() {
    var p = activePlayer
    if (!p || !p.loopSupported) return false
    p.loopState = Model.nextLoopState(p.loopState, MprisLoopState)
    return true
  }

  function setPlayerVolume(value) {
    var p = activePlayer
    if (!p || !p.volumeSupported) return false
    p.volume = Model.clampVolume(value)
    return true
  }

  function adjustVolume(delta) {
    if (!activeInfo.volumeSupported) return false
    return setPlayerVolume(activeInfo.volume + delta)
  }

  function raisePlayer() {
    var p = activePlayer
    if (!p || !p.canRaise) return false
    p.raise()
    root.close()
    return true
  }

  function selectPlayerByKey(key) {
    if (!key) return false
    preferredPlayerKey = key
    stateCoalesceTimer.stop()
    bumpState()
    syncPosition()
    return true
  }

  function movePlayerCursor(step) {
    if (players.length <= 1) return
    cursorActive = true
    if (playerCursor < 0) {
      playerCursor = step > 0 ? 0 : players.length - 1
    } else {
      playerCursor = (playerCursor + step + players.length) % players.length
    }
  }

  function activateKeyboardSelection() {
    if (cursorActive && playerCursor >= 0 && playerCursor < players.length) {
      selectPlayerByKey(Model.playerKey(players[playerCursor]))
      cursorActive = false
      playerCursor = -1
      return
    }
    togglePlayPause()
  }

  function handleBarWheel(deltaY) {
    if (!hasPlayer) return
    var step = Util.wheelSteps(wheelRemainder, deltaY)
    wheelRemainder = step.remainder
    if (step.steps > 0) previousTrack()
    else if (step.steps < 0) nextTrack()
  }

  ShellIpc {
    target: root.ipcTarget

    function open(): void { root.open() }
    function close(): void { root.close() }
    function show(): void { root.open() }
    function hide(): void { root.close() }
    function toggle(): void { root.toggle() }
    function playPause(): string { return root.togglePlayPause() ? "ok" : "unhandled" }
    function next(): string { return root.nextTrack() ? "ok" : "unhandled" }
    function previous(): string { return root.previousTrack() ? "ok" : "unhandled" }
    function status(): string {
      var info = Model.extractPlayerInfo(root.activePlayer, strings.t("panel.unknownPlayer"), true)
      return Model.statusPayload(info, Model.countPlayers(root.allPlayers))
    }
  }

  // ---- bar trigger
  WidgetButton {
    id: barButton
    anchors.fill: parent
    bar: root.bar
    labelVisible: false
    hasVisualContent: root.showBarTrigger
    tooltipText: root.barTooltip
    fixedWidth: root.vertical ? -1
      : (root.barLabel !== "" ? Math.ceil(barContent.implicitWidth + Style.space(14)) : Style.bar.statusSlot)
    fixedHeight: root.vertical ? Style.bar.iconSlot : -1

    onPressed: function(buttonCode) {
      if (buttonCode === Qt.MiddleButton) root.togglePlayPause()
      else if (buttonCode === Qt.RightButton) root.nextTrack()
      else root.toggle()
    }

    onWheelMoved: function(delta) { root.handleBarWheel(delta) }

    Row {
      id: barContent
      anchors.centerIn: parent
      spacing: Style.space(6)
      scale: barButton.pressScale

      PlainText {
        id: barIcon
        anchors.verticalCenter: parent.verticalCenter
        text: root.barGlyph
        color: root.activeInfo.isPlaying ? root.barForeground : Qt.darker(root.barForeground, 1.45)
        font.family: root.fontFamily
        font.pixelSize: Style.font.body

        Behavior on color {
          enabled: !root.bar || root.bar.foregroundAnimationEnabled
          ColorAnimation { duration: Style.duration(160); easing.type: Easing.OutCubic }
        }
      }

      TextMetrics {
        id: barLabelMetrics
        font.family: root.fontFamily
        font.pixelSize: Style.font.body
        text: root.barLabel
      }

      PlainText {
        id: barLabelText
        anchors.verticalCenter: parent.verticalCenter
        visible: !root.vertical && root.barLabel !== ""
        text: root.barLabel
        color: root.activeInfo.isPlaying ? root.barForeground : Qt.darker(root.barForeground, 1.25)
        font.family: root.fontFamily
        font.pixelSize: Style.font.body
        elide: Text.ElideRight
        width: visible ? Math.min(root.maxLabelWidth, Math.ceil(barLabelMetrics.advanceWidth) + 2) : 0

        Behavior on color {
          enabled: !root.bar || root.bar.foregroundAnimationEnabled
          ColorAnimation { duration: Style.duration(160); easing.type: Easing.OutCubic }
        }
      }
    }
  }

  // ---- control panel
  KeyboardPanel {
    id: panel
    anchorItem: barButton
    owner: root
    bar: root.bar
    open: root.opened
    focusTarget: panel.loadedContent
    contentWidth: panel.fittedContentWidth(Style.space(340))
    contentHeight: panel.fittedContentHeight(panel.loadedContentHeight, Style.space(520))

    content: PanelKeyCatcher {
      id: keyCatcher
      anchors.fill: parent
      implicitHeight: contentColumn.implicitHeight

      onCloseRequested: root.close()
      onTabRequested: function(direction) { root.switchPanel(direction) }
      onActivateRequested: root.activateKeyboardSelection()
      onMoveRequested: function(dx, dy) {
        if (dy !== 0) root.movePlayerCursor(dy)
        else if (dx > 0) root.nextTrack()
        else if (dx < 0) root.previousTrack()
      }
      onTextKey: function(key) {
        if (key === "s" || key === "S") root.toggleShuffle()
        else if (key === "r" || key === "R") root.cycleLoop()
        else if (key === "[") root.seekBy(-5)
        else if (key === "]") root.seekBy(5)
        else if (key === "-") root.adjustVolume(-0.05)
        else if (key === "+" || key === "=") root.adjustVolume(0.05)
      }

      Column {
        id: contentColumn
        width: parent.width
        spacing: Style.spacing.xl

        // ---- empty state when no MPRIS player is running
        Column {
          visible: !root.hasPlayer
          width: parent.width
          spacing: Style.spacing.md
          topPadding: Style.spacing.lg
          bottomPadding: Style.spacing.lg

          PlainText {
            anchors.horizontalCenter: parent.horizontalCenter
            text: "󰝚"
            color: root.dim
            font.family: root.fontFamily
            font.pixelSize: Style.font.displayLarge
          }

          PlainText {
            anchors.horizontalCenter: parent.horizontalCenter
            text: strings.t("panel.nothingPlaying")
            color: root.foreground
            font.family: root.fontFamily
            font.pixelSize: Style.font.subtitle
            font.bold: true
          }

          PlainText {
            width: parent.width
            horizontalAlignment: Text.AlignHCenter
            wrapMode: Text.WordWrap
            text: strings.t("panel.emptyHint")
            color: root.dim
            font.family: root.fontFamily
            font.pixelSize: Style.font.bodySmall
          }
        }

        // ---- active track card
        Row {
          visible: root.hasPlayer
          width: parent.width
          spacing: Style.spacing.xl

          BorderSurface {
            id: artFrame
            width: Style.space(68)
            height: Style.space(68)
            radius: Style.cornerRadius
            color: Style.normalFillFor(root.foreground, Commons.Color.accent)
            borderSpec: Border.controlSpec("normal", root.foreground, Commons.Color.accent)

            // Mounted only while the panel is open and after bin/load-artwork.py
            // verifies & reads bounded raster bytes from a single opened fd.
            // Qt decodes the verified data: URI directly (never re-opening the
            // filesystem path), and cache: false prevents retaining textures.
            Loader {
              id: artLoader
              anchors.fill: parent
              anchors.margins: Style.space(2)
              active: root.opened && root.verifiedArtDataUrl !== ""
              sourceComponent: Image {
                anchors.fill: parent
                source: root.verifiedArtDataUrl
                fillMode: Image.PreserveAspectCrop
                clip: true
                asynchronous: true
                cache: false
                smooth: true
                sourceSize.width: Math.max(1, Math.ceil(artFrame.width * Screen.devicePixelRatio))
                sourceSize.height: Math.max(1, Math.ceil(artFrame.height * Screen.devicePixelRatio))
              }
            }

            PlainText {
              anchors.centerIn: parent
              visible: !artLoader.active || !artLoader.item || artLoader.item.status !== Image.Ready
              text: "󰝚"
              color: root.dim
              font.family: root.fontFamily
              font.pixelSize: Style.font.displayLarge
            }
          }

          Column {
            width: Math.max(0, parent.width - artFrame.width - Style.spacing.xl)
            spacing: Style.spacing.xs
            anchors.verticalCenter: parent.verticalCenter

            Row {
              width: parent.width
              spacing: Style.spacing.sm

              PlainText {
                id: metaLine
                width: Math.max(0, parent.width - (raiseBtn.visible ? raiseBtn.implicitWidth + Style.spacing.sm : 0))
                anchors.verticalCenter: parent.verticalCenter
                text: root.activeInfo.identity
                  ? (root.activeInfo.identity + " · " + root.statusText)
                  : root.statusText
                color: root.dim
                font.family: root.fontFamily
                font.pixelSize: Style.font.caption
                font.bold: true
                elide: Text.ElideRight
              }

              Button {
                id: raiseBtn
                visible: root.activeInfo.canRaise
                iconText: "󰏌"
                iconSize: Style.font.iconSmall
                foreground: root.dim
                horizontalPadding: Style.spacing.xs
                verticalPadding: Style.spacing.xxs
                tooltipText: Model.formatButtonTooltip(strings.t("action.raisePlayer").arg(root.activeInfo.identity))
                onClicked: root.raisePlayer()
              }
            }

            PlainText {
              width: parent.width
              text: root.activeInfo.title || strings.t("panel.unknownTrack")
              color: root.foreground
              font.family: root.fontFamily
              font.pixelSize: Style.font.subtitle
              font.bold: true
              elide: Text.ElideRight
            }

            PlainText {
              width: parent.width
              visible: text !== ""
              text: root.activeInfo.artist
              color: root.dim
              font.family: root.fontFamily
              font.pixelSize: Style.font.bodySmall
              elide: Text.ElideRight
            }

            PlainText {
              width: parent.width
              visible: text !== ""
              text: root.activeInfo.album
              color: root.fainter
              font.family: root.fontFamily
              font.pixelSize: Style.font.caption
              elide: Text.ElideRight
            }
          }
        }

        // ---- seek / progress bar
        Column {
          visible: root.hasPlayer && root.activeInfo.lengthSupported
          width: parent.width
          spacing: Style.spacing.xxs

          PanelSlider {
            id: seekSlider
            width: parent.width
            bar: root.bar
            minimum: 0
            maximum: Math.max(1, root.activeInfo.length)
            step: 5
            value: root.livePosition
            enabled: root.activeInfo.canSeek
            opacity: enabled ? 1.0 : 0.65
            onReleased: function(newVal) { root.seekTo(newVal) }
          }

          Item {
            width: parent.width
            height: elapsedText.implicitHeight

            PlainText {
              id: elapsedText
              anchors.left: parent.left
              text: Model.formatTime(
                seekSlider.dragging ? seekSlider.liveValue : root.livePosition,
                Commons.I18n.formatNumber
              )
              color: root.dim
              font.family: root.fontFamily
              font.pixelSize: Style.font.caption
            }

            PlainText {
              anchors.right: parent.right
              text: Model.formatTime(root.activeInfo.length, Commons.I18n.formatNumber)
              color: root.dim
              font.family: root.fontFamily
              font.pixelSize: Style.font.caption
            }
          }
        }

        // ---- transport controls (previous / play-pause / next are not mirrored in RTL)
        Row {
          visible: root.hasPlayer
          anchors.horizontalCenter: parent.horizontalCenter
          spacing: Style.spacing.md
          LayoutMirroring.enabled: false
          LayoutMirroring.childrenInherit: true

          Button {
            visible: root.activeInfo.shuffleSupported
            anchors.verticalCenter: parent.verticalCenter
            iconText: "󰒟"
            iconSize: Style.font.iconSmall
            foreground: root.foreground
            selected: root.activeInfo.shuffle
            horizontalPadding: Style.spacing.lg
            verticalPadding: Style.spacing.controlPaddingY
            tooltipText: root.shuffleTooltip
            onClicked: root.toggleShuffle()
          }

          Button {
            anchors.verticalCenter: parent.verticalCenter
            iconText: "󰒮"
            foreground: root.foreground
            horizontalPadding: Style.spacing.controlPaddingX
            verticalPadding: Style.spacing.controlPaddingY
            enabled: root.activeInfo.canGoPrevious
            opacity: enabled ? 1.0 : 0.4
            tooltipText: Model.formatButtonTooltip(strings.t("action.previous"))
            onClicked: root.previousTrack()
          }

          Button {
            anchors.verticalCenter: parent.verticalCenter
            iconText: root.activeInfo.isPlaying ? "󰏤" : "󰐊"
            iconSize: Style.font.iconLarge
            foreground: root.foreground
            bordered: true
            active: root.activeInfo.isPlaying
            horizontalPadding: Style.spacing.panelGap
            verticalPadding: Style.spacing.controlPaddingY
            enabled: root.activeInfo.canToggleOrPlayPause
            opacity: enabled ? 1.0 : 0.4
            tooltipText: root.playPauseTooltip
            onClicked: root.togglePlayPause()
          }

          Button {
            anchors.verticalCenter: parent.verticalCenter
            iconText: "󰒭"
            foreground: root.foreground
            horizontalPadding: Style.spacing.controlPaddingX
            verticalPadding: Style.spacing.controlPaddingY
            enabled: root.activeInfo.canGoNext
            opacity: enabled ? 1.0 : 0.4
            tooltipText: Model.formatButtonTooltip(strings.t("action.next"))
            onClicked: root.nextTrack()
          }

          Button {
            visible: root.activeInfo.loopSupported
            anchors.verticalCenter: parent.verticalCenter
            iconText: root.loopGlyph
            iconSize: Style.font.iconSmall
            foreground: root.foreground
            selected: root.activeInfo.loopState !== MprisLoopState.None
            horizontalPadding: Style.spacing.lg
            verticalPadding: Style.spacing.controlPaddingY
            tooltipText: root.loopTooltip
            onClicked: root.cycleLoop()
          }
        }

        // ---- per-player volume slider (when exposed by MPRIS)
        Row {
          visible: root.hasPlayer && root.activeInfo.volumeSupported
          width: parent.width
          spacing: Style.spacing.lg

          PlainText {
            id: volumeIcon
            anchors.verticalCenter: parent.verticalCenter
            text: root.volumeGlyph
            color: root.dim
            font.family: root.fontFamily
            font.pixelSize: Style.font.body
            width: Style.space(16)
            horizontalAlignment: Text.AlignHCenter
          }

          PanelSlider {
            id: volumeSlider
            anchors.verticalCenter: parent.verticalCenter
            width: Math.max(0, parent.width - volumeIcon.width - volumePct.width - Style.spacing.lg * 2)
            bar: root.bar
            minimum: 0
            maximum: 1
            step: 0.05
            value: root.activeInfo.volume
            onMoved: function(newVal) { root.setPlayerVolume(newVal) }
            onRightClicked: root.setPlayerVolume(root.activeInfo.volume > 0.001 ? 0 : 1)
          }

          PlainText {
            id: volumePct
            anchors.verticalCenter: parent.verticalCenter
            width: Style.space(34)
            horizontalAlignment: Text.AlignRight
            text: strings.t("panel.volumePercent").arg(Commons.I18n.formatNumber(Math.round(volumeSlider.liveValue * 100)))
            color: root.dim
            font.family: root.fontFamily
            font.pixelSize: Style.font.caption
          }
        }

        // ---- player switcher when multiple MPRIS players exist
        PanelSeparator {
          visible: root.players.length > 1
          foreground: root.foreground
        }

        Column {
          id: playerList
          visible: root.players.length > 1
          width: parent.width
          spacing: Style.spacing.sm

          PanelSectionHeader {
            foreground: root.foreground
            fontFamily: root.fontFamily
            text: strings.tn("panel.players", root.players.length).arg(Commons.I18n.formatNumber(root.players.length))
          }

          Repeater {
            model: root.players

            BorderSurface {
              id: playerRow
              required property var modelData
              required property int index

              readonly property var info: {
                var _ = root.stateVersion
                return Model.extractPlayerInfo(modelData, strings.t("panel.unknownPlayer"), false)
              }
              readonly property bool selected: root.activeInfo.key !== "" && info.key === root.activeInfo.key
              readonly property bool hasCursor: root.cursorActive && root.playerCursor === index
              readonly property bool hot: rowMouse.containsMouse || hasCursor

              width: playerList.width
              height: rowInner.implicitHeight + Style.space(10)
              radius: Style.cornerRadius
              color: hot ? Style.hoverFillFor(root.foreground, Commons.Color.accent)
                : selected ? Style.selectedFillFor(root.foreground, Commons.Color.accent)
                : "transparent"
              borderSpec: hot ? Border.controlSpec("hover-cursor", root.foreground, Commons.Color.accent)
                : selected ? Border.controlSpec("normal", root.foreground, Commons.Color.accent)
                : Border.none()

              Behavior on color {
                ColorAnimation { duration: Style.duration(120); easing.type: Easing.OutCubic }
              }

              Row {
                id: rowInner
                anchors.left: parent.left
                anchors.right: parent.right
                anchors.verticalCenter: parent.verticalCenter
                anchors.leftMargin: playerRow.borderLeft + Style.spacing.lg
                anchors.rightMargin: playerRow.borderRight + Style.spacing.lg
                spacing: Style.spacing.lg

                PlainText {
                  anchors.verticalCenter: parent.verticalCenter
                  width: Style.space(18)
                  horizontalAlignment: Text.AlignHCenter
                  text: playerRow.info.isPlaying ? "󰏤" : "󰐊"
                  color: playerRow.info.isPlaying ? root.foreground : root.dim
                  font.family: root.fontFamily
                  font.pixelSize: Style.font.body
                }

                Column {
                  width: Math.max(0, parent.width - Style.space(26))
                  anchors.verticalCenter: parent.verticalCenter
                  spacing: Style.spacing.xxs

                  PlainText {
                    width: parent.width
                    text: playerRow.info.title || playerRow.info.identity || strings.t("panel.unknownPlayer")
                    color: root.foreground
                    font.family: root.fontFamily
                    font.pixelSize: Style.font.bodySmall
                    font.bold: playerRow.selected
                    elide: Text.ElideRight
                  }

                  PlainText {
                    width: parent.width
                    visible: text !== ""
                    text: playerRow.info.artist
                      ? (playerRow.info.identity ? (playerRow.info.artist + " · " + playerRow.info.identity) : playerRow.info.artist)
                      : (playerRow.info.title ? playerRow.info.identity : "")
                    color: root.dim
                    font.family: root.fontFamily
                    font.pixelSize: Style.font.caption
                    elide: Text.ElideRight
                  }
                }
              }

              MouseArea {
                id: rowMouse
                anchors.fill: parent
                hoverEnabled: true
                cursorShape: Qt.PointingHandCursor
                onClicked: root.selectPlayerByKey(playerRow.info.key)
              }
            }
          }
        }
      }
    }
  }
}
