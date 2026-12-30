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
    ("voice_startcomm1", "fr", "Camarade, bienvenue à bord. Avançons dans l'égalité !"),
    ("voice_startcomm2", "fr", "Le plan est en marche. Faites-moi confiance, camarade."),
    ("voice_startcomm3", "fr", "Un tarif égal pour tous les camarades. En avant !"),
    ("voice_startcomm4", "fr", "La loterie de distribution est prête. C'est parti, camarade !"),
    ("voice_paycomm1", "fr", "Distribution terminée. Merci, camarade !"),
    ("voice_paycomm2", "fr", "Le plan est accompli. À bientôt, camarade !"),
    # No Soviet face lines: the TTS CLI does not speak Russian,
    # so that face gets the anthem fanfare alone.
]

LEVELS = [("soft", 0.16), ("on", 0.45)]  # peak, like make_sounds.py

# Settlement arrival-announcement jingle (voice_jingle): an original
# trumpet-style fanfare synthesized here, an English TTS announcement
# with original wording, and a short closing chime. Inspired by the
# airline arrival-jingle format only - no airline audio or melody
# is used or reproduced.
# Communist-mode hired fanfare (voice_anthem): the closing phrase
# of the refrain of L'Internationale - "L'Internationale sera le
# genre humain" (Pierre De Geyter, died 1932, words by Eugene
# Pottier, died 1887; melody and words out of copyright, no
# lyrics sung). Checked against the published score: in C major
# the phrase runs D D D B G G F# G | E (held) A B C B D E F# G
# (held), dotted march rhythm, ending on the dominant-side G.
# Played at a march tempo (115 BPM) it lasts about 9.3 seconds
# with the hall tail.
# Rendered from sampled instruments (GeneralUser GS SoundFont by
# S. Christian Collins, License v2.0 - unrestricted use for music
# creation; the font itself is NOT shipped, only the rendered
# clip) through TinySoundFont (MIT). Point TAXI_ANTHEM_SF2 at
# GeneralUser-GS.sf2 and TAXI_TSF_H at tsf.h; without them the
# older harmonic-synth version below is used as a fallback.
ANTHEM_KEY = "voice_anthem"
ANTHEM_TEXT = "(instrumental: L'Internationale refrain closing phrase, no lyrics)"
# (start beat, beats, melody MIDI, pad MIDIs, bass MIDI)
ANTHEM_BEAT = 60.0 / 115.0
ANTHEM_PHRASE = [
    (0.0, 0.75, 74, [59, 62], 43), (0.75, 0.25, 74, [59, 62], 43),
    (1.0, 1.5, 74, [59, 67], 43), (2.5, 0.5, 71, [59, 62], 43),
    (3.0, 0.75, 67, [59, 62], 43), (3.75, 0.25, 67, [59, 62], 43),
    (4.0, 0.75, 66, [57, 62], 38), (4.75, 0.25, 67, [59, 62], 43),
    (5.0, 2.5, 76, [60, 67], 36), (7.5, 0.5, 69, [66, 69], 38),
    (8.0, 0.75, 71, [59, 62], 43), (8.75, 0.25, 72, [60, 64], 36),
    (9.0, 1.0, 71, [59, 62], 43), (10.0, 1.0, 74, [59, 62], 43),
    (11.0, 1.0, 76, [60, 64], 36), (12.0, 1.0, 78, [62, 66], 38),
    (13.0, 3.0, 79, [59, 62], 43),
]
# Timpani arrivals: (start beat, MIDI pitch, velocity)
ANTHEM_TIMPANI = [(0.0, 55, 100), (5.0, 52, 108), (13.0, 55, 120)]
# Soviet face fanfare: opening phrase of the Soviet anthem melody
# (Alexander Alexandrov, died 1946 - melody out of copyright; no
# lyrics). C major, 80 BPM: short pickup G, long held C, then
# G A B E | E A G F G and a long final C, about 9.6 seconds.
SOVIET_ANTHEM_KEY = "voice_anthem_soviet"
SOVIET_ANTHEM_TEXT = "(instrumental: Soviet anthem opening phrase, no lyrics)"
SOVIET_BEAT = 60.0 / 80.0
SOVIET_PHRASE = [
    (0.0, 0.5, 67, [60, 64], 36), (0.5, 2.0, 72, [64, 67], 36),
    (2.5, 0.5, 67, [64, 71], 40), (3.0, 0.5, 69, [64, 71], 40),
    (3.5, 1.0, 71, [64, 67], 40), (4.5, 1.5, 64, [67, 71], 40),
    (6.0, 0.5, 64, [65, 69], 41), (6.5, 0.5, 69, [65, 72], 41),
    (7.0, 0.5, 67, [65, 69], 41), (7.5, 0.5, 65, [69, 72], 41),
    (8.0, 1.0, 67, [64, 67], 36), (9.0, 2.5, 72, [64, 67], 36),
]
SOVIET_TIMPANI = [(0.0, 48, 92), (0.5, 48, 104), (4.5, 52, 96),
                  (9.0, 48, 116)]
