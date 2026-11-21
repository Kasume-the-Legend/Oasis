#!/usr/bin/env python3
"""Point Gundam Breaker Mobile (v4.01.03 global) at your own server.

The game boots by downloading https://gb-sp-system.s3.amazonaws.com/network/and/na_<ver>.json.
This script swaps that hostname inside libGUNS.so (both CPU builds) for yours, then re-signs.

Usage:
  python patch_apk.py gundam-breaker-mobile-4-01-03.apk gbm.yourname.workers.dev
  -> writes gbm-patched.apk (install it after uninstalling the original)

Hostnames up to 29 characters are patched into both CPU builds.
Longer ones (up to 60, e.g. oasis-save.acoffey412.workers.dev) are patched into the 64-bit build,
overwriting the start of the debug log message that follows the original; the 32-bit build has no
room, so it is left out of the APK (any phone from the last several years runs the 64-bit one).
Re-signing uses uber-apk-signer.jar (https://github.com/patrickfav/uber-apk-signer), which needs Java.
"""
import os, re, shutil, subprocess, sys, tempfile, zipfile

ORIGINAL = b'gb-sp-system.s3.amazonaws.com'
LIBS = ['lib/arm64-v8a/libGUNS.so', 'lib/armeabi-v7a/libGUNS.so']

def main():
    if len(sys.argv) < 3:
        sys.exit(__doc__)
    src, host = sys.argv[1], sys.argv[2].strip().lower()
    out = sys.argv[3] if len(sys.argv) > 3 else 'gbm-patched.apk'
    signer = os.environ.get('UBER_SIGNER', os.path.join(os.path.dirname(os.path.abspath(__file__)), 'uber-apk-signer.jar'))

    if not re.fullmatch(r'[a-z0-9.-]+', host):
        sys.exit(f'"{host}" is not a plain hostname (no https://, no paths)')
    if len(host) > 60:
        sys.exit(f'hostname is {len(host)} characters; the limit is 60')
    long_host = len(host) > len(ORIGINAL)
    new = host.encode() + b'\0' * max(0, len(ORIGINAL) - len(host))
    LOG_AFTER = b'\0[aBoot::onMaintenanceDownloadCallback]'  # debug log text right after the hostname in arm64

    tmp = tempfile.mkdtemp()
    unsigned = os.path.join(tmp, 'unsigned.apk')
    with zipfile.ZipFile(src) as zin, zipfile.ZipFile(unsigned, 'w') as zout:
        for info in zin.infolist():
            if info.filename.startswith('META-INF/') and info.filename.split('.')[-1] in ('SF', 'RSA', 'DSA', 'EC', 'MF'):
                continue  # old signature
            if long_host and info.filename.startswith('lib/armeabi-v7a/'):
                continue  # 32-bit build has no room for a long hostname
            data = zin.read(info.filename)
            if info.filename in LIBS:
                count = data.count(ORIGINAL)
                if not count:
                    sys.exit(f'{info.filename}: boot hostname not found (wrong game version?)')
                if long_host:
                    if count != 1 or data.find(ORIGINAL + LOG_AFTER) < 0:
                        sys.exit(f'{info.filename}: unexpected layout, cannot fit a long hostname')
                    o = data.find(ORIGINAL)
                    data = data[:o] + host.encode() + b'\0' + data[o + len(host) + 1:]
                else:
                    data = data.replace(ORIGINAL, new)
                print(f'{info.filename}: replaced {count} occurrence(s)')
            zout.writestr(info, data, compress_type=info.compress_type)

    if long_host:
        print('32-bit build left out (64-bit phones only)')
    if not os.path.exists(signer):
        shutil.copy(unsigned, out)
        print(f'uber-apk-signer.jar not found; wrote UNSIGNED {out} (sign it before installing)')
        return
    subprocess.run(['java', '-jar', signer, '--apks', unsigned, '--out', tmp, '--allowResign'], check=True,
                   stdout=subprocess.DEVNULL)
    signed = [f for f in os.listdir(tmp) if f.endswith('-aligned-debugSigned.apk')]
    shutil.move(os.path.join(tmp, signed[0]), out)
    shutil.rmtree(tmp, ignore_errors=True)
    print(f'wrote {out} -> boots from https://{host}/network/and/...')

if __name__ == '__main__':
    main()
