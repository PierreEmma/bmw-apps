'use strict';
var assert = require('assert');
var fs = require('fs');
var os = require('os');
var sound = require('../apps/taxi_meter/sound');
var clips = require('../apps/taxi_meter/sound_clips');

/* Clip choice. */
assert.strictEqual(sound.clipForFareUp(1, 'on'), 'coin_on');
assert.strictEqual(sound.clipForFareUp(4, 'soft'), 'coin_soft');
assert.strictEqual(sound.clipForFareUp(5, 'on'), 'combo_on');
assert.strictEqual(sound.clipForFareUp(10, 'soft'), 'combo_soft');
assert.strictEqual(sound.clipForFareUp(1, 'off'), null);
assert.strictEqual(sound.clipForMilestone(1000, 'on'), 'cutin1_on');
assert.strictEqual(sound.clipForMilestone(2500, 'on'), 'cutin2_on');
assert.strictEqual(sound.clipForMilestone(5000, 'soft'), 'cutin3_soft');
assert.strictEqual(sound.clipForMilestone(7500, 'on'), 'cutin4_on');
assert.strictEqual(sound.clipForMilestone(10000, 'on'), 'cutin5_on');
assert.strictEqual(sound.clipForMilestone(3000, 'on'), null);
assert.strictEqual(sound.clipForMilestone(1000, 'off'), null);
assert.strictEqual(sound.clipForAnthem('on'), 'voice_anthem_on');
assert.strictEqual(sound.clipForAnthem('soft', 'commune'), 'voice_anthem_soft');
assert.strictEqual(sound.clipForAnthem('on', 'soviet'),
  'voice_anthem_soviet_on');
assert.strictEqual(sound.clipForAnthem('soft', 'communist'),
  'voice_anthem_soviet_soft');
assert.strictEqual(sound.clipForAnthem('off'), null);
assert.strictEqual(sound.clipForSlot('spin', 'on'), 'slotspin_on');
assert.strictEqual(sound.clipForSlot('reach', 'soft'), 'slotreach_soft');
assert.strictEqual(sound.clipForSlot('win', 'on'), 'slotwin_on');
assert.strictEqual(sound.clipForSlot('lose', 'on'), 'slotlose_on');
assert.strictEqual(sound.clipForSlot('win', 'off'), null);
assert.strictEqual(sound.clipForSlot('bogus', 'on'), null);
assert.strictEqual(sound.clipForSlot('revival', 'on'), 'revival_on');
assert.strictEqual(sound.clipForSlot('revival', 'soft'), 'revival_soft');
assert.strictEqual(sound.clipForPay('on'), 'payfare_on');
assert.strictEqual(sound.clipForPay('soft'), 'payfare_soft');
assert.strictEqual(sound.clipForPay('off'), null);
assert.strictEqual(sound.clipForJingle('on'), 'voice_jingle_on');
assert.strictEqual(sound.clipForJingle('soft'), 'voice_jingle_soft');
assert.strictEqual(sound.clipForJingle('off'), null);
/* Settlement jingle follows the meter style: English announcement
 * for dopamine, French for Commune, instrumental for Soviet. */
assert.strictEqual(sound.clipForJingle('on', 'dopa'), 'voice_jingle_on');
assert.strictEqual(sound.clipForJingle('on', 'commune'),
  'voice_jingle_commune_on');
assert.strictEqual(sound.clipForJingle('soft', 'soviet'),
  'voice_jingle_soviet_soft');
assert.strictEqual(sound.clipForJingle('on', 'communist'),
  'voice_jingle_soviet_on');
assert.strictEqual(sound.clipForJingle('off', 'commune'), null);
assert.strictEqual(sound.clipForSlot('hyper', 'on'), 'hyper_on');
assert.strictEqual(sound.clipForSlot('hyper', 'soft'), 'hyper_soft');
assert.ok(clips.hyper_on, 'hyper clip bundled');
/* Voice lines: picked by injected random, level suffix applied. */
assert.strictEqual(sound.clipForVoice('start', 'on', function () { return 0; }),
  'voice_start1_on');