# which: (beat, phrase, timpani, seconds, total beats)
ANTHEM_SPECS = {
    "commune": (ANTHEM_BEAT, ANTHEM_PHRASE, ANTHEM_TIMPANI, 9.3, 16.0),
    "soviet": (SOVIET_BEAT, SOVIET_PHRASE, SOVIET_TIMPANI, 9.6, 11.5),
}

JINGLE_KEY = "voice_jingle"
JINGLE_TEXT = ("Thank you for riding with us. Last year, over "
               "ninety percent of our rides arrived on time. We "
               "hope you enjoyed yours, and we look forward to "
               "welcoming you on board again soon. Thank you.")
# Commune face settlement jingle: same arrival format, French
# announcement, fanfare notes from L'Internationale's refrain.
JINGLE_COMMUNE_KEY = "voice_jingle_commune"
JINGLE_COMMUNE_TEXT = ("Merci de votre confiance, camarade. Nous "
                       "espérons que le trajet vous a plu, et nous "
                       "serons ravis de vous accueillir à nouveau "
                       "à bord. Merci !")
# Soviet face settlement jingle: no announcement (the TTS CLI
# does not speak Russian, and English would be wrong on that
# face) - just the closing phrase of the Soviet anthem render.
JINGLE_SOVIET_KEY = "voice_jingle_soviet"
JINGLE_SOVIET_TEXT = ("(instrumental: Soviet anthem closing "
                      "phrase, no lyrics)")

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


def _anthem_samples_synth(which="commune"):
    """Refrain closing phrase, harmonic-synth orchestra, ~9 s.

    Same ANTHEM_PHRASE as the sampled render, converted to Hz.
    Trumpets carry the melody (with a quiet octave sheen), horns
    double it an octave down and hold the chord pads, low brass
    plays the roots, and timpani marks the big arrivals.
    """
    beat, phrase_midi, timpani, _secs, total_beats = ANTHEM_SPECS[which]

    def hz(midi):
        return 440.0 * 2.0 ** ((midi - 69) / 12.0)

    phrase = [(st, ln, hz(mel), [hz(p) for p in pad], hz(bass))
              for st, ln, mel, pad, bass in phrase_midi]
    trumpet = [1.0, 0.72, 0.5, 0.34, 0.22, 0.14, 0.09, 0.05]
    horn = [1.0, 0.45, 0.2, 0.09, 0.04]
    low = [1.0, 0.5, 0.24, 0.1]
    total = (total_beats * beat) + 1.0                    # phrase + hall tail
    buf = [0.0] * int(total * PCM_RATE)
    for start_b, beats, mel, pad, bass in phrase:
        start = start_b * beat
        dur = beats * beat + 0.06                  # slight legato overlap
        # Gentle crescendo across the phrase.
        swell = 0.82 + 0.3 * (start_b / total_beats)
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
    # Timpani on the arrivals: first note, held E, final G.
    for start_b, key, vel in timpani:
        _timpani(buf, start_b * beat, hz(key), vel / 160.0)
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

