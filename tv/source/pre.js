/* ===== standalone shim: what the Oasis page normally provides around the TV ===== */
const $ = (id) => document.getElementById(id);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const uid = () => [...crypto.getRandomValues(new Uint8Array(8))].map((b) => b.toString(16).padStart(2, '0')).join('');
const nowS = () => performance.now() / 1000;
const chatEsc = (s) => String(s).replace(/[<>&"']/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&#39;' }[c]));
function addChat(name, text, color) {
  const f = $('chat-feed'); if (!f) return;
  const d = document.createElement('div'); d.className = 'chat-line';
  d.innerHTML = '<span class="chat-name" style="color:' + (color || '#93c5fd') + '">' + chatEsc(name) + '</span> ' + chatEsc(text);
  f.appendChild(d); while (f.children.length > 80) f.firstChild.remove(); f.scrollTop = f.scrollHeight;
}
const sysChat = (t) => addChat('System', t, '#fbbf24');
const keys = {}, closeStart = () => {}, closeChatBar = () => {};
const isTyping = (e) => { const t = e.target; return !!t && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) && t.type !== 'range' && t.type !== 'checkbox'; };
const PAD = { dead: 0.2 };
const localActor = { group: { position: { x: 0, z: 0 } } };
const TN = { inst: 0 }, ZN = {};
let activeMap = 'tv', room = null, net = null;
const SCREEN = { x: 0, z: 0, hintShown: false, volAt: 0, sentVol: -1, tickAt: 0, idleCtx: null, near: 0, reach: 99 };
