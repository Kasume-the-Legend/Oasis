/* Oasis rollback engine. One instance per player; every peer runs the core locally and only inputs travel.
   gm      = EmulatorJS gameManager (getState/loadState/simulateInput)
   step()  = runs exactly one core frame (captured MainLoop_runner with unlimited fast-forward)
   send(m) = deliver a small object to the other peers
   Inputs are 16-bit masks per player, retropad order (0 B,1 Y,2 Sel,3 Start,4 Up,5 Down,6 Left,7 Right,8 A,9 X,10 L,11 R). */
(function (g) {
  function hash(u) { let h = 2166136261 >>> 0; for (let i = 0; i < u.length; i += 1) { h ^= u[i]; h = Math.imul(h, 16777619) >>> 0; } return h; }
  function createRollback(o) {
    const N = o.players || 2, me = o.me | 0, delay = o.delay == null ? 2 : o.delay, maxRoll = o.maxRoll || 10, ring = 32;
    const inp = []; for (let p = 0; p < N; p++) inp.push(new Map());            // confirmed inputs: frame -> mask
    const last = new Array(N).fill(0), lastF = new Array(N).fill(-1);                                           // last confirmed mask per player (the prediction)
    const used = []; for (let p = 0; p < N; p++) used.push(new Map());          // what the sim actually used for that frame
    const states = new Map();                                                    // frame -> savestate taken BEFORE running that frame
    const sums = new Map(); const remoteSums = new Map();
    const S = { frame: 0, rollbacks: 0, resimFrames: 0, stalls: 0, desync: -1, confirmed: -1 };
    let rollTo = -1, sentUpTo = -1;
    for (let f = 0; f < delay; f++) inp[me].set(f, 0);                           // the first frames have no input yet
    function maskFor(p, f) { if (inp[p].has(f)) return inp[p].get(f); return last[p]; }
    function apply(f) {
      for (let p = 0; p < N; p++) { const m = maskFor(p, f); used[p].set(f, m); for (let b = 0; b < 12; b++) o.gm.simulateInput(p, b, (m >> b) & 1); }
    }
    function confirmedFrame() { let c = Infinity; for (let p = 0; p < N; p++) { let f = S.confirmed < 0 ? -1 : S.confirmed; while (inp[p].has(f + 1)) f++; c = Math.min(c, f); } return c; }
    function prune() {
      const keep = S.frame - ring; for (const k of states.keys()) if (k < keep) states.delete(k);
      for (let p = 0; p < N; p++) { for (const k of inp[p].keys()) if (k < keep) inp[p].delete(k); for (const k of used[p].keys()) if (k < keep) used[p].delete(k); }
    }
    // a remote player's input for frame f arrived
    function onRemote(m) {
      if (m.t === 'in') {
        const p = m.p; if (p === me || p >= N) return;
        for (let i = 0; i < m.v.length; i++) {                                    // m.f = first frame, m.v = masks (redundant history covers dropped packets)
          const f = m.f + i; if (inp[p].has(f) || f < S.frame - ring) continue;
          inp[p].set(f, m.v[i]); if (f >= lastF[p]) { lastF[p] = f; last[p] = m.v[i]; }
          if (f < S.frame && used[p].get(f) !== m.v[i]) rollTo = rollTo < 0 ? f : Math.min(rollTo, f);
        }
      } else if (m.t === 'sum') remoteSums.set(m.f, m.h);
    }
    function sendInputs() {
      const lo = Math.max(0, sentUpTo - 6), hi = S.frame + delay; const v = []; for (let f = lo; f <= hi; f++) v.push(inp[me].has(f) ? inp[me].get(f) : 0);
      o.send({ t: 'in', p: me, f: lo, v }); sentUpTo = hi;
    }
    function resim() {
      const from = rollTo, to = S.frame; rollTo = -1;
      if (!states.has(from)) { S.desync = from; return; }
      S.rollbacks++; if (o.mute) o.mute(true);
      o.gm.loadState(states.get(from)); o.step();                              // the runner call right after loadState only applies the state; no game frame runs
      for (let f = from; f < to; f++) { apply(f); o.step(); S.resimFrames++; states.set(f + 1, o.gm.getState()); }
      if (o.mute) o.mute(false);
    }
    // advance one frame of game time; returns false if it had to stall (too far ahead of the other side)
    function tick() {
      const cf = confirmedFrame(); S.confirmed = cf;
      if (S.frame - cf > maxRoll) { S.stalls++; return false; }
      // sample my pad, schedule it `delay` frames ahead
      const target = S.frame + delay; if (!inp[me].has(target)) inp[me].set(target, o.readPad ? o.readPad() & 0xfff : 0);
      sendInputs();
      if (rollTo >= 0) resim();
      states.set(S.frame, o.gm.getState());
      apply(S.frame); o.step(); S.frame++;
      // desync check on frames both sides have fully confirmed
      const chk = Math.floor((cf - 2) / 30) * 30;
      if (chk > 0 && states.has(chk) && !sums.has(chk)) { const h = hash(new Uint8Array(states.get(chk))); sums.set(chk, h); o.send({ t: 'sum', f: chk, h }); }
      for (const [f, h] of remoteSums) if (sums.has(f)) { if (sums.get(f) !== h && S.desync < 0) S.desync = f; remoteSums.delete(f); sums.delete(f); }
      prune(); return true;
    }
    return { tick, onRemote, stats: S, states, hash: () => hash(new Uint8Array(o.gm.getState())) };
  }
  g.OasisRollback = { create: createRollback, hash };
})(typeof window !== 'undefined' ? window : globalThis);
