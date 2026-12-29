'use strict';
var assert = require('assert');
var fs = require('fs');
var net = require('net');
var os = require('os');
var path = require('path');
var mixMod = require('../apps/taxi_meter/mix');

/* Clip rendering: 48 kHz stereo S16LE, sane peaks, silence-free
 * attack, unknown keys rejected. */
var coin = mixMod.renderClip('coin_on');
assert.strictEqual(coin.ms, 500);
assert.strictEqual(coin.pcm.length, 48000 * 0.5 * 4);
var peak = 0;
for (var i = 0; i < coin.pcm.length; i += 2) {
  peak = Math.max(peak, Math.abs(coin.pcm.readInt16LE(i)));
}
assert.ok(peak > 15000 && peak <= 20000, 'coin_on peak ' + peak);
var soft = mixMod.renderClip('coin_soft');
var softPeak = 0;
for (var j = 0; j < soft.pcm.length; j += 2) {
  softPeak = Math.max(softPeak, Math.abs(soft.pcm.readInt16LE(j)));
}
assert.ok(softPeak < peak, 'soft quieter than on');
assert.strictEqual(mixMod.renderClip('cutin5_on').ms, 1900);
assert.strictEqual(mixMod.renderClip('revival_on').ms, 1000);
assert.strictEqual(mixMod.renderClip('payfare_on').ms, 2400);
assert.ok(mixMod.renderClip('payfare_soft').pcm.length > 0);
assert.strictEqual(mixMod.renderClip('hyper_on').ms, 2000);
assert.ok(mixMod.renderClip('hyper_soft').pcm.length > 0);
/* Voice lines decode from ADPCM for the CarPlay mix. */
var voiceMix = mixMod.renderClip('voice_start1_on');
assert.ok(voiceMix && voiceMix.ms > 2000, 'voice clip renders');
assert.ok(Math.abs(voiceMix.pcm.length / 4 / 48 - voiceMix.ms) < 5,
  'pcm frames match ms');
var voicePeak = 0;
for (var vi = 0; vi < voiceMix.pcm.length; vi += 2) {
  voicePeak = Math.max(voicePeak, Math.abs(voiceMix.pcm.readInt16LE(vi)));
}
assert.ok(voicePeak > 8000 && voicePeak <= 32767,
  'voice is audible, not clipped: ' + voicePeak);
assert.ok(mixMod.renderClip('voice_pay3_soft').pcm.length > 0);
assert.strictEqual(mixMod.renderClip('voice_nope_on'), null);
assert.strictEqual(mixMod.renderClip('nope_on'), null);
assert.strictEqual(mixMod.renderClip('coin_off'), null);

/* Fake Equalizer DSP service: control.sock answers status,
 * mix.sock takes the handshake and framed PCM like upstream. */
function fakeDsp(statusData) {
  var dir = fs.mkdtempSync(path.join(os.tmpdir(), 'taxi-mix-'));
  var received = { handshake: null, frames: 0, peak: 0, blocks: 0 };
  var control = net.createServer(function (sock) {
    var buf = '';
    sock.on('data', function (d) {
      buf += d.toString('utf8');
      if (buf.indexOf('\n') < 0) return;
      sock.end(JSON.stringify({ ok: true, data: statusData }) + '\n');
    });
  });
  var mixServer = net.createServer(function (sock) {
    var pending = Buffer.alloc(0), hello = false, length = null;
    sock.on('data', function (chunk) {
      pending = pending.length ? Buffer.concat([pending, chunk]) : chunk;
      if (!hello) {
        var nl = pending.indexOf(10);
        if (nl < 0) return;
        received.handshake = JSON.parse(
          pending.slice(0, nl).toString('utf8'));
        pending = pending.slice(nl + 1);
        hello = true;
        sock.write(JSON.stringify(
          { ok: true, protocol: 1, capacity: 32768, rate: 48000 }) + '\n');
      }
      for (;;) {
        if (length === null) {
          if (pending.length < 4) return;
          length = pending.readUInt32LE(0);
          pending = pending.slice(4);
        }
        if (pending.length < length) return;
        var block = pending.slice(0, length);
        pending = pending.slice(length);
        length = null;
        received.blocks += 1;
        received.frames += block.length / 4;
        for (var k = 0; k < block.length; k += 2) {
          received.peak = Math.max(received.peak,
            Math.abs(block.readInt16LE(k)));
        }
      }
    });
  });
  return new Promise(function (resolve) {
    control.listen(path.join(dir, 'control.sock'), function () {
      mixServer.listen(path.join(dir, 'mix.sock'), function () {
        resolve({ dir: dir, received: received,
          close: function () { control.close(); mixServer.close(); } });
      });
    });
  });
}

var mixing = { version: '0.4.2',
  carplay: { enabled: true, filter: { mix_state: 2 } },
  mix: { active: false, source: '' } };

fakeDsp(mixing).then(function (dsp) {
  var mix = mixMod.createMix(null, { runtime: dsp.dir });
  return mix.queryStatus().then(function (st) {
    assert.strictEqual(st.present, true);
    assert.strictEqual(st.mixing, true);
    assert.strictEqual(st.busy, false);
    assert.strictEqual(mix.ready(), true);
    return mix.play('coin_on');
  }).then(function () {
    var r = dsp.received;
    assert.strictEqual(r.handshake.protocol, 1);
    assert.strictEqual(r.handshake.format, 's16le');
    assert.strictEqual(r.handshake.sampleRate, 48000);
    assert.strictEqual(r.handshake.channels, 2);
    assert.strictEqual(r.handshake.source, 'taxi_meter');
    /* head silence + 500 ms clip + tail silence, clock-paced */
    var expect = Math.round((80 + 500 + 550) * 48);
    assert.ok(Math.abs(r.frames - expect) < 960,
      'frames ' + r.frames + ' vs ' + expect);
    assert.ok(r.peak > 15000, 'clip audible in stream, peak ' + r.peak);
    assert.ok(r.blocks > 5, 'framed blocks');
    mix.stop();
    dsp.close();
  });
}).then(function () {
  /* Another app (Active Sound) already writes: never steal. */
  var busy = { version: '0.4.2',
    carplay: { enabled: true, filter: { mix_state: 2 } },
    mix: { active: true, source: 'active_sound' } };
  return fakeDsp(busy).then(function (dsp) {
    var mix = mixMod.createMix(null, { runtime: dsp.dir });
    return mix.queryStatus().then(function (st) {
      assert.strictEqual(st.busy, true);
      assert.strictEqual(mix.ready(), false);
      return mix.play('coin_on').then(function () {
        throw new Error('should have refused');
      }, function (e) {
        assert.ok(/active_sound/.test(e.message), e.message);
        assert.strictEqual(dsp.received.handshake, null,
          'never connected to mix.sock');
      });
    }).then(function () { mix.stop(); dsp.close(); });
  });
}).then(function () {
  /* No DSP service: not present, play rejects for fallback. */
  var mix = mixMod.createMix(null,
    { runtime: path.join(os.tmpdir(), 'taxi-mix-absent-xyz') });
  return mix.queryStatus().then(function (st) {
    assert.strictEqual(st.present, false);
    assert.strictEqual(mix.ready(), false);
    return mix.play('coin_on').then(function () {
      throw new Error('should have rejected');
    }, function () { /* expected */ });
  }).then(function () { mix.stop(); });
}).then(function () {
  console.log('mix.test.js: all passed');
}).catch(function (e) {
  console.error(e);
  process.exit(1);
});
