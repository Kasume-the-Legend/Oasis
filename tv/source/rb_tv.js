
/* ===== Rollback versus: each player runs the game on their own computer; only controller presses travel ===== */
const RB_SYS = ['nes', 'snes', 'segaMD', 'segaMS', 'gb', 'gba'];
const RB = { tok: 0, on: false, host: false, peer: null, slot: 0, name: '', sys: '', h: '', offer: null, frame: null, stage: null, eng: null, running: false, kb: new Set(), delay: 2, remoteFrame: 0, chunks: null, ready: { me: false, peer: false }, sound: false, t0: 0, raf: 0, last: 0, acc: 0, status: '', warn: '' };
const rbSet = (t) => { RB.status = t || ''; const e = $('rb-status'); if (e) e.textContent = RB.status; };
const rbSend = (m) => { if (net && RB.peer) net.send({ t: 'rb', to: RB.peer, ...m }); };
const rbName = (id) => ((peers.get(id) || {}).name || 'Player');
async function rbSha(file) { const d = await crypto.subtle.digest('SHA-256', await file.arrayBuffer()); return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join(''); }
const rbB64 = (u8) => { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s); };
const rbUnB64 = (b) => { const s = atob(b), u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); return u; };
function rbRender() {
  const on = RB.on;
  $('rb-host').classList.toggle('hidden', on || !!RB.offer); $('rb-join').classList.toggle('hidden', !(RB.offer && !on));
  $('rb-stop').classList.toggle('hidden', !on); $('rb-delay').disabled = on;
  const ofr = $('rb-join'); if (RB.offer) ofr.textContent = 'Join ' + RB.offer.name.slice(0, 22) + ' (pick your copy of the file)';
}
async function rbHostPick(file) {
  if (!file) return;
  if (!net || !peers.size) { rbSet('Nobody else is in the room yet. Share the room code first.'); return; }
  if (EMU.on) { rbSet('Stop the TV game first.'); return; }
  const sys = $('emu-sys').value || emuGuessSys(file);
  if (!RB_SYS.includes(sys)) { rbSet('Rollback works with NES, SNES, Genesis, Master System, Game Boy and GBA games. ' + (sys ? 'That file looks like another console.' : 'Pick the console from the list.')); return; }
  if (file.size > 40e6) { rbSet('That file is too large for rollback.'); return; }
  rbSet('Checking your file...'); const h = await rbSha(file);
  Object.assign(RB, { on: true, host: true, file, sys, h, slot: 0, peer: null, name: file.name.replace(/\.[^.]+$/, '').slice(0, 60), delay: +$('rb-delay').value || 2, ready: { me: false, peer: false } });
  net.send({ t: 'rb', k: 'offer', name: RB.name, sys, h, size: file.size, delay: RB.delay }); rbRender();
  rbSet('Waiting for a friend to join. They need the very same game file.');
}
async function rbGuestPick(file) {
  const o = RB.offer; if (!file || !o) return;
  rbSet('Checking your file...'); const h = await rbSha(file);
  if (h !== o.h) { rbSet('That file is not the same as the host\'s copy (it must be the exact same file). Try another one.'); return; }
  Object.assign(RB, { on: true, host: false, file, sys: o.sys, h, slot: 1, peer: o.from, name: o.name, delay: o.delay || 2, offer: null, ready: { me: false, peer: false } });
  rbRender(); rbSend({ k: 'accept' }); rbSet('Loading the game...'); rbBoot();
}
function rbDoc(cfg) {
  return emuDoc({ ...cfg, rb: true });
}
async function rbBoot() {
  const url = URL.createObjectURL(RB.file), tok = ++RB.tok;
  const stage = document.createElement('div'); stage.id = 'rb-stage';
  stage.style.cssText = 'position:fixed;inset:0;z-index:60;background:rgba(0,0,0,.92);display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px';
  stage.innerHTML = '<div id="rb-hud" style="color:#fbbf24;font:600 13px system-ui;text-align:center;padding:0 12px"></div><div style="width:min(94vw,calc(86vh*4/3));aspect-ratio:4/3;background:#000;position:relative"></div><div style="display:flex;gap:8px"><button id="rb-snd" style="padding:6px 12px;border-radius:8px;background:#ffffff22;color:#fff;font:600 12px system-ui">Sound: off (experimental)</button><button id="rb-quit" style="padding:6px 12px;border-radius:8px;background:#be123c;color:#fff;font:600 12px system-ui">Leave match</button></div>';
  document.body.appendChild(stage); RB.stage = stage;
  const f = document.createElement('iframe'); f.setAttribute('allow', 'autoplay; gamepad; fullscreen'); f.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;border:0;pointer-events:none';
  f.srcdoc = rbDoc({ core: RB.sys, url, bios: '', name: RB.name, data: window.__EMU_DATA || EMU_CDN, loader: window.__EMU_LOADER || EMU_CDN + 'loader.js' });
  stage.children[1].appendChild(f); RB.frame = f; RB.urls = [url];
  $('rb-quit').onclick = () => rbStop(false);
  $('rb-snd').onclick = () => { RB.sound = !RB.sound; $('rb-snd').textContent = 'Sound: ' + (RB.sound ? 'on (experimental)' : 'off (experimental)'); try { f.contentWindow.EJS_emulator.setVolume(RB.sound ? 1 : 0); } catch (e) { /* not ready */ } };
  const t0 = Date.now(); let w;
  while (RB.tok === tok && Date.now() - t0 < 240000) { w = f.contentWindow; if (w && w.__rbStarted && w.EJS_emulator && w.EJS_emulator.gameManager && w.EJS_emulator.gameManager.simulateInput) break; await emuSleep(300); }
  if (RB.tok !== tok) return;
  if (!w || !w.__rbStarted) { rbSet('The game did not start.'); rbStop(false); return; }
  await emuSleep(800); w.__rb.ctl = true;
  for (let i = 0; i < 300 && !w.__rb.runner && RB.tok === tok; i++) await emuSleep(20);
  if (!w.__rb.runner) { rbSet('This emulator build cannot do rollback.'); rbStop(false); return; }
  const gm = w.EJS_emulator.gameManager; gm.setFastForwardRatio(0); gm.toggleFastForward(1);
  RB.gm = gm; RB.run = w.__rb.runner;
  try { w.EJS_emulator.setVolume(0); } catch (e) { /* ok */ }
  for (let i = 0; i < 60; i++) RB.run();                                  // let the game get past its boot
  RB.ready.me = true; rbSend({ k: 'ready' }); rbSet('Game loaded. Waiting for your friend...'); rbMaybeSync();
}
async function rbMaybeSync() {
  if (!(RB.host && RB.ready.me && RB.ready.peer) || RB.synced) return;
  RB.synced = true;
  const S = new Uint8Array(RB.gm.getState()); RB.S = S; const b = rbB64(S), n = Math.ceil(b.length / 180000);
  rbSet('Syncing the game state (' + Math.round(S.length / 1024) + ' KB)...');
  for (let i = 0; i < n; i++) { rbSend({ k: 'st', i, n, d: b.slice(i * 180000, (i + 1) * 180000) }); await emuSleep(15); }
}
function rbFresh() { RB.gm.loadState(RB.S); RB.run(); }
function rbStart() {
  try { RB.h0 = OasisRollback.hash(new Uint8Array(RB.gm.getState())); } catch (e) { RB.h0 = -1; }
  RB.remoteFrame = 0; RB.warn = '';
  RB.eng = OasisRollback.create({ players: 2, me: RB.slot, delay: RB.delay, gm: RB.gm, step: () => RB.run(), readPad: rbPad,
    send: (m) => rbSend({ k: 'e', m }), mute: () => {} });
  RB.running = true; RB.last = performance.now(); RB.acc = 0; RB.t0 = Date.now(); rbSet('');
  RB.raf = requestAnimationFrame(rbLoop); clearInterval(RB.hudT); RB.hudT = setInterval(rbHud, 400);
}
function rbPad() {
  let m = 0; for (const c of RB.kb) { const b = EMU_KEYS[c]; if (b !== undefined && b < 12) m |= 1 << b; }
  const gp = (navigator.getGamepads ? [...navigator.getGamepads()] : []).find((g) => g && g.connected);
  if (gp) {
    const B = gp.buttons, on = (i) => B[i] && B[i].pressed;
    if (on(0)) m |= 1 << 0; if (on(1)) m |= 1 << 8; if (on(2)) m |= 1 << 1; if (on(3)) m |= 1 << 9; if (on(4)) m |= 1 << 10; if (on(5)) m |= 1 << 11;
    if (on(8)) m |= 1 << 2; if (on(9)) m |= 1 << 3; if (on(12)) m |= 1 << 4; if (on(13)) m |= 1 << 5; if (on(14)) m |= 1 << 6; if (on(15)) m |= 1 << 7;
    const ax = gp.axes[0] || 0, ay = gp.axes[1] || 0; if (ax < -0.5) m |= 1 << 6; if (ax > 0.5) m |= 1 << 7; if (ay < -0.5) m |= 1 << 4; if (ay > 0.5) m |= 1 << 5;
  }
  return m;
}
function rbLoop(ts) {
  if (!RB.running) return;
  RB.acc += Math.min(ts - RB.last, 100); RB.last = ts; const dt = 1000 / 60; let n = 0;
  while (RB.acc >= dt && n < 3) {
    RB.acc -= dt;
    if (RB.eng.stats.frame - RB.remoteFrame > 4) continue;               // we got ahead of the other side: hold a frame so they can catch up
    try { RB.eng.tick(); } catch (e) { console.warn('rollback tick failed', e); rbSet('The match hit an error: ' + (e && e.message)); rbStop(false); return; }
    n++;
  }
  RB.raf = requestAnimationFrame(rbLoop);
}
function rbHud() {
  if (!RB.eng || !$('rb-hud')) return; const s = RB.eng.stats;
  if (s.desync >= 0 && !RB.warn) { RB.warn = 'The two games drifted apart around frame ' + s.desync + '. This console core may not be fully repeatable; leave and rejoin.'; }
  $('rb-hud').textContent = RB.name + ' · you are P' + (RB.slot + 1) + ' · frame ' + s.frame + ' · rewinds ' + s.rollbacks + ' · waits ' + s.stalls + (RB.warn ? ' · ' + RB.warn : '');
}
function rbStop(remote) {
  if (!RB.on && !RB.offer) return;
  if (!remote && RB.peer) rbSend({ k: 'stop' }); else if (!remote && RB.host && net) net.send({ t: 'rb', k: 'cancel' });
  RB.running = false; cancelAnimationFrame(RB.raf); clearInterval(RB.hudT); RB.tok++;
  if (RB.stage) RB.stage.remove(); (RB.urls || []).forEach((u) => { try { URL.revokeObjectURL(u); } catch (e) { /* none */ } });
  Object.assign(RB, { on: false, host: false, peer: null, offer: null, frame: null, stage: null, eng: null, gm: null, run: null, file: null, synced: false, chunks: null, urls: [], ready: { me: false, peer: false } });
  RB.kb.clear(); rbRender(); if (remote) rbSet('The match ended.');
}
function rbOnMsg(from, m) {
  switch (m.k) {
    case 'offer': {
      if (RB.on || EMU.on) return; if (!RB_SYS.includes(m.sys) || typeof m.h !== 'string') return;
      RB.offer = { from, name: String(m.name || 'game').slice(0, 60), sys: m.sys, h: m.h, delay: clamp(m.delay | 0, 1, 6) }; rbRender();
      rbSet(rbName(from) + ' started a rollback match: ' + RB.offer.name + '. Join with your own copy of the same file.'); break;
    }
    case 'cancel': if (RB.offer && RB.offer.from === from) { RB.offer = null; rbRender(); rbSet('The match offer was cancelled.'); } break;
    case 'accept': if (RB.on && RB.host && !RB.peer) { RB.peer = from; rbSet('Loading the game...'); rbBoot(); } break;
    case 'ready': if (from === RB.peer) { RB.ready.peer = true; rbMaybeSync(); } break;
    case 'st': {
      if (from !== RB.peer || RB.host || !RB.gm) return;
      if (!RB.chunks || RB.chunks.n !== m.n) RB.chunks = { n: m.n, got: new Map() }; RB.chunks.got.set(m.i, String(m.d));
      if (RB.chunks.got.size === m.n) {
        let s = ''; for (let i = 0; i < m.n; i++) s += RB.chunks.got.get(i); RB.chunks = null;
        const U8 = rbUnB64(s); RB.S = U8; RB.gm.loadState(U8); RB.run(); rbSend({ k: 'loaded' }); rbSet('In sync. Waiting to start...');
      } break;
    }
    case 'loaded': if (RB.host && from === RB.peer) { rbSend({ k: 'go' }); rbFresh(); rbStart(); } break;      // (a held core slowly changes a few bytes of its own state while it idles, so both sides reload the shared state the instant they start)
    case 'go': if (!RB.host && from === RB.peer && RB.S) { rbFresh(); rbStart(); } break;
    case 'e': if (from === RB.peer && RB.eng && m.m) { const e = m.m; if (e.t === 'in' && Array.isArray(e.v)) { e.v = e.v.slice(0, 64).map((x) => x & 0xfff); RB.remoteFrame = Math.max(RB.remoteFrame, (e.f | 0) + e.v.length - 1 - RB.delay); } RB.eng.onRemote(e); } break;
    case 'stop': if (from === RB.peer) rbStop(true); break;
  }
}
function rbPeerGone(id) { if (RB.peer === id && RB.on) { rbStop(true); rbSet('Your friend left, so the match ended.'); } else if (RB.offer && RB.offer.from === id) { RB.offer = null; rbRender(); } }
function setupRb() {
  $('rb-host').addEventListener('click', () => $('rb-file').click());
  $('rb-join').addEventListener('click', () => { $('rb-file').dataset.mode = 'join'; $('rb-file').click(); });
  $('rb-file').addEventListener('change', (e) => { const f = e.target.files[0], mode = e.target.dataset.mode; e.target.value = ''; delete e.target.dataset.mode; if (f) (mode === 'join' ? rbGuestPick : rbHostPick)(f); });
  $('rb-stop').addEventListener('click', () => rbStop(false));
  window.addEventListener('keydown', (e) => { if (!RB.running || isTyping(e)) return; if (EMU_KEYS[e.code] !== undefined) { e.preventDefault(); e.stopImmediatePropagation(); if (!e.repeat) RB.kb.add(e.code); } }, true);
  window.addEventListener('keyup', (e) => { if (RB.kb.delete(e.code) && RB.running) { e.preventDefault(); e.stopImmediatePropagation(); } }, true);
  rbRender();
}
window.__rb = { RB, start: rbHostPick, join: rbGuestPick };
