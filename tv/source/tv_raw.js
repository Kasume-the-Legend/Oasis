        // One TV site per room that has a TV: the mall's big screen and Harbor Studio's wall TV. selectScreenSite() points SCREEN (and the video layer) at the current one.
        const SCREEN_SITES = { mall: null, loft: null };
        const tvTent = () => { try { return activeMap === 'nuu' && ZN.on && ZN.key === 'tent'; } catch (e) { return false; } };   // the box TV inside a tent: private to the tent
        const hasScreen = () => activeMap === 'nuu' ? !!(SCREEN_SITES.nuu && tvTent()) : !!SCREEN_SITES[activeMap];
        function selectScreenSite(map) {
            const t = SCREEN_SITES[map];
            if (!t) return false;
            if (SCREEN.holeMesh && SCREEN.holeMesh !== t.holeMesh) { SCREEN.holeMesh.visible = false; SCREEN.idleMesh.visible = true; }   // the TV we are leaving goes back to its idle picture
            Object.assign(SCREEN, { x: t.x, z: t.z, y0: t.y0, w: t.w, h: t.h, ry: t.ry || 0, near: t.near, reach: t.reach, group: t.group, hit: t.hit, edge: t.edge, idleMesh: t.idleMesh, holeMesh: t.holeMesh });
            if (cssScreen) {                                       // the video layer follows: same place, same direction, same size as the 3D screen
                const ry = SCREEN.ry;
                cssScreen.position.set(t.x + Math.sin(ry) * 0.02, t.y0 + t.h / 2, t.z + Math.cos(ry) * 0.02);
                cssScreen.rotation.y = ry; cssScreen.scale.setScalar(t.w / 1280);
            }
            return true;
        }
        const screenState = { shared: null, local: null, muted: true, volume: 70, fade: true, applied: null, queue: [], qi: 0, seq: 0 };
        let cssRenderer = null, cssScene = null, cssScreen = null, screenFrame = null;   // screenFrame: the <iframe> or <video> currently on the screen
        const YT_ID = /^[\w-]{11}$/, VDO_VIEW = /^[\w.,-]{1,100}$/, VDO_NAME = /^[\w.-]{1,64}$/, VIDEO_EXT = /\.(mp4|webm|ogv|ogg|mov|m4v)$/i;
        const activeSrc = () => (screenState.local || screenState.shared);

        // ---- reading what the user pastes ----
        function parseTimeParam(t) {
            if (/^\d+$/.test(t)) return +t;
            const m = String(t).match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?$/i);
            return m ? (+m[1] || 0) * 3600 + (+m[2] || 0) * 60 + (+m[3] || 0) : 0;
        }
        function parseHttpUrl(raw) {
            let u;
            try { u = new URL(/^https?:\/\//i.test(raw) ? raw : 'https://' + raw); } catch (e) { return null; }
            const local = /^(localhost|127\.0\.0\.1)$/.test(u.hostname);
            if (!(u.protocol === 'https:' || (u.protocol === 'http:' && local))) return null;
            return u.hostname.includes('.') || local ? u : null;
        }
        // Accepts watch / youtu.be / shorts / embed / live links (any subdomain form), with an optional start time
        function parseYouTube(input) {
            if (typeof input !== 'string') return null;
            const raw = input.trim().slice(0, 400);
            if (!raw) return null;
            if (YT_ID.test(raw)) return { id: raw, start: 0 };
            let u;
            try { u = new URL(/^https?:\/\//i.test(raw) ? raw : 'https://' + raw); } catch (e) { return null; }
            const host = u.hostname.toLowerCase().replace(/^(www|m|music)\./, '');
            let id = null;
            if (host === 'youtu.be') id = u.pathname.slice(1).split('/')[0];
            else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
                if (u.pathname === '/watch') id = u.searchParams.get('v');
                else { const m = u.pathname.match(/^\/(?:embed|shorts|live|v)\/([\w-]{11})/); if (m) id = m[1]; }
            } else return null;
            if (!id || !YT_ID.test(id)) return null;
            const t = u.searchParams.get('t') || u.searchParams.get('start') || ((u.hash.match(/t=([^&]+)/) || [])[1]);
            return { id, start: t ? Math.min(parseTimeParam(t), 86400) : 0 };
        }
        // vdo.ninja view / room / scene links. Only these parts are kept; the player URL is rebuilt from them.
        function parseVdoNinja(input) {
            if (typeof input !== 'string') return null;
            const u = parseHttpUrl(input.trim().slice(0, 600));
            if (!u) return null;
            const host = u.hostname.toLowerCase();
            if (host !== 'vdo.ninja' && host !== 'obs.ninja' && !host.endsWith('.vdo.ninja')) return null;
            const p = u.searchParams, pick = (...names) => { for (const n of names) if (p.has(n)) return p.get(n); return null; };
            return sanitizeVdo({ view: pick('view', 'v'), room: pick('room', 'r'), password: pick('password', 'pw'), scene: p.has('scene') ? p.get('scene') : null });
        }
        function sanitizeVdo(m) {
            if (!m || typeof m !== 'object') return null;
            const absent = (v) => v === null || v === undefined;
            const part = (v, re) => (absent(v) ? { ok: true, v: null } : typeof v === 'string' && re.test(v) ? { ok: true, v } : { ok: false });   // a field that is present must be valid
            const view = part(m.view, VDO_VIEW), room = part(m.room, VDO_NAME), password = part(m.password, VDO_NAME);
            const scene = m.scene === false ? { ok: true, v: null } : part(m.scene, /^\d{0,2}$/);
            if (!view.ok || !room.ok || !password.ok || !scene.ok) return null;
            if (!view.v && !room.v) return null;
            return { kind: 'vdo', view: view.v, room: room.v, password: password.v, scene: scene.v };
        }
        function vdoUrl(s) {
            const q = new URLSearchParams();
            if (s.room) q.set('room', s.room);
            if (s.scene !== null && s.scene !== undefined) q.set('scene', s.scene === '' ? '0' : s.scene);
            if (s.view) q.set('view', s.view);
            if (s.password) q.set('password', s.password);
            q.set('cleanoutput', ''); q.set('autostart', '');
            return 'https://vdo.ninja/?' + q.toString();
        }
        // anything the user pastes -> { kind: 'yt' | 'vdo' | 'video' | 'web', ... } or null
        function parseSource(input) {
            if (typeof input !== 'string') return null;
            const raw = input.trim().slice(0, 600);
            if (!raw) return null;
            const yt = parseYouTube(raw); if (yt) return { kind: 'yt', id: yt.id, start: yt.start };
            const vdo = parseVdoNinja(raw); if (vdo) return vdo;
            const u = parseHttpUrl(raw); if (!u) return null;
            return VIDEO_EXT.test(u.pathname) ? { kind: 'video', url: u.href } : { kind: 'web', url: u.href };
        }
        // pages everyone may be shown (each viewer's browser loads the page itself); anything else a peer sends is ignored
        const WEB_SHARE = /(^|\.)toonamiaftermath\.com$/i;
        const webShareOk = (u) => { try { const x = new URL(u); return x.protocol === 'https:' && WEB_SHARE.test(x.hostname) && !x.username && !x.password; } catch (e) { return false; } };
        // Toonami Aftermath's live channels: everyone in the room tunes their own TV to the same channel, so they all see the same broadcast (and switch together)
        const TAM_CH = { est: 'Toonami Aftermath East', pst: 'Toonami Aftermath West', movies: 'Toonami Aftermath Movies', 'snick-est': 'Snickelodeon East', 'snick-pst': 'Snickelodeon West', mtv97: 'MTV97', radio: 'Toonami Aftermath Radio' };
        const IN_APP = /OasisTV\//.test(navigator.userAgent);
        // each channel has a few addresses; the first that answers wins (in the app every address goes through its built-in proxy)
        const TAM_ALT = { est: 'https://asp1.toonamiaftermath.com/livehttporigin/est/xGljs0-hK0nSt-playlist.m3u8', movies: 'https://asp6.toonamiaftermath.com/livehttporigin/movies/xGljs0-PPFNSt-playlist.m3u8', radio: 'https://asp6.toonamiaftermath.com/livehttporigin/radio/xGljs0-TaFXce-playlist.m3u8' };
        const tamProxy = (u) => { const x = new URL(u); return 'https://oasis.proxy/' + (x.protocol === 'https:' ? 's/' : 'h/') + x.host + x.pathname + x.search; };
        const tamUrls = (ch) => { const l = [`http://api.toonamiaftermath.com:3000/${ch}/playlist.m3u8?useHttps=true`, `http://api.toonamiaftermath.com:3000/${ch}/playlist.m3u8`]; if (TAM_ALT[ch]) l.push(TAM_ALT[ch]); return IN_APP ? l.map(tamProxy) : l.filter((u) => u.startsWith('https:')); };
        let hlsLib = null;
        function loadHls() { return hlsLib || (hlsLib = new Promise((res, rej) => { if (window.Hls) { res(window.Hls); return; } const sc = document.createElement('script'); sc.src = 'https://cdnjs.cloudflare.com/ajax/libs/hls.js/1.5.13/hls.min.js'; sc.onload = () => res(window.Hls); sc.onerror = () => { hlsLib = null; rej(new Error('player failed to load')); }; document.head.appendChild(sc); })); }
        async function tamAttach(v, ch) {
            const why = [];
            const fail = () => { if (screenFrame !== v) return; const d = why.length ? ' (' + why.slice(-2).join('; ') + ')' : '';
                if (IN_APP) { const msg = `${TAM_CH[ch]} isn't answering right now${d}. Try another channel, or try again in a minute.`; setScreenNote(msg); try { sysChat(msg); } catch (x) { /* chat */ } return; }
                // a web browser can't load these channels: show the channel's own website instead of a black screen
                // (their website refuses to be shown inside another page, so offer a button that opens it in its own tab)
                const f = document.createElement('div');
                f.style.cssText = 'pointer-events:auto;width:1280px;height:720px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:28px;background:radial-gradient(circle at 50% 40%,#1e293b,#020617);color:#e2e8f0;font:600 34px system-ui,sans-serif;text-align:center;padding:60px;box-sizing:border-box;';
                f.innerHTML = '<div style="font-size:64px">\ud83d\udcfa</div><div></div><div style="font-size:24px;font-weight:400;opacity:.8;max-width:900px"></div><a target="_blank" rel="noopener" style="padding:18px 40px;border-radius:16px;background:#f97316;color:#fff;text-decoration:none;font-size:30px">Open Toonami Aftermath</a>';
                f.children[1].textContent = TAM_CH[ch] + ' is on for the room';
                f.children[2].textContent = "Web browsers can't play this channel inside the TV. Tap the button to watch it in its own tab, or use the Oasis TV Android app to watch it right here with everyone.";
                f.children[3].href = 'https://www.toonamiaftermath.com/';
                if (v.parentNode) { v.parentNode.replaceChild(f, v); if (v.__hls) { try { v.__hls.destroy(); } catch (x) { /* gone */ } } screenFrame = f; }
                setScreenNote(`Web browsers can't play the live channels directly${d}, so this is the Toonami Aftermath website (pick the channel on it yourself). To watch in sync with the room, use the Oasis TV Android app.`); };
            let Hls; try { Hls = await loadHls(); } catch (e) { why.push('player did not load'); fail(); return; }
            if (screenFrame !== v) return;
            const urls = tamUrls(ch);
            if (!urls.length) { fail(); return; }
            if (!(Hls && Hls.isSupported())) { if (v.canPlayType('application/vnd.apple.mpegurl')) { v.src = urls[0]; v.addEventListener('error', () => { why.push('video error'); fail(); }, { once: true }); } else { why.push('no video support'); fail(); } return; }
            setScreenNote(`Tuning to ${TAM_CH[ch]}...`);
            for (const url of urls) {
                if (screenFrame !== v) return;
                const ok = await new Promise((res) => {
                    const h = new Hls({ liveSyncDurationCount: 3, liveMaxLatencyDurationCount: 6, maxLiveSyncPlaybackRate: 1.1, manifestLoadingMaxRetry: 1, levelLoadingMaxRetry: 2, fragLoadingMaxRetry: 3 });
                    let settled = false; const done = (r) => { if (settled) return; settled = true; clearTimeout(t); res(r); };
                    const t = setTimeout(() => { why.push('timed out'); h.destroy(); done(false); }, 15000);
                    h.on(Hls.Events.FRAG_BUFFERED, () => done(true));
                    h.on(Hls.Events.ERROR, (e, d) => {
                        if (!d.fatal) return;
                        if (!settled) { why.push((d.details || 'error') + (d.response && d.response.code ? ' ' + d.response.code : '') + (d.response && d.response.text ? ' ' + String(d.response.text).slice(0, 80) : '')); h.destroy(); done(false); return; }
                        if (d.type === Hls.ErrorTypes.MEDIA_ERROR) { try { h.recoverMediaError(); } catch (x) { /* gone */ } } else setTimeout(() => { try { h.startLoad(); } catch (x) { /* gone */ } }, 2000);
                    });
                    v.__hls = h; h.loadSource(url); h.attachMedia(v);
                });
                if (ok) { if (screenFrame === v) { setScreenNote(`Everyone in the room is on ${TAM_CH[ch]}. Pick another channel to switch everyone.`); v.play().catch(() => { v.muted = true; screenState.muted = true; v.play().catch(() => {}); renderScreenPanel(); }); setTimeout(() => tamRelay(v, ch), 800); } return; }
                v.__hls = null;
            }
            fail();
        }
        // whoever tuned the channel from the app also streams their picture to the room, so friends in a web browser (who can't play the channel) see it too, in sync
        function tamRelay(v, ch) {
            const s = screenState.shared;
            if (!IN_APP || !net || !peers.size || screenFrame !== v || !s || s.kind !== 'tam' || s.by) return;
            let st = null; try { st = v.captureStream ? v.captureStream() : null; } catch (e) { st = null; }
            if (!st || !st.getVideoTracks().length) { setTimeout(() => { if (screenFrame === v && VS.el !== v) tamRelay(v, ch); }, 1500); return; }
            if (VS.stream) vsDrop();
            VS.stream = st; VS.el = v; VS.tab = false; VS.relay = true; VS.name = TAM_CH[ch]; VS.announced = true; VS.note = '';
            if (!VS.timer) VS.timer = setInterval(vsTick, 2000);
            vsTick();
            setTimeout(() => { if (VS.el === v) sysChat(`Sharing ${TAM_CH[ch]} with ${VS.sent.size} of ${peers.size} in the room${VS.sent.size < peers.size ? ' (the others have no direct connection to you)' : ''}.`); }, 5000);
        }
        function tamTune(ch) { if (!TAM_CH[ch]) return; showSource({ kind: 'tam', ch }); }
        // clock-synced channel sites that refuse to be shown inside the TV: the room shares the channel number, and everyone opens the site on that channel (their shared clock keeps it in sync)
        const SITES = { spelunkr: { name: 'Spelunkr', url: 'https://spelunkr.tv/', chans: 40, icon: '\ud83d\udcfc', note: 'Retro cable TV from forgotten VHS tapes. Every channel runs on one shared clock, so everyone on the same channel sees the same moment.' } };
        function siteTune(site, ch) { const S = SITES[site]; if (!S) return; showSource({ kind: 'site', site, ch: clamp(ch | 0 || 1, 1, S.chans) }); }
        const isShared = (s) => (s.kind === 'yt' || s.kind === 'vdo' || s.kind === 'tam' || s.kind === 'site');          // (web pages are never pushed to other people's TVs: they would each load their own copy)
        // what arrives from the network: only shared kinds, every field re-validated, rebuilt from scratch
        function sanitizeShared(m) {
            if (!m || typeof m !== 'object') return null;
            const kind = m.kind === undefined ? 'yt' : m.kind;
            if (kind === 'yt') return typeof m.id === 'string' && YT_ID.test(m.id) ? { kind, id: m.id, start: Number.isFinite(m.start) ? clamp(m.start, 0, 86400) : 0 } : null;
            if (kind === 'vdo') return sanitizeVdo(m);
            if (kind === 'site') return typeof m.site === 'string' && Object.prototype.hasOwnProperty.call(SITES, m.site) && (m.ch | 0) >= 1 && (m.ch | 0) <= SITES[m.site].chans ? { kind, site: m.site, ch: m.ch | 0 } : null;
            if (kind === 'tam') return typeof m.ch === 'string' && Object.prototype.hasOwnProperty.call(TAM_CH, m.ch) ? { kind, ch: m.ch } : null;
            if (kind === 'web') return typeof m.url === 'string' && m.url.length < 300 && webShareOk(m.url) ? { kind, url: new URL(m.url).href } : null;
            return null;
        }
        const wireOf = (s) => (s.kind === 'game' ? null : s.kind === 'site' ? { kind: 'site', site: s.site, ch: s.ch } : s.kind === 'tam' ? { kind: 'tam', ch: s.ch } : s.kind === 'web' ? { kind: 'web', url: s.url } : s.kind === 'yt' ? { kind: 'yt', id: s.id, start: Math.floor(screenOffsetNow(s)), tn: tvTent() ? String(TN.inst) : undefined } : { kind: 'vdo', view: s.view, room: s.room, password: s.password, scene: s.scene, tn: tvTent() ? String(TN.inst) : undefined });
        const screenOffsetNow = (s) => (s.start || 0) + (Date.now() - s.at) / 1000;
        // The id is validated against a strict pattern before it ever reaches a URL.
        function ytEmbedUrl(id, start) {
            let origin = '';
            try { if (location.protocol.startsWith('http')) origin = '&origin=' + encodeURIComponent(location.origin); } catch (e) { /* no location */ }
            return `https://www.youtube-nocookie.com/embed/${id}?autoplay=1&mute=1&controls=1&rel=0&modestbranding=1&playsinline=1&enablejsapi=1&start=${Math.max(0, Math.floor(start))}${origin}`;
        }
        // ---- YouTube titles: every video is shown by its real name, looked up once and kept on this device ----
        const YT_T = (() => { try { const o = JSON.parse(localStorage.getItem('oasisYtTitles') || '{}'); return o && typeof o === 'object' ? o : {}; } catch (e) { return {}; } })();
        const ytKey = (v, l) => (v ? 'v:' + v : 'l:' + l), ytPend = new Set(), ytFail = new Map();
        const ytTitle = (v, l) => YT_T[ytKey(v, l)] || '';
        function ytFetch(v, l, done) {
            const k = ytKey(v, l); if (!v && !l) return; if (YT_T[k]) { if (done) done(YT_T[k]); return; } if (ytPend.has(k) || (ytFail.get(k) || 0) > Date.now()) return; ytPend.add(k);
            const url = v ? 'https://www.youtube.com/watch?v=' + v : 'https://www.youtube.com/playlist?list=' + l, q = encodeURIComponent(url), get = (u) => fetch(u).then((r) => r.json()).then((j) => (j && j.title ? String(j.title).replace(/[<>`]/g, '').replace(/\s+/g, ' ').trim().slice(0, 90) : Promise.reject(new Error('no title'))));
            get('https://www.youtube.com/oembed?format=json&url=' + q).catch(() => get('https://noembed.com/embed?url=' + q)).then((t) => { YT_T[k] = t; ytPend.delete(k); try { localStorage.setItem('oasisYtTitles', JSON.stringify(YT_T)); } catch (e) { /* storage */ } if (done) done(t); }).catch(() => { ytPend.delete(k); ytFail.set(k, Date.now() + 60000); });
        }
        const ytIsIdLabel = (t) => /^(YouTube\s*(video|playlist)?\s*[·]?\s*)?(youtube\.com\/watch\?v=)?[A-Za-z0-9_-]{6,12}$/i.test(String(t || '').trim());
        function srcLabel(s) {
            if (s.kind === 'yt') { const t = ytTitle(s.id); if (!t) ytFetch(s.id, null, () => { try { renderScreenPanel(); } catch (e) { /* not ready */ } }); return 'YouTube \u00b7 ' + (t || 'youtube.com/watch?v=' + s.id); }
            if (s.kind === 'vdo') return 'vdo.ninja \u00b7 ' + (s.view ? 'view ' + s.view : 'room ' + s.room + (s.scene !== null ? ' (scene)' : ''));
            if (s.kind === 'game') return 'Retro game \u00b7 ' + s.name + ' (' + (EMU_SYS[s.sys] || '') + ')';
            if (s.kind === 'vshare') return 'Video \u00b7 ' + s.name;
            if (s.kind === 'site') return (SITES[s.site] || {}).name + ' \u00b7 channel ' + s.ch;
            if (s.kind === 'tam') return 'Live channel \u00b7 ' + (TAM_CH[s.ch] || s.ch);
            if (s.kind === 'file') return s.name + (screenState.queue.length > 1 ? `  (${screenState.qi + 1} of ${screenState.queue.length})` : '');
            try { return (s.kind === 'video' ? 'Video \u00b7 ' : 'Web page \u00b7 ') + new URL(s.url).host; } catch (e) { return s.url; }
        }

        // ---- volume / commands ----
        function screenCommand(func, args = []) {
            if (!screenFrame || screenFrame.tagName !== 'IFRAME' || !screenFrame.contentWindow) return;
            try { screenFrame.contentWindow.postMessage(JSON.stringify({ event: 'command', func, args }), 'https://www.youtube-nocookie.com'); } catch (e) { /* player not ready */ }
        }
        const screenGain = () => (screenState.fade ? clamp(1.15 - Math.hypot(localActor.group.position.x - SCREEN.x, localActor.group.position.z - SCREEN.z) / 38, 0.08, 1) : 1);
        function screenApplyAudio() {
            const src = activeSrc();
            if (!screenFrame || !src) return;
            SCREEN.sentVol = Math.round(screenState.volume * screenGain());
            if (screenFrame.tagName === 'VIDEO') { screenFrame.muted = screenState.muted; screenFrame.volume = clamp(SCREEN.sentVol / 100, 0, 1); }
            else if (src.kind === 'yt') { screenCommand(screenState.muted ? 'mute' : 'unMute'); screenCommand('setVolume', [SCREEN.sentVol]); }
            // other web players (vdo.ninja, web pages) have their own controls: use full screen to reach them
        }

        // ---- the CSS-3D layer under the canvas ----
        function setupScreenLayer(container) {
            cssScene = new THREE.Scene();
            cssRenderer = new CSS3DRenderer();
            cssRenderer.setSize(window.__stage.vw, window.__stage.vh);
            const layer = document.createElement('div');
            layer.id = 'css3d-layer';
            layer.style.cssText = 'position:absolute;top:0;left:0;width:100%;height:100%;z-index:0;pointer-events:none;overflow:hidden;';
            layer.appendChild(cssRenderer.domElement);
            container.parentNode.insertBefore(layer, container);
            const el = document.createElement('div');
            el.className = 'tv-surface';
            el.style.cssText = 'width:1280px;height:720px;background:#000;backface-visibility:hidden;-webkit-backface-visibility:hidden;overflow:hidden;';
            cssScreen = new CSS3DObject(el);
            cssScreen.position.set(SCREEN.x, SCREEN.y0 + SCREEN.h / 2, SCREEN.z + 0.02);
            cssScreen.scale.setScalar(SCREEN.w / 1280);
            cssScreen.visible = false;
            cssScene.add(cssScreen);
            cssRenderer.domElement.style.display = 'none';
        }
        function disposeFrame() {
            if (!screenFrame) return;
            if (screenFrame === VS.el) { vsDrop(); if (VS.relay) { VS.relay = false; vsOff(); } }
            if (screenFrame.__hls) { try { screenFrame.__hls.destroy(); } catch (e) { /* gone */ } screenFrame.__hls = null; }
            if (screenFrame.tagName === 'VIDEO') { screenFrame.pause(); screenFrame.srcObject = null; screenFrame.removeAttribute('src'); screenFrame.load(); } else screenFrame.src = 'about:blank';
            screenFrame.remove();
            screenFrame = null;
        }
        // ---- your own videos, for the whole room ----
        // A file from your storage can't be sent as a link (it only exists on your device), so the TV picture and sound are captured
        // and streamed over the same direct connections the Retro-game stream uses. Everyone in the room sees what you see.
        const VS = { on: (() => { try { return localStorage.getItem('psTvShare') !== '0'; } catch (e) { return true; } })(), stream: null, el: null, name: '', sent: new Set(), announced: false, streams: new Map(), timer: null, note: '' };
        const vsTn = () => (tvTent() ? String(TN.inst) : undefined);
        const vsLink = (pid) => net && net.links.find((x) => x.peers.has(pid) && x.room.addStream);
        function vsTune(pid) {
            try {
                const l = vsLink(pid), pc = l && l.room.getPeers && l.room.getPeers()[pid];
                if (!pc || !pc.getSenders) return;
                for (const sd of pc.getSenders()) {
                    if (!sd.track || sd.track.kind !== 'video') continue;
                    try { sd.track.contentHint = 'detail'; } catch (e) { /* unsupported */ }
                    const prm = sd.getParameters();
                    if (!prm.encodings || !prm.encodings.length) prm.encodings = [{}];
                    prm.encodings[0].maxFramerate = 30; prm.encodings[0].maxBitrate = 3500000;
                    prm.degradationPreference = 'maintain-resolution';
                    sd.setParameters(prm).catch(() => {});
                }
            } catch (e) { /* best effort */ }
        }
        function vsSendTo(pid) {
            if (!VS.stream || !net || VS.sent.has(pid)) return;
            const l = vsLink(pid); if (!l) return;                 // video needs a direct connection (the relay server only carries messages)
            VS.sent.add(pid);
            net.send({ t: 'vshare', on: true, name: VS.name, tn: vsTn(), to: pid });
            try { l.room.addStream(VS.stream, { target: pid }); } catch (e) { console.warn('could not send the video', e); }
            for (const ms of [400, 1500, 4000]) setTimeout(() => vsTune(pid), ms);
        }
        function vsRemoveFrom(pid) { const l = vsLink(pid); if (l && VS.stream) { try { l.room.removeStream(VS.stream, { target: pid }); } catch (e) { /* gone */ } } VS.sent.delete(pid); }
        function vsDrop() {                                        // the video element is going away: unhook its picture from everyone (no message)
            if (VS.stream) { for (const pid of [...VS.sent]) vsRemoveFrom(pid); try { VS.stream.getTracks().forEach((t) => t.stop()); } catch (e) { /* ended */ } }
            VS.stream = null; VS.el = null; VS.sent.clear();
        }
        function vsOff() { if (VS.announced) { VS.announced = false; net && net.send({ t: 'vshare', on: false, tn: vsTn() }); } }
        function vsStart(v, src) {
            if (!VS.on || !net || !hasScreen() || VS.el === v) return;
            const cap = v.captureStream || v.mozCaptureStream;
            if (!cap) { VS.note = "This browser can't share local videos with the room (no captureStream). Chrome, Edge, Firefox and Android Chrome can."; setScreenNote(VS.note); return; }
            try { VS.stream = cap.call(v); } catch (e) { VS.note = "Couldn't capture this video to share it: " + (e && e.message || e); setScreenNote(VS.note); return; }
            VS.el = v; VS.name = String(src.name || 'a video').slice(0, 120); VS.announced = true; VS.note = '';
            if (!VS.timer) VS.timer = setInterval(vsTick, 2000);
            vsTick();
            sysChat(`Streaming ${VS.name} to everyone in the room.`);
            renderScreenPanel();
        }
        function vsTick() {                                        // people who arrive later (or switch rooms) get the picture too; people who leave stop costing bandwidth
            if (!VS.stream || !net) { if (!VS.stream && VS.timer) { clearInterval(VS.timer); VS.timer = null; } return; }
            for (const pid of peers.keys()) if (net.route.has(pid)) vsSendTo(pid);
            for (const pid of [...VS.sent]) if (!peers.has(pid)) vsRemoveFrom(pid);
            const n = $('screen-now'); if (n && $('screen-panel')) renderScreenPanel();
        }
        function vsSetOn(on) {
            VS.on = !!on; try { localStorage.setItem('psTvShare', on ? '1' : '0'); } catch (e) { /* storage unavailable */ }
            if (!on) { vsDrop(); vsOff(); sysChat('Your videos now play for you only.'); }
            else { const src = screenState.local, v = tvVideo(); if (src && src.kind === 'file' && v) { if (v.readyState >= 2) vsStart(v, src); } sysChat('Your videos will play for everyone in the room.'); }
            renderScreenPanel();
        }
        // share a browser tab (or window) with the room: works for any site, including ones that refuse to be shown inside another page
        async function vsShareTab() {
            if (!net || !room) { setScreenNote('Join a room first.'); return; }
            if (VS.stream && VS.tab) { vsDrop(); vsOff(); VS.tab = false; sysChat('You stopped sharing your tab.'); renderScreenPanel(); return; }
            if (!navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia) { setScreenNote("This browser can't share a tab (phones usually can't). Use Chrome or Edge on a computer."); return; }
            let st; try { st = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 30 }, audio: true }); } catch (e) { setScreenNote('Tab sharing was cancelled. Pick the tab and tick "Share tab audio" to send sound too.'); return; }
            if (VS.stream) { vsDrop(); }
            if (screenState.shared && screenState.shared.kind !== 'vshare') { screenState.shared = null; try { applyScreen(); screenApplyAudio(); } catch (e) { /* tv not ready */ } net.send({ t: 'screenStop' }); }      // clear whatever was on everyone's TV before
            VS.stream = st; VS.el = st; VS.tab = true; VS.name = 'a shared tab'; VS.announced = true; VS.note = '';
            if (!VS.timer) VS.timer = setInterval(vsTick, 2000);
            const vt = st.getVideoTracks()[0]; if (vt) vt.addEventListener('ended', () => { if (VS.stream === st) { vsDrop(); vsOff(); VS.tab = false; sysChat('Tab sharing ended.'); renderScreenPanel(); } });
            setTimeout(() => { if (VS.stream === st) { const n = VS.sent.size, all = peers.size; sysChat(all ? (n === all ? `Your tab is reaching ${n} of ${all} in the room.` : `Your tab is reaching ${n} of ${all} in the room. The others have no direct connection to you (strict network or VPN), so video cannot reach them.`) : 'Nobody else is in the room yet.'); } }, 6000);
            vsTick(); sysChat(`Sharing your tab with everyone in the room${st.getAudioTracks().length ? '' : ' (no sound: tick "Share tab audio" next time to include it)'}.`);
            renderScreenPanel();
        }
        function vsOnMsg(from, m) {                                // someone in the room is streaming a video from their storage
            const p = peers.get(from);
            if (!p || !room || !SCREEN_SITES[room.map]) return;
            if (String(m.tn || '') !== (tvTent() ? String(TN.inst) : '')) return;
            const cur = screenState.shared, mine = cur && cur.kind === 'vshare' && cur.host === from;
            if (m.on === false) { if (mine) { screenState.shared = null; applyScreen(); screenApplyAudio(); renderScreenPanel(); sysChat(`${p.name} stopped their video.`); } return; }
            if (m.on !== true) return;
            const name = String(m.name || 'a video').replace(/[\u0000-\u001f<>]/g, '').slice(0, 120) || 'a video';
            const now = Date.now(); if (now - (p.lastVs || 0) < 300) return; p.lastVs = now;
            if (mine && cur.name === name) return;
            screenState.shared = { kind: 'vshare', name, host: from, by: p.name, at: now, seq: ++screenState.seq };
            if (!screenState.local) screenState.muted = true;      // browsers need a click before sound
            applyScreen(); screenApplyAudio(); renderScreenPanel();
            sysChat(screenState.local ? `${p.name} is playing "${name}" on the TV. Stop your own video to watch along.` : `${p.name} is playing "${name}" on the TV. Press F near it to unmute.`);
        }
        function vsOnStream(stream, pid) {
            VS.streams.set(pid, stream);
            const s = activeSrc();
            if (s && s.kind === 'vshare' && s.host === pid && screenFrame && screenFrame.tagName === 'VIDEO' && screenFrame.srcObject !== stream) {
                screenFrame.srcObject = stream;
                screenFrame.play().catch(() => { screenFrame.muted = true; screenState.muted = true; screenFrame.play().catch(() => {}); renderScreenPanel(); });
            }
        }
        function vsPeerGone(id) {
            VS.streams.delete(id); VS.sent.delete(id);
            if (screenState.shared && screenState.shared.kind === 'vshare' && screenState.shared.host === id) { screenState.shared = null; try { applyScreen(); screenApplyAudio(); renderScreenPanel(); } catch (e) { /* tv not ready */ } }
        }

        window.__vs = { VS, vsShareTab, vsOnMsg, vsOnStream, vsPeerGone, vsTick, screenState, openLocalFiles: (l) => openLocalFiles(l), tvVideo: () => tvVideo() };
        function buildMedia(src) {
            if (src.kind === 'game') {                                  // the room's game: a live picture-and-sound stream
                const v = document.createElement('video');
                v.autoplay = true; v.playsInline = true; v.setAttribute('playsinline', ''); v.muted = screenState.muted; v.volume = clamp(screenState.volume / 100, 0, 1);
                v.style.cssText = 'width:1280px;height:720px;display:block;background:#000;object-fit:contain;image-rendering:pixelated;';
                if (EMU.stream) v.srcObject = EMU.stream;
                return v;
            }
            if (src.kind === 'vshare') {                                // a video from somebody's storage, streamed live
                const v = document.createElement('video');
                v.autoplay = true; v.playsInline = true; v.setAttribute('playsinline', ''); v.muted = screenState.muted; v.volume = clamp(screenState.volume / 100, 0, 1);
                v.style.cssText = 'width:1280px;height:720px;display:block;background:#000;object-fit:contain;';
                const st = VS.streams.get(src.host); if (st) v.srcObject = st;
                return v;
            }
            if (src.kind === 'site') {
                const S = SITES[src.site], mine = !(screenState.shared && screenState.shared.kind === 'site' && screenState.shared.by);
                const f = document.createElement('div');
                f.style.cssText = 'pointer-events:auto;width:1280px;height:720px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:24px;background:radial-gradient(circle at 50% 35%,#3b1d4a,#0a0614);color:#f5e9ff;font:600 34px system-ui,sans-serif;text-align:center;padding:60px;box-sizing:border-box;';
                f.innerHTML = '<div style="font-size:60px"></div><div style="font-size:30px;opacity:.85"></div><div style="display:flex;align-items:center;gap:28px"><button data-d="-1" style="font-size:44px;width:84px;height:84px;border-radius:50%;border:0;background:#ffffff1f;color:#fff;cursor:pointer">\u25c0</button><div style="font:800 96px system-ui;letter-spacing:2px;min-width:240px"></div><button data-d="1" style="font-size:44px;width:84px;height:84px;border-radius:50%;border:0;background:#ffffff1f;color:#fff;cursor:pointer">\u25b6</button></div><div style="font-size:22px;font-weight:400;opacity:.8;max-width:980px"></div><a target="_blank" rel="noopener" style="padding:18px 40px;border-radius:16px;background:#a855f7;color:#fff;text-decoration:none;font-size:30px"></a>';
                f.children[0].textContent = S.icon; f.children[1].textContent = S.name + ' \u00b7 the room is on';
                f.children[2].children[1].textContent = 'CH ' + String(src.ch).padStart(2, '0');
                f.children[3].textContent = S.note + (mine ? ' Use the arrows to change the channel for everyone.' : ' Whoever put it on picks the channel.') + " The site can't be shown inside the TV, so open it and turn its dial to the same channel.";
                f.children[4].textContent = 'Open ' + S.name + ' (channel ' + src.ch + ')'; f.children[4].href = S.url;
                for (const bt of f.querySelectorAll('button[data-d]')) { if (!mine) bt.style.visibility = 'hidden'; bt.addEventListener('click', () => { let c = src.ch + (+bt.dataset.d); if (c < 1) c = S.chans; if (c > S.chans) c = 1; siteTune(src.site, c); }); }
                return f;
            }
            if (src.kind === 'tam') {
                const v = document.createElement('video');
                v.autoplay = true; v.playsInline = true; v.setAttribute('playsinline', ''); v.muted = screenState.muted; v.volume = clamp(screenState.volume / 100, 0, 1);
                v.style.cssText = 'width:1280px;height:720px;display:block;background:#000;object-fit:contain;';
                setTimeout(() => tamAttach(v, src.ch), 0);
                return v;
            }
            if (src.kind === 'video' || src.kind === 'file') {
                const v = document.createElement('video');
                v.src = src.url; v.autoplay = true; v.preload = 'auto'; v.playsInline = true; v.setAttribute('playsinline', '');
                v.muted = screenState.muted; v.volume = clamp(screenState.volume / 100, 0, 1);
                v.style.cssText = 'width:1280px;height:720px;display:block;background:#000;object-fit:contain;';
                v.addEventListener('ended', tvEnded);
                if (src.kind === 'file') v.addEventListener('playing', () => { if (screenFrame === v) vsStart(v, src); });
                v.addEventListener('error', () => setScreenNote("This browser can't play that video (its format or codec isn't supported). MP4 (H.264) and WebM work almost everywhere."));
                for (const ev of ['timeupdate', 'loadedmetadata', 'play', 'pause']) v.addEventListener(ev, tvTick);
                return v;
            }
            const f = document.createElement('iframe');
            f.setAttribute('title', 'Central TV');
            if (window.crossOriginIsolated) f.setAttribute('credentialless', '');   // keeps YouTube and other embeds working on an isolated page (Chromium)
            f.setAttribute('allowfullscreen', '');
            f.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');   // YouTube refuses embeds that send no referrer
            f.style.cssText = 'width:1280px;height:720px;border:0;display:block;background:#000;';
            if (src.kind === 'yt') {
                f.setAttribute('allow', 'autoplay; encrypted-media; picture-in-picture; fullscreen');
                f.src = ytEmbedUrl(src.id, screenOffsetNow(src));
                f.addEventListener('load', () => { for (const ms of [500, 1500, 3500]) setTimeout(() => { if (screenFrame === f) screenApplyAudio(); }, ms); });   // the player ignores commands until it is ready
            } else if (src.kind === 'vdo') {
                f.setAttribute('allow', 'autoplay; fullscreen; picture-in-picture');
                f.src = vdoUrl(src);
            } else {                                                   // any other web page: boxed in, it can't open pop-ups or navigate this page away
                f.setAttribute('allow', 'autoplay; fullscreen; encrypted-media; picture-in-picture');
                f.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-forms allow-presentation allow-popups allow-popups-to-escape-sandbox allow-modals');
                f.src = src.url;
            }
            return f;
        }

        // Show / hide the player and the matching screen face, and rebuild the element when what is on the screen changes
        function applyScreen() {
            const src = activeSrc();
            const playing = !!src && hasScreen();
            if (SCREEN.holeMesh) { SCREEN.holeMesh.visible = playing; SCREEN.idleMesh.visible = !playing; }
            if (!cssScreen) return;
            cssScreen.visible = playing;
            cssRenderer.domElement.style.display = playing ? '' : 'none';
            if (!playing && tvTheaterOn) tvTheater(false);
            if (!playing) tvPillUpdate();
            if (!playing) {                                       // leaving the mall / stopping: the sound must stop too
                if (document.fullscreenElement === cssScreen.element && document.exitFullscreen) document.exitFullscreen().catch(() => {});
                disposeFrame(); screenState.applied = null; vsOff();
                return;
            }
            const tag = src.kind + ':' + src.seq;
            if (screenState.applied === tag) return;
            disposeFrame();
            if (src.kind !== 'file') vsOff();
            screenFrame = buildMedia(src);
            cssScreen.element.appendChild(screenFrame);
            screenState.applied = tag;
            tvPillUpdate();
            if (screenFrame.tagName === 'VIDEO') {
                const v = screenFrame, p = v.play();
                if (p && p.catch) p.catch(() => { v.muted = true; screenState.muted = true; v.play().catch(() => {}); renderScreenPanel(); });   // no sound without a click: start muted
            }
        }

        // ---- what is on the TV ----
        // src: a parsed source. from === null means I chose it.
        function showSource(src, { from = null, quiet = false } = {}) {
            const stamp = { ...src, at: Date.now(), seq: ++screenState.seq };
            if (isShared(src)) {
                screenState.shared = { ...stamp, by: from };
                if (!from) { clearLocal(); net && net.send({ t: 'screen', ...wireOf(screenState.shared) }); }
            } else {
                if (screenState.local && screenState.local.kind === 'file' && src.kind !== 'file') clearLocal();
                screenState.local = stamp;
                if (src.kind !== 'file') { revokeQueue(); }
            }
            if (!from) screenState.muted = false;
            else if (!screenState.local) screenState.muted = true;      // somebody else's video starts muted (browsers need a click before sound)
            applyScreen();
            screenApplyAudio();
            // flipping channels: announce only the first switch, not every channel
            const annKey = src.kind + '|' + (from || ''), zap = (src.kind === 'site' || src.kind === 'tam') && window.__tvAnn && window.__tvAnn.k === annKey && Date.now() - window.__tvAnn.t < 60000; window.__tvAnn = { k: annKey, t: Date.now() };
            if (!quiet && !zap) {
                if (!from) sysChat(isShared(src) ? (tvTent() ? 'You put something on the tent TV for everyone inside.' : 'You put something on the Central TV for everyone.') : 'Playing on the Central TV for you only.');
                else sysChat(screenState.local ? `${from} put something on the Central TV. Stop your own video to watch along.` : `${from} put something on the Central TV. Press F near it to unmute.`);
            }
            renderScreenPanel();
        }
        function revokeQueue() { for (const q of screenState.queue) { try { URL.revokeObjectURL(q.url); } catch (e) { /* none */ } } screenState.queue = []; screenState.qi = 0; }
        function clearLocal() { screenState.local = null; revokeQueue(); }
        // the TV's power button: first stops what only I am watching, then (if nothing private is on) stops the shared feed for everyone
        function stopTv({ from = null, quiet = false } = {}) {
            if (!from) {
                if (!screenState.local && screenState.shared && screenState.shared.kind === 'game') { emuStop(); return; }
                if (screenState.local) clearLocal();
                else if (screenState.shared && screenState.shared.kind === 'vshare') { const by = screenState.shared.by; screenState.shared = null; if (!quiet) sysChat(`You stopped watching ${by}'s video. It keeps playing for everyone else.`); applyScreen(); screenApplyAudio(); renderScreenPanel(); return; }
                else if (screenState.shared) { screenState.shared = null; net && net.send({ t: 'screenStop', tn: tvTent() ? String(TN.inst) : undefined }); }
                else return;
                if (!quiet) sysChat(screenState.shared ? 'Back to what the channel is watching.' : 'You turned the Central TV off.');
            } else {
                if (!screenState.shared) return;
                screenState.shared = null;
                if (!quiet) sysChat(`${from} turned the Central TV off.`);
            }
            applyScreen();
            screenApplyAudio();
            renderScreenPanel();
        }
        function screenReset() {                                  // new room: whatever was on belongs to the old one
            closeScreenPanel();                                    // its controls belong to the old room's TV too
            screenState.shared = null; clearLocal(); screenState.applied = null; vsDrop(); vsOff();
            applyScreen();
            renderScreenPanel();
        }

        // ---- your own files ----
        const isVideoFile = (f) => /^video\//.test(f.type) || /\.(mp4|webm|mkv|mov|m4v|ogv|ogg|avi)$/i.test(f.name);
        function openLocalFiles(list) {
            if (!hasScreen()) { sysChat('There is no TV in this room. Try the Central Mall or your Harbor Studio.'); return; }
            const files = Array.from(list || []).filter(isVideoFile).slice(0, 60);
            if (!files.length) { setScreenNote('Pick video files (mp4, webm, mkv, mov...).'); return; }
            setScreenNote('');
            clearLocal();
            screenState.queue = files.map((f) => ({ name: f.name, url: URL.createObjectURL(f) }));
            playQueueItem(0);
        }
        function playQueueItem(i) {
            const q = screenState.queue[i];
            if (!q) return;
            screenState.qi = i;
            screenState.local = { kind: 'file', name: q.name, url: q.url, at: Date.now(), seq: ++screenState.seq };
            screenState.muted = false;
            applyScreen(); screenApplyAudio(); renderScreenPanel();
            if (i === 0 || screenState.queue.length === 1) sysChat(screenState.queue.length > 1 ? `Playing ${screenState.queue.length} videos on the Central TV for you only.` : (VS.on ? 'Playing your video on the Central TV. It will stream to everyone in the room once it starts.' : 'Playing your video on the Central TV for you only.'));
        }
        function tvEnded() {                                      // next in the queue, otherwise the TV goes back to the channel
            if (screenState.local && screenState.local.kind === 'file' && screenState.qi + 1 < screenState.queue.length) { playQueueItem(screenState.qi + 1); return; }
            stopTv({ quiet: true });
        }
        const tvVideo = () => (screenFrame && screenFrame.tagName === 'VIDEO' ? screenFrame : null);
        function tvTogglePlay() { const v = tvVideo(); if (!v) return; if (v.paused) v.play().catch(() => {}); else v.pause(); }
        function tvSeek(frac) { const v = tvVideo(); if (v && Number.isFinite(v.duration)) v.currentTime = clamp(frac, 0, 1) * v.duration; }
        function tvStep(dir) { const n = screenState.qi + dir; if (screenState.local && screenState.local.kind === 'file' && n >= 0 && n < screenState.queue.length) playQueueItem(n); }
        const fmtTime = (s) => (Number.isFinite(s) ? Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0') : '--:--');   // streams and some recordings have no known length
        function tvTick() {
            const v = tvVideo(), now = Date.now();
            if (!v || !$('tv-seek') || now - SCREEN.tickAt < 200) return;
            SCREEN.tickAt = now;
            if (document.activeElement !== $('tv-seek')) $('tv-seek').value = Number.isFinite(v.duration) && v.duration > 0 ? Math.round((v.currentTime / v.duration) * 1000) : 0;
            $('tv-time').textContent = fmtTime(v.currentTime) + ' / ' + fmtTime(v.duration);
            $('tv-playpause').textContent = v.paused ? '\u25B6' : '\u275A\u275A';
        }

        // ---- full screen: the player element leaves the 3D scene and fills the window (and its own controls work) ----
        function tvFullscreen() {
            // inside the Android apps the page already fills the screen; real element full screen there hides the whole page
            // (the game and the room connection pause behind it), so use the flat full-window view instead
            if (/OasisTV\//.test(navigator.userAgent)) { const on = document.body.classList.toggle('tv-max'); if (on) closeScreenPanel(); window.dispatchEvent(new Event('resize')); return; }
            const el = cssScreen && cssScreen.element;
            if (!el || !cssScreen.visible || !screenFrame) { setScreenNote('Put something on the TV first.'); return; }
            if (document.fullscreenElement === el) { document.exitFullscreen(); return; }
            const req = el.requestFullscreen || el.webkitRequestFullscreen;
            if (!req) { setScreenNote("This browser can't show it full screen here. Use \u201cOpen in a new tab\u201d instead."); return; }
            try {
                const r = req.call(el);
                if (r && r.catch) r.catch((e) => setScreenNote('Full screen was blocked: ' + (e && e.message ? e.message : e) + '. If this page is embedded, open it in its own tab.'));
            } catch (e) { setScreenNote('Full screen was blocked: ' + e.message); }
        }
        // Theater: the picture is lifted out of the 3D scene (into the browser's top layer, so it doesn't reload) and shown flat.
        // Phones can't draw copy-protected video (YouTube's free movies with ads) inside a tilted 3D layer, so it shows blank there.
        let tvTheaterOn = false;
        function tvTheaterScale() { const el = cssScreen && cssScreen.element; if (el) el.style.setProperty('--tvs', String(Math.min(innerWidth * 0.97 / 1280, innerHeight * 0.88 / 720))); }
        function tvTheater(on) {
            const el = cssScreen && cssScreen.element; if (!el) return;
            if (on === undefined) on = !tvTheaterOn;
            if (on && (!cssScreen.visible || !screenFrame)) { setScreenNote('Put something on the TV first.'); return; }
            if (on === tvTheaterOn) return;
            try {
                if (on) { el.setAttribute('popover', 'manual'); el.classList.add('tv-theater'); tvTheaterScale(); if (el.showPopover) el.showPopover(); closeScreenPanel(); }
                else { if (el.hidePopover && el.matches(':popover-open')) el.hidePopover(); el.classList.remove('tv-theater'); el.removeAttribute('popover'); }
            } catch (e) { el.classList.remove('tv-theater'); el.removeAttribute('popover'); on = false; setScreenNote('Theater needs a newer browser. Use full screen instead.'); }
            tvTheaterOn = on; tvPillUpdate();
        }
        const tvCoarse = () => { try { return matchMedia('(pointer: coarse)').matches; } catch (e) { return false; } };
        function tvPillUpdate() {
            const s = activeSrc(), show = tvCoarse() && !tvTheaterOn && !!s && (s.kind === 'yt' || s.kind === 'web' || s.kind === 'page') && !!cssScreen && cssScreen.visible;
            $('tv-pill').classList.add('hidden'); $('tv-theater-x').classList.toggle('hidden', !tvTheaterOn);
        }
        function onTvFullscreenChange() {
            const fs = !!cssScreen && (document.fullscreenElement || document.webkitFullscreenElement) === cssScreen.element;
            if (tvVideo()) tvVideo().controls = fs;                // native controls only when you can actually reach them
            if (fs) closeScreenPanel();
        }

        // ---- recently used links (kept on this device) ----
        function tvRecent() { try { const a = JSON.parse(localStorage.getItem('psHomeTvRecent') || '[]'); return Array.isArray(a) ? a.filter((r) => r && typeof r.raw === 'string' && typeof r.label === 'string').slice(0, 6) : []; } catch (e) { return []; } }
        function tvRecentAdd(raw, src) {
            if (!raw || raw.length > 600) return;
            const label = srcLabel(src).replace(/^YouTube \u00b7 youtube\.com\/watch\?v=/, 'YouTube \u00b7 ');
            if (src.kind === 'yt') ytFetch(src.id, null, (t) => { try { const a = tvRecent().map((r) => (r.raw === raw ? { raw: r.raw, label: 'YouTube \u00b7 ' + t } : r)); localStorage.setItem('psHomeTvRecent', JSON.stringify(a)); renderScreenPanel(); } catch (e) { /* ok */ } });
            try { localStorage.setItem('psHomeTvRecent', JSON.stringify([{ raw, label }, ...tvRecent().filter((r) => r.raw !== raw)].slice(0, 6))); } catch (e) { /* storage unavailable */ }
        }

        // ---- idle face: an animated station-ident, drawn at ~15 fps while nothing is playing ----
        function drawIdleScreen(t) {
            const g = SCREEN.idleCtx, W = 1024, H = 576, hue = 215 + Math.sin(t * 0.15) * 28;
            const gr = g.createLinearGradient(0, 0, W, H);
            gr.addColorStop(0, `hsl(${hue},75%,13%)`); gr.addColorStop(1, `hsl(${hue + 70},80%,24%)`);
            g.fillStyle = gr; g.fillRect(0, 0, W, H);
            for (let k = 0; k < 4; k++) {
                g.beginPath();
                for (let x = 0; x <= W; x += 8) { const y = H * (0.6 + 0.05 * k) + Math.sin(x * 0.011 + t * (0.7 + k * 0.28) + k * 1.7) * (22 + k * 9); if (x === 0) g.moveTo(x, y); else g.lineTo(x, y); }
                g.lineTo(W, H); g.lineTo(0, H); g.closePath();
                g.fillStyle = `hsla(${hue + 22 * k},90%,62%,${0.1 + 0.05 * k})`; g.fill();
            }
            for (let i = 0; i < 14; i++) { const a = t * (0.18 + (i % 5) * 0.05) + i * 2.1; g.fillStyle = `hsla(${hue + i * 14},90%,75%,0.18)`; g.beginPath(); g.arc(W * (0.5 + 0.46 * Math.sin(a * 0.9 + i)), H * (0.5 + 0.4 * Math.cos(a + i * 1.3)), 6 + (i % 4) * 5, 0, Math.PI * 2); g.fill(); }
            g.textAlign = 'center'; g.shadowColor = 'rgba(80,200,255,0.9)'; g.shadowBlur = 24;
            g.fillStyle = '#fff'; g.font = '800 76px Orbitron, Inter, sans-serif'; g.fillText('OASIS TV', W / 2, H * 0.4);
            g.shadowBlur = 0;
            g.fillStyle = 'rgba(255,255,255,0.88)'; g.font = '600 31px Inter, sans-serif'; g.fillText('Paste a link or open a file', W / 2, H * 0.55);
            g.fillStyle = 'rgba(190,230,255,0.8)'; g.font = '500 24px Inter, sans-serif'; g.fillText('Walk up and press F   \u2022   or click the TV', W / 2, H * 0.64);
            g.strokeStyle = 'rgba(255,255,255,0.85)'; g.lineWidth = 5; g.beginPath(); g.arc(W / 2, H * 0.82, 30, 0, Math.PI * 2); g.stroke();
            g.fillStyle = 'rgba(255,255,255,0.9)'; g.beginPath(); g.moveTo(W / 2 - 9, H * 0.82 - 15); g.lineTo(W / 2 + 18, H * 0.82); g.lineTo(W / 2 - 9, H * 0.82 + 15); g.closePath(); g.fill();
        }

        // ---- the TV remote (control panel) ----
        const screenPanelOpen = () => !$('screen-panel').classList.contains('hidden');
        function renderScreenPanel() {
            if (!$('screen-panel')) return;
            const src = activeSrc(), priv = !!screenState.local;
            $('screen-now').textContent = src ? srcLabel(src) + (priv ? '' : (screenState.shared.by ? `  (put on by ${screenState.shared.by})` : '  (you)')) : 'The TV is off. Paste a link or open a file.';
            const badge = $('tv-badge'), streaming = priv && VS.stream && src.kind === 'file';
            if (streaming) $('screen-now').textContent += `  \u00b7 streaming to ${VS.sent.size} ${VS.sent.size === 1 ? 'person' : 'people'}`;
            badge.textContent = !src ? 'OFF' : streaming ? 'EVERYONE' : priv ? 'ONLY YOU' : 'EVERYONE';
            badge.className = 'text-[10px] font-bold tracking-wider px-2 py-0.5 rounded-full ' + (!src ? 'bg-white/10 text-gray-400' : priv && !streaming ? 'bg-amber-500/20 text-amber-300' : 'bg-emerald-500/20 text-emerald-300');
            $('screen-stop').textContent = (priv || !src || (src.kind === 'vshare')) ? 'Stop' : 'Stop for everyone';
            { const sh = $('tv-share'); if (sh) { sh.textContent = VS.on ? 'Sharing my videos: On' : 'Sharing my videos: Off'; sh.className = 'px-3 py-1.5 rounded-lg text-xs font-semibold transition ' + (VS.on ? 'bg-emerald-600/70 hover:bg-emerald-600' : 'bg-white/10 hover:bg-white/20'); } }
            $('screen-mute').textContent = screenState.muted ? 'Unmute' : 'Mute';
            $('screen-fade').className = 'px-3 py-1.5 rounded-lg text-xs font-semibold transition ' + (screenState.fade ? 'bg-psGlow text-white' : 'bg-white/10 text-gray-300 hover:bg-white/20');
            $('screen-vol').value = screenState.volume;
            $('tv-full').disabled = !src; $('tv-full').classList.toggle('opacity-40', !src);
            $('tv-transport').classList.toggle('hidden', !tvVideo() || !!(src && (src.kind === 'game' || src.kind === 'vshare')));
            const multi = screenState.queue.length > 1 && src && src.kind === 'file';
            $('tv-prev').classList.toggle('hidden', !multi); $('tv-next').classList.toggle('hidden', !multi);
            const open = $('screen-open');
            const href = !src ? 'https://www.youtube.com/' : src.kind === 'yt' ? `https://www.youtube.com/watch?v=${src.id}&t=${Math.floor(screenOffsetNow(src))}s` : src.kind === 'vdo' ? vdoUrl(src).replace(/&?cleanoutput=&autostart=$/, '') : src.kind === 'file' || src.kind === 'game' ? null : src.url;
            open.classList.toggle('hidden', !href); if (href) open.href = href;
            const rec = tvRecent(), box = $('tv-recent');
            box.classList.toggle('hidden', !rec.length);
            box.replaceChildren(...rec.map((r) => { const b = document.createElement('button'); b.type = 'button'; let lab = r.label; try { const ps = parseSource(r.raw); if (ps && ps.kind === 'yt') { const t = ytTitle(ps.id); if (t) lab = 'YouTube \u00b7 ' + t; else ytFetch(ps.id, null, () => { try { renderScreenPanel(); } catch (e) { /* ok */ } }); } } catch (e) { /* ok */ } b.textContent = lab; b.title = r.raw; b.className = 'px-2 py-1 rounded-md bg-white/10 hover:bg-white/20 text-[11px] text-gray-200 truncate max-w-[11rem]'; b.addEventListener('click', () => { $('screen-url').value = r.raw; playScreenFromInput(); }); return b; }));
            let note = '';
            try { if (location.protocol === 'file:') note = 'This page is open as a local file. YouTube refuses to play embedded videos for pages opened this way (error 153), so serve the page over http(s), for example from GitHub Pages or with "python -m http.server" next to the file. Your own video files still work.'; } catch (e) { /* no location */ }
            if (!$('screen-note').dataset.err) $('screen-note').textContent = note;
            try { renderTvMarks(); } catch (e) { /* bookmarks not ready yet */ }
            tvTick();
        }
        // ---- bookmarks for the TV browser (saved on this device) ----
        const TV_MARK_DEFAULTS = [{ label: '\ud83d\udcfc Spelunkr', raw: 'site:spelunkr', fixed: 1, site: 'spelunkr' }].concat([['est', 'Toonami East'], ['pst', 'Toonami West'], ['movies', 'Toonami Movies'], ['snick-est', 'Snick East'], ['mtv97', 'MTV97']].map(([ch, label]) => ({ label: '\ud83d\udcfa ' + label, raw: 'tam:' + ch, fixed: 1, tam: ch })));
        const tvMarks = () => { try { const a = JSON.parse(localStorage.getItem('psHomeTvMarks') || '[]'); return Array.isArray(a) ? a.filter((m) => m && typeof m.raw === 'string' && typeof m.label === 'string').slice(0, 12) : []; } catch (e) { return []; } };
        const tvMarksSave = (a) => { try { localStorage.setItem('psHomeTvMarks', JSON.stringify(a.slice(0, 12))); } catch (e) { /* storage unavailable */ } };
        const tvCurrentUrl = () => { const src = activeSrc(); if (src && src.kind === 'web') return src.url; if (src && src.kind === 'yt') return 'https://www.youtube.com/watch?v=' + src.id; if (src && src.kind === 'video') return src.url; return ''; };
        // sites that refuse to appear on the TV: open the site in its own tab and stream that tab to the room, so everyone sees exactly what you see
        function watchTogether(url) {
            try { window.open(url, '_blank', 'noopener'); } catch (e) { /* popup blocked: the picker below still lets you choose any tab */ }
            setScreenNote('Pick the tab that just opened (Toonami Aftermath) in the sharing window, and tick "Share tab audio". Everyone in the room will then see your tab.');
            vsShareTab();
        }
        function renderTvMarks() {
            const box = $('tv-marks'); if (!box) return;
            const mk = (m, del) => { try { if (del && ytIsIdLabel(m.label) || del && /video$/.test(m.label) && /youtu/.test(m.raw)) { const ps = parseSource(m.raw); if (ps && ps.kind === 'yt') { const t = ytTitle(ps.id); if (t) m = { ...m, label: t.slice(0, 40) }; else ytFetch(ps.id, null, () => { try { renderTvMarks(); } catch (e) { /* ok */ } }); } } } catch (e) { /* ok */ } const w = document.createElement('span'); w.className = 'inline-flex items-center rounded-md bg-white/10 hover:bg-white/15 overflow-hidden'; const b = document.createElement('button'); b.type = 'button'; b.textContent = m.label; b.title = m.raw; b.className = 'px-2 py-1 text-[11px] text-gray-100 truncate max-w-[10rem]'; b.addEventListener('click', () => { if (m.site) { siteTune(m.site, 1); return; } if (m.tam) { tamTune(m.tam); return; } if (m.share) { watchTogether(m.raw); return; } $('screen-url').value = m.raw; playScreenFromInput(); }); w.appendChild(b); if (del) { const x = document.createElement('button'); x.type = 'button'; x.textContent = '\u00d7'; x.title = 'Remove bookmark'; x.className = 'px-1.5 py-1 text-[12px] text-gray-400 hover:text-rose-300'; x.addEventListener('click', () => { tvMarksSave(tvMarks().filter((q) => q.raw !== m.raw)); renderTvMarks(); }); w.appendChild(x); } return w; };
            box.replaceChildren(...TV_MARK_DEFAULTS.map((m) => mk(m, false)), ...tvMarks().map((m) => mk(m, true)));
        }
        function tvMarkAdd() {
            let raw = tvCurrentUrl() || $('screen-url').value.trim(); if (!raw) { setScreenNote('Put a page on the TV (or type its link in the box) first, then press Save.'); return; }
            const src = parseSource(raw); if (!src || !(src.kind === 'web' || src.kind === 'yt')) { setScreenNote('Only web pages and YouTube links can be bookmarked.'); return; }
            let label = ''; try { const u = new URL(src.kind === 'web' ? src.url : 'https://www.youtube.com'); label = u.hostname.replace(/^www\./, '') + (src.kind === 'yt' ? ' video' : ''); } catch (e) { label = 'Bookmark'; }
            if (src.kind === 'yt') { const t = ytTitle(src.id); if (t) label = t; else ytFetch(src.id, null, (tt) => { try { tvMarksSave(tvMarks().map((q) => (q.raw === raw.slice(0, 600) ? { label: tt.slice(0, 40), raw: q.raw } : q))); renderTvMarks(); } catch (e) { /* ok */ } }); }
            const a = tvMarks().filter((q) => q.raw !== raw); a.unshift({ label: label.slice(0, 40), raw: raw.slice(0, 600) }); tvMarksSave(a); renderTvMarks(); setScreenNote('Saved to bookmarks.');
        }
        function tvPopout() { const u = tvCurrentUrl() || (parseSource($('screen-url').value) || {}).url; if (!u || !/^https:\/\//.test(u)) { setScreenNote('Put a web page on the TV first, then press Pop-out window.'); return; } const w = window.open(u, 'oasis-tv', 'popup=yes,width=980,height=600'); if (!w) setScreenNote('Your browser blocked the pop-up. Allow pop-ups for this page, or use "Open in a new tab".'); }
        function tvReload() { const src = screenState.local || screenState.shared; if (!src) return; if (screenState.local && (src.kind === 'web' || src.kind === 'video')) { showSource(src, { quiet: true }); setScreenNote(''); } else setScreenNote('Reload is for pages and videos only you are watching.'); }
        function setScreenNote(text) { const n = $('screen-note'); n.dataset.err = text ? '1' : ''; n.textContent = text || ''; if (!text) renderScreenPanel(); }
        function playScreenFromInput() {
            const raw = $('screen-url').value, src = parseSource(raw);
            if (!src) { setScreenNote("That doesn't look like something I can play. Paste a YouTube or vdo.ninja link, a direct video link (.mp4 / .webm), or any https web page."); return false; }
            setScreenNote('');
            $('screen-url').value = '';
            tvRecentAdd(raw.trim(), src);
            showSource(src);
            if (src.kind === 'web' && isShared(src)) setScreenNote('Everyone in the room sees this on their own TV. If it stays blank, the site refuses to be shown inside another page: press \u201cPop-out window\u201d to watch it in its own window.');
            else if (!isShared(src)) setScreenNote(src.kind === 'web' ? 'Only you can see this. Many sites refuse to be shown inside another page (streaming sites like Toonami Aftermath often do). If it stays blank, press \u201cPop-out window\u201d to open it in its own browser window next to the game.' : '');
            return true;
        }
        function openScreenPanel() {
            if (!hasScreen()) { sysChat('There is no TV in this room. Try the Central Mall or your Harbor Studio.'); return; }
            closeStart();
            $('screen-panel').classList.remove('hidden');
            Object.keys(keys).forEach((k) => (keys[k] = false));
            setScreenNote('');
            renderScreenPanel();
            SCREEN.hintShown = false; $('screen-hint').classList.add('hidden');
        }
        function closeScreenPanel() { $('screen-panel').classList.add('hidden'); }
        function toggleScreenPanel() {
            if (screenPanelOpen()) { closeScreenPanel(); return; }
            if (!hasScreen()) { sysChat('There is no TV in this room. Try the Central Mall or your Harbor Studio.'); return; }
            if (Math.hypot(localActor.group.position.x - SCREEN.x, localActor.group.position.z - SCREEN.z) > SCREEN.reach) { sysChat('Walk closer to the TV and press F.'); return; }
            openScreenPanel();
        }

        /* ------------------------------------------------------------------ *
         *  Retro games on the TV. One person loads a game they own (EmulatorJS, a browser emulator, runs in a hidden frame on their machine);
         *  its picture and sound are streamed to everyone in the room over the same peer-to-peer connections, and each person who "plugs in"
         *  as player 1-4 sends their own keyboard / controller presses back to the host, who feeds them into that player's port.
         * ------------------------------------------------------------------ */
        const EMU_SYS = { nes: 'Nintendo (NES)', snes: 'Super Nintendo', segaMD: 'Sega Genesis / Mega Drive', segaMS: 'Sega Master System', gb: 'Game Boy / Color', gba: 'Game Boy Advance', n64: 'Nintendo 64', psx: 'PlayStation', ps2: 'PlayStation 2', arcade: 'Arcade / Neo Geo' };
        const EMU_EXT = { nes: 'nes', fds: 'nes', unf: 'nes', sfc: 'snes', smc: 'snes', fig: 'snes', md: 'segaMD', gen: 'segaMD', smd: 'segaMD', sms: 'segaMS', gb: 'gb', gbc: 'gb', gba: 'gba', z64: 'n64', n64: 'n64', v64: 'n64', cue: 'psx', pbp: 'psx', chd: 'psx', iso: 'psx', zip: 'arcade', cso: 'ps2', isz: 'ps2' };
        // keyboard -> RetroPad button numbers (0 B, 1 Y, 2 Select, 3 Start, 4-7 up/down/left/right, 8 A, 9 X, 10 L, 11 R, 12 L2, 13 R2, 14 L3, 15 R3)
        const EMU_KEYS = { ArrowUp: 4, KeyW: 4, ArrowDown: 5, KeyS: 5, ArrowLeft: 6, KeyA: 6, ArrowRight: 7, KeyD: 7, KeyZ: 0, KeyJ: 0, KeyX: 8, KeyK: 8, KeyC: 1, KeyU: 1, KeyV: 9, KeyI: 9, KeyQ: 10, KeyE: 11, Digit1: 12, Digit3: 13, Enter: 3, Space: 3, ShiftLeft: 2, ShiftRight: 2, Backspace: 2 };
        const EMU_PAD = [[0, 0], [1, 8], [2, 1], [3, 9], [4, 10], [5, 11], [6, 12], [7, 13], [8, 2], [9, 3], [10, 14], [11, 15], [12, 4], [13, 5], [14, 6], [15, 7]];   // standard gamepad button -> RetroPad button
        const EMU_CDN = 'https://cdn.emulatorjs.org/stable/data/';
        const EMU = { on: false, isHost: false, host: null, hostName: '', sys: '', name: '', slots: ['', '', '', ''], mine: -1, playing: false, wantPlay: false, frame: null, stream: null, streams: new Map(), urls: [], applied: [], last: '', lastAt: 0, kb: new Set(), padMask: 0, padAx: [0, 0, 0, 0], padHold: 0, bios: null, status: '', token: 0, timer: null, started: false };
        const emuSleep = (ms) => new Promise((r) => setTimeout(r, ms));
        const emuNameOf = (id) => (id === me.id ? me.name : ((peers.get(id) || {}).name || 'Player'));
        const emuSetStatus = (t) => { EMU.status = t || ''; renderEmu(); };

        // ---- PlayStation 2: the Play! emulator's WebAssembly build (Play.js + Play.wasm), not EmulatorJS.
        // It needs (1) a page served cross-origin isolated (COOP + COEP headers) and (2) the two engine files in ./ps2/ next to this page
        // (or set window.__PS2_ENGINE to another same-origin folder before this script runs). One player: the web build only has a keyboard pad.
        const PS2_BASE = () => { let b = new URL(window.__PS2_ENGINE || './ps2/', location.href).href; if (!b.endsWith('/')) b += '/'; return b; };
        const ps2Name = (n) => { n = String(n || 'game').replace(/[^\w.\- ()\[\]]+/g, '_').slice(0, 80); return /\.(iso|cso|chd|isz|bin)$/i.test(n) ? n : n + '.iso'; };
        function ps2Unavailable() {
            if (!window.crossOriginIsolated || typeof SharedArrayBuffer === 'undefined') return 'PlayStation 2 needs this page to be served with the headers Cross-Origin-Opener-Policy: same-origin and Cross-Origin-Embedder-Policy: credentialless (or require-corp); the emulator uses browser threads that are blocked otherwise. See serve-ps2.js.';
            return '';
        }
        // a PS1 disc is at most about 700 MB, so a bigger .iso / .chd is almost certainly a PS2 DVD
        function emuGuessSys(file) {
            const ext = (file.name.split('.').pop() || '').toLowerCase(), s = EMU_EXT[ext] || '';
            return s === 'psx' && file.size > 8e8 && (ext === 'iso' || ext === 'chd') ? 'ps2' : s;
        }
        // RetroPad button number -> the key Play! listens for  [code, key, keyCode]
        const PS2_KEYS = {
            0: ['KeyZ', 'z', 90], 1: ['KeyA', 'a', 65], 2: ['Backspace', 'Backspace', 8], 3: ['Enter', 'Enter', 13],       // B = Cross, Y = Square, Select, Start
            4: ['ArrowUp', 'ArrowUp', 38], 5: ['ArrowDown', 'ArrowDown', 40], 6: ['ArrowLeft', 'ArrowLeft', 37], 7: ['ArrowRight', 'ArrowRight', 39],
            8: ['KeyX', 'x', 88], 9: ['KeyS', 's', 83],                                                                     // A = Circle, X = Triangle
            10: ['Digit1', '1', 49], 11: ['Digit8', '8', 56], 12: ['Digit2', '2', 50], 13: ['Digit9', '9', 57], 14: ['Digit3', '3', 51], 15: ['Digit0', '0', 48]   // L1 R1 L2 R2 L3 R3
        };
        const PS2_STICKS = [   // axis -> [key for negative, key for positive]: left X, left Y, right X, right Y
            [['KeyF', 'f', 70], ['KeyH', 'h', 72]], [['KeyT', 't', 84], ['KeyG', 'g', 71]],
            [['KeyJ', 'j', 74], ['KeyL', 'l', 76]], [['KeyI', 'i', 73], ['KeyK', 'k', 75]]
        ];
        function ps2Fire(win, type, k) {
            try {
                const t = win.document.getElementById('outputCanvas') || win.document;
                t.dispatchEvent(new win.KeyboardEvent(type, { key: k[1], code: k[0], keyCode: k[2], which: k[2], bubbles: true, cancelable: true, view: win }));
            } catch (e) { /* engine not ready yet */ }
        }
        function ps2Press(win, bit, down) { const k = PS2_KEYS[bit]; if (k && win) ps2Fire(win, down ? 'keydown' : 'keyup', k); }
        // host: turn this player's RetroPad state into key presses for the PS2 engine (player 1 only)
        function ps2Apply(slot, mask, ax) {
            if (slot !== 0) return;
            const w = EMU.frame && EMU.frame.contentWindow; if (!w) return;
            const want = new Map();
            for (let i = 0; i < 16; i++) if ((mask >> i) & 1) want.set(PS2_KEYS[i][0], PS2_KEYS[i]);
            for (let a = 0; a < 4; a++) { const v = ax[a] || 0; if (v < -0.5) want.set(PS2_STICKS[a][0][0], PS2_STICKS[a][0]); else if (v > 0.5) want.set(PS2_STICKS[a][1][0], PS2_STICKS[a][1]); }
            const have = EMU.ps2Keys || (EMU.ps2Keys = new Map());
            for (const [c, k] of have) if (!want.has(c)) { ps2Fire(w, 'keyup', k); have.delete(c); }
            for (const [c, k] of want) if (!have.has(c)) { ps2Fire(w, 'keydown', k); have.set(c, k); }
        }
        // runs INSIDE the hidden frame: tap the audio (so it can be streamed), load Play.js, feed it the disc image and boot it
        function ps2Inner(cfg) {
            var Orig = AudioNode.prototype.connect; window.__taps = [];
            function setup(c) {
                if (c.__oasis) return; c.__oasis = true;
                var d = c.createMediaStreamDestination(), g = c.createGain(); g.gain.value = 0; Orig.call(g, c.destination);
                c.__tap = d; c.__sil = g; window.__taps.push(d.stream);
                try { c.resume(); } catch (e) { /* needs a gesture */ }
            }
            AudioNode.prototype.connect = function (dest) {
                try { var c = this.context; if (dest && c && dest === c.destination && c.createMediaStreamDestination) { setup(c); Orig.call(this, c.__tap); Orig.call(this, c.__sil); return dest; } } catch (e) { /* fall through */ }
                return Orig.apply(this, arguments);
            };
            function fail(m) { try { console.error('PS2:', m); var o = {}; o[cfg.msg] = 'error'; o.text = String((m && m.message) || m); parent.postMessage(o, '*'); } catch (e) { /* parent gone */ } }
            (async function () {
                try {
                    if (!self.crossOriginIsolated) throw new Error('the page is not cross-origin isolated');
                    var canvas = document.getElementById('outputCanvas');
                    canvas.addEventListener('pointerdown', function () { canvas.focus(); });
                    var mod;
                    try { mod = await import(cfg.base + 'Play.js'); } catch (e) { throw new Error('could not load ' + cfg.base + 'Play.js (' + ((e && e.message) || e) + ')'); }
                    var Play = mod.default || mod.Play;
                    if (typeof Play !== 'function') throw new Error('Play.js does not export the emulator');
                    var M = await Play({
                        canvas: canvas,
                        locateFile: function (p) { return new URL(p, cfg.base).href; },
                        mainScriptUrlOrBlob: new URL('Play.js', cfg.base).href,
                        printErr: function (t) { console.warn(t); }
                    });
                    window.__ps2 = M;
                    var blob = await (await fetch(cfg.url)).blob(), done = true;
                    try { M.FS.mkdir('/work'); } catch (e) { /* exists */ }
                    M.discImageDevice = {
                        getFileSize: function () { return blob.size; },
                        read: function (dst, off, size) {
                            done = false;
                            blob.slice(off, off + size).arrayBuffer().then(function (b) { M.HEAPU8.set(new Uint8Array(b), dst); done = true; }, function (e) { done = true; fail(e); });
                        },
                        isDone: function () { return done; }
                    };
                    M.ccall('initVm', '', [], []);
                    M.bootDiscImage(cfg.name);
                    canvas.focus();
                    setTimeout(function () { var o = {}; o[cfg.msg] = 'start'; parent.postMessage(o, '*'); }, 1500);
                } catch (e) { fail(e); }
            })();
        }
        function ps2Doc(cfg) {
            const j = JSON.stringify(cfg).replace(/</g, '\\u003c');
            return '<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;height:100%;background:#000;overflow:hidden}canvas{width:100%;height:100%;display:block;object-fit:contain;outline:0;background:#000}</style></head><body><canvas id="outputCanvas" width="640" height="480" tabindex="0"></canvas><script>(' + ps2Inner.toString() + ')(' + j + ');<\/script></body></html>';
        }

        // runs INSIDE the hidden frame, before the emulator loads: settings for the emulator, and a tap on its audio so it can be streamed
        function emuInner(cfg) {
            var Orig = AudioNode.prototype.connect; window.__taps = [];
            function setup(c) {
                if (c.__oasis) return; c.__oasis = true;
                var d = c.createMediaStreamDestination(), g = c.createGain(); g.gain.value = 0; Orig.call(g, c.destination);
                c.__tap = d; c.__sil = g; window.__taps.push(d.stream);
            }
            AudioNode.prototype.connect = function (dest) {
                try { var c = this.context; if (dest && c && dest === c.destination && c.createMediaStreamDestination) { setup(c); Orig.call(this, c.__tap); Orig.call(this, c.__sil); return dest; } } catch (e) { /* fall through */ }
                return Orig.apply(this, arguments);
            };
            window.EJS_player = '#g'; window.EJS_core = cfg.core; window.EJS_gameUrl = cfg.url; window.EJS_gameName = cfg.name; window.EJS_pathtodata = cfg.data;
            window.EJS_startOnLoaded = true; window.EJS_threads = false; window.EJS_volume = 1;
            window.EJS_defaultControls = { 0: {}, 1: {}, 2: {}, 3: {} };            // the emulator's own key / pad handling is off: Oasis feeds it every player's presses
            if (cfg.bios) window.EJS_biosUrl = cfg.bios;
            window.EJS_onGameStart = function () { parent.postMessage({ oasisEmu: 'start' }, '*'); };
        }
        function emuDoc(cfg) {
            const j = JSON.stringify(cfg).replace(/</g, '\\u003c');
            return '<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;height:100%;background:#000;overflow:hidden}#g{width:100%;height:100%}</style></head><body><div id="g"></div><script>(' + emuInner.toString() + ')(' + j + ');<\/script><script src="' + cfg.loader.replace(/"/g, '') + '"><\/script></body></html>';
        }
        const emuGM = () => { const w = EMU.frame && EMU.frame.contentWindow; return w && w.EJS_emulator && w.EJS_emulator.gameManager && w.EJS_emulator.gameManager.simulateInput ? w.EJS_emulator.gameManager : null; };
        window.addEventListener('message', (e) => { if (EMU.frame && e.source === EMU.frame.contentWindow && e.data) { if (e.data.oasisEmu === 'start') EMU.started = true; else if (e.data.oasisEmu === 'error') EMU.err = String(e.data.text || 'the emulator failed to start').slice(0, 200); } });

        // ---- host: load the game, capture its picture and sound
        async function emuStart(file) {
            if (!file) return;
            if (!room || !hasScreen()) { emuSetStatus('Go to a room with a TV first (the Central Mall or your Harbor Studio).'); return; }
            if (EMU.on) { emuSetStatus(EMU.isHost ? 'Stop the current game first.' : `${EMU.hostName} already has a game on. Ask them to stop it first.`); return; }
            const sys = $('emu-sys').value || emuGuessSys(file);
            if (!sys) { emuSetStatus('I cannot tell which console that file is for. Pick the console from the list, then load it again.'); return; }
            if (sys === 'ps2') { const why = ps2Unavailable(); if (why) { emuSetStatus(why); return; } }
            if (file.size > (sys === 'ps2' ? 9e9 : 1.2e9)) { emuSetStatus(sys === 'ps2' ? 'That file is over 9 GB, which is too large.' : 'That file is over 1.2 GB, which is too large.'); return; }
            const token = ++EMU.token;
            const url = URL.createObjectURL(file), urls = [url]; let bios = '';
            if (EMU.bios && sys !== 'ps2') { bios = URL.createObjectURL(EMU.bios); urls.push(bios); }
            Object.assign(EMU, { on: true, isHost: true, host: me.id, hostName: me.name, sys, name: file.name.replace(/\.[^.]+$/, '').slice(0, 60), slots: [me.id, '', '', ''], mine: 0, wantPlay: false, urls, stream: null, started: false, applied: [], last: '', err: '', ps2Keys: null });
            const f = document.createElement('iframe');
            f.id = 'emu-frame'; f.setAttribute('allow', 'autoplay; gamepad; fullscreen');
            f.style.cssText = 'position:fixed;left:-700px;top:0;width:640px;height:480px;border:0;pointer-events:none;';
            f.srcdoc = sys === 'ps2' ? ps2Doc({ url, name: ps2Name(file.name), base: PS2_BASE(), msg: 'oasisEmu' }) : emuDoc({ core: sys, url, bios, name: EMU.name, data: window.__EMU_DATA || EMU_CDN, loader: window.__EMU_LOADER || EMU_CDN + 'loader.js' });
            document.body.appendChild(f); EMU.frame = f;
            emuShowOnTv(me.name); emuBroadcast(); renderEmu();
            emuSetStatus(sys === 'ps2' ? 'Starting PlayStation 2 (loading the emulator engine, this can take a moment)...' : `Loading ${EMU_SYS[sys]}... the first time, the emulator core downloads from cdn.emulatorjs.org (a few MB).`);
            const t0 = Date.now();
            while (EMU.token === token && !EMU.started && !EMU.err && Date.now() - t0 < 240000) await emuSleep(400);
            if (EMU.token !== token) return;
            if (EMU.err) { emuSetStatus(`PlayStation 2 did not start: ${EMU.err}. Stop the game and check the setup.`); return; }
            const cv = EMU.started && f.contentDocument && f.contentDocument.querySelector('canvas');
            if (!cv || !cv.captureStream) { emuSetStatus('The game did not start (the core may not support that file, or a BIOS is missing). Stop and try another file.'); return; }
            const tracks = [...cv.captureStream(60).getVideoTracks()];
            for (let i = 0; i < 12 && !(f.contentWindow.__taps || []).length; i++) await emuSleep(300);
            if (EMU.token !== token) return;
            for (const s of f.contentWindow.__taps || []) tracks.push(...s.getAudioTracks());
            EMU.stream = new MediaStream(tracks);
            if (net) for (const id of net.route.keys()) emuAddStreamTo(id);
            emuAttach();
            clearInterval(EMU.timer); EMU.timer = setInterval(() => { if (EMU.on && EMU.isHost) emuBroadcast(); }, 5000);
            emuSetStatus('');
            sysChat(`${EMU_SYS[sys]}: "${EMU.name}" is on the TV. You are player 1. Friends can plug in from the TV panel (F). Press P to play, Esc to step away.`);
        }
        function emuAddStreamTo(pid) {
            const l = net && net.links.find((x) => x.peers.has(pid) && x.room.addStream);     // video needs a direct connection (the relay server only carries messages)
            if (l && EMU.stream) { try { l.room.addStream(EMU.stream, { target: pid }); } catch (e) { console.warn('could not send the game picture', e); } }
            for (const ms of [400, 1500, 4000]) setTimeout(() => emuTuneSender(pid), ms);
        }
        // ask the browser to keep the game picture at 60 fps and a high bitrate (it defaults to a low, adaptive one that drops frames)
        function emuTuneSender(pid) {
            try {
                const l = net && net.links.find((x) => x.peers.has(pid) && x.room.addStream); const pc = l && l.room.getPeers && l.room.getPeers()[pid];
                if (!pc || !pc.getSenders) return;
                for (const sd of pc.getSenders()) {
                    if (!sd.track || sd.track.kind !== 'video') continue;
                    try { sd.track.contentHint = 'motion'; } catch (e) { /* unsupported */ }
                    const prm = sd.getParameters();
                    if (!prm.encodings || !prm.encodings.length) prm.encodings = [{}];
                    prm.encodings[0].maxFramerate = 60; prm.encodings[0].maxBitrate = 3500000; prm.encodings[0].priority = 'high'; prm.encodings[0].networkPriority = 'high';
                    prm.degradationPreference = 'maintain-framerate';
                    sd.setParameters(prm).catch(() => {});
                }
            } catch (e) { /* best effort */ }
        }
        function emuOnPeer(pid) { if (EMU.on && EMU.isHost) { emuBroadcast(pid); emuAddStreamTo(pid); } }
        // lowest latency on the receiving side: play frames as soon as they arrive instead of buffering them for smoothness
        function emuTuneReceiver(pid) {
            try {
                const l = net && net.links.find((x) => x.peers.has(pid) && x.room.addStream); const pc = l && l.room.getPeers && l.room.getPeers()[pid];
                if (!pc || !pc.getReceivers) return;
                for (const r of pc.getReceivers()) { try { r.playoutDelayHint = 0; } catch (e) { /* older browser */ } try { r.jitterBufferTarget = 0; } catch (e) { /* older browser */ } }
            } catch (e) { /* best effort */ }
        }
        function emuOnStream(stream, pid) {
            for (const ms of [0, 500, 2000, 6000]) setTimeout(() => emuTuneReceiver(pid), ms);
            EMU.streams.set(pid, stream);
            if (EMU.on && !EMU.isHost && EMU.host === pid) { EMU.stream = stream; emuAttach(); }
        }
        function emuAttach() {                                       // point the TV's video at the stream
            const s = activeSrc();
            if (screenFrame && screenFrame.tagName === 'VIDEO' && s && s.kind === 'game' && EMU.stream && screenFrame.srcObject !== EMU.stream) { screenFrame.srcObject = EMU.stream; screenFrame.play().catch(() => { screenFrame.muted = true; screenState.muted = true; screenFrame.play().catch(() => {}); renderScreenPanel(); }); }
        }
        function emuShowOnTv(by) {
            if (screenState.local) clearLocal();
            screenState.shared = { kind: 'game', name: EMU.name, sys: EMU.sys, host: EMU.host, by, at: Date.now(), seq: ++screenState.seq };
            screenState.muted = false;
            applyScreen(); screenApplyAudio(); renderScreenPanel();
        }
        function emuHideFromTv() {
            if (screenState.shared && screenState.shared.kind === 'game') { screenState.shared = null; applyScreen(); screenApplyAudio(); renderScreenPanel(); }
        }
        function emuBroadcast(to) { if (net && EMU.on && EMU.isHost) net.send({ t: 'emu', on: true, sys: EMU.sys, name: EMU.name, slots: EMU.slots, ...(to ? { to } : {}) }); }
        function emuStop() {
            if (!EMU.on) return;
            if (!EMU.isHost) { sysChat(`Only ${EMU.hostName} can stop the game. You can unplug your controller from the TV panel.`); return; }
            net && net.send({ t: 'emu', on: false });
            emuTeardown();
            sysChat('You stopped the game.');
        }
        function emuTeardown() {
            clearInterval(EMU.timer); EMU.timer = null; EMU.token++;
            emuSetPlaying(false);
            if (EMU.isHost && EMU.stream && net) for (const [id, l] of net.route) { try { l.room.removeStream(EMU.stream, { target: id }); } catch (e) { /* gone */ } }
            if (EMU.isHost && EMU.stream) EMU.stream.getTracks().forEach((t) => { try { t.stop(); } catch (e) { /* ended */ } });
            if (EMU.frame) { EMU.frame.remove(); EMU.frame = null; }
            EMU.urls.forEach((u) => { try { URL.revokeObjectURL(u); } catch (e) { /* none */ } }); EMU.urls = [];
            Object.assign(EMU, { on: false, isHost: false, host: null, hostName: '', sys: '', name: '', slots: ['', '', '', ''], mine: -1, wantPlay: false, stream: null, applied: [], last: '', started: false, status: '', err: '', ps2Keys: null });
            emuHideFromTv(); renderEmu();
        }
        const emuReset = () => { if (!EMU.on) return; if (EMU.isHost && net) net.send({ t: 'emu', on: false }); emuTeardown(); };

        // ---- plugging in
        function emuAssign(id, slot) {
            if (!EMU.on || !EMU.isHost) return false;
            const want = Number.isInteger(slot) && slot >= 0 && slot < (EMU.sys === 'ps2' ? 1 : 4) ? slot : -1;
            if (want >= 0 && EMU.slots[want] && EMU.slots[want] !== id) return false;
            const s = want >= 0 ? want : (EMU.slots.includes(id) ? EMU.slots.indexOf(id) : EMU.slots.indexOf(''));
            if (s < 0 || (EMU.sys === 'ps2' && s > 0)) return false;
            emuFree(id, true);
            EMU.slots[s] = id;
            if (id === me.id) { EMU.mine = s; if (EMU.wantPlay) { EMU.wantPlay = false; emuSetPlaying(true); } }
            emuBroadcast(); renderEmu(); return true;
        }
        function emuFree(id, quiet) {
            const s = EMU.slots.indexOf(id);
            if (s < 0) return;
            EMU.slots[s] = ''; emuApply(s, 0, [0, 0, 0, 0]); EMU.applied[s] = null;
            if (id === me.id) { EMU.mine = -1; emuSetPlaying(false); }
            if (!quiet) { emuBroadcast(); renderEmu(); }
        }
        function emuJoin(slot) {
            if (!EMU.on) return;
            EMU.wantPlay = true;
            if (EMU.isHost) { if (!emuAssign(me.id, slot)) { EMU.wantPlay = false; emuSetStatus(EMU.sys === 'ps2' ? 'PlayStation 2 is one player here, and player 1 is taken.' : 'That player slot is taken.'); } }
            else net && net.send({ t: 'emujoin', slot, to: EMU.host });
        }
        function emuLeaveSlot() {
            if (EMU.mine < 0) return;
            EMU.wantPlay = false; emuSetPlaying(false);
            if (EMU.isHost) emuFree(me.id); else net && net.send({ t: 'emuleave', to: EMU.host });
        }
        function emuPeerGone(id) {
            if (!EMU.on) return;
            if (EMU.isHost) { if (EMU.slots.includes(id)) emuFree(id); }
            else if (EMU.host === id) { sysChat(`${EMU.hostName} left, so the game ended.`); emuTeardown(); }
        }
        function emuOnState(from, m) {
            const p = peers.get(from);
            if (!p || !room || !SCREEN_SITES[room.map]) return;
            if (m.on === false) { if (EMU.on && !EMU.isHost && EMU.host === from) { sysChat(`${p.name} stopped the game.`); emuTeardown(); } return; }
            if (EMU.on && (EMU.isHost || EMU.host !== from)) return;                 // somebody is already hosting
            const sys = typeof m.sys === 'string' && EMU_SYS[m.sys] ? m.sys : '';
            if (!sys) return;
            const slots = (Array.isArray(m.slots) ? m.slots : []).slice(0, 4).map((id) => (typeof id === 'string' && id.length < 40 && (id === me.id || peers.has(id)) ? id : ''));
            while (slots.length < 4) slots.push('');
            const fresh = !EMU.on, prev = EMU.mine;
            Object.assign(EMU, { on: true, isHost: false, host: from, hostName: p.name, sys, name: nmClean(m.name, 60) || 'Game', slots, mine: slots.indexOf(me.id) });
            if (fresh) { EMU.stream = EMU.streams.get(from) || null; emuShowOnTv(p.name); sysChat(`${p.name} put "${EMU.name}" (${EMU_SYS[sys]}) on the TV. Open the TV panel (F) to plug in as a player.`); emuAttach(); }
            if (EMU.mine >= 0 && prev < 0 && EMU.wantPlay) { EMU.wantPlay = false; emuSetPlaying(true); }
            if (EMU.mine < 0 && prev >= 0) emuSetPlaying(false);
            renderEmu();
        }
        function emuOnJoin(from, m) { if (EMU.on && EMU.isHost && peers.has(from)) emuAssign(from, m.slot); }
        function emuOnLeave(from) { if (EMU.on && EMU.isHost) emuFree(from); }
        function emuOnInput(from, m) {
            if (!EMU.on || !EMU.isHost) return;
            const s = EMU.slots.indexOf(from); if (s < 0) return;
            const a = Array.isArray(m.a) ? m.a : [];
            emuApply(s, Number.isInteger(m.m) ? m.m & 0xffff : 0, [0, 1, 2, 3].map((i) => (Number.isFinite(a[i]) ? clamp(Math.round(a[i]), -127, 127) / 127 : 0)));
        }
        // host: press / release this player's buttons in the emulator
        function emuApply(slot, mask, ax) {
            if (EMU.sys === 'ps2') { ps2Apply(slot, mask, ax); return; }
            const gm = emuGM(); if (!gm || slot < 0) return;
            const prev = EMU.applied[slot] || { m: 0, a: [0, 0, 0, 0] };
            try {
                for (let i = 0; i < 16; i++) { const n = (mask >> i) & 1, o = (prev.m >> i) & 1; if (n !== o) gm.simulateInput(slot, i, n); }
                if (EMU.sys === 'n64' || EMU.sys === 'psx') for (let k = 0; k < 4; k++) if (ax[k] !== prev.a[k]) { const v = Math.round(ax[k] * 32767); gm.simulateInput(slot, 17 + k * 2, v > 0 ? v : 0); gm.simulateInput(slot, 16 + k * 2, v < 0 ? -v : 0); }
            } catch (e) { console.warn('emulator input failed', e); }
            EMU.applied[slot] = { m: mask, a: ax.slice() };
        }

        // ---- my own keyboard / controller
        function emuPush(force) {
            let m = 0; EMU.kb.forEach((c) => { m |= 1 << EMU_KEYS[c]; }); m |= EMU.padMask;
            if (!EMU.playing) m = 0;
            const ax = EMU.playing ? EMU.padAx.map((v) => Math.round(v / 16) * 16) : [0, 0, 0, 0], key = m + '|' + ax.join(',');
            if (!force && key === EMU.last) return;
            const now = performance.now(), axOnly = EMU.last.split('|')[0] === String(m);
            if (!force && axOnly && now - EMU.lastAt < 33) return;
            EMU.last = key; EMU.lastAt = now;
            if (EMU.mine < 0 || !EMU.on) return;
            if (EMU.isHost) emuApply(EMU.mine, m, ax.map((v) => v / 127));
            else net && net.send({ t: 'emuin', to: EMU.host, m, a: ax });
        }
        function emuSetPlaying(on) {
            if (on && (!EMU.on || EMU.mine < 0)) return;
            if (EMU.playing === on) return;
            EMU.playing = on;
            if (on) { closeScreenPanel(); closeStart(); closeChatBar && closeChatBar(); Object.keys(keys).forEach((k) => (keys[k] = false)); }
            else { EMU.kb.clear(); EMU.padMask = 0; EMU.padAx = [0, 0, 0, 0]; EMU.padHold = 0; }
            emuPush(true); renderEmu();
        }
        function emuPadSample(gp, b, dt) {
            let m = 0; for (const [i, bit] of EMU_PAD) if (b[i]) m |= 1 << bit;
            const ax = [0, 1, 2, 3].map((i) => { const v = gp.axes[i] || 0; return Math.abs(v) < PAD.dead ? 0 : clamp(v, -1, 1); });
            if (EMU.sys !== 'n64' && EMU.sys !== 'ps2') { if (ax[0] < -0.5) m |= 1 << 6; if (ax[0] > 0.5) m |= 1 << 7; if (ax[1] < -0.5) m |= 1 << 4; if (ax[1] > 0.5) m |= 1 << 5; }   // the stick doubles as a D-pad, except on N64 where it is the analog stick
            EMU.padMask = m; EMU.padAx = ax.map((v) => Math.round(v * 127));
            if (b[8]) { EMU.padHold += dt; if (EMU.padHold > 1.2) { emuSetPlaying(false); return; } } else EMU.padHold = 0;   // hold Back / Select to step away from the game
            emuPush();
        }
        function emuKeyDown(e) {
            if (!EMU.playing || isTyping(e)) return;
            e.preventDefault(); e.stopImmediatePropagation();
            if (e.code === 'Escape') { if (document.fullscreenElement || document.webkitFullscreenElement || tvTheaterOn) return; if (document.body.classList.contains('tv-max')) { document.body.classList.remove('tv-max'); window.dispatchEvent(new Event('resize')); return; } emuSetPlaying(false); return; }      // Esc that leaves full screen should not also take you off the controls
            if (EMU_KEYS[e.code] !== undefined && !e.repeat) { EMU.kb.add(e.code); emuPush(); }
        }
        function emuKeyUp(e) {
            if (EMU.kb.has(e.code)) { EMU.kb.delete(e.code); emuPush(); }
            if (EMU.playing) { e.preventDefault(); e.stopImmediatePropagation(); }
        }

        // ---- the TV panel's "Retro games" box and the on-screen hint
        function renderEmu() {
            const box = $('emu-box'); if (!box) return;
            $('emu-status').textContent = EMU.status;
            $('emu-load').disabled = EMU.on; $('emu-load').classList.toggle('opacity-40', EMU.on);
            $('emu-stop').classList.toggle('hidden', !(EMU.on && EMU.isHost));
            $('emu-biosname').textContent = EMU.bios ? EMU.bios.name.slice(0, 24) : '';
            const row = $('emu-slots'); row.replaceChildren();
            for (let i = 0; i < 4; i++) {
                const id = EMU.slots[i], mine = id && id === me.id, b = document.createElement('button');
                b.type = 'button'; b.disabled = !EMU.on || (!!id && !mine);
                b.className = 'px-1.5 py-1.5 rounded-lg text-[11px] font-semibold transition truncate ' + (mine ? 'bg-psGlow text-white' : id ? 'bg-white/15 text-gray-200' : 'bg-white/10 hover:bg-white/20 text-gray-300') + (b.disabled && !id ? ' opacity-40' : '');
                b.textContent = `P${i + 1} · ` + (id ? emuNameOf(id) : (EMU.on ? 'plug in' : 'free'));
                if (EMU.on && EMU.sys === 'ps2' && i > 0) { b.textContent = `P${i + 1} \u00b7 n/a`; b.disabled = true; b.classList.add('opacity-40'); }
                b.title = mine ? 'Click to unplug' : id ? 'Taken' : 'Plug in as player ' + (i + 1);
                b.addEventListener('click', () => { if (mine) emuLeaveSlot(); else emuJoin(i); });
                row.append(b);
            }
            const play = $('emu-play'); play.classList.toggle('hidden', !(EMU.on && EMU.mine >= 0));
            play.textContent = EMU.playing ? 'Step away (Esc)' : `Play as P${EMU.mine + 1}`;
            const hud = $('emu-hud'); hud.classList.toggle('hidden', !EMU.playing);
            hud.textContent = `🎮 Player ${EMU.mine + 1} · ${EMU.name} · Esc (or hold Back on a controller) to step away`;
        }
        function setupEmu() {
            window.addEventListener('keydown', emuKeyDown, true); window.addEventListener('keyup', emuKeyUp, true);
            $('emu-sys').replaceChildren(...[['', 'Auto-detect console'], ...Object.entries(EMU_SYS)].map(([v, t]) => { const o = document.createElement('option'); o.value = v; o.textContent = t; o.style.color = '#000'; return o; }));
            $('emu-load').addEventListener('click', () => $('emu-file').click());
            $('emu-file').addEventListener('change', (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) emuStart(f); });
            $('emu-biosbtn').addEventListener('click', () => $('emu-bios').click());
            $('emu-bios').addEventListener('change', (e) => { EMU.bios = e.target.files[0] || null; e.target.value = ''; renderEmu(); });
            $('emu-stop').addEventListener('click', emuStop);
            $('emu-play').addEventListener('click', () => emuSetPlaying(!EMU.playing));
            renderEmu();
        }
        window.__emu = { state: () => ({ on: EMU.on, host: EMU.isHost, slots: EMU.slots.slice(), mine: EMU.mine, playing: EMU.playing, sys: EMU.sys, stream: !!EMU.stream, tracks: EMU.stream ? EMU.stream.getTracks().map((t) => t.kind) : [], status: EMU.status }), start: emuStart, join: emuJoin, play: (v) => emuSetPlaying(v !== false), stop: emuStop, calls: () => { const w = EMU.frame && EMU.frame.contentWindow; return w && w.__calls ? w.__calls.slice() : []; } };
