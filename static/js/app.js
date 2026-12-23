(() => {
  const $ = (id) => document.getElementById(id);

  const video = $("video");
  const iframe = $("iframe");
  const placeholder = $("placeholder");
  const videoWrap = $("videoWrap");
  const playPauseBtn = $("playPauseBtn");
  const seekBar = $("seekBar");
  const timeLabel = $("timeLabel");
  const viewersLabel = $("viewersLabel");
  const fsBtn = $("fsBtn");
  const urlInput = $("urlInput");
  const sendUrlBtn = $("sendUrlBtn");
  const createRoomBtn = $("createRoomBtn");
  const joinRoomBtn = $("joinRoomBtn");
  const loadInRoomBtn = $("loadInRoomBtn");
  const roomIdInput = $("roomIdInput");
  const statusMsg = $("statusMsg");
  const mediaList = $("mediaList");
  const roomLabel = $("roomLabel");
  const copyLinkBtn = $("copyLinkBtn");
  const chatLog = $("chatLog");
  const chatName = $("chatName");
  const chatInput = $("chatInput");
  const chatSendBtn = $("chatSendBtn");
  const micBtn = $("micBtn");
  const camBtn = $("camBtn");
  const mixBar = $("mixBar");
  const camStrip = $("camStrip");

  let ws = null;
  let roomId = null;
  let pingTimer = null;
  let reconnectTimer = null;
  let media = [];
  let selected = null;
  let isRemote = false;
  let duration = 0;
  let ytPlayer = null;
  let ytPoll = null;
  let roomUrl = null;
  let hls = null;
  let hlsLibPromise = null;

  function loadHlsLib() {
    if (window.Hls) return Promise.resolve();
    if (!hlsLibPromise) {
      hlsLibPromise = new Promise((resolve, reject) => {
        const s = document.createElement("script");
        s.src = "https://cdn.jsdelivr.net/npm/hls.js@1.5.17/dist/hls.min.js";
        s.onload = resolve;
        s.onerror = reject;
        document.head.appendChild(s);
      });
    }
    return hlsLibPromise;
  }

  function destroyHls() {
    if (hls) {
      try { hls.destroy(); } catch (e) {}
      hls = null;
    }
  }

  function isHlsSrc(src) {
    return typeof src === "string" && src.toLowerCase().includes("m3u8");
  }

  // load a video source into <video>, using hls.js for HLS streams
  function attachVideo(src) {
    suppressUntil = Date.now() + 800;
    destroyHls();
    video.pause();
    video.removeAttribute("src");
    video.load();
    if (!src) return;
    if (isHlsSrc(src)) {
      const proxied = "/api/hls?url=" + encodeURIComponent(src);
      loadHlsLib().then(() => {
        if (!window.Hls || !window.Hls.isSupported()) {
          video.src = proxied;
          video.load();
          return;
        }
        hls = new window.Hls({ enableWorker: true, lowLatencyMode: false });
        hls.loadSource(proxied);
        hls.attachMedia(video);
        hls.on(window.Hls.Events.ERROR, (_e, data) => {
          if (data && data.fatal) console.error("hls fatal error", data);
        });
      }).catch((e) => {
        console.error("hls.js load failed", e);
        video.src = proxied;
        video.load();
      });
    } else {
      video.src = src;
      video.load();
    }
  }

  function setStatus(text, cls) {
    statusMsg.textContent = text || "";
    statusMsg.className = "status " + (cls || "");
  }

  function fmt(t) {
    if (!isFinite(t)) return "0:00";
    const m = Math.floor(t / 60);
    const s = Math.floor(t % 60);
    return m + ":" + String(s).padStart(2, "0");
  }

  function showVideo() {
    video.classList.add("active");
    iframe.classList.remove("active");
    placeholder.classList.add("hidden");
  }
  function showIframe() {
    iframe.classList.add("active");
    video.classList.remove("active");
    placeholder.classList.add("hidden");
  }
  function showPlaceholder() {
    placeholder.classList.remove("hidden");
    video.classList.remove("active");
    iframe.classList.remove("active");
    destroyHls();
    video.pause();
    video.removeAttribute("src");
    iframe.removeAttribute("src");
  }

  function loadYTApi(cb) {
    if (window.YT && window.YT.Player) { cb(); return; }
    const tag = document.createElement("script");
    tag.src = "https://www.youtube.com/iframe_api";
    document.head.appendChild(tag);
    const prev = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      if (typeof prev === "function") prev();
      cb();
    };
  }

  function isYT() {
    return !!(ytPlayer && iframe.classList.contains("active") && iframe.src.includes("youtube.com/embed"));
  }

  async function loadKinobox(m) {
    try {
      const res = await fetch(`https://api.kinobox.tv/api/players?kinopoisk=${encodeURIComponent(m.kinopoisk)}`, {
        headers: { "Accept": "application/json" }
      });
      const data = await res.json();
      const players = (data && data.data) || [];
      const p = players.find(x => x && x.iframeUrl) || players[0];
      if (p && p.iframeUrl) {
        iframe.src = p.iframeUrl;
        showIframe();
        return;
      }
    } catch (e) {
      console.error("kinobox error", e);
    }
    // fallback: embed original page (no sync)
    if (roomUrl) {
      iframe.src = roomUrl;
      showIframe();
    }
  }

  function loadSelected() {
    if (selected === null || !media[selected]) {
      showPlaceholder();
      return;
    }
    const m = media[selected];
    if (m.type === "video") {
      if (ytPlayer) { try { ytPlayer.destroy(); } catch(e){} ytPlayer = null; }
      if (ytPoll) { clearInterval(ytPoll); ytPoll = null; }
      showVideo();
      attachVideo(m.src);
    } else if (m.type === "kinobox") {
      if (ytPlayer) { try { ytPlayer.destroy(); } catch(e){} ytPlayer = null; }
      if (ytPoll) { clearInterval(ytPoll); ytPoll = null; }
      destroyHls();
      loadKinobox(m);
      playPauseBtn.disabled = true;
      seekBar.disabled = true;
      setStatus("плеер сайта — без синхронизации, реклама зависит от сайта", "warn");
    } else {
      if (ytPlayer) { try { ytPlayer.destroy(); } catch(e){} ytPlayer = null; }
      if (ytPoll) { clearInterval(ytPoll); ytPoll = null; }
      destroyHls();
      if (m.src.includes("youtube.com/embed")) {
        const url = new URL(m.src, location.origin);
        url.searchParams.set("enablejsapi", "1");
        url.searchParams.set("origin", location.origin);
        const src = url.toString();
        iframe.src = src;
        showIframe();
        loadYTApi(() => {
          try {
            ytPlayer = new YT.Player(iframe, {
              events: {
                onReady: () => {
                  seekBar.disabled = false;
                  playPauseBtn.disabled = false;
                  // start polling time
                  ytPoll = setInterval(() => {
                    if (!isRemote && ytPlayer && typeof ytPlayer.getCurrentTime === "function") {
                      const t = ytPlayer.getCurrentTime();
                      const dur = ytPlayer.getDuration();
                      if (dur > 0) {
                        seekBar.value = (t / dur) * 1000;
                        timeLabel.textContent = fmt(t) + " / " + fmt(dur);
                      }
                    }
                  }, 500);
                },
                onStateChange: (e) => {
                  if (isRemote) return;
                  if (!ws || ws.readyState !== 1) return;
                  if (!ytPlayer || typeof ytPlayer.getCurrentTime !== "function") return;
                  const t = ytPlayer.getCurrentTime();
                  if (e.data === YT.PlayerState.PLAYING) {
                    ws.send(JSON.stringify({ type: "control", action: "play", time: t }));
                  } else if (e.data === YT.PlayerState.PAUSED) {
                    ws.send(JSON.stringify({ type: "control", action: "pause", time: t }));
                  }
                }
              }
            });
          } catch (err) {
            console.error("YT init error", err);
          }
        });
      } else {
        iframe.src = m.src;
        showIframe();
        playPauseBtn.disabled = true;
        seekBar.disabled = true;
        setStatus("плеер сайта — без синхронизации, реклама зависит от сайта", "warn");
      }
    }
  }

  function renderMedia() {
    mediaList.innerHTML = "";
    if (!media.length) {
      mediaList.innerHTML = '<div class="empty">пока нихрена нет 🤷</div>';
      return;
    }
    media.forEach((m, i) => {
      const el = document.createElement("div");
      el.className = "media-item" + (i === selected ? " active" : "");
      el.innerHTML = `<span>${m.label || m.type}</span><span class="label">${m.type}</span>`;
      el.onclick = () => {
        selected = i;
        if (ws && ws.readyState === 1) {
          ws.send(JSON.stringify({ type: "select", index: i }));
        }
        renderMedia();
        loadSelected();
      };
      mediaList.appendChild(el);
    });
  }

  function connectWS(rid) {
    roomId = rid;
    roomLabel.textContent = "Ты в комнате: " + rid;
    copyLinkBtn.disabled = false;
    if (pingTimer) clearInterval(pingTimer);
    if (reconnectTimer) clearTimeout(reconnectTimer);
    const proto = location.protocol === "https:" ? "wss:" : "ws:";
    try {
      ws = new WebSocket(`${proto}//${location.host}/ws/${rid}`);
    } catch (e) {
      setStatus("не коннектится: " + e.message, "err");
      scheduleReconnect(rid);
      return;
    }
    ws.onopen = () => {
      setStatus("всё, я тут", "ok");
      pingTimer = setInterval(() => {
        if (ws && ws.readyState === 1) ws.send(JSON.stringify({ type: "ping" }));
      }, 25000);
    };
    ws.onclose = () => {
      setStatus("отвалилось, ща чиню", "err");
      if (pingTimer) clearInterval(pingTimer);
      scheduleReconnect(rid);
    };
    ws.onerror = () => setStatus("Интернет сдулся", "err");
    ws.onmessage = (ev) => {
      let msg;
      try { msg = JSON.parse(ev.data); } catch { return; }
      handleMsg(msg);
    };
  }

  function scheduleReconnect(rid) {
    if (reconnectTimer) clearTimeout(reconnectTimer);
    reconnectTimer = setTimeout(() => connectWS(rid), 4000);
  }

  function handleMsg(msg) {
    switch (msg.type) {
      case "state":
        if (msg.room) {
          roomUrl = msg.room.url || roomUrl;
          media = msg.room.media || [];
          selected = msg.room.selected;
          renderMedia();
          loadSelected();
          if (msg.room.state) {
            noteServerTime(msg.room.state.time, msg.room.state.playing);
            applyState(msg.room.state, true);
          }
          if (msg.room.viewers !== undefined) viewersLabel.textContent = "👁 " + msg.room.viewers;
        }
        break;
      case "loaded":
        roomUrl = msg.url || roomUrl;
        media = msg.media || [];
        selected = msg.selected;
        renderMedia();
        loadSelected();
        if (msg.state) {
          noteServerTime(msg.state.time, msg.state.playing);
          applyState(msg.state, true);
        }
        if (msg.error) setStatus(msg.error, "err");
        else setStatus("Есть фильм, погнали 🍿", "ok");
        break;
      case "selected":
        selected = msg.index;
        renderMedia();
        loadSelected();
        break;
      case "control":
        noteServerTime(msg.time, msg.playing);
        applyControl(msg);
        break;
      case "sync":
        noteServerTime(msg.time, msg.playing);
        applyServerSync();
        break;
      case "presence":
        if (msg.viewers !== undefined) viewersLabel.textContent = "👁 " + msg.viewers;
        break;
      case "hello":
        // WebRTC identity: forget stale peers (e.g. after reconnect) and mesh up
        Object.keys(rtcPeers).forEach(dropPeer);
        myCid = msg.id;
        (msg.peers || []).forEach((pid) => { if (pid !== myCid) createPC(pid); });
        break;
      case "peer-joined":
        if (msg.id && msg.id !== myCid) createPC(msg.id);
        break;
      case "peer-left":
        dropPeer(msg.id);
        break;
      case "rtc":
        if (msg.from && msg.data) handleRTC(msg.from, msg.data);
        break;
      case "chat":
        appendChat(msg.name, msg.text);
        break;
    }
  }

  let pendingState = null;
  let suppressUntil = 0; // ignore local play/pause/seek events while (re)loading media
  let lastRemoteTime = null; // last position applied from a remote control message
  let lastRemoteAt = 0;

  // --- server-authoritative sync (Rave-style central clock) ---
  let lastSync = { time: 0, playing: false, at: 0 };
  let lastLocalActionAt = 0;

  function noteServerTime(t, playing) {
    lastSync = {
      time: (typeof t === "number" && isFinite(t)) ? t : 0,
      playing: !!playing,
      at: Date.now() / 1000,
    };
  }

  // where the room playhead should be right now
  function expectedNow() {
    if (!lastSync.playing) return lastSync.time;
    return lastSync.time + (Date.now() / 1000 - lastSync.at);
  }

  function requestSync() {
    if (ws && ws.readyState === 1) {
      try { ws.send(JSON.stringify({ type: "sync_request" })); } catch (e) {}
    }
  }

  function remoteSeekTo(t) {
    isRemote = true;
    lastRemoteTime = t;
    lastRemoteAt = Date.now();
    try { video.currentTime = t; } catch (e) {}
    setTimeout(() => { isRemote = false; }, 100);
  }

  // align the local player to the authoritative server position
  function applyServerSync() {
    if (!lastSync.at) return;
    if (Date.now() - lastLocalActionAt < 1500) return; // user just acted; next sync will confirm
    const target = expectedNow();
    const playing = lastSync.playing;
    if (isYT()) {
      if (!ytPlayer || typeof ytPlayer.getCurrentTime !== "function") return;
      try {
        const cur = ytPlayer.getCurrentTime() || 0;
        const st = ytPlayer.getPlayerState();
        if (playing) {
          if (Math.abs(cur - target) > 2.5) ytPlayer.seekTo(target, true);
          if (st !== 1 && st !== 3) ytPlayer.playVideo();
        } else {
          if (st === 1) ytPlayer.pauseVideo();
          if (Math.abs(cur - target) > 2.5) ytPlayer.seekTo(target, true);
        }
      } catch (e) {}
      return;
    }
    if (!video.classList.contains("active")) return;
    if (video.readyState < 1) {
      // not loaded yet: remember where to start once it is
      pendingState = { time: target, playing, updated: Date.now() / 1000 };
      return;
    }
    const diff = video.currentTime - target;
    if (playing) {
      if (video.paused && video.readyState >= 2) {
        isRemote = true;
        try { const p = video.play(); if (p && p.catch) p.catch(() => {}); }
        finally { setTimeout(() => { isRemote = false; }, 200); }
      }
      if (video.paused || video.readyState < 3) return; // still buffering — wait for 'canplay'
      if (Math.abs(diff) > 2.5) {
        // way off (long stall, late join): jump to the room position
        remoteSeekTo(target);
      } else if (Math.abs(diff) > 0.35) {
        // small drift: catch up / slow down gently (up to ±8%)
        video.playbackRate = Math.max(0.92, Math.min(1.08, 1 - diff / 10));
      } else {
        video.playbackRate = 1;
      }
    } else {
      video.playbackRate = 1;
      if (!video.paused) {
        isRemote = true;
        try { video.pause(); } finally { setTimeout(() => { isRemote = false; }, 100); }
      }
      if (Math.abs(diff) > 2.5 && video.readyState >= 3) remoteSeekTo(target);
    }
  }

  function applyState(state, initial) {
    if (!state || !initial) return;
    pendingState = state;
    applyPendingState();
  }

  // apply the room state (position + play/pause) once the video is ready
  function applyPendingState() {
    if (!pendingState) return;
    if (!video.classList.contains("active")) { pendingState = null; return; }
    if (video.readyState < 1) {
      const onMeta = () => { video.removeEventListener("loadedmetadata", onMeta); applyPendingState(); };
      video.addEventListener("loadedmetadata", onMeta);
      return;
    }
    const st = Object.assign({}, pendingState);
    pendingState = null;
    // the room state is only updated on play/pause/seek events: if playback is
    // running, compensate the time elapsed since the last event so that a late
    // joiner starts at the current position, not a stale one
    if (st.playing && typeof st.updated === "number" && st.updated > 0) {
      const elapsed = Date.now() / 1000 - st.updated;
      if (elapsed > 0 && elapsed < 6 * 3600) st.time = (st.time || 0) + elapsed;
    }
    noteServerTime(st.time, st.playing);
    isRemote = true;
    try {
      if (typeof st.time === "number" && isFinite(st.time) && st.time > 0 &&
          Math.abs(video.currentTime - st.time) > 2) {
        lastRemoteTime = st.time;
        lastRemoteAt = Date.now();
        video.currentTime = st.time;
      }
      if (st.playing) {
        const p = video.play();
        if (p && p.catch) p.catch(() => {});
      } else {
        video.pause();
      }
    } catch (e) {
      console.error("applyState error", e);
    } finally {
      setTimeout(() => { isRemote = false; }, 300);
    }
  }

  function applyControl(msg) {
    if (isYT()) {
      isRemote = true;
      try {
        if (msg.time !== undefined && msg.time !== null && ytPlayer && typeof ytPlayer.seekTo === "function") {
          ytPlayer.seekTo(msg.time, true);
        }
        if (msg.action === "play" && ytPlayer && typeof ytPlayer.playVideo === "function") {
          ytPlayer.playVideo();
        } else if (msg.action === "pause" && ytPlayer && typeof ytPlayer.pauseVideo === "function") {
          ytPlayer.pauseVideo();
        }
      } finally {
        setTimeout(() => { isRemote = false; }, 400);
      }
      playPauseBtn.textContent = msg.playing ? "⏸ Pause" : "▶ Play";
      return;
    }
    if (!video.classList.contains("active")) return;
    isRemote = true;
    try {
      video.playbackRate = 1;
      if (msg.time !== undefined && msg.time !== null &&
          Math.abs(video.currentTime - msg.time) > 1) {
        lastRemoteTime = msg.time;
        lastRemoteAt = Date.now();
        video.currentTime = msg.time;
      }
      if (msg.action === "play") {
        const p = video.play();
        if (p && p.catch) p.catch(() => {});
      } else if (msg.action === "pause") {
        video.pause();
      }
    } finally {
      setTimeout(() => { isRemote = false; }, 100);
    }
    playPauseBtn.textContent = msg.playing ? "⏸ Pause" : "▶ Play";
  }

  // video events
  video.addEventListener("loadedmetadata", () => {
    duration = video.duration;
    seekBar.disabled = false;
    playPauseBtn.disabled = false;
    timeLabel.textContent = fmt(0) + " / " + fmt(duration);
  });
  video.addEventListener("timeupdate", () => {
    if (!isRemote) {
      if (duration > 0) seekBar.value = (video.currentTime / duration) * 1000;
      timeLabel.textContent = fmt(video.currentTime) + " / " + fmt(duration || video.duration);
    }
  });
  video.addEventListener("play", () => {
    if (isRemote || Date.now() < suppressUntil) return;
    if (ws && ws.readyState === 1) {
      ws.send(JSON.stringify({ type: "control", action: "play", time: video.currentTime }));
    }
    video.playbackRate = 1;
    lastLocalActionAt = Date.now();
    playPauseBtn.textContent = "⏸ Pause";
  });
  video.addEventListener("pause", () => {
    if (isRemote || Date.now() < suppressUntil) return;
    if (ws && ws.readyState === 1) {
      ws.send(JSON.stringify({ type: "control", action: "pause", time: video.currentTime }));
    }
    lastLocalActionAt = Date.now();
    playPauseBtn.textContent = "▶ Play";
  });
  // broadcast the seek INTENT immediately (on 'seeking'), not on 'seeked':
  // a long-distance seek while paused can take many seconds to buffer, and
  // waiting for 'seeked' would leave everyone else on the old position
  video.addEventListener("seeking", () => {
    if (isRemote || Date.now() < suppressUntil) return;
    // a seek triggered by a remote control message: do not echo it back
    if (lastRemoteTime !== null &&
        Math.abs(video.currentTime - lastRemoteTime) < 1 &&
        Date.now() - lastRemoteAt < 5000) return;
    if (ws && ws.readyState === 1) {
      ws.send(JSON.stringify({ type: "control", action: "seek", time: video.currentTime }));
    }
    video.playbackRate = 1;
    lastLocalActionAt = Date.now();
  });
  video.addEventListener("seeked", () => {
    video.playbackRate = 1;
  });
  // after a stall/buffering pause — realign with the room immediately
  video.addEventListener("playing", () => { requestSync(); });
  video.addEventListener("canplay", () => { applyServerSync(); });

  playPauseBtn.addEventListener("click", () => {
    if (isYT()) {
      try {
        const st = ytPlayer.getPlayerState();
        if (st === 1) ytPlayer.pauseVideo(); else ytPlayer.playVideo();
      } catch (e) {}
      return;
    }
    if (video.paused) video.play(); else video.pause();
  });

  seekBar.addEventListener("input", () => {
    if (isYT() && ytPlayer && typeof ytPlayer.getDuration === "function") {
      const dur = ytPlayer.getDuration();
      const t = (seekBar.value / 1000) * dur;
      timeLabel.textContent = fmt(t) + " / " + fmt(dur);
      return;
    }
    if (duration > 0) {
      const t = (seekBar.value / 1000) * duration;
      timeLabel.textContent = fmt(t) + " / " + fmt(duration);
    }
  });
  seekBar.addEventListener("change", () => {
    if (isYT()) {
      if (ytPlayer && typeof ytPlayer.getDuration === "function") {
        const dur = ytPlayer.getDuration();
        const t = (seekBar.value / 1000) * dur;
        try { ytPlayer.seekTo(t, true); } catch(e){}
        if (ws && ws.readyState === 1) ws.send(JSON.stringify({ type: "control", action: "seek", time: t }));
      }
      return;
    }
    if (duration > 0) {
      const t = (seekBar.value / 1000) * duration;
      video.currentTime = t;
    }
  });

  // fullscreen
  function toggleFullscreen() {
    if (document.fullscreenElement) {
      document.exitFullscreen();
    } else {
      if (videoWrap.requestFullscreen) videoWrap.requestFullscreen();
      else if (videoWrap.webkitRequestFullscreen) videoWrap.webkitRequestFullscreen();
    }
  }
  fsBtn.addEventListener("click", toggleFullscreen);
  // double click on video
  video.addEventListener("dblclick", toggleFullscreen);
  document.addEventListener("keydown", (e) => {
    // don't hijack keys typed into inputs (chat, url, room id)
    const t = e.target;
    if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
    if (e.key === "f" || e.key === "F") toggleFullscreen();
    if (e.key === " ") { e.preventDefault(); if (!video.disabled) playPauseBtn.click(); }
  });

  // room actions
  createRoomBtn.addEventListener("click", async () => {
    const url = urlInput.value.trim();
    if (!url) { setStatus("а ссылка где? 🤡", "err"); return; }
    setStatus("делаю комнату...", "");
    try {
      const res = await fetch("/api/rooms", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || "ошибка");
      const rid = data.room_id;
      // update url in browser
      const u = new URL(location.href);
      u.searchParams.set("room", rid);
      history.replaceState(null, "", u.toString());
      connectWS(rid);
      media = data.media || [];
      selected = data.selected;
      renderMedia();
      loadSelected();
      if (data.state) applyState(data.state, true);
      setStatus("Комната готова: " + rid, "ok");
    } catch (e) {
      setStatus("ой, всё упало: " + e.message, "err");
    }
  });

  joinRoomBtn.addEventListener("click", () => {
    const rid = roomIdInput.value.trim();
    if (!rid) { setStatus("ID дай 🤡", "err"); return; }
    const u = new URL(location.href);
    u.searchParams.set("room", rid);
    history.replaceState(null, "", u.toString());
    connectWS(rid);
    setStatus("захожу...", "");
  });

  loadInRoomBtn.addEventListener("click", () => {
    const url = urlInput.value.trim();
    if (!url) { setStatus("Ссылку сначала добавь 👆", "err"); return; }
    if (!ws || ws.readyState !== 1) {
      // create room first
      createRoomBtn.click();
      return;
    }
    ws.send(JSON.stringify({ type: "load", url }));
    setStatus("Тяну фильм...", "");
  });

  copyLinkBtn.addEventListener("click", () => {
    const u = new URL(location.href);
    navigator.clipboard.writeText(u.toString()).then(() => setStatus("всё, скопировал", "ok"));
  });

  function sendUrl() {
    const url = urlInput.value.trim();
    if (!url) { setStatus("Ссылку сначала добавь 👆", "err"); return; }
    if (!ws || ws.readyState !== 1) {
      createRoomBtn.click();
    } else {
      ws.send(JSON.stringify({ type: "load", url }));
      setStatus("Тяну фильм...", "");
    }
  }
  if (sendUrlBtn) sendUrlBtn.addEventListener("click", sendUrl);
  if (urlInput) urlInput.addEventListener("keydown", (e) => { if (e.key === "Enter") sendUrl(); });

  chatSendBtn.addEventListener("click", sendChat);
  chatInput.addEventListener("keydown", (e) => { if (e.key === "Enter") sendChat(); });
  function sendChat() {
    const text = chatInput.value.trim();
    if (!text || !ws || ws.readyState !== 1) return;
    ws.send(JSON.stringify({ type: "chat", name: chatName.value || "Гость", text }));
    chatInput.value = "";
  }
  function appendChat(name, text) {
    const div = document.createElement("div");
    div.className = "chat-msg";
    div.innerHTML = `<span class="name">${escapeHtml(name)}:</span> <span class="text">${escapeHtml(text)}</span>`;
    chatLog.appendChild(div);
    chatLog.scrollTop = chatLog.scrollHeight;
  }
  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" }[c]));
  }

  // ==================== voice / video chat (WebRTC mesh) ====================
  // Every viewer connects directly to every other viewer. Signaling goes
  // through the room websocket (server relays "rtc" messages). Glare is
  // handled with the standard "perfect negotiation" pattern.
  const RTC_CFG = {
    iceServers: [
      { urls: ["stun:stun.l.google.com:19302", "stun:stun1.l.google.com:19302"] },
    ],
  };

  let myCid = null;
  const rtcPeers = {};       // peerId -> RTCPeerConnection
  let micStream = null;      // local audio capture
  let camStream = null;      // local camera capture (video only)
  let micOn = false;
  let camOn = false;
  const remoteAudio = {};    // peerId -> hidden <audio> element (voice)
  const camTiles = {};       // peerId | "local" -> { tile, video }
  let tileZ = 10;

  function sendRTC(to, payload) {
    if (ws && ws.readyState === 1) {
      try { ws.send(JSON.stringify({ type: "rtc", to, data: payload })); } catch (e) {}
    }
  }

  function createPC(peerId) {
    if (rtcPeers[peerId]) return rtcPeers[peerId];
    const pc = new RTCPeerConnection(RTC_CFG);
    pc._polite = myCid === null ? true : myCid > peerId; // deterministic side per pair
    rtcPeers[peerId] = pc;

    pc.onicecandidate = (e) => { if (e.candidate) sendRTC(peerId, { candidate: e.candidate }); };
    pc.onnegotiationneeded = async () => {
      try {
        pc._makingOffer = true;
        await pc.setLocalDescription();
        sendRTC(peerId, { description: pc.localDescription });
      } catch (err) { console.warn("negotiation failed", err); }
      finally { pc._makingOffer = false; }
    };
    pc.ontrack = (e) => onRemoteTrack(peerId, e);
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === "failed") {
        try { pc.close(); } catch (err) {}
        delete rtcPeers[peerId];
      }
    };

    // attach tracks the user already enabled
    if (micOn && micStream) micStream.getAudioTracks().forEach((tr) => pc.addTrack(tr, micStream));
    if (camOn && camStream) camStream.getVideoTracks().forEach((tr) => pc.addTrack(tr, camStream));
    return pc;
  }

  async function handleRTC(from, data) {
    const pc = rtcPeers[from] || createPC(from);
    try {
      if (data.description) {
        const desc = data.description;
        const offerCollision = desc.type === "offer" && (pc._makingOffer || pc.signalingState !== "stable");
        pc._ignoreOffer = !pc._polite && offerCollision;
        if (pc._ignoreOffer) return;
        await pc.setRemoteDescription(desc);
        if (desc.type === "offer") {
          await pc.setLocalDescription();
          sendRTC(from, { description: pc.localDescription });
        }
      } else if (data.candidate) {
        try { await pc.addIceCandidate(data.candidate); }
        catch (err) { if (!pc._ignoreOffer) console.warn("ice error", err); }
      }
    } catch (err) { console.warn("rtc error", err); }
  }

  function dropPeer(peerId) {
    const pc = rtcPeers[peerId];
    if (pc) { try { pc.close(); } catch (e) {} delete rtcPeers[peerId]; }
    if (remoteAudio[peerId]) { remoteAudio[peerId].remove(); delete remoteAudio[peerId]; }
    removeTile(peerId);
  }

  // floating camera tile inside videoWrap (stays visible in fullscreen)
  function makeTile(id, label) {
    if (camTiles[id]) return camTiles[id];
    const tile = document.createElement("div");
    tile.className = "cam-tile";
    const n = Object.keys(camTiles).length;
    tile.style.left = (14 + n * 18) + "px";
    tile.style.top = (14 + n * 18) + "px";
    const v = document.createElement("video");
    v.autoplay = true;
    v.playsInline = true;
    const name = document.createElement("div");
    name.className = "cam-name";
    name.textContent = label;
    const grip = document.createElement("div");
    grip.className = "cam-grip";
    grip.title = "потянуть — размер";
    if (id === "local") tile.classList.add("me"); // своё окно — как в зеркале
    tile.append(v, name, grip);
    camStrip.appendChild(tile);
    camTiles[id] = { tile, video: v };
    makeMovable(tile);
    return camTiles[id];
  }

  function removeTile(id) {
    const t = camTiles[id];
    if (t) { t.tile.remove(); delete camTiles[id]; }
  }

  function makeMovable(tile) {
    // drag the tile around (inside the player area, works in fullscreen too)
    tile.addEventListener("pointerdown", (e) => {
      if (e.target.classList.contains("cam-grip")) return;
      tile.style.zIndex = ++tileZ;
      const rect = tile.getBoundingClientRect();
      const host = camStrip.getBoundingClientRect();
      const dx = e.clientX - rect.left;
      const dy = e.clientY - rect.top;
      const move = (ev) => {
        const x = Math.max(0, Math.min(host.width - rect.width, ev.clientX - host.left - dx));
        const y = Math.max(0, Math.min(host.height - rect.height, ev.clientY - host.top - dy));
        tile.style.left = x + "px";
        tile.style.top = y + "px";
      };
      const up = () => {
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", up);
      };
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", up);
      e.preventDefault();
    });
    // resize from the corner grip
    const grip = tile.querySelector(".cam-grip");
    grip.addEventListener("pointerdown", (e) => {
      e.stopPropagation();
      const startW = tile.offsetWidth;
      const startH = tile.offsetHeight;
      const sx = e.clientX;
      const sy = e.clientY;
      const move = (ev) => {
        const w = Math.max(120, Math.min(560, startW + ev.clientX - sx));
        const h = Math.max(90, Math.min(420, startH + ev.clientY - sy));
        tile.style.width = w + "px";
        tile.style.height = h + "px";
      };
      const up = () => {
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", up);
      };
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", up);
      e.preventDefault();
    });
  }

  function onRemoteTrack(peerId, e) {
    const track = e.track;
    const stream = e.streams[0] || new MediaStream([track]);
    if (track.kind === "audio") {
      let el = remoteAudio[peerId];
      if (!el) {
        el = document.createElement("audio");
        el.autoplay = true;
        document.body.appendChild(el);
        remoteAudio[peerId] = el;
        el.volume = mixMicVol();
      }
      el.srcObject = stream;
      el.play().catch(() => {});
      stream.onremovetrack = () => { el.remove(); delete remoteAudio[peerId]; };
    } else if (track.kind === "video") {
      const t = makeTile(peerId, "собеседник");
      t.video.srcObject = stream;
      t.video.volume = mixMicVol();
      t.video.play().catch(() => {});
      track.onmute = () => t.tile.classList.add("off");
      track.onunmute = () => t.tile.classList.remove("off");
      stream.onremovetrack = () => removeTile(peerId);
    }
  }

  async function toggleMic() {
    try {
      if (!micOn) {
        micStream = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true },
        });
        micOn = true;
        micBtn.classList.add("on");
        setStatus("микрофон включён, говорят все 🎤", "ok");
        Object.keys(rtcPeers).forEach((pid) => {
          micStream.getAudioTracks().forEach((tr) => rtcPeers[pid].addTrack(tr, micStream));
        });
      } else {
        micOn = false;
        micBtn.classList.remove("on");
        Object.keys(rtcPeers).forEach((pid) => {
          const pc = rtcPeers[pid];
          pc.getSenders().filter((s) => s.track && s.track.kind === "audio")
            .forEach((s) => { try { pc.removeTrack(s); } catch (err) {} });
        });
        micStream.getTracks().forEach((t) => t.stop());
        micStream = null;
        setStatus("микрофон выключен", "");
      }
    } catch (e) {
      setStatus("микрофон не даёт: " + e.message, "err");
    }
  }

  async function toggleCam() {
    try {
      if (!camOn) {
        camStream = await navigator.mediaDevices.getUserMedia({
          video: { width: { ideal: 640 }, height: { ideal: 480 } },
        });
        camOn = true;
        camBtn.classList.add("on");
        // show myself in the corner (muted, no feedback)
        const t = makeTile("local", "ты");
        t.video.muted = true;
        t.video.srcObject = camStream;
        t.video.play().catch(() => {});
        setStatus("камера включена 🎥", "ok");
        Object.keys(rtcPeers).forEach((pid) => {
          camStream.getVideoTracks().forEach((tr) => rtcPeers[pid].addTrack(tr, camStream));
        });
      } else {
        camOn = false;
        camBtn.classList.remove("on");
        Object.keys(rtcPeers).forEach((pid) => {
          const pc = rtcPeers[pid];
          pc.getSenders().filter((s) => s.track && s.track.kind === "video")
            .forEach((s) => { try { pc.removeTrack(s); } catch (err) {} });
        });
        camStream.getTracks().forEach((t) => t.stop());
        camStream = null;
        removeTile("local");
        setStatus("камера выключена", "");
      }
    } catch (e) {
      setStatus("камера не даёт: " + e.message, "err");
    }
  }

  if (micBtn) micBtn.addEventListener("click", toggleMic);
  if (camBtn) camBtn.addEventListener("click", toggleCam);

  // ==================== sound balance: movie <-> micro ====================
  function mixMicVol() { return mixBar ? mixBar.value / 100 : 0.3; }
  function applyMix() {
    if (!mixBar) return;
    const mic = mixBar.value / 100;
    video.volume = 1 - mic;
    Object.values(remoteAudio).forEach((el) => { el.volume = mic; });
    Object.values(camTiles).forEach((t) => { if (t.video && !t.video.muted) t.video.volume = mic; });
  }
  if (mixBar) {
    mixBar.addEventListener("input", applyMix);
    video.volume = 1 - mixBar.value / 100; // default: movie louder
  }

  // auto join from URL
  const params = new URLSearchParams(location.search);
  const r = params.get("room");
  if (r) {
    roomIdInput.value = r;
    connectWS(r);
  }
})();