# --- Sampled-orchestra anthem rendering ---------------------------
# A tiny TinySoundFont (MIT) event renderer, compiled on the fly.
# Events: "<t> on <ch> <preset> <key> <vel>" / "off" / "pan" /
# "vol" / "tune"; preset >= 128 encodes bank * 128 + program.
_ANTHEM_RENDER_C = r'''
#define TSF_IMPLEMENTATION
#include "tsf.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
typedef struct { double t; int kind; int ch; int preset; int key; float val; } Ev;
static int cmp_ev(const void* a, const void* b) {
    double d = ((const Ev*)a)->t - ((const Ev*)b)->t;
    return d < 0 ? -1 : d > 0 ? 1 : 0;
}
int main(int argc, char** argv) {
    if (argc < 5) return 1;
    double seconds = atof(argv[4]);
    int rate = argc > 5 ? atoi(argv[5]) : 44100;
    FILE* ef = fopen(argv[2], "r");
    if (!ef) return 1;
    Ev* evs = NULL; size_t nev = 0, cap = 0;
    char line[256];
    while (fgets(line, sizeof line, ef)) {
        Ev e; char word[16];
        if (sscanf(line, "%lf %15s", &e.t, word) != 2) continue;
        e.preset = -1; e.key = 0; e.val = 0;
        if (strcmp(word, "on") == 0) {
            e.kind = 1;
            sscanf(line, "%lf %*s %d %d %d %f", &e.t, &e.ch, &e.preset, &e.key, &e.val);
        } else if (strcmp(word, "off") == 0) {
            e.kind = 0; sscanf(line, "%lf %*s %d %d", &e.t, &e.ch, &e.key);
        } else if (strcmp(word, "pan") == 0) {
            e.kind = 2; sscanf(line, "%lf %*s %d %f", &e.t, &e.ch, &e.val);
        } else if (strcmp(word, "vol") == 0) {
            e.kind = 3; sscanf(line, "%lf %*s %d %f", &e.t, &e.ch, &e.val);
        } else if (strcmp(word, "tune") == 0) {
            e.kind = 4; sscanf(line, "%lf %*s %d %f", &e.t, &e.ch, &e.val);
        } else continue;
        if (nev == cap) { cap = cap ? cap * 2 : 256; evs = realloc(evs, cap * sizeof(Ev)); }
        evs[nev++] = e;
    }
    fclose(ef);
    qsort(evs, nev, sizeof(Ev), cmp_ev);
    tsf* f = tsf_load_filename(argv[1]);
    if (!f) return 1;
    tsf_set_output(f, TSF_STEREO_INTERLEAVED, rate, 0.0f);
    tsf_set_max_voices(f, 256);
    FILE* out = fopen(argv[3], "wb");
    if (!out) return 1;
    long total = (long)(seconds * rate), done = 0;
    size_t ei = 0;
    float buf[4096 * 2];
    while (done < total) {
        long chunk = total - done;
        if (chunk > 4096) chunk = 4096;
        long slice = 0;
        while (slice < chunk) {
            long nxt = chunk;
            if (ei < nev) {
                long evs_at = (long)(evs[ei].t * rate) - done;
                if (evs_at < slice) evs_at = slice;
                if (evs_at < nxt) nxt = evs_at;
            }
            if (nxt > slice) {
                tsf_render_float(f, buf, (int)(nxt - slice), 0);
                fwrite(buf, sizeof(float) * 2, nxt - slice, out);
                slice = nxt;
            }
            while (ei < nev && (long)(evs[ei].t * rate) - done <= slice) {
                Ev* e = &evs[ei++];
                switch (e->kind) {
                    case 1:
                        if (e->preset >= 128)
                            tsf_channel_set_bank_preset(f, e->ch, e->preset / 128, e->preset % 128);
                        else if (e->preset >= 0)
                            tsf_channel_set_presetnumber(f, e->ch, e->preset, 0);
                        tsf_channel_note_on(f, e->ch, e->key, e->val);
                        break;
                    case 0: tsf_channel_note_off(f, e->ch, e->key); break;
                    case 2: tsf_channel_set_pan(f, e->ch, e->val); break;
                    case 3: tsf_channel_set_volume(f, e->ch, e->val); break;
                    case 4: tsf_channel_set_tuning(f, e->ch, e->val); break;
                }
            }
            if (nxt == slice && ei >= nev) {
                tsf_render_float(f, buf, (int)(chunk - slice), 0);
                fwrite(buf, sizeof(float) * 2, chunk - slice, out);
                slice = chunk;
            }
        }
        done += chunk;
    }
    fclose(out);
    tsf_close(f);
    return 0;
}
'''


