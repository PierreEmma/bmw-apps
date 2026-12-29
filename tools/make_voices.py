#!/usr/bin/env python3
"""Generate apps/taxi_meter/voice_clips.js: dopamine-mode voice lines.

Pressing hired (and paying) in dopamine mode speaks a random line
(voice.js picks). The lines below are synthesized with the Muse
TTS CLI (/opt/hatch/bin/tts), Japanese lines with a cheerful
Japanese voice, French lines with a French voice, then trimmed,
peak-normalised and shipped two ways, because the build only
ships .js from the app folder:

  clips: MP3 (stereo 80 kbit/s, _soft/_on loudness like the
         synthesized effects) for the overlay/interrupt channel,
         written to /tmp by sound.js at runtime.
  pcm:   IMA ADPCM, mono 24 kHz, base64 - mix.js decodes and
         upsamples it so the voice can be mixed into CarPlay
         music like the coin sounds (there is no MP3 decoder
         on that path).

Run: python3 tools/make_voices.py   (needs ffmpeg, /opt/hatch/bin/tts)
TTS results are cached under /tmp/taxi-voices-cache so re-runs do
not re-synthesize; delete that folder to force fresh takes.
Keep the keys/weights in apps/taxi_meter/voice.js in sync.
"""
import base64
import json
import os
import struct
import subprocess
import sys
import tempfile

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, "..", "apps", "taxi_meter", "voice_clips.js")
CACHE = os.environ.get("TAXI_VOICE_CACHE", "/tmp/taxi-voices-cache")
TTS = "/opt/hatch/bin/tts"
VOICE_JA = "avocado_v2:vd3850_ja_jp_8ecf5fe9"   # cheerful, Japanese
VOICE_FR = "avocado_v2:vd2_zippy_chime"          # confident, French
VOICE_EN = "avocado_v2:isabella"                # British, polished female
PCM_RATE = 24000

# key, language, text. start10 is the rare line (voice.js weights it).
LINES = [
    ("voice_start1", "ja", "ご乗車ありがとうございます。珍走、開始します！"),
    ("voice_start2", "ja", "シートベルトをお締めください。出発します！"),
    ("voice_start3", "fr", "Bienvenue à bord ! C'est parti !"),
    ("voice_start4", "ja", "大当たり目指して、出発！！"),
    ("voice_start5", "ja", "安全運転で参ります。たぶん。"),
    ("voice_start6", "ja", "メーター、回しますよー！"),
    ("voice_start7", "ja", "今日も当たりますように！"),
    ("voice_start8", "ja", "目的地まで、一直線に珍走します！"),
    ("voice_start9", "fr", "On y va ! Accrochez-vous bien !"),
    ("voice_start10", "ja", "レアセリフです！今日はきっと当たります！"),
    ("voice_pay1", "ja", "ありがとうございました。またのご乗車をお待ちしております。"),
    ("voice_pay2", "ja", "お疲れさまでした。忘れ物にご注意ください。"),
    ("voice_pay3", "fr", "Merci beaucoup ! À bientôt !"),
    ("voice_pay4", "ja", "大当たりでしたか？また珍走しましょう！"),
    # Communist mode lines (voice.js startComm / payComm).
    ("voice_startcomm1", "ja", "同志、ご乗車ありがとうございます。平等に参りましょう。"),
    ("voice_startcomm2", "ja", "計画通り運行します。安心してお任せください。"),
    ("voice_startcomm3", "ja", "全ての同志に、平等な運賃を。出発します！"),
    ("voice_startcomm4", "ja", "配給抽選の準備はできていますか？出発！"),
    ("voice_paycomm1", "ja", "配給完了です。同志、ありがとうございました。"),
    ("voice_paycomm2", "ja", "計画は達成されました。またのご乗車を。"),
]

LEVELS = [("soft", 0.16), ("on", 0.45)]  # peak, like make_sounds.py

# Settlement arrival-announcement jingle (voice_jingle): an original
# trumpet-style fanfare synthesized here, an English TTS announcement
# with original wording, and a short closing chime. Inspired by the
# airline arrival-jingle format only - no airline audio or melody
# is used or reproduced.
# Communist-mode hired fanfare (voice_anthem): the opening phrase
# of the Soviet anthem melody (Alexander Alexandrov, died 1946 -
# melody out of copyright; no lyrics used), synthesized here as
# a solemn orchestra. C major, 80 BPM, score rhythm: a short
# pickup G, a long held C, then G A B E | E A G F G and a long
# final C (scale degrees 5 1' 5 6 7 3 3 6 5 4 5 1'), over the
# C -> Em -> F -> C harmony, about nine seconds with hall echo.
ANTHEM_KEY = "voice_anthem"
ANTHEM_TEXT = "(instrumental brass: anthem opening phrase, no lyrics)"

