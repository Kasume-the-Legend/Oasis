/* ===== standalone: the flat TV screen ===== */
function setupScreenLayer(stage) {
  const el = document.createElement('div');
  el.className = 'tv-surface';
  el.style.cssText = 'position:absolute;left:50%;top:50%;width:1280px;height:720px;background:#000;overflow:hidden;transform-origin:center;display:none;';
  stage.appendChild(el);
  cssScreen = { element: el, visible: false, position: { set() {} }, rotation: {}, scale: { setScalar() {} } };
  cssRenderer = { domElement: { style: {} } };
  const idle = document.createElement('canvas'); idle.id = 'tv-idle'; idle.width = 1024; idle.height = 576;
  idle.style.cssText = 'position:absolute;left:50%;top:50%;width:1280px;height:720px;transform-origin:center;';
  stage.appendChild(idle); SCREEN.idleCtx = idle.getContext('2d');
  const fit = () => { const s = Math.min(stage.clientWidth / 1280, stage.clientHeight / 720); const t = 'translate(-50%,-50%) scale(' + s + ')'; el.style.transform = t; idle.style.transform = t; };
  window.addEventListener('resize', fit); fit(); new ResizeObserver(fit).observe(stage);
  setInterval(() => { if (!activeSrc()) drawIdleScreen(nowS()); }, 66);
  const ap = applyScreen;
  applyScreen = function () { ap(); const on = !!activeSrc(); idle.style.display = on ? 'none' : 'block'; cssScreen.element.style.display = on ? 'block' : 'none'; };
  applyScreen();
}

