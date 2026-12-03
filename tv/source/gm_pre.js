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
        function lvAward() { /* no levels on the TV */ }
        function lootWin() { /* no item loot on the TV */ }
        function hcPop(text) { try { sysChat(String(text)); } catch (e) { /* chat */ } }