JINGLE_KEY = "voice_jingle"
JINGLE_TEXT = ("Thank you for riding with us. Last year, over "
               "ninety percent of our rides arrived on time. We "
               "hope you enjoyed yours, and we look forward to "
               "welcoming you on board again soon. Thank you.")

# IMA ADPCM tables (must match the decoder in mix.js).
STEP = [7, 8, 9, 10, 11, 12, 13, 14, 16, 17, 19, 21, 23, 25, 28, 31,
        34, 37, 41, 45, 50, 55, 60, 66, 73, 80, 88, 97, 107, 118, 130,
        143, 157, 173, 190, 209, 230, 253, 279, 307, 337, 371, 408, 449,
        494, 544, 598, 658, 724, 796, 876, 963, 1060, 1166, 1282, 1411,
        1552, 1707, 1878, 2066, 2272, 2499, 2749, 3024, 3327, 3660, 4026,
        4428, 4871, 5358, 5894, 6484, 7132, 7845, 8630, 9493, 10442,
        11487, 12635, 13899, 15289, 16818, 18500, 20350, 22385, 24623,
        27086, 29794, 32767]
INDEX = [-1, -1, -1, -1, 2, 4, 6, 8, -1, -1, -1, -1, 2, 4, 6, 8]


def adpcm_encode(samples):
    """s16 mono -> IMA ADPCM nibbles, low nibble first."""
    pred, idx, out, hi = 0, 0, bytearray(), None
    for s in samples:
        step = STEP[idx]
        diff = s - pred
        code = 0
        if diff < 0:
            code = 8
            diff = -diff
        if diff >= step:
            code |= 4
            diff -= step
        if diff >= step // 2:
            code |= 2
            diff -= step // 2
        if diff >= step // 4:
            code |= 1
        delta = step // 8
        if code & 4:
            delta += step
        if code & 2:
            delta += step // 2
        if code & 1:
            delta += step // 4
        pred += -delta if code & 8 else delta
        pred = max(-32768, min(32767, pred))
        idx = max(0, min(88, idx + INDEX[code]))
        if hi is None:
            hi = code
        else:
            out.append(hi | (code << 4))
            hi = None
    if hi is not None:
        out.append(hi)
    return bytes(out)


def synthesize(key, lang, text, speed=100):
    os.makedirs(CACHE, exist_ok=True)
    path = os.path.join(CACHE, key + ".mp3")
    if not os.path.exists(path):
        voice = {"fr": VOICE_FR, "en": VOICE_EN}.get(lang, VOICE_JA)
        subprocess.run([TTS, "speak", "--voice", voice, "--language", lang,
                        "--speed", str(speed),
                        "--output", path, "--text-stdin"],
                       input=text.encode("utf-8"), check=True,
                       stdout=subprocess.DEVNULL)
    return path


def decode_mono(path):
    """TTS mp3 -> trimmed, peak-normalised float samples at PCM_RATE."""
    raw = subprocess.run(
        ["ffmpeg", "-v", "error", "-i", path, "-f", "s16le",
         "-ar", str(PCM_RATE), "-ac", "1", "-"],
        check=True, stdout=subprocess.PIPE).stdout
    n = len(raw) // 2
    samples = list(struct.unpack("<%dh" % n, raw[:n * 2]))
    # Trim leading/trailing near-silence (keep 60 ms of air).
    thresh = 400
    first = next((i for i, s in enumerate(samples) if abs(s) > thresh), 0)
    last = next((i for i in range(n - 1, -1, -1)
                 if abs(samples[i]) > thresh), n - 1)
    pad = int(0.06 * PCM_RATE)
    samples = samples[max(0, first - pad):min(n, last + pad + 1)]
    peak = max(abs(s) for s in samples) or 1
    return [s / peak * 0.9 for s in samples]


def encode_mp3(samples, peak):
    """Float mono at PCM_RATE -> stereo MP3 at the given peak."""
    gain = peak / 0.9
    pcm = b"".join(
        struct.pack("<hh", int(max(-1.0, min(1.0, s * gain)) * 32767),
                    int(max(-1.0, min(1.0, s * gain)) * 32767))
        for s in samples)
    with tempfile.NamedTemporaryFile(suffix=".mp3", delete=False) as tf:
        path = tf.name
    try:
        subprocess.run(
            ["ffmpeg", "-v", "error", "-y", "-f", "s16le", "-ar",
             str(PCM_RATE), "-ac", "2", "-i", "-", "-codec:a",
             "libmp3lame", "-b:a", "80k", "-ar", "44100", path],
            input=pcm, check=True)
        with open(path, "rb") as fh:
            return fh.read()
    finally:
        os.unlink(path)