def _anthem_events(which="commune"):
    """Orchestral arrangement of the phrase as renderer events.

    Three trumpets (one the Trumpet 2 variation) carry the melody
    with a few cents of detune and millisecond timing spread, a
    brass section and solo horn fill underneath, horns hold the
    pads, trombone/tuba/cello the roots, slow strings a thin pad
    and timpani marks the arrivals. Velocities swell across the
    phrase (crescendo); a fixed seed keeps renders reproducible.
    """
    import random
    rng = random.Random(20261229)
    beat, phrase, timpani, _secs, total_beats = ANTHEM_SPECS[which]
    events = []

    def setup(ch, pan, vol, tune=0.0):
        events.append((0.0, "pan %d %s" % (ch, pan)))
        events.append((0.0, "vol %d %s" % (ch, vol)))
        if tune:
            events.append((0.0, "tune %d %s" % (ch, tune)))

    def note(ch, preset, start_b, beats, key, vel,
             jitter=0.012, legato=0.10):
        t = max(0.0, start_b * beat + rng.uniform(-jitter, jitter))
        v = max(0.05, min(1.0, vel / 127.0 * rng.uniform(0.94, 1.05)))
        events.append((t, "on %d %d %d %.3f" % (ch, preset, key, v)))
        events.append((t + beats * beat + legato, "off %d %d" % (ch, key)))

    # 0-2 trumpets, 3 brass section, 4-5 horns, 6 trombone,
    # 7 tuba, 8-9 slow strings, 10 cello, 11 timpani (GM programs;
    # +128 = bank 1 variation, +8*128 = bank 8 variation).
    setup(0, 0.42, 0.95); setup(1, 0.58, 0.85, 0.04)
    setup(2, 0.50, 0.70, -0.03); setup(3, 0.50, 0.55)
    setup(4, 0.34, 0.80); setup(5, 0.66, 0.80)
    setup(6, 0.40, 0.75); setup(7, 0.55, 0.90)
    setup(8, 0.28, 0.50); setup(9, 0.72, 0.50)
    setup(10, 0.62, 0.55); setup(11, 0.50, 0.90)
    for start_b, beats, mel, pad, bass in phrase:
        swell = 0.85 + 0.35 * (start_b / total_beats)
        tvel = 88 * swell
        note(0, 56, start_b, beats, mel, tvel)
        note(1, 128 + 56, start_b, beats, mel, tvel * 0.82, jitter=0.018)
        note(2, 56, start_b, beats, mel, tvel * 0.62, jitter=0.022)
        note(3, 8 * 128 + 61, start_b, beats, mel - 12, 62 * swell,
             jitter=0.016)
        note(4, 128 + 60, start_b, beats, mel - 12, 74 * swell,
             jitter=0.020, legato=0.16)
        note(4, 60, start_b, beats, pad[0] - 12, 58 * swell,
             jitter=0.024, legato=0.18)
        note(5, 60, start_b, beats, pad[1] - 12, 58 * swell,
             jitter=0.024, legato=0.18)
        note(6, 57, start_b, beats, bass + 12, 72 * swell, jitter=0.016)
        note(7, 58, start_b, beats, bass, 84 * swell, jitter=0.014)
        note(8, 49, start_b, beats, pad[0], 44 * swell,
             jitter=0.030, legato=0.22)
        note(9, 49, start_b, beats, pad[1], 44 * swell,
             jitter=0.030, legato=0.22)
        note(8, 49, start_b, beats, mel, 34 * swell,
             jitter=0.032, legato=0.22)
        note(10, 42, start_b, beats, bass + 12, 52 * swell,
             jitter=0.020, legato=0.16)
    for start_b, key, vel in timpani:
        note(11, 47, start_b, 1.2, key, vel, jitter=0.004, legato=0.4)
    events.sort(key=lambda e: e[0])
    return "".join("%.4f %s\n" % e for e in events)


