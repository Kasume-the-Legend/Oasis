/* ===== Games (Triple Triad + Connect 4), taken from the Oasis: helpers it expects ===== */
        const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
        function btDb(fn) { return new Promise((res) => { try { const rq = indexedDB.open('oasis-btl', 1); rq.onupgradeneeded = () => rq.result.createObjectStore('music'); rq.onerror = () => res(null); rq.onsuccess = () => { try { const db = rq.result, tx = db.transaction('music', 'readwrite'), st = tx.objectStore('music'); const r = fn(st); tx.oncomplete = () => { res(r && r.result !== undefined ? r.result : true); db.close(); }; tx.onerror = () => { res(null); db.close(); }; } catch (e) { res(null); } }; } catch (e) { res(null); } }); }
        let dnAC = null;
        function dnBeep(f, d = 0.09, type = 'sine', v = 0.05, f2) { try { if (!dnAC) { const C = window.AudioContext || window.webkitAudioContext; if (!C) return; dnAC = new C(); } if (dnAC.state === 'suspended') dnAC.resume(); const o = dnAC.createOscillator(), g = dnAC.createGain(), t = dnAC.currentTime; o.type = type; o.frequency.setValueAtTime(f, t); if (f2) o.frequency.exponentialRampToValueAtTime(f2, t + d); g.gain.setValueAtTime(v, t); g.gain.exponentialRampToValueAtTime(0.0001, t + d); o.connect(g); g.connect(dnAC.destination); o.start(t); o.stop(t + d + 0.02); } catch (e) { /* no audio */ } }
        const GIL = { n: 0, el: null, shown: 0, anim: null };
        try { GIL.n = Math.max(0, Math.floor(+localStorage.getItem('oasis.gil') || 0)); } catch (e) { /* storage */ }
        const gilFmt = (n) => Math.floor(n).toLocaleString('en-US');
        function gilShow(n) { const e = document.getElementById('hud-gil-n'); if (e) e.textContent = gilFmt(n); GIL.shown = n; }
        function gilAdd(n, animate) {
            n = Math.floor(+n || 0); if (!n) return GIL.n; const from = GIL.n; GIL.n = Math.max(0, GIL.n + n); try { localStorage.setItem('oasis.gil', String(GIL.n)); } catch (e) { /* storage */ }
            if (!animate) { gilShow(GIL.n); return GIL.n; }
            const t0 = performance.now(), dur = Math.min(2600, 900 + Math.abs(n) / 800); if (GIL.anim) cancelAnimationFrame(GIL.anim);
            const step = () => { const k = Math.min(1, (performance.now() - t0) / dur), e = 1 - Math.pow(1 - k, 3); gilShow(from + (GIL.n - from) * e); if (k < 1) GIL.anim = requestAnimationFrame(step); else { GIL.anim = null; gilShow(GIL.n); } };
            step(); return GIL.n;
        }
        // Oasis-only extras: level XP, loot drops and the HUD popup are not part of the TV
        // levels and loot use the same saved data as the Oasis (same site), so what you earn here shows up there
        const LV_TITLES = ['Newcomer', 'Regular', 'Local', 'Insider', 'Trendsetter', 'Socialite', 'Icon', 'Legend'];
        const lvAt = (xp) => Math.max(1, Math.floor((1 + Math.sqrt(1 + xp / 12.5)) / 2));
        const lvStart = (L) => 50 * L * (L - 1);
        const lvTitle = (L) => LV_TITLES[Math.min(LV_TITLES.length - 1, Math.floor((L - 1) / 3))];
        const LV = { last: {} };
        function lvAward(kind, xp, cooldown) {
            if (kind !== 'win') return; const t = performance.now() / 1000; if (t - (LV.last[kind] || -1e9) < cooldown) return; LV.last[kind] = t;
            let x = 0; try { x = Math.max(0, Math.floor(Number(localStorage.getItem('oasisXP')) || 0)); } catch (e) { /* storage */ }
            const before = lvAt(x); x += Math.floor(xp); try { localStorage.setItem('oasisXP', String(x)); } catch (e) { /* storage */ }
            const L = lvAt(x); tvLvShow(); try { sysChat(`+${Math.floor(xp)} XP` + (L > before ? ` · Level up! You are now level ${L} · ${lvTitle(L)}.` : ` · level ${L} (${x - lvStart(L)} / ${lvStart(L + 1) - lvStart(L)} to the next)`)); } catch (e) { /* chat */ }
        }
        const BT_ITEMS = { potion: { n: 'Potion', d: 'Heals 250 HP', price: 40 }, hipotion: { n: 'Hi-Potion', d: 'Heals 700 HP', price: 150 }, ether: { n: 'Ether', d: 'Restores 40 MP', price: 90 }, elixir: { n: 'Elixir', d: 'Fully restores HP and MP', price: 600 }, phoenix: { n: 'Phoenix Down', d: 'Revives a fallen ally', price: 200 } };
        function btBagLoad() { let o = {}; try { o = JSON.parse(localStorage.getItem('oasis.bag') || '{}') || {}; } catch (e) { o = {}; } const r = {}; for (const k of Object.keys(BT_ITEMS)) r[k] = Math.max(0, Math.min(99, o[k] | 0)); return r; }
        function btBagAdd(k, n) { if (!BT_ITEMS[k]) return 0; const o = btBagLoad(); o[k] = Math.max(0, Math.min(99, o[k] + (n | 0))); try { localStorage.setItem('oasis.bag', JSON.stringify(o)); } catch (e) { /* storage */ } try { btBagChanged(); } catch (e) { /* ui not ready */ } return o[k]; }
        function lootWin(src, scale) {   // any victory: some Gil and maybe an item, into the same bag the Oasis uses
            scale = scale || 1; const gil = Math.round((30 + Math.random() * 30) * scale), got = [], roll = (k, p) => { if (Math.random() < Math.min(0.95, p * scale)) { btBagAdd(k, 1); got.push(BT_ITEMS[k].n); } };
            roll('potion', 0.45); roll('ether', 0.2); roll('hipotion', 0.08); roll('phoenix', 0.06); roll('elixir', 0.015); gilAdd(gil, true);
            try { sysChat(`Victory loot${src ? ' (' + src + ')' : ''}: +${gil} Gil` + (got.length ? ', ' + got.join(', ') : '')); } catch (e) { /* chat */ }
        }
        function hcPop(text) { try { sysChat(String(text)); } catch (e) { /* chat */ } }
        function tvLvShow() { const e = document.getElementById('hud-lv-n'); if (!e) return; let x = 0; try { x = Math.max(0, Math.floor(Number(localStorage.getItem('oasisXP')) || 0)); } catch (er) { /* storage */ } const L = lvAt(x); e.textContent = 'Lv ' + L; e.parentElement.title = `Level ${L} · ${lvTitle(L)} · ${x - lvStart(L)} / ${lvStart(L + 1) - lvStart(L)} XP to the next level (shared with the Oasis)`; }
        setTimeout(() => { tvLvShow(); gilShow(GIL.n); }, 0);
