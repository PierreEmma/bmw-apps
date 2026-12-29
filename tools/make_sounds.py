#!/usr/bin/env python3
"""Generate apps/taxi_meter/sound_clips.js: dopamine-mode sound effects.

Every clip is synthesized here from sine partials (no samples, no
licence issues) and encoded with ffmpeg as MP3 128 kbit/s, 44.1 kHz
stereo - the format Active Sound (NamelsMissing/mgu-apps) verified
audible on the car's OapGenericOverlay MediaPlayer in a G21. The
build only ships .js files from the app folder, so the MP3s ride
along base64-encoded in a generated module, like overlay_clips.js
upstream. sound.js writes the chosen clip to /tmp at runtime (the
media engine runs as another user and cannot read the app folder).

Two loudnesses per clip: "soft" (peak about -16 dBFS) and "on"
(peak about -7 dBFS), picked by the Sound setting. The overlay
channel sits on top of the current media, so even "on" stays below
full scale.

Run: python3 tools/make_sounds.py   (needs ffmpeg with libmp3lame)
"""
import base64
import math
import os
import struct
import subprocess
import sys
import tempfile

RATE = 44100
HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "..", "apps", "taxi_meter", "sound_clips.js")

# note name -> semitones from A4
SEMI = {"C": -9, "D": -7, "E": -5, "F": -4, "G": -2, "A": 0, "B": 2}


def freq(note):
    """'E6' / 'F#5' -> Hz."""
    semi = SEMI[note[0]]
    rest = note[1:]
    if rest.startswith("#"):
        semi += 1
        rest = rest[1:]
    semi += 12 * (int(rest) - 4)
    return 440.0 * 2 ** (semi / 12.0)


def tone(buf, start, dur, f, amp, decay=6.0, bright=0.35):
    """Add a decaying sine with two harmonics into a stereo float buf."""
    n0 = int(start * RATE)
    n1 = min(len(buf), int((start + dur) * RATE))
    for i in range(n0, n1):
        t = (i - n0) / RATE
        env = math.exp(-decay * t) * min(1.0, t / 0.004)
        v = amp * env * (
            math.sin(2 * math.pi * f * t)
            + bright * math.sin(4 * math.pi * f * t)
            + bright * 0.4 * math.sin(6 * math.pi * f * t)
        )
        buf[i][0] += v
        buf[i][1] += v


def render(events, dur):
    buf = [[0.0, 0.0] for _ in range(int(dur * RATE))]
    for start, length, note, amp, decay in events:
        f = note if isinstance(note, (int, float)) else freq(note)
        tone(buf, start, length, f, amp, decay)
    return buf


def coin():
    # Classic two-ping coin: short B5, then a ringing E6.
    return render([(0.0, 0.09, "B5", 0.8, 18.0),
                   (0.08, 0.42, "E6", 0.9, 7.0)], 0.5)


def combo():
    # Every fifth fare step: quick rising arpeggio with a sparkle.
    return render([(0.0, 0.16, "E6", 0.8, 12.0),
                   (0.09, 0.16, "G6", 0.8, 12.0),
                   (0.18, 0.4, "B6", 0.9, 7.0),
                   (0.27, 0.35, "E7", 0.45, 8.0)], 0.65)


def cutin(step):
    """Fanfare arpeggio; each milestone transposes it up and the
    last one (10,000 yen) adds a held chord."""
    shift = [0, 2, 4, 7, 12][step]
    base = ["C5", "E5", "G5", "C6"]
    notes = []
    for name in base:
        f = freq(name) * 2 ** (shift / 12.0)
        notes.append(f)
    dur = 1.9 if step == 4 else 1.45
    buf = [[0.0, 0.0] for _ in range(int(dur * RATE))]
    for i, f in enumerate(notes):
        tone(buf, i * 0.13, 0.9, f, 0.85, 5.0)
    # top note rings longer, with its octave as sparkle
    tone(buf, 0.52, dur - 0.52, notes[-1], 0.7, 3.2)
    tone(buf, 0.52, dur - 0.52, notes[-1] * 2, 0.3, 4.0)
    if step == 4:
        for f in notes:
            tone(buf, 0.78, dur - 0.78, f, 0.5, 2.6)
    return buf