def fanfare(notes):
    """Brass-like notes [(start_s, dur_s, freq_hz, gain)] -> samples.

    Rich harmonic stack (sawtooth-ish rolloff), slight vibrato that
    grows over each note, a detuned second layer for ensemble width,
    and a short multi-tap echo so the phrase rings like a cabin
    jingle rather than a bare synth beep.
    """
    import math
    total = max(start + dur for start, dur, _, _ in notes) + 0.32
    buf = [0.0] * int(total * PCM_RATE)
    harmonics = [(1, 1.0), (2, 0.62), (3, 0.42), (4, 0.28),
                 (5, 0.18), (6, 0.12), (7, 0.08), (8, 0.05)]
    for start, dur, freq, gain in notes:
        n0 = int(start * PCM_RATE)
        n1 = min(len(buf), int((start + dur) * PCM_RATE))
        phase = 0.0
        phase_detuned = 0.0
        for i in range(n0, n1):
            t = (i - n0) / PCM_RATE
            # Fast brass attack, sustain, gentle release at the tail.
            attack = min(1.0, t / 0.025)
            release = min(1.0, max(0.0, (dur - t) / 0.12))
            env = attack * (0.45 + 0.55 * math.exp(-1.6 * t)) * release
            vib = 1.0 + 0.004 * min(1.0, t / 0.35) * math.sin(
                2 * math.pi * 5.2 * t)
            phase += 2 * math.pi * freq * vib / PCM_RATE
            phase_detuned += 2 * math.pi * freq * 1.0035 * vib / PCM_RATE
            tone = 0.0
            for mult, amp in harmonics:
                tone += amp * math.sin(mult * phase)
                tone += 0.35 * amp * math.sin(mult * phase_detuned)
            buf[i] += gain * env * tone
    # Short cabin-like echo: a few decaying taps.
    dry = list(buf)
    for delay_s, amp in [(0.09, 0.22), (0.17, 0.14), (0.28, 0.08)]:
        d = int(delay_s * PCM_RATE)
        for i in range(d, len(buf)):
            buf[i] += amp * dry[i - d]
    return buf


def _orch_note(buf, start, dur, freq, gain, profile, attack=0.04,
               vibrato=0.003, detune=0.0):
    """Add one brass/orchestra note into buf (mono float samples).

    profile: harmonic amplitudes for partials 1..n. Trumpets get a
    bright stack and a quick attack, horns a mellow stack and a
    slow swell, low brass a dark stack. Vibrato fades in late so
    short notes stay plain and held notes sing.
    """
    import math
    n0 = int(start * PCM_RATE)
    n1 = min(len(buf), int((start + dur) * PCM_RATE))
    if n1 <= n0:
        return
    phase = 0.0
    for i in range(n0, n1):
        t = (i - n0) / PCM_RATE
        att = min(1.0, t / attack)
        att = att * att * (3.0 - 2.0 * att)          # smoothstep swell
        rel = min(1.0, max(0.0, (dur - t) / 0.18))
        env = att * rel * (0.72 + 0.28 * math.exp(-0.9 * t))
        vib = 1.0 + vibrato * min(1.0, max(0.0, (t - 0.25) / 0.6)) * \
            math.sin(2 * math.pi * 4.8 * t)
        phase += 2 * math.pi * freq * (1.0 + detune) * vib / PCM_RATE
        tone = 0.0
        for mult, amp in enumerate(profile, 1):
            tone += amp * math.sin(mult * phase)
        buf[i] += gain * env * tone


def _timpani(buf, start, freq, gain):
    """Timpani-style hit: pitched membrane thump plus skin noise."""
    import math
    import random
    rng = random.Random(int(start * 1000) + 7)
    n0 = int(start * PCM_RATE)
    dur = 1.1
    n1 = min(len(buf), int((start + dur) * PCM_RATE))
    phase = 0.0
    for i in range(n0, n1):
        t = (i - n0) / PCM_RATE
        # Membrane pitch sags a little as it decays.
        f = freq * (1.0 + 0.06 * math.exp(-9.0 * t))
        phase += 2 * math.pi * f / PCM_RATE
        env = math.exp(-3.4 * t) * min(1.0, t / 0.006)
        tone = (math.sin(phase) + 0.55 * math.sin(1.5 * phase)
                + 0.3 * math.sin(2.0 * phase)
                + 0.16 * math.sin(2.44 * phase))
        noise = (rng.random() * 2.0 - 1.0) * math.exp(-26.0 * t) * 0.5
        buf[i] += gain * env * (tone + noise)