def _anthem_samples_sf2(sf2, tsf_h, which="commune"):
    """Render the phrase with sampled instruments + hall reverb.

    Returns mono float samples at PCM_RATE, peak 0.9.
    Needs numpy and a C compiler; raises on any failure so the
    caller can fall back to the harmonic synth.
    """
    import shutil
    import numpy as np
    rate = 44100
    seconds = ANTHEM_SPECS[which][3]
    with tempfile.TemporaryDirectory() as td:
        src = os.path.join(td, "render.c")
        exe = os.path.join(td, "render")
        ev = os.path.join(td, "events.txt")
        raw = os.path.join(td, "dry.f32")
        with open(src, "w") as fh:
            fh.write(_ANTHEM_RENDER_C)
        shutil.copy(tsf_h, os.path.join(td, "tsf.h"))
        cc = shutil.which("cc") or shutil.which("gcc")
        if not cc:
            raise RuntimeError("no C compiler")
        subprocess.run([cc, "-O2", "-o", exe, src, "-lm"], check=True)
        with open(ev, "w") as fh:
            fh.write(_anthem_events(which))
        subprocess.run([exe, sf2, ev, raw, str(seconds), str(rate)],
                       check=True)
        dry = np.fromfile(raw, dtype=np.float32).reshape(-1, 2)
    dry = dry.astype(np.float64)
    # Hall reverb: stereo impulse responses of exponentially
    # decaying noise that darkens over time, plus cross-fed early
    # reflections, convolved with the dry render.
    ir_len = int(2.4 * rate)
    t = np.arange(ir_len) / rate
    rng = np.random.default_rng(7)
    irs = []
    for _ in range(2):
        noise = rng.standard_normal(ir_len)
        out = np.zeros(ir_len)
        coef = np.linspace(0.55, 0.06, ir_len)
        acc = 0.0
        for i in range(ir_len):
            acc += coef[i] * (noise[i] - acc)
            out[i] = acc
        env = np.exp(-3.2 * t) * (1.0 - np.exp(-t / 0.012))
        irs.append(out * env)
    irs = np.array(irs).T
    irs /= np.sqrt((irs ** 2).sum(axis=0))

    def conv(x, h):
        n = 1 << int(np.ceil(np.log2(len(x) + len(h))))
        return np.fft.irfft(np.fft.rfft(x, n) * np.fft.rfft(h, n), n)[:len(x)]

    wet = np.stack([conv(dry[:, 0], irs[:, 0]),
                    conv(dry[:, 1], irs[:, 1])], axis=1)
    for delay_ms, amp in [(23, 0.16), (41, 0.12), (67, 0.09), (103, 0.06)]:
        d = int(delay_ms / 1000 * rate)
        wet[d:] += amp * dry[:-d][:, ::-1]
    mix = dry + 0.42 * wet
    mix = mix / (np.abs(mix).max() or 1.0) * 0.9
    # The shipped clip is mono at PCM_RATE (encode_mp3 duplicates
    # it to stereo, mix.js upsamples the ADPCM copy).
    mono = mix.mean(axis=1)
    pos = np.arange(int(seconds * PCM_RATE)) * rate / PCM_RATE
    mono24 = np.interp(pos, np.arange(len(mono)), mono)
    mono24 = mono24 / (np.abs(mono24).max() or 1.0) * 0.9
    return [float(x) for x in mono24]