assert.strictEqual(sound.clipForVoice('start', 'soft', function () { return 0.999; }),
  'voice_start10_soft', 'rare line at the tail');
assert.strictEqual(sound.clipForVoice('pay', 'on', function () { return 0; }),
  'voice_pay1_on');
assert.strictEqual(sound.clipForVoice('start', 'off', function () { return 0; }),
  null);
assert.strictEqual(sound.clipForVoice('bogus', 'on', function () { return 0; }),
  null);
var voiceClips = require('../apps/taxi_meter/voice_clips');
Object.keys(voiceClips.clips).forEach(function (k) {
  assert.ok(voiceClips.clips[k].ms > 500 && voiceClips.clips[k].mp3.length > 1000,
    'voice clip ' + k);
});
assert.ok(clips.revival_on && clips.payfare_on, 'new clips bundled');

/* Every clip is a real MP3 (ID3 or frame sync) with a sane length. */
Object.keys(clips).forEach(function (key) {
  var data = Buffer.from(clips[key].mp3, 'base64');
  assert.ok(data.length > 4000, key + ' too small');
  assert.ok(data.slice(0, 3).toString() === 'ID3' ||
    (data[0] === 0xff && (data[1] & 0xe0) === 0xe0), key + ' not MP3');
  assert.ok(clips[key].ms >= 400 && clips[key].ms <= 3600, key + ' ms');
});

/* Fake car: AudioManager + overlay player, recording the call
 * order. The verified sequence is playFile first, connect after. */
function fakeCar(opts) {
  opts = opts || {};
  var calls = [];
  var connections = opts.connections || [];
  var signals = {
    proxy: function (iface, instance) {
      calls.push(['proxy', instance]);
      return Promise.resolve({ iface: iface, instance: instance });
    },
    call: function (proxy, method, args) {
      calls.push([method, args]);
      if (method === 'getListMainSources') {
        return Promise.resolve({ amError: 'E_OK', listMainSources: [
          { name: 'OAPGenericOverlay', sourceID: 1048 },
          { name: 'OAPGenericInterrupt', sourceID: 1047 },
          { name: 'CarPlayMedia', sourceID: 1001 }] });
      }
      if (method === 'getListMainSinks') {
        return Promise.resolve({ amError: 'E_OK', listMainSinks: [
          { name: 'MediaSink_Front', sinkID: 2001 }] });
      }
      if (method === 'getListMainConnections') {
        return Promise.resolve({ amError: 'E_OK',
          listMainConnections: connections.slice() });
      }
      if (method === 'connect') {
        if (opts.connectFails) return Promise.reject(new Error('no answer'));
        connections.push({ mainConnectionID: 77, sourceID: args.sourceID,
          sinkID: args.sinkID, connectionState: 'CS_CONNECTED' });
        return Promise.resolve({ amError: 'E_OK', mainConnectionID: 77 });
      }
      if (method === 'disconnect') {
        connections = connections.filter(function (c) {
          return c.mainConnectionID !== args.mainConnectionID;
        });
        return Promise.resolve({ amError: 'E_OK' });
      }
      if (method === 'playFile') {
        if (opts.playFails) {
          return Promise.resolve({ EntError: 'ITEM_UNPLAYABLE' });
        }
        // The file must exist and be world-readable for the
        // media engine (another user).
        var st = fs.statSync(args.path);
        assert.ok(st.size > 4000, 'clip file written');
        assert.strictEqual(st.mode & 0o444, 0o444, 'clip world-readable');
        return Promise.resolve({ EntError: 'OK' });
      }
      if (method === 'sendButtonEvent') {
        return Promise.resolve({ EntError: 'OK' });
      }
      return Promise.reject(new Error('unexpected ' + method));
    }
  };
  return { signals: signals, calls: calls,
    connections: function () { return connections; } };
}

function methods(car) {
  return car.calls.map(function (c) { return c[0]; });
}
function tick() {
  return new Promise(function (resolve) { setImmediate(resolve); });
}
function settle() {
  var p = Promise.resolve();
  for (var i = 0; i < 12; i++) p = p.then(tick);
  return p;
}

var realNow = Date.now;
var now = 1000000;
Date.now = function () { return now; };

