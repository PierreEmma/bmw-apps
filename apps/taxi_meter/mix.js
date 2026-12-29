'use strict';
/*
 * Coin / cut-in sounds mixed into the CarPlay music itself.
 *
 * BMW's app audio channels (OapGenericOverlay and the announcement
 * channel OapGenericInterrupt) play, but the car mutes both while
 * CarPlay sends audio (Active Sound, NamelsMissing/mgu-apps,
 * verified in a G21; see sound.js). The one path that sounds over
 * CarPlay music is the Equalizer DSP service's CarPlay filter
 * (libmgu_cp_live.so, loaded into the CarPlay process): it adds a
 * second stream to the music block by block. Active Sound feeds
 * its engine sound there; this module feeds short clips.
 *
 * Protocol (native/equalizer-dsp/mix.js upstream): connect to
 * /run/mgu-equalizer-dsp/mix.sock, one JSON handshake line
 * {protocol:1, format:'s16le', sampleRate:48000, channels:2,
 * source, gain}, then blocks of [u32 LE length][S16LE stereo PCM],
 * clock-paced a little ahead of real time. The filter reads a
 * fixed lag behind the write position and fades out when the
 * heartbeat goes stale, so each clip is wrapped in silence: a
 * short lead-in for the fade-in, a tail so the ring drains.
 *
 * Requirements on the car: Equalizer DSP 0.4.0+ installed (from
 * the namelsmissing/mgu-apps source) with the CarPlay switch on
 * in the Equalizer app, and the MGU restarted once so CarPlay
 * loads the filter. Without it this module simply reports
 * not-ready and sound.js falls back to the overlay channel.
 * Only sounds while CarPlay actually plays music - without music
 * there are no CarPlay writes to mix into. Siri, phone calls and
 * navigation prompts run on other PCMs and stay untouched.
 *
 * Only one mix writer at a time upstream: a new client replaces
 * the previous one. So before connecting we ask the DSP service
 * (control.sock, {op:'status'}) whether the filter is mixing and
 * whether another app (e.g. Active Sound) already writes; if so
 * we stay out instead of kicking it off.
 *
 * Clips are synthesized here with the same notes as the MP3s in
 * sound_clips.js (tools/make_sounds.py), rendered as 48 kHz PCM.
 * Node 8 compatible.
 */
var net = require('net');
var path = require('path');

var RATE = 48000;
var LEAD_MS = 60;        // pump this far ahead of real time
var TICK_MS = 10;
var HEAD_MS = 80;        // silence before the clip (filter fade-in)
var TAIL_MS = 550;       // silence after it (ring drain / fade-out)
var STATUS_MS = 2000;    // background status poll while started
var STATUS_TIMEOUT_MS = 1200;

var SEMI = { C: -9, D: -7, E: -5, F: -4, G: -2, A: 0, B: 2 };
function freq(note) {
  var semi = SEMI[note[0]];
  var rest = note.slice(1);
  if (rest[0] === '#') { semi += 1; rest = rest.slice(1); }
  semi += 12 * (parseInt(rest, 10) - 4);
  return 440 * Math.pow(2, semi / 12);
}

/* Same events as tools/make_sounds.py: [start, dur, note, amp, decay]. */
function eventsFor(base) {
  if (base === 'coin') {
    return { dur: 0.5, events: [[0, 0.09, 'B5', 0.8, 18],
      [0.08, 0.42, 'E6', 0.9, 7]] };
  }
  if (base === 'combo') {
    return { dur: 0.65, events: [[0, 0.16, 'E6', 0.8, 12],
      [0.09, 0.16, 'G6', 0.8, 12], [0.18, 0.4, 'B6', 0.9, 7],
      [0.27, 0.35, 'E7', 0.45, 8]] };
  }
  var timingSpec = timingEvents(base);
  if (timingSpec) return timingSpec;
  var slotSpec = slotEvents(base);
  if (slotSpec) return slotSpec;
  var m = /^cutin([1-5])$/.exec(base);
  if (!m) return null;
  var step = parseInt(m[1], 10) - 1;
  var shift = [0, 2, 4, 7, 12][step];
  var notes = ['C5', 'E5', 'G5', 'C6'].map(function (n) {
    return freq(n) * Math.pow(2, shift / 12);
  });
  var dur = step === 4 ? 1.9 : 1.45;
  var events = notes.map(function (f, i) {
    return [i * 0.13, 0.9, f, 0.85, 5];
  });
  events.push([0.52, dur - 0.52, notes[3], 0.7, 3.2]);
  events.push([0.52, dur - 0.52, notes[3] * 2, 0.3, 4]);
  if (step === 4) {
    notes.forEach(function (f) {
      events.push([0.78, dur - 0.78, f, 0.5, 2.6]);
    });
  }
  return { dur: dur, events: events };
}