def anthem_samples(which="commune"):
    """Anthem phrase, sampled orchestra when the font is present.

    Set TAXI_ANTHEM_SF2 (GeneralUser-GS.sf2) and TAXI_TSF_H
    (TinySoundFont's tsf.h); otherwise the harmonic-synth version
    is used, which sounds noticeably more synthetic.
    """
    sf2 = os.environ.get("TAXI_ANTHEM_SF2", "")
    tsf_h = os.environ.get("TAXI_TSF_H", "")
    if sf2 and tsf_h and os.path.exists(sf2) and os.path.exists(tsf_h):
        try:
            return _anthem_samples_sf2(sf2, tsf_h, which)
        except Exception as exc:  # fall back rather than fail the build
            print("anthem: sampled render failed (%s), "
                  "using synth fallback" % exc)
    else:
        print("anthem: TAXI_ANTHEM_SF2/TAXI_TSF_H not set, "
              "using synth fallback")
    return _anthem_samples_synth(which)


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


def commune_jingle_samples():
    """Commune settlement jingle: Internationale fanfare notes,
    French announcement, short reprise."""
    def hz(midi):
        return 440.0 * 2 ** ((midi - 69) / 12.0)
    opening = fanfare([
        (0.00, 0.34, hz(74), 0.46), (0.26, 0.34, hz(74), 0.46),
        (0.52, 0.62, hz(74), 0.50), (1.14, 0.30, hz(71), 0.42),
        (1.44, 0.34, hz(67), 0.42), (1.70, 0.34, hz(67), 0.42),
        (1.96, 0.62, hz(66), 0.40), (1.96, 0.62, hz(62), 0.22),
    ])
    voice = decode_mono(synthesize(JINGLE_COMMUNE_KEY + "_v1", "fr",
                                   JINGLE_COMMUNE_TEXT, speed=105))
    voice = [x * 0.86 for x in voice]
    closing = fanfare([
        (0.00, 0.30, hz(76), 0.42), (0.24, 0.30, hz(74), 0.42),
        (0.48, 0.72, hz(79), 0.50), (0.48, 0.72, hz(67), 0.24),
        (0.48, 0.72, hz(62), 0.18),
    ])
    gap = [0.0] * int(0.14 * PCM_RATE)
    samples = opening + gap + voice + gap + closing
    peak = max(abs(x) for x in samples) or 1
    return [x / peak * 0.9 for x in samples]


def soviet_jingle_samples():
    """Soviet settlement jingle: the closing phrase (the tail)
    of the Soviet anthem render, faded in, no voice."""
    full = anthem_samples('soviet')
    tail = full[int(len(full) - 5.2 * PCM_RATE):]
    fade = int(0.35 * PCM_RATE)
    out = []
    for i, x in enumerate(tail):
        g = min(1.0, i / fade) if fade else 1.0
        out.append(x * g)
    peak = max(abs(x) for x in out) or 1
    return [x / peak * 0.9 for x in out]


def main():
    clip_entries, pcm_entries, text_entries = [], [], []
    entries = [(key, decode_mono(synthesize(key, lang, text)), text)
               for key, lang, text in LINES]
    entries.append((JINGLE_KEY, jingle_samples(), JINGLE_TEXT))
    entries.append((ANTHEM_KEY, anthem_samples('commune'), ANTHEM_TEXT))
    entries.append((SOVIET_ANTHEM_KEY, anthem_samples('soviet'),
                    SOVIET_ANTHEM_TEXT))
    entries.append((JINGLE_COMMUNE_KEY, commune_jingle_samples(),
                    JINGLE_COMMUNE_TEXT))
    entries.append((JINGLE_SOVIET_KEY, soviet_jingle_samples(),
                    JINGLE_SOVIET_TEXT))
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
