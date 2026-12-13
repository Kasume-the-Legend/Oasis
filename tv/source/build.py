import re, base64, json
L = open('/mnt/user-data/outputs/index.html', encoding='utf-8').read().split('\n')
# ---- panel markup (verbatim) ----
a = next(i for i, l in enumerate(L) if 'id="emu-hud"' in l)
b = next(i for i, l in enumerate(L) if 'id="screen-open"' in l) + 1
panel = '\n'.join(L[a:b + 1])
# ---- TV code, patched for a flat screen ----
tv = open('/tmp/tv/tv_raw.js', encoding='utf-8').read()
def must(pat, rep, s, flags=re.S):
    n = re.subn(pat, rep, s, count=1, flags=flags)
    assert n[1] == 1, pat[:60]
    return n[0]
tv = must(r"        const SCREEN_SITES = .*?\n", "        const SCREEN_SITES = { tv: {} };\n", tv)
tv = must(r"        const tvTent = .*?(?=        const screenState)", "        const tvTent = () => false;\n        const hasScreen = () => true;\n", tv)
tv = must(r"        const screenGain = .*?\n", "        const screenGain = () => 1;\n", tv)
tv = must(r"        function setupScreenLayer\(container\) \{.*?(?=        function disposeFrame)", "", tv)
tv = tv.replace("Walk up and press F   \\u2022   or click the TV", "Press R for the remote   \\u2022   or click the TV")
tv = tv.replace("Walk up and press F", "Press R for the remote")
net = open('/tmp/tv/net_core.js', encoding='utf-8').read()
pre = open('/tmp/tv/pre.js', encoding='utf-8').read()
post = open('/tmp/tv/post.js', encoding='utf-8').read()
gmjs = open('/tmp/tv/gm_pre.js', encoding='utf-8').read() + '\n' + open('/tmp/tv/gm.js', encoding='utf-8').read()
gm_css = open('/tmp/tv/gm_css.html', encoding='utf-8').read()
gm_html = open('/tmp/tv/gm_html.html', encoding='utf-8').read()
rbjs = open('/tmp/tv/rollback.js', encoding='utf-8').read() + '\n' + open('/tmp/tv/rb_tv.js', encoding='utf-8').read()
HOOK = "\n            if (cfg.rb) { var real = window.requestAnimationFrame.bind(window); window.__rb = { ctl: false, runner: null }; var st = document.createElement('style'); st.textContent = '.ejs_message{display:none!important}'; document.head.appendChild(st); window.requestAnimationFrame = function (fn) { if (fn && fn.name === 'MainLoop_runner' && window.__rb.ctl) { window.__rb.runner = fn; return 0; } return real(fn); }; var realPM = window.postMessage.bind(window); window.postMessage = function (m) { if (window.__rb.ctl && m === 'setimmediate') return; return realPM.apply(null, arguments); }; ['keydown', 'keyup'].forEach(function (t) { window.addEventListener(t, function (e) { try { parent.dispatchEvent(new KeyboardEvent(t, { code: e.code, key: e.key, repeat: e.repeat, bubbles: true, cancelable: true })); } catch (x) { /* no parent */ } e.stopImmediatePropagation(); }, true); }); }"
i = tv.index("        function emuInner(cfg) {"); j = tv.index("var Orig = AudioNode.prototype.connect; window.__taps = [];", i) + len("var Orig = AudioNode.prototype.connect; window.__taps = [];")
tv = tv[:j] + HOOK + tv[j:]
tv = must(r"window.EJS_startOnLoaded = true; window.EJS_threads = false; window.EJS_volume = 1;", "window.EJS_startOnLoaded = true; window.EJS_threads = false; window.EJS_volume = cfg.rb ? 0 : 1;", tv)
tv = must(r"window.EJS_onGameStart = function \(\) \{ parent", "window.EJS_onGameStart = function () { window.__rbStarted = true; parent", tv)
RB_HTML = '''<div id="rb-box" class="mt-2 pt-2 border-t border-white/10"><h4 class="text-xs font-semibold text-psGlow mb-1"><i class="fa-solid fa-bolt"></i> Rollback versus <span class="text-gray-400 font-normal">&middot; 2 players, each runs the game locally</span></h4><div class="flex flex-wrap items-center gap-2 mb-1"><button id="rb-host" type="button" class="px-3 py-1.5 rounded-lg text-xs font-semibold transition bg-white/10 hover:bg-white/20">Start a rollback match&hellip;</button><button id="rb-join" type="button" class="hidden px-3 py-1.5 rounded-lg text-xs font-semibold transition bg-emerald-600/80 hover:bg-emerald-500">Join</button><label class="text-[11px] text-gray-300">Input delay <select id="rb-delay" class="bg-white/10 rounded px-1 text-white text-[11px]"><option value="1" style="color:#000">1</option><option value="2" selected style="color:#000">2</option><option value="3" style="color:#000">3</option><option value="4" style="color:#000">4</option></select></label><button id="rb-stop" type="button" class="hidden px-3 py-1.5 rounded-lg text-xs font-semibold transition bg-white/10 hover:bg-rose-600/70">End match</button><input id="rb-file" type="file" class="hidden"></div><p id="rb-status" class="text-[11px] text-amber-300/90 break-words mb-1"></p><p class="text-[10px] text-gray-400 leading-relaxed">Both of you load the exact same game file you own. Only button presses are sent, so it feels like playing side by side, and the game rewinds a few frames when a late press arrives. Works with NES, SNES, Genesis, Master System, Game Boy and GBA. Lower delay feels snappier on a good connection.</p></div>'''
panel = panel.replace('id="tv-popout"', 'data-x="1" id="tv-popout"', 1)
i = panel.index('id="tv-popout"'); j = panel.index('</button>', i) + 9
panel = panel[:j] + '<button id="tv-sharetab" type="button" class="px-2 py-1 rounded-md bg-white/10 hover:bg-white/20 text-[11px] text-gray-200" title="Share a browser tab with everyone in the room (works for sites that refuse to appear on the TV, like Tubi)"><i class="fa-solid fa-display"></i> Share a tab</button>' + panel[j:]
panel = panel.replace('<p id="emu-status"', RB_HTML + '<p id="emu-status"', 1)
html = open('/tmp/tv/shell.html', encoding='utf-8').read()
p2p = open('/mnt/user-data/outputs/oasis-github/assets/p2p-lib.txt', encoding='utf-8').read().strip()
rg = base64.b64encode(open('/tmp/tv/retro-gift-embed.html', 'rb').read()).decode()
html = html.replace('</head>', gm_css + '\n</head>', 1)
import re as _re
html = _re.sub(r'(<body[^>]*>)', lambda m: m.group(1) + '\n' + gm_html, html, count=1)
out = html.replace('%%PANEL%%', panel).replace('%%P2P%%', p2p).replace('%%RG%%', rg).replace('%%JS%%', '\n'.join([pre, net, tv, rbjs, gmjs, post]))
open('/tmp/tv/out/index.html', 'w', encoding='utf-8').write(out)
print('built', len(out))

# ---- Oasis Emu: the same page with only the retro-game side showing
emu = out.replace('<title>Oasis TV</title>', '<title>Oasis Emu</title>', 1)
emu = emu.replace('<i class="fa-solid fa-tv"></i><span class="lbl"> OASIS TV</span>', '<i class="fa-solid fa-gamepad"></i><span class="lbl"> OASIS EMU</span>', 1)
emu = emu.replace('<i class="fa-solid fa-tv"></i> OASIS TV</h1>', '<i class="fa-solid fa-gamepad"></i> OASIS EMU</h1>', 1)
emu = emu.replace('Watch together, stream your videos, and play retro games with up to 4 players.', 'Play retro games together: one of you loads a game you own, and everyone joins as a player with their own controller (up to 4), or play a 2-player rollback match.', 1)
k = emu.rindex('</body>')
emu = emu[:k] + open('/tmp/tv/emu_mode.html', encoding='utf-8').read() + emu[k:]
assert emu.count('OASIS EMU') == 2 and 'Oasis Emu' in emu
open('/tmp/tv/out/emu.html', 'w', encoding='utf-8').write(emu)
print('emu.html', len(emu))