/* ===== people and messages ===== */
function addPeer(id, name) { const p = { id, name, last: Date.now() }; peers.set(id, p); renderPlayers(); return p; }
function removePeer(id, announce = true) {
  const p = peers.get(id); if (!p) return;
  peers.delete(id); emuPeerGone(id); vsPeerGone(id); rbPeerGone(id);
  if (announce) sysChat(p.name + ' left the room.');
  renderPlayers(); rgSync();
}
function renderPlayers() {
  const names = [me.name + ' (you)', ...[...peers.values()].map((p) => p.name)];
  $('people').textContent = names.length + ' here · ' + names.join(', ');
}
const helloMsg = () => ({ t: 'hello', name: me.name, scr: (() => { try { return screenState.shared ? wireOf(screenState.shared) : undefined; } catch (e) { return undefined; } })() });
function onNetMessage(m) {
  if (!m || typeof m !== 'object' || m.from === me.id) return;
  if (m.to && m.to !== me.id) return;
  const from = String(m.from);
  const known = peers.get(from); if (known) known.last = Date.now();
  switch (m.t) {
    case 'hello': {
      let p = known; const name = nmClean(m.name, 16) || 'Guest';
      if (!p) { p = addPeer(from, name); sysChat(name + ' joined the room.'); net.send({ ...helloMsg(), to: from }); }
      else if (p.name !== name) { p.name = name; renderPlayers(); }
      const shared = sanitizeShared(m.scr);
      if (shared && !screenState.shared) showSource(shared, { from: p.name, quiet: true });
      rgSync(); break;
    }
    case 'chat': { if (known) addChat(known.name, String(m.text || '').slice(0, 300)); break; }
    case 'screen': {
      const p = known; if (!p) return;
      const src = sanitizeShared(m); if (!src) return;
      // at most one change every 2 s per person; a quick run of changes (flipping channels) still ends on the last one
      const now = Date.now(), wait = 2000 - (now - (p.lastScreen || 0));
      if (wait > 0) { p.nextScreen = src; if (!p.screenT) p.screenT = setTimeout(() => { p.screenT = 0; if (p.nextScreen && peers.get(p.id) === p) { p.lastScreen = Date.now(); showSource(p.nextScreen, { from: p.name }); p.nextScreen = null; } }, wait); return; }
      p.lastScreen = now; p.nextScreen = null; showSource(src, { from: p.name }); break;
    }
    case 'vshare': vsOnMsg(from, m); break;
    case 'screenStop': {
      const p = known; if (!p) return;
      const now = Date.now(); if (now - (p.lastScreen || 0) < 2000) return; p.lastScreen = now;
      stopTv({ from: p.name }); break;
    }
    case 'emu': emuOnState(from, m); break;
    case 'emujoin': emuOnJoin(from, m); break;
    case 'emuleave': emuOnLeave(from); break;
    case 'emuin': emuOnInput(from, m); break;
    case 'rb': if (known) rbOnMsg(from, m); break;
    case 'gm': if (known) { try { gmOnMsg(from, m); } catch (e) { console.warn('game message', e); } } break;
    case 'rgm': { if (!known) return; try { net.send({ t: 'rgack', to: from, id: String(m.id || '') }); } catch (e) { /* offline */ } rgToFrame({ t: 'msg', from: rgNameOf(known), body: String(m.body || '') }); break; }
    case 'rgack': { const r = RG.ack.get(m.id); if (r) { RG.ack.delete(m.id); r(1); } break; }
    case 'bye': removePeer(from); break;
  }
}
function leaveRoom() {
  if (!net) return;
  try { net.send({ t: 'bye' }); } catch (e) { /* offline */ }
  try { emuReset(); } catch (e) { /* none */ }
  const old = net; net = null; setTimeout(() => { try { old.close(); } catch (e) { /* closed */ } }, 250);
  for (const id of [...peers.keys()]) removePeer(id, false);
  room = null;
}
function netStatus(st) {
  const dot = $('net-dot'), txt = $('net-txt'); if (!st) return;
  const n = st.peers || 0, ok = st.mode === 'connected' || n > 0 || st.mode === 'tabs';
  dot.style.background = n > 0 ? '#34d399' : ok ? '#fbbf24' : '#f87171';
  txt.textContent = st.mode === 'connecting' ? 'connecting…' : n > 0 ? n + ' connected' : st.mode === 'tabs' ? 'this browser only' : st.mode === 'offline' ? 'offline' : 'waiting for friends';
  $('net-txt').title = st.note || '';
}
async function joinRoom(code) {
  try { await loadP2P(); } catch (e) { /* offline: tabs only */ }      // the player's id is final once the network library has loaded; announce only after that
  leaveRoom();
  me.name = ($('name-input').value.trim() || me.name).replace(/[^\w .-]/g, '').slice(0, 16) || me.name;
  try { localStorage.setItem('psHomeName', me.name); } catch (e) { /* storage */ }
  room = { id: 'tv-' + code, label: 'TV ' + code, isPrivate: true, code, map: 'tv', joinedAt: Date.now() };
  screenReset(); $('chat-feed').innerHTML = '';
  const mine = net = new Net(room.id, onNetMessage, {
    maxPeers: NET.roomCap, password: code,
    onPeer: (pid) => { if (net === mine) { net.send({ ...helloMsg(), to: pid }); emuOnPeer(pid); setTimeout(vsTick, 600); } },
    onStream: (stream, pid) => { if (net === mine) { emuOnStream(stream, pid); vsOnStream(stream, pid); } },
    onStatus: netStatus
  });
  netStatus(net.describe());
  net.send(helloMsg());
  $('room-code').textContent = code; $('lobby').classList.add('hidden'); renderPlayers();
  try { history.replaceState(null, '', '?room=' + encodeURIComponent(code)); } catch (e) { /* file: */ }
  sysChat('You are in room ' + code + '. Share the link at the top so friends can join. Press R for the remote.');
  openScreenPanel();
}
const newCode = () => { const a = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; let s = ''; for (const b of crypto.getRandomValues(new Uint8Array(6))) s += a[b % a.length]; return s; };
setInterval(() => { if (!net) return; net.send(helloMsg()); const now = Date.now(); for (const [id, p] of peers) if (now - p.last > 25000) removePeer(id); }, 6000);
addEventListener('pagehide', () => { try { net && net.send({ t: 'bye' }); } catch (e) { /* gone */ } });

/* ===== controllers: the same sampling the Oasis uses ===== */
let padPrev = false, padT = performance.now();
function padLoop(ts) {
  const dt = Math.min(0.1, (ts - padT) / 1000); padT = ts;
  const gps = (navigator.getGamepads && navigator.getGamepads()) || [];
  const gp = [...gps].find((g) => g && g.connected);
  if (gp) {
    const b = gp.buttons.map((x) => !!(x && (x.pressed || x.value > 0.5)));
    if (EMU.playing) emuPadSample(gp, b, dt);
    else if (b[9] && !padPrev && EMU.on && EMU.mine >= 0) emuSetPlaying(true);
    padPrev = !!b[9];
  }
  requestAnimationFrame(padLoop);
}
addEventListener('gamepadconnected', (e) => sysChat('Controller connected: ' + String(e.gamepad.id).replace(/\(.*?\)/g, '').trim().slice(0, 40) + '. Press Start to play once you are plugged in.'));