/* Timing-event clips, same events as tools/make_sounds.py. */
function timingEvents(base) {
  if (base === 'timingalert') {
    return { dur: 0.55, events: [[0, 0.18, 'E6', 0.8, 10],
      [0.16, 0.18, 'E6', 0.8, 10], [0.32, 0.23, 'B6', 0.9, 8]] };
  }
  if (base === 'timingwin') {
    var events = ['C6', 'E6', 'G6', 'C7'].map(function (n, j) {
      return [j * 0.1, 0.8, n, 0.85, 5];
    });
    events.push([0.3, 0.9, 'E7', 0.4, 4]);
    return { dur: 1.2, events: events };
  }
  if (base === 'timinglose') {
    return { dur: 0.8, events: [[0, 0.4, 'A4', 0.5, 4],
      [0.24, 0.5, 'F4', 0.5, 3.5]] };
  }
  return null;
}

/* Slot clips, same events as tools/make_sounds.py: tick loop and
 * reel-stop thuds baked into one clip per outcome so the sound
 * stays in sync with the reels (stops at 1.2 / 2.0 / 3.0 s, a
 * reach holds the last reel to 3.4 s; see slot.js). */
function slotEvents(base) {
  var events = [], hi = true, t, step, i;
  function tick(at) {
    events.push([at, 0.05, hi ? 'E7' : 'B6', 0.35, 30]);
    hi = !hi;
  }
  function don(at, amp) {
    events.push([at, 0.35, 'C3', amp || 1, 9]);
    events.push([at, 0.2, 'G3', (amp || 1) * 0.5, 12]);
  }
  function ticks(t0, t1, gap) {
    for (t = t0; t < t1 - 0.001; t += gap) tick(Math.round(t * 1000) / 1000);
  }
  if (base === 'slotspin' || base === 'slotreach') {
    ticks(0, 1.2, 0.10); don(1.2);
    ticks(1.2, 2.0, 0.14); don(2.0, base === 'slotreach' ? 1.1 : 1);
    if (base === 'slotspin') {
      ticks(2.0, 3.0, 0.20); don(3.0, 0.8);
      return { dur: 3.1, events: events };
    }
    ['C6', 'D6', 'E6', 'G6', 'A6', 'C7'].forEach(function (n, j) {
      events.push([2.05 + j * 0.2, 0.35, n, 0.55, 6]);
    });
    t = 2.0; step = 0.12;
    while (t < 3.35) {
      tick(Math.round(t * 1000) / 1000);
      t += step;
      step = Math.max(0.05, step * 0.92);
    }
    don(3.4, 0.8);
    return { dur: 3.5, events: events };
  }
  if (base === 'slotwin') {
    ['C5', 'E5', 'G5', 'C6', 'E6', 'G6', 'C7'].forEach(function (n, j) {
      events.push([j * 0.11, 0.9, n, 0.85, 5]);
    });
    ['C6', 'E6', 'G6', 'C7'].forEach(function (n) {
      events.push([0.77, 1.4, n, 0.5, 2.6]);
    });
    var pings = ['E7', 'B6', 'G6', 'E6', 'B6', 'E7', 'G6', 'B6'];
    i = 0;
    for (t = 0.1; t < 2.0; t += 0.07) {
      events.push([Math.round(t * 1000) / 1000, 0.25,
        pings[i % pings.length], 0.3, 14]);
      i += 1;
    }
    return { dur: 2.2, events: events };
  }
  if (base === 'slotlose') {
    return { dur: 1.1, events: [[0, 0.5, 'E5', 0.55, 4],
      [0.28, 0.5, 'C5', 0.55, 4], [0.56, 0.55, 'A4', 0.5, 3.5]] };
  }
  if (base === 'revival') {
    /* Revival-chance riser, 0.9 s banner (slot.js). */
    ['C6', 'E6', 'G6', 'C7', 'E7'].forEach(function (n, j) {
      events.push([j * 0.14, 0.3, n, 0.6, 7]);
    });
    t = 0; step = 0.11;
    while (t < 0.85) {
      tick(Math.round(t * 1000) / 1000);
      t += step;
      step = Math.max(0.045, step * 0.88);
    }
    don(0.9, 0.9);
    return { dur: 1.0, events: events };
  }
  if (base === 'hyper') {
    /* Hyper chance: banner riser, then the third reel respins. */
    ['E6', 'G6', 'B6', 'E7'].forEach(function (n, j) {
      events.push([j * 0.16, 0.35, n, 0.65, 6]);
    });
    t = 0; step = 0.10;
    while (t < 0.68) {
      tick(Math.round(t * 1000) / 1000);
      t += step;
      step = Math.max(0.04, step * 0.86);
    }
    don(0.7, 1.1);
    ticks(0.7, 1.9, 0.22);
    don(1.9, 0.9);
    return { dur: 2.0, events: events };
  }
  if (base === 'payfare') {
    /* Settlement fanfare. */
    ['C5', 'E5', 'G5', 'C6', 'E6', 'G6'].forEach(function (n, j) {
      events.push([j * 0.14, 1.0, n, 0.85, 4.5]);
    });
    ['C6', 'E6', 'G6', 'C7'].forEach(function (n) {
      events.push([0.84, 1.5, n, 0.5, 2.4]);
    });
    var pings2 = ['E7', 'B6', 'G6', 'E6'];
    i = 0;
    for (t = 0.9; t < 2.1; t += 0.09) {
      events.push([Math.round(t * 1000) / 1000, 0.25,
        pings2[i % pings2.length], 0.28, 14]);
      i += 1;
    }
    return { dur: 2.4, events: events };
  }
  return null;
}