# --- slot machine clips (mirrored in apps/taxi_meter/mix.js) ---
# Reel stops at 1.2 / 2.0 / 3.0 s, a reach holds the last reel to
# 3.4 s (slot.js); the spin clips carry the tick loop and the
# stop thuds so picture and sound stay in sync on every channel.

def _tick(events, t, hi):
    events.append((t, 0.05, "E7" if hi else "B6", 0.35, 30.0))


def _don(events, t, amp=1.0):
    events.append((t, 0.35, "C3", amp, 9.0))
    events.append((t, 0.2, "G3", amp * 0.5, 12.0))


def _ticks(events, t0, t1, step, hi):
    t = t0
    while t < t1 - 0.001:
        _tick(events, round(t, 3), hi)
        hi = not hi
        t += step
    return hi


def slot_spin():
    events, hi = [], True
    hi = _ticks(events, 0.0, 1.2, 0.10, hi)
    _don(events, 1.2)
    hi = _ticks(events, 1.2, 2.0, 0.14, hi)
    _don(events, 2.0)
    _ticks(events, 2.0, 3.0, 0.20, hi)
    _don(events, 3.0, 0.8)
    return render(events, 3.1)


def slot_reach():
    events, hi = [], True
    hi = _ticks(events, 0.0, 1.2, 0.10, hi)
    _don(events, 1.2)
    hi = _ticks(events, 1.2, 2.0, 0.14, hi)
    _don(events, 2.0, 1.1)
    # Riser over a drumroll that tightens as the last reel crawls.
    for i, note in enumerate(["C6", "D6", "E6", "G6", "A6", "C7"]):
        events.append((2.05 + i * 0.2, 0.35, note, 0.55, 6.0))
    t, step = 2.0, 0.12
    while t < 3.35:
        _tick(events, round(t, 3), hi)
        hi = not hi
        t += step
        step = max(0.05, step * 0.92)
    _don(events, 3.4, 0.8)
    return render(events, 3.5)


def slot_win():
    events = []
    for i, note in enumerate(["C5", "E5", "G5", "C6", "E6", "G6", "C7"]):
        events.append((i * 0.11, 0.9, note, 0.85, 5.0))
    for note in ["C6", "E6", "G6", "C7"]:
        events.append((0.77, 1.4, note, 0.5, 2.6))
    # Coin shower: a deterministic rain of little pings.
    pings = ["E7", "B6", "G6", "E6", "B6", "E7", "G6", "B6"]
    t, i = 0.1, 0
    while t < 2.0:
        events.append((round(t, 3), 0.25, pings[i % len(pings)], 0.3, 14.0))
        t += 0.07
        i += 1
    return render(events, 2.2)


def slot_lose():
    return render([(0.0, 0.5, "E5", 0.55, 4.0),
                   (0.28, 0.5, "C5", 0.55, 4.0),
                   (0.56, 0.55, "A4", 0.5, 3.5)], 1.1)


def revival():
    """Revival-chance riser: a fast climb over a tightening
    drumroll, landing on a thud as the second spin starts.
    0.9 s, matching slot.js REVIVAL_BANNER_MS."""
    events = []
    for i, note in enumerate(["C6", "E6", "G6", "C7", "E7"]):
        events.append((i * 0.14, 0.3, note, 0.6, 7.0))
    t, step, hi = 0.0, 0.11, True
    while t < 0.85:
        _tick(events, round(t, 3), hi)
        hi = not hi
        t += step
        step = max(0.045, step * 0.88)
    _don(events, 0.9, 0.9)
    return render(events, 1.0)


def hyper():
    """Hyper chance: 0.7 s banner riser over a tightening drumroll,
    then the third reel respins alone (slow ticks) and lands with
    a thud at 1.9 s (slot.js HYPER_BANNER_MS + HYPER_SPIN_MS)."""
    events = []
    for i, note in enumerate(["E6", "G6", "B6", "E7"]):
        events.append((i * 0.16, 0.35, note, 0.65, 6.0))
    t, step, hi = 0.0, 0.10, True
    while t < 0.68:
        _tick(events, round(t, 3), hi)
        hi = not hi
        t += step
        step = max(0.04, step * 0.86)
    _don(events, 0.7, 1.1)
    hi = _ticks(events, 0.7, 1.9, 0.22, hi)
    _don(events, 1.9, 0.9)
    return render(events, 2.0)