/* ===== Retro-Gift: embedded, friends = the people in this room ===== */
const RG = { el: null, fr: null, ready: false, q: [], ack: new Map() };
const rgName = (s) => { let n = String(s || 'Player').replace(/[^A-Za-z0-9_.-]/g, '_').slice(0, 16); if (n.length < 2) n += '_x'; return n; };
function rgFriends() {
  const used = new Set([rgName(me.name).toLowerCase()]), out = [];
  for (const p of peers.values()) { let n = rgName(p.name); if (used.has(n.toLowerCase())) n = n.slice(0, 12) + '.' + p.id.slice(0, 3); used.add(n.toLowerCase()); p.rg = n; out.push({ name: n, pid: p.id, on: true }); }
  return out;
}
const rgNameOf = (p) => { rgFriends(); return p.rg || rgName(p.name); };
function rgToFrame(o) { if (RG.fr && RG.ready && RG.fr.contentWindow) { try { RG.fr.contentWindow.postMessage(Object.assign({ rg: 1 }, o), '*'); } catch (e) { /* frame */ } } else RG.q.push(o); }
function rgSync() { if (RG.ready) rgToFrame({ t: 'friends', friends: rgFriends() }); }
function rgEnsure() {
  if (RG.el) return;
  const el = $('rg-pane'), fr = document.createElement('iframe');
  fr.style.cssText = 'flex:1;border:0;width:100%;background:#0a0e1c'; fr.setAttribute('allow', 'clipboard-write; fullscreen; autoplay'); fr.title = 'Retro-Gift';
  el.appendChild(fr); RG.el = el; RG.fr = fr;
  fr.srcdoc = new TextDecoder().decode(Uint8Array.from(atob($('rg-src').textContent.trim()), (c) => c.charCodeAt(0)));
  window.addEventListener('message', (e) => {
    if (!RG.fr || e.source !== RG.fr.contentWindow || !e.data || e.data.rg !== 1) return; const d = e.data;
    if (d.t === 'ready') { RG.ready = true; rgToFrame({ t: 'init', name: rgName(me.name), friends: rgFriends(), ice: [{ urls: 'stun:stun.cloudflare.com:3478' }, { urls: 'stun:stun.l.google.com:19302' }, ...((NET.turn || []).slice(0, 4))] }); for (const o of RG.q.splice(0)) rgToFrame(o); }
    else if (d.t === 'who') rgSync();
    else if (d.t === 'msg') rgSend(String(d.to || ''), String(d.id || ''), String(d.body || '').slice(0, 1.5e6));
    else if (d.t === 'notify') sysChat(String(d.msg || '').slice(0, 200));
    else if (d.t === 'play' && d.file instanceof Blob) { rgClose(); try { openScreenPanel(); } catch (e) { /* panel */ } if (d.sys && $('emu-sys')) $('emu-sys').value = d.sys; const f = d.file; emuStart(f instanceof File ? f : new File([f], String(d.name || 'game'))); }
  });
}
async function rgSend(handle, id, body) {
  const fin = (n) => rgToFrame({ t: 'ack', id, n });
  rgFriends(); const p = [...peers.values()].find((x) => (x.rg || '').toLowerCase() === handle.toLowerCase());
  if (!p || !net || !(net.route.has(p.id) || net.mode === 'tabs' || (net.bcSeen && net.bcSeen.has(p.id)))) { fin(0); return; }
  const got = new Promise((res) => { RG.ack.set(id, res); setTimeout(() => { if (RG.ack.delete(id)) res(0); }, 9000); });
  net.send({ t: 'rgm', to: p.id, id, body }); fin(await got);
}
function rgOpen() { rgEnsure(); RG.el.style.display = 'flex'; rgSync(); rgToFrame({ t: 'shown' }); }
function rgClose() { if (RG.el) RG.el.style.display = 'none'; }