/* Render one clip key ('coin_on', 'cutin3_soft', ...) as S16LE
 * stereo PCM at 48 kHz, peak-normalised like the MP3s. The mix
 * sits before the car's volume stage, so the balance against the
 * music is set here: 'on' peaks a little hotter than the overlay
 * MP3 because CarPlay music itself runs near -14 dBFS RMS. */
var PEAK = { soft: 0.22, on: 0.6 };

/* Voice lines ride as IMA ADPCM mono 24 kHz (voice_clips.js,
 * tools/make_voices.py): decode, upsample x2 to the mix rate,
 * duplicate to stereo. Tables must match the encoder. */
var ADPCM_STEP = [7, 8, 9, 10, 11, 12, 13, 14, 16, 17, 19, 21, 23, 25,
  28, 31, 34, 37, 41, 45, 50, 55, 60, 66, 73, 80, 88, 97, 107, 118,
  130, 143, 157, 173, 190, 209, 230, 253, 279, 307, 337, 371, 408,
  449, 494, 544, 598, 658, 724, 796, 876, 963, 1060, 1166, 1282,
  1411, 1552, 1707, 1878, 2066, 2272, 2499, 2749, 3024, 3327, 3660,
  4026, 4428, 4871, 5358, 5894, 6484, 7132, 7845, 8630, 9493, 10442,
  11487, 12635, 13899, 15289, 16818, 18500, 20350, 22385, 24623,
  27086, 29794, 32767];
var ADPCM_INDEX = [-1, -1, -1, -1, 2, 4, 6, 8,
  -1, -1, -1, -1, 2, 4, 6, 8];
function renderVoice(base, level) {
  var data = require('./voice_clips').pcm[base];
  if (!data) return null;
  var bytes = Buffer.from(data.adpcm, 'base64');
  var samples = bytes.length * 2;
  var frames = Math.round(samples * RATE / data.rate);
  var pcm = Buffer.alloc(frames * 4);
  var pred = 0, idx = 0, gain = (PEAK[level] || PEAK.on) / 0.9;
  var prev = 0, cur = 0, nextAt = 0;
  for (var i = 0; i < frames; i++) {
    /* Linear interpolation between decoded samples. */
    var pos = i * data.rate / RATE;
    while (nextAt <= pos && nextAt < samples) {
      var byte = bytes[nextAt >> 1];
      var code = nextAt % 2 ? byte >> 4 : byte & 15;
      var step = ADPCM_STEP[idx];
      var delta = step >> 3;
      if (code & 4) delta += step;
      if (code & 2) delta += step >> 1;
      if (code & 1) delta += step >> 2;
      pred += code & 8 ? -delta : delta;
      pred = Math.max(-32768, Math.min(32767, pred));
      idx = Math.max(0, Math.min(88, idx + ADPCM_INDEX[code]));
      prev = cur;
      cur = pred / 32768;
      nextAt += 1;
    }
    var frac = pos - Math.floor(pos);
    var v = Math.max(-1, Math.min(1, (prev + (cur - prev) * frac) * gain));
    var s = Math.round(v * 32767);
    pcm.writeInt16LE(s, i * 4);
    pcm.writeInt16LE(s, i * 4 + 2);
  }
  return { pcm: pcm, ms: data.ms };
}

