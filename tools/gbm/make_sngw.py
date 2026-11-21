#!/usr/bin/env python3
"""Convert any audio file into a Gundam Breaker Mobile music track (.sngw).

The game's .sngw files are Ogg Vorbis, 44.1 kHz stereo, ~160 kbps, with three
comment tags the engine reads:
  ver        = 0002
  loopstart  = sample where the loop begins
  loopend    = sample where the loop ends (playback jumps back to loopstart)

Usage:
  python make_sngw.py my_song.mp3 bgm_battle_comon.sngw
  python make_sngw.py my_song.mp3 bgm_battle_comon.sngw --loop-start 12.5 --loop-end 98.0

Loop times are in seconds. Without them the whole song loops from the start.
Needs ffmpeg (with libvorbis) and the mutagen package (pip install mutagen).
"""
import argparse, datetime, subprocess, sys
from mutagen.oggvorbis import OggVorbis

RATE = 44100

def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("src", help="input audio (mp3, wav, flac, m4a, ogg...)")
    p.add_argument("dst", help="output .sngw, named after the track it replaces")
    p.add_argument("--loop-start", type=float, default=0.0, help="loop start in seconds (default 0)")
    p.add_argument("--loop-end", type=float, help="loop end in seconds (default: end of song)")
    p.add_argument("--bitrate", default="160k")
    a = p.parse_args()

    subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-i", a.src, "-vn", "-map_metadata", "-1",
                    "-ac", "2", "-ar", str(RATE), "-c:a", "libvorbis", "-b:a", a.bitrate,
                    "-f", "ogg", a.dst], check=True)

    ogg = OggVorbis(a.dst)
    total = int(round(ogg.info.length * RATE))
    start = int(round(a.loop_start * RATE))
    end = total if a.loop_end is None else min(total, int(round(a.loop_end * RATE)))
    if not 0 <= start < end:
        sys.exit(f"bad loop points: start {start} / end {end} samples (song is {total} samples)")

    ogg.delete()
    ogg["ver"] = "0002"
    ogg["loopstart"] = str(start)
    ogg["loopend"] = str(end)
    ogg["time"] = datetime.datetime.now().strftime("%Y%m%d%H%M%S")
    ogg.save()
    print(f"{a.dst}: {ogg.info.length:.1f}s, loop {start}-{end} samples")

if __name__ == "__main__":
    main()
