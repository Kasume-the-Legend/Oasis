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
html = open('/tmp/tv/shell.html', encoding='utf-8').read()
p2p = open('/mnt/user-data/outputs/oasis-github/assets/p2p-lib.txt', encoding='utf-8').read().strip()
rg = base64.b64encode(open('/tmp/tv/retro-gift-embed.html', 'rb').read()).decode()
out = html.replace('%%PANEL%%', panel).replace('%%P2P%%', p2p).replace('%%RG%%', rg).replace('%%JS%%', '\n'.join([pre, net, tv, post]))
open('/tmp/tv/out/index.html', 'w', encoding='utf-8').write(out)
print('built', len(out))