function renderClip(key) {
  var m = /^(.+)_(soft|on)$/.exec(key);
  if (!m) return null;
  if (m[1].indexOf('voice_') === 0) return renderVoice(m[1], m[2]);
  var spec = eventsFor(m[1]);
  if (!spec) return null;
  var frames = Math.round(spec.dur * RATE);
  var buf = new Float32Array(frames);
  spec.events.forEach(function (e) {
    var f = typeof e[2] === 'number' ? e[2] : freq(e[2]);
    var n0 = Math.floor(e[0] * RATE);
    var n1 = Math.min(frames, Math.floor((e[0] + e[1]) * RATE));
    for (var i = n0; i < n1; i++) {
      var t = (i - n0) / RATE;
      var env = Math.exp(-e[4] * t) * Math.min(1, t / 0.004);
      buf[i] += e[3] * env * (Math.sin(2 * Math.PI * f * t) +
        0.35 * Math.sin(4 * Math.PI * f * t) +
        0.14 * Math.sin(6 * Math.PI * f * t));
    }
  });
  var top = 0;
  for (var i = 0; i < frames; i++) {
    if (Math.abs(buf[i]) > top) top = Math.abs(buf[i]);
  }
  var gain = (PEAK[m[2]] || PEAK.on) / (top || 1);
  var pcm = Buffer.alloc(frames * 4);
  for (var j = 0; j < frames; j++) {
    var v = Math.max(-1, Math.min(1, buf[j] * gain));
    var s = Math.round(v * 32767);
    pcm.writeInt16LE(s, j * 4);
    pcm.writeInt16LE(s, j * 4 + 2);
  }
  return { pcm: pcm, ms: Math.round(spec.dur * 1000) };
}