var car = fakeCar();
var s = sound.createSound(car.signals, null, { tmpDir: os.tmpdir() });

/* First fare-up: playFile, then connect (never the reverse). */
s.fareUp(1, 'on');
settle().then(function () {
  var m = methods(car);
  assert.ok(m.indexOf('playFile') !== -1, 'playFile called');
  assert.ok(m.indexOf('playFile') < m.indexOf('connect'),
    'playFile before connect: ' + m.join(','));
  assert.strictEqual(s.state().owner, 77);
  assert.ok(car.calls.some(function (c) {
    return c[0] === 'playFile' && /coin_on\.mp3$/.test(c[1].path);
  }), 'coin clip played');

  /* A coin inside the busy window / minimum gap is dropped. */
  var before = methods(car).filter(function (x) {
    return x === 'playFile';
  }).length;
  s.fareUp(2, 'on');
  return settle().then(function () {
    assert.strictEqual(methods(car).filter(function (x) {
      return x === 'playFile';
    }).length, before, 'overlapping coin dropped');

    /* A cut-in during the coin queues and plays after it, reusing
     * the connection (no second connect). */
    s.cutin(2500, 'on');
    assert.strictEqual(s.state().pending, 'cutin2_on');
    now += 1000; // coin (500 ms + 250) is over
    return new Promise(function (resolve) { setTimeout(resolve, 900); });
  });
}).then(function () {
  return settle();
}).then(function () {
  assert.ok(car.calls.some(function (c) {
    return c[0] === 'playFile' && /cutin2_on\.mp3$/.test(c[1].path);
  }), 'queued cut-in played');
  assert.strictEqual(methods(car).filter(function (x) {
    return x === 'connect';
  }).length, 1, 'connection reused');

  /* stop() stops the player and disconnects only our link. */
  return s.stop();
}).then(function () {
  assert.ok(methods(car).indexOf('disconnect') !== -1, 'disconnected');
  assert.strictEqual(car.connections().length, 0);
  assert.strictEqual(s.state().owner, null);

  /* Media app already routed the source: play, never connect or
   * disconnect someone else's link. */
  var car2 = fakeCar({ connections: [
    { mainConnectionID: 55, sourceID: 1048, sinkID: 2001,
      connectionState: 'CS_CONNECTED' }] });
  var s2 = sound.createSound(car2.signals, null, { tmpDir: os.tmpdir() });
  now += 5000;
  s2.fareUp(1, 'soft');
  return settle().then(function () {
    assert.strictEqual(s2.state().foreign, true);
    assert.strictEqual(methods(car2).indexOf('connect'), -1);
    return s2.stop();
  }).then(function () {
    assert.strictEqual(methods(car2).indexOf('disconnect'), -1,
      'foreign link left alone');
    assert.strictEqual(car2.connections().length, 1);
  });
}).then(function () {
  /* Another app holds the overlay source: stay quiet, no connect. */
  var car3 = fakeCar({ connections: [
    { mainConnectionID: 56, sourceID: 1048, sinkID: 9999,
      connectionState: 'CS_CONNECTED' }] });
  var s3 = sound.createSound(car3.signals, null, { tmpDir: os.tmpdir() });
  now += 5000;
  s3.cutin(1000, 'on');
  return settle().then(function () {
    assert.strictEqual(methods(car3).indexOf('playFile'), -1);
    assert.strictEqual(methods(car3).indexOf('connect'), -1);
    assert.strictEqual(s3.state().failures, 1);
  });
}).then(function () {
  /* Unconfirmed connect disables sound for the session. */
  var car4 = fakeCar({ connectFails: true });
  var s4 = sound.createSound(car4.signals, null, { tmpDir: os.tmpdir() });
  now += 60000;
  s4.fareUp(1, 'on');
  return settle().then(function () {
    assert.strictEqual(s4.state().disabled, true);
    var n = car4.calls.length;
    now += 60000;
    s4.cutin(10000, 'on');
    return settle().then(function () {
      assert.strictEqual(car4.calls.length, n, 'disabled stays silent');
    });
  });
}).then(function () {
  /* Interrupt channel: announcement instance + source 1047. */
  var car5 = fakeCar();
  var s5 = sound.createSound(car5.signals, null,
    { tmpDir: os.tmpdir(), channel: 'interrupt' });
  now += 60000;
  s5.fareUp(1, 'on');
  return settle().then(function () {
    assert.ok(car5.calls.some(function (c) {
      return c[0] === 'proxy' && c[1] === 'OapGenericInterrupt';
    }), 'interrupt player instance');
    assert.ok(car5.calls.some(function (c) {
      return c[0] === 'connect' && c[1].sourceID === 1047;
    }), 'interrupt source connected');
    assert.strictEqual(s5.state().channel, 'interrupt');
    return s5.stop();
  });
}).then(function () {
  /* Auto channel: CarPlay mix ready -> mix, no overlay playFile;
   * mix not ready -> overlay as before. */
  var mixed = [];
  var fakeMix = {
    ready: function () { return true; },
    play: function (key) { mixed.push(key); return Promise.resolve(); }
  };
  var car6 = fakeCar();
  var s6 = sound.createSound(car6.signals, null,
    { tmpDir: os.tmpdir(), channel: 'auto', mix: fakeMix });
  now += 60000;
  s6.fareUp(1, 'on');
  return settle().then(function () {
    assert.deepStrictEqual(mixed, ['coin_on']);
    assert.strictEqual(methods(car6).indexOf('playFile'), -1,
      'no overlay clip while mixing');
    fakeMix.ready = function () { return false; };
    now += 60000;
    s6.fareUp(2, 'on');
    return settle();
  }).then(function () {
    assert.ok(methods(car6).indexOf('playFile') !== -1,
      'overlay fallback when mix not ready');
    return s6.stop();
  });
}).then(function () {
  /* Mix failure mid-clip falls back to overlay, not silence. */
  var fakeMix2 = {
    ready: function () { return true; },
    play: function () { return Promise.reject(new Error('busy')); }
  };
  var car7 = fakeCar();
  var s7 = sound.createSound(car7.signals, null,
    { tmpDir: os.tmpdir(), channel: 'carplay', mix: fakeMix2 });
  now += 60000;
  s7.cutin(1000, 'on');
  return settle().then(function () {
    assert.ok(car7.calls.some(function (c) {
      return c[0] === 'playFile' && /cutin1_on\.mp3$/.test(c[1].path);
    }), 'cut-in fell back to overlay');
    return s7.stop();
  });
}).then(function () {
  /* Slot sequence: spin clip runs, a fare-up coin during it is
   * dropped, the win clip queues tight behind the spin (no
   * 800 ms coin gap, no +250 ms pad) and plays at its end. */
  var car8 = fakeCar();
  var s8 = sound.createSound(car8.signals, null, { tmpDir: os.tmpdir() });
  now += 60000;
  var t0 = now;
  s8.slot('reach', 'on');
  return settle().then(function () {
    assert.ok(car8.calls.some(function (c) {
      return c[0] === 'playFile' && /slotreach_on\.mp3$/.test(c[1].path);
    }), 'reach clip played');
    s8.fareUp(3, 'on');            // coin during the spin: dropped
    s8.slot('win', 'on');          // queued onto the reveal
    assert.strictEqual(s8.state().pending, 'slotwin_on');
    now = t0 + 3500;               // spin clip over (timer is real-time)
    return new Promise(function (resolve) { setTimeout(resolve, 3700); });
  }).then(function () {
    return settle();
  }).then(function () {
    assert.ok(car8.calls.some(function (c) {
      return c[0] === 'playFile' && /slotwin_on\.mp3$/.test(c[1].path);
    }), 'win clip played after spin');
    assert.ok(!car8.calls.some(function (c) {
      return c[0] === 'playFile' && /coin_on\.mp3$/.test(c[1].path);
    }), 'coin during spin dropped');
    return s8.stop();
  });
}).then(function () {
  Date.now = realNow;
  console.log('sound.test.js: all passed');
}).catch(function (e) {
  Date.now = realNow;
  console.error(e);
  process.exit(1);
});