/* ===== remote panel toggling and wiring (the same handlers the Oasis wires) ===== */
function toggleScreenPanel() { if (screenPanelOpen()) closeScreenPanel(); else openScreenPanel(); }
function wire() {
  $('screen-close').addEventListener('click', closeScreenPanel);
  $('screen-play').addEventListener('click', playScreenFromInput);
  $('tv-mark-add').addEventListener('click', tvMarkAdd); $('tv-popout').addEventListener('click', tvPopout); $('tv-sharetab').addEventListener('click', vsShareTab); if (!(navigator.mediaDevices && navigator.mediaDevices.getDisplayMedia) || /Android|iPhone|iPad/i.test(navigator.userAgent)) $('tv-sharetab').classList.add('hidden'); $('tv-reload').addEventListener('click', tvReload);
  $('screen-url').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); playScreenFromInput(); } });
  $('screen-url').addEventListener('paste', () => setTimeout(() => { if ($('screen-url').value.trim()) playScreenFromInput(); }, 0));
  $('screen-stop').addEventListener('click', () => stopTv());
  $('screen-mute').addEventListener('click', () => { screenState.muted = !screenState.muted; screenApplyAudio(); renderScreenPanel(); });
  $('screen-vol').addEventListener('input', (e) => { screenState.volume = clamp(+e.target.value || 0, 0, 100); try { localStorage.setItem('psHomeScreenVol', String(screenState.volume)); } catch (err) { /* storage */ } if (screenState.muted && screenState.volume > 0 && tvVideo()) screenState.muted = false; screenApplyAudio(); renderScreenPanel(); });
  $('screen-fade').addEventListener('click', () => { screenState.fade = !screenState.fade; screenApplyAudio(); renderScreenPanel(); });
  $('tv-open').addEventListener('click', () => $('tv-file').click());
  $('tv-share').addEventListener('click', () => vsSetOn(!VS.on));
  $('tv-file').addEventListener('change', (e) => { const files = Array.from(e.target.files || []); e.target.value = ''; if (files.length) openLocalFiles(files); });
  $('tv-full').addEventListener('click', tvFullscreen);
  $('tv-playpause').addEventListener('click', tvTogglePlay);
  $('tv-prev').addEventListener('click', () => tvStep(-1)); $('tv-next').addEventListener('click', () => tvStep(1));
  $('tv-seek').addEventListener('input', (e) => tvSeek((+e.target.value || 0) / 1000));
  document.addEventListener('fullscreenchange', onTvFullscreenChange); document.addEventListener('webkitfullscreenchange', onTvFullscreenChange);
  { let v = NaN; try { v = parseInt(localStorage.getItem('psHomeScreenVol'), 10); } catch (err) { /* storage */ } if (Number.isFinite(v)) screenState.volume = clamp(v, 0, 100); }
  setupEmu(); setupRb();
  $('btn-games').addEventListener('click', () => gmOpen());
  $('btn-remote').addEventListener('click', toggleScreenPanel);
  $('btn-rg').addEventListener('click', rgOpen); $('rg-x').addEventListener('click', rgClose);
  $('tv-max-x').addEventListener('click', () => { document.body.classList.remove('tv-max'); window.dispatchEvent(new Event('resize')); });
  $('btn-full').addEventListener('click', () => { if (document.fullscreenElement) document.exitFullscreen(); else document.documentElement.requestFullscreen().catch(() => {}); });
  $('btn-copy').addEventListener('click', () => { const u = location.href; (navigator.clipboard ? navigator.clipboard.writeText(u) : Promise.reject()).then(() => sysChat('Invite link copied.'), () => sysChat('Copy this link: ' + u)); });
  $('chat-form').addEventListener('submit', (e) => { e.preventDefault(); const t = $('chat-input').value.trim().slice(0, 300); if (!t || !net) return; $('chat-input').value = ''; addChat(me.name, t, '#7df0c0'); net.send({ t: 'chat', text: t }); });
  addEventListener('keydown', (e) => { if (isTyping(e) || EMU.playing) return; if (e.code === 'KeyR') { e.preventDefault(); toggleScreenPanel(); } if (e.code === 'Escape') { if (RG.el && RG.el.style.display !== 'none') rgClose(); else closeScreenPanel(); } });
  $('lobby-create').addEventListener('click', () => joinRoom(newCode()));
  $('lobby-join').addEventListener('click', () => { const c = $('code-input').value.replace(/[^A-Za-z0-9]/g, '').toUpperCase(); if (c.length < 4) { $('code-input').value = ''; $('code-input').placeholder = 'Room codes are 4+ letters or numbers'; $('code-input').focus(); return; } joinRoom(c); });
  $('code-input').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('lobby-join').click(); });
  $('name-input').value = me.name;
  const q = new URLSearchParams(location.search).get('room'); if (q) $('code-input').value = q.replace(/[^A-Za-z0-9]/g, '').toUpperCase().slice(0, 12);
  setupScreenLayer($('tv-stage')); renderScreenPanel(); renderPlayers();
  requestAnimationFrame(padLoop);
}
wire();
window.__tv = { joinRoom, screenState, EMU, peers, get net() { return net; } };