def payfare():
    """Settlement fanfare: a longer, rounder version of the
    cut-in arpeggio with a held chord and a coin sparkle."""
    events = []
    for i, note in enumerate(["C5", "E5", "G5", "C6", "E6", "G6"]):
        events.append((i * 0.14, 1.0, note, 0.85, 4.5))
    for note in ["C6", "E6", "G6", "C7"]:
        events.append((0.84, 1.5, note, 0.5, 2.4))
    pings = ["E7", "B6", "G6", "E6"]
    t, i = 0.9, 0
    while t < 2.1:
        events.append((round(t, 3), 0.25, pings[i % len(pings)], 0.28, 14.0))
        t += 0.09
        i += 1
    return render(events, 2.4)


def timing_alert():
    """Timing event appears: two beeps and a higher third, so the
    command registers without looking. 0.55 s."""
    return render([(0.0, 0.18, "E6", 0.8, 10.0),
                   (0.16, 0.18, "E6", 0.8, 10.0),
                   (0.32, 0.23, "B6", 0.9, 8.0)], 0.55)


def timing_win():
    """Timing event succeeded: a short rising arpeggio. 1.2 s."""
    events = [(i * 0.1, 0.8, note, 0.85, 5.0)
              for i, note in enumerate(["C6", "E6", "G6", "C7"])]
    events.append((0.3, 0.9, "E7", 0.4, 4.0))
    return render(events, 1.2)


def timing_lose():
    """Timing event missed: two soft falling notes, no sting."""
    return render([(0.0, 0.4, "A4", 0.5, 4.0),
                   (0.24, 0.5, "F4", 0.5, 3.5)], 0.8)


CLIPS = [("coin", coin()), ("combo", combo())] + [
    ("cutin%d" % (i + 1), cutin(i)) for i in range(5)
] + [("slotspin", slot_spin()), ("slotreach", slot_reach()),
     ("slotwin", slot_win()), ("slotlose", slot_lose()),
     ("revival", revival()), ("hyper", hyper()),
     ("payfare", payfare()),
     ("timingalert", timing_alert()), ("timingwin", timing_win()),
     ("timinglose", timing_lose())]
LEVELS = [("soft", 0.16), ("on", 0.45)]  # peak after normalising


def encode_mp3(buf, peak):
    top = max(abs(v) for frame in buf for v in frame) or 1.0
    gain = peak / top
    pcm = b"".join(
        struct.pack("<hh", int(max(-1.0, min(1.0, l * gain)) * 32767),
                    int(max(-1.0, min(1.0, r * gain)) * 32767))
        for l, r in buf
    )
    with tempfile.NamedTemporaryFile(suffix=".mp3", delete=False) as tf:
        path = tf.name
    try:
        subprocess.run(
            ["ffmpeg", "-v", "error", "-y", "-f", "s16le", "-ar", str(RATE),
             "-ac", "2", "-i", "-", "-codec:a", "libmp3lame", "-b:a", "128k",
             path],
            input=pcm, check=True)
        with open(path, "rb") as fh:
            return fh.read()
    finally:
        os.unlink(path)


def main():
    entries = []
    for name, buf in CLIPS:
        for level, peak in LEVELS:
            mp3 = encode_mp3(buf, peak)
            entries.append((name + "_" + level, mp3, len(buf) / RATE))
            print("%s_%s: %.2f s, %d bytes" % (name, level, len(buf) / RATE, len(mp3)))
    lines = [
        "'use strict';",
        "/*",
        " * sound_clips.js - dopamine-mode sound effects, synthesized by",
        " * tools/make_sounds.py (sine partials, no samples) and encoded",
        " * MP3 128 kbit/s 44.1 kHz stereo, base64 because the build only",
        " * ships .js from the app folder. Generated - do not edit by hand.",
        " * Each clip exists at two loudnesses: _soft (peak ~-16 dBFS)",
        " * and _on (peak ~-7 dBFS). `ms` is the clip length, for pacing.",
        " */",
        "module.exports = {",
    ]
    for key, mp3, seconds in entries:
        lines.append("  %s: { ms: %d, mp3: '%s' }," % (
            key, int(seconds * 1000), base64.b64encode(mp3).decode()))
    lines.append("};")
    with open(OUT, "w") as fh:
        fh.write("\n".join(lines) + "\n")
    print("wrote", os.path.relpath(OUT), os.path.getsize(OUT), "bytes")


if __name__ == "__main__":
    sys.exit(main())