def anthem_samples():
    """Opening phrase of the anthem, orchestra style, ~9 s.

    C major at 80 BPM (beat = 0.75 s). Melody (start beat, length
    in beats, Hz): short pickup G4, long C5, G4 A4 B4, held E4,
    then E4 A4 G4 F4 G4 into a long final C5. Trumpets carry the
    melody (with a quiet octave sheen), horns double it an octave
    down and hold the chord pads, low brass plays the roots, and
    timpani marks the big arrivals. Harmony: C -> Em -> F -> C.
    """
    beat = 60.0 / 80.0
    # Note frequencies (equal temperament).
    C3, E3, F3, G3 = 130.81, 164.81, 174.61, 196.00
    C4, E4, F4, G4, A4, B4, C5 = (261.63, 329.63, 349.23, 392.00,
                                   440.00, 493.88, 523.25)
    # (start beat, beats, melody Hz, chord pad Hz list, bass Hz)
    phrase = [
        (0.0, 0.5, G4, [C4, E4], C3 / 2),        # pickup, C
        (0.5, 2.0, C5, [E4, G4], C3 / 2),        # long C
        (2.5, 0.5, G4, [E4, B4 / 2], E3 / 2),    # Em
        (3.0, 0.5, A4, [E4, B4 / 2], E3 / 2),
        (3.5, 1.0, B4, [E4, G4], E3 / 2),
        (4.5, 1.5, E4, [G4, B4], E3 / 2),        # held E
        (6.0, 0.5, E4, [F4, A4], F3 / 2),        # F
        (6.5, 0.5, A4, [F4, C5], F3 / 2),
        (7.0, 0.5, G4, [F4, A4], F3 / 2),
        (7.5, 0.5, F4, [A4, C5], F3 / 2),
        (8.0, 1.0, G4, [E4, G4], C3 / 2),        # back to C
        (9.0, 2.5, C5, [E4, G4], C3 / 2),        # long final C
    ]
    trumpet = [1.0, 0.72, 0.5, 0.34, 0.22, 0.14, 0.09, 0.05]
    horn = [1.0, 0.45, 0.2, 0.09, 0.04]
    low = [1.0, 0.5, 0.24, 0.1]
    total = (11.5 * beat) + 1.0                    # phrase + hall tail
    buf = [0.0] * int(total * PCM_RATE)
    for start_b, beats, mel, pad, bass in phrase:
        start = start_b * beat
        dur = beats * beat + 0.06                  # slight legato overlap
        # Gentle crescendo across the phrase.
        swell = 0.82 + 0.3 * (start_b / 11.5)
        # Trumpets: melody, a detuned partner, quiet octave sheen.
        _orch_note(buf, start, dur, mel, 0.34 * swell, trumpet,
                   attack=0.035)
        _orch_note(buf, start, dur, mel, 0.2 * swell, trumpet,
                   attack=0.05, detune=0.0018)
        _orch_note(buf, start, dur, mel * 2, 0.07 * swell, trumpet,
                   attack=0.04)
        # Horns: melody an octave down plus the chord pad.
        _orch_note(buf, start, dur, mel / 2, 0.26 * swell, horn,
                   attack=0.09)
        for tone_hz in pad:
            _orch_note(buf, start, dur, tone_hz / 2, 0.13 * swell,
                       horn, attack=0.12)
        # Low brass: root and its octave.
        _orch_note(buf, start, dur, bass, 0.34 * swell, low,
                   attack=0.06, vibrato=0.0015)
        _orch_note(buf, start, dur, bass * 2, 0.16 * swell, low,
                   attack=0.06, vibrato=0.0015)
    # Timpani on the arrivals: pickup, long C, held E, final C.
    for start_b, freq, gain in [(0.0, C3, 0.5), (0.5, C3, 0.62),
                                (4.5, E3, 0.5), (9.0, C3, 0.72)]:
        _timpani(buf, start_b * beat, freq, gain)
    # Hall reverb: feedback-style decaying taps, longer than the
    # cabin echo fanfare() uses, lowpassed by averaging neighbours
    # so the tail darkens instead of ringing metallically.
    dry = list(buf)
    for delay_s, amp in [(0.11, 0.3), (0.23, 0.24), (0.37, 0.18),
                         (0.55, 0.13), (0.79, 0.09), (1.1, 0.05)]:
        d = int(delay_s * PCM_RATE)
        for i in range(d, len(buf) - 1):
            if i - d < len(dry):
                buf[i] += amp * 0.5 * (dry[i - d] + dry[i - d + 1])
    peak = max(abs(x) for x in buf) or 1
    return [x / peak * 0.9 for x in buf]