function createMix(log, opts) {
  opts = opts || {};
  var runtime = opts.runtime || '/run/mgu-equalizer-dsp';
  var connect = opts.connect || function (p) { return net.connect(p); };
  var now = opts.now || Date.now;
  var cache = {};            // clip key -> rendered clip
  var status = null;         // last DSP status summary
  var statusAt = 0;
  var pollTimer = null;
  var run = null;            // in-flight clip stream

  function info(msg) { if (log) log.info('mix: ' + msg); }
  function warn(msg) { if (log) log.warn('mix: ' + msg); }

  function clip(key) {
    if (!cache[key]) cache[key] = renderClip(key);
    return cache[key];
  }

  /* Ask the DSP service: is the CarPlay filter mixing, and is
   * another app already the mix writer? Resolves a summary,
   * never rejects (absent service = not present). */
  function queryStatus() {
    return new Promise(function (resolve) {
      var sock, buf = '', done = false;
      function finish(summary) {
        if (done) return;
        done = true;
        clearTimeout(timer);
        try { sock.destroy(); } catch (e) { /* closed */ }
        status = summary;
        statusAt = now();
        resolve(summary);
      }
      var timer = setTimeout(function () {
        finish({ present: false, mixing: false, busy: false });
      }, STATUS_TIMEOUT_MS);
      if (timer.unref) timer.unref();
      try {
        sock = connect(path.join(runtime, 'control.sock'));
      } catch (e) {
        finish({ present: false, mixing: false, busy: false });
        return;
      }
      sock.on('connect', function () {
        sock.write(JSON.stringify({ op: 'status' }) + '\n');
      });
      sock.on('error', function () {
        finish({ present: false, mixing: false, busy: false });
      });
      sock.on('data', function (d) {
        buf += d.toString('utf8');
        var nl = buf.indexOf('\n');
        if (nl < 0) return;
        var r = null;
        try { r = JSON.parse(buf.slice(0, nl)); } catch (e) { /* bad */ }
        var st = r && r.ok ? r.data : null;
        if (!st) {
          finish({ present: false, mixing: false, busy: false });
          return;
        }
        var cp = st.carplay, f = cp && cp.filter;
        var mix = st.mix || {};
        finish({
          present: true,
          version: st.version || null,
          enabled: !!(cp && cp.enabled),
          mixing: !!(f && f.mix_state === 2),
          busy: !!(mix.active && mix.source &&
            mix.source !== 'taxi_meter'),
          busySource: mix.active ? mix.source || null : null
        });
      });
    });
  }

  /* Synchronous readiness from the last poll: the filter is
   * mixing CarPlay music right now and nobody else writes. */
  function ready() {
    return !!(status && status.present && status.mixing &&
      !status.busy && now() - statusAt < STATUS_MS * 3);
  }

  function start() {
    if (pollTimer) return;
    queryStatus();
    pollTimer = setInterval(queryStatus, STATUS_MS);
    if (pollTimer.unref) pollTimer.unref();
  }

  function stop() {
    if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
    if (run) {
      clearInterval(run.timer);
      try { run.sock.destroy(); } catch (e) { /* closed */ }
      run = null;
    }
    status = null;
  }

  /* Stream one clip into the mix. Resolves when the tail has
   * been pumped; rejects when the service is absent, another app
   * writes, or the handshake is refused - the caller then falls
   * back to the overlay channel. */
  function play(key) {
    var c = clip(key);
    if (!c) return Promise.reject(new Error('unknown clip ' + key));
    if (run) return Promise.reject(new Error('mix busy'));
    return queryStatus().then(function (st) {
      if (!st.present) throw new Error('Equalizer DSP not running');
      if (st.busy) {
        throw new Error('mix held by ' + (st.busySource || 'another app'));
      }
      return stream(c);
    });
  }

  function stream(c) {
    return new Promise(function (resolve, reject) {
      var head = Math.round(HEAD_MS * RATE / 1000);
      var tail = Math.round(TAIL_MS * RATE / 1000);
      var clipFrames = c.pcm.length / 4;
      var total = head + clipFrames + tail;
      var sock = connect(path.join(runtime, 'mix.sock'));
      var r = run = { sock: sock, timer: null, produced: 0, t0: 0,
        ready: false, buf: '' };
      var settled = false;
      function fail(e) {
        if (settled) return;
        settled = true;
        clearInterval(r.timer);
        try { sock.destroy(); } catch (err) { /* closed */ }
        if (run === r) run = null;
        reject(e);
      }
      function frameAt(i) {
        // PCM bytes for frame i of head+clip+tail, silence outside.
        if (i < head || i >= head + clipFrames) return null;
        return (i - head) * 4;
      }
      function pump() {
        if (run !== r || !r.ready || sock.destroyed) return;
        var due = Math.floor((now() - r.t0 + LEAD_MS) * RATE / 1000);
        if (due > total) due = total;
        while (r.produced < due) {
          var n = Math.min(due - r.produced, 960);
          var pcm = Buffer.alloc(n * 4);
          for (var i = 0; i < n; i++) {
            var at = frameAt(r.produced + i);
            if (at !== null) c.pcm.copy(pcm, i * 4, at, at + 4);
          }
          var headBuf = Buffer.alloc(4);
          headBuf.writeUInt32LE(pcm.length, 0);
          sock.write(Buffer.concat([headBuf, pcm]));
          r.produced += n;
        }
        if (r.produced >= total && !settled) {
          settled = true;
          clearInterval(r.timer);
          // Give the service a moment to take the last blocks,
          // then close; the filter fades on the stale heartbeat.
          setTimeout(function () {
            try { sock.destroy(); } catch (e) { /* closed */ }
            if (run === r) run = null;
          }, 120);
          info('mixed clip (' + c.ms + ' ms) into CarPlay');
          resolve();
        }
      }
      sock.on('error', function (e) {
        fail(new Error('mix socket: ' + (e && e.message || e)));
      });
      sock.on('close', function () {
        if (!settled) fail(new Error('mix socket closed early'));
      });
      sock.on('connect', function () {
        sock.write(JSON.stringify({ protocol: 1, format: 's16le',
          sampleRate: RATE, channels: 2, source: 'taxi_meter',
          gain: 1 }) + '\n');
      });
      sock.on('data', function (d) {
        if (r.ready) return;
        r.buf += d.toString('utf8');
        var nl = r.buf.indexOf('\n');
        if (nl < 0) return;
        var reply = null;
        try { reply = JSON.parse(r.buf.slice(0, nl)); } catch (e) { /* bad */ }
        if (!reply || !reply.ok) {
          fail(new Error('DSP service refused the mix stream'));
          return;
        }
        r.ready = true;
        r.t0 = now();
        pump();
        r.timer = setInterval(pump, TICK_MS);
        if (r.timer.unref) r.timer.unref();
      });
    });
  }

  return {
    start: start,
    stop: stop,
    play: play,
    ready: ready,
    queryStatus: queryStatus,
    state: function () {
      return { status: status, ready: ready(), streaming: !!run };
    }
  };
}

module.exports = {
  createMix: createMix,
  renderClip: renderClip,
  RATE: RATE
};