def jingle_samples():
    """Arrival jingle: bright brass call, announcement, reprise.

    Opening (~2.3 s) is a rising call answered by a short echoing
    phrase, then the British-voice announcement, then the closing
    phrase returns briefly - the classic airline arrival format,
    with an original melody and wording.
    """
    opening = fanfare([
        # Rising call.
        (0.00, 0.42, 587.33, 0.42),   # D5
        (0.20, 0.42, 739.99, 0.44),   # F#5
        (0.40, 0.50, 880.00, 0.46),   # A5
        (0.62, 0.78, 1174.66, 0.50),  # D6, held
        (0.62, 0.78, 880.00, 0.28),   # A5 under it
        (0.62, 0.78, 739.99, 0.22),   # F#5 under it
        # Answering phrase.
        (1.38, 0.32, 880.00, 0.36),   # A5
        (1.60, 0.32, 987.77, 0.36),   # B5
        (1.82, 0.52, 1174.66, 0.42),  # D6
        (1.82, 0.52, 739.99, 0.20),   # F#5 under it
    ])
    voice = decode_mono(synthesize(JINGLE_KEY + "_v3", "en", JINGLE_TEXT, speed=118))
    voice = [s * 0.86 for s in voice]
    closing = fanfare([
        (0.00, 0.34, 880.00, 0.36),   # A5
        (0.22, 0.34, 987.77, 0.36),   # B5
        (0.44, 0.68, 1174.66, 0.44),  # D6, held
        (0.44, 0.68, 739.99, 0.20),   # F#5 under it
        (0.44, 0.68, 587.33, 0.16),   # D5 under it
    ])
    gap = [0.0] * int(0.14 * PCM_RATE)
    samples = opening + gap + voice + gap + closing
    peak = max(abs(s) for s in samples) or 1
    return [s / peak * 0.9 for s in samples]


def main():
    clip_entries, pcm_entries, text_entries = [], [], []
    entries = [(key, decode_mono(synthesize(key, lang, text)), text)
               for key, lang, text in LINES]
    entries.append((JINGLE_KEY, jingle_samples(), JINGLE_TEXT))
    entries.append((ANTHEM_KEY, anthem_samples(), ANTHEM_TEXT))
    for key, samples, text in entries:
        ms = int(len(samples) / PCM_RATE * 1000)
        for level, peak in LEVELS:
            mp3 = encode_mp3(samples, peak)
            clip_entries.append((key + "_" + level, ms, mp3))
        adpcm = adpcm_encode([int(s * 32767) for s in samples])
        pcm_entries.append((key, ms, adpcm))
        text_entries.append((key, text))
        print("%s: %.2f s" % (key, ms / 1000.0))
    lines = [
        "'use strict';",
        "/*",
        " * voice_clips.js - dopamine-mode voice lines, synthesized by",
        " * tools/make_voices.py (TTS) and shipped base64 because the",
        " * build only ships .js from the app folder. Generated - do",
        " * not edit by hand.",
        " *   clips: MP3 for the overlay/interrupt channel (_soft/_on).",
        " *   pcm:   IMA ADPCM mono 24 kHz for the CarPlay mix (mix.js",
        " *          decodes and upsamples; no MP3 decoder there).",
        " *   texts: the spoken lines, for reference.",
        " */",
        "module.exports = {",
        "  clips: {",
    ]
    for key, ms, mp3 in clip_entries:
        lines.append("    %s: { ms: %d, mp3: '%s' }," % (
            key, ms, base64.b64encode(mp3).decode()))
    lines.append("  },")
    lines.append("  pcm: {")
    for key, ms, adpcm in pcm_entries:
        lines.append("    %s: { rate: %d, ms: %d, adpcm: '%s' }," % (
            key, PCM_RATE, ms, base64.b64encode(adpcm).decode()))
    lines.append("  },")
    lines.append("  texts: {")
    for key, text in text_entries:
        lines.append("    %s: %s," % (key, json.dumps(text, ensure_ascii=False)))
    lines.append("  }")
    lines.append("};")
    with open(OUT, "w", encoding="utf-8") as fh:
        fh.write("\n".join(lines) + "\n")
    print("wrote", os.path.relpath(OUT), os.path.getsize(OUT), "bytes")


if __name__ == "__main__":
    sys.exit(main())
