'use strict';
/*
 * Offline preview: runs the real main.js against stub mgu/car modules
 * but the real kit Recorder, drives a demo trip, and rasterises frames
 * through the kit's own software playback (record.play into canvas.js),
 * so glyph-atlas text - including the Japanese labels - is drawn
 * exactly as the software path draws it.
 *
 *   node tools/preview.js
 *     preview/taxi-{tokyo,paris,london,moscow}.png  Yazaki style, four cities
 *     preview/taxi-dopa.png               dopamine style
 *     preview/taxi-cutin.png              dopamine style, 2,500 yen cut-in
 *     preview/taxi-flash.png              dopamine style, cut-in screen flash
 *     preview/taxi-slot-reach.png         slot reach, last reel crawling
 *     preview/taxi-slot-hyper.png         hyper chance banner after 775
 *     preview/taxi-slot-revival.png       revival chance banner at 2,500
 *     preview/taxi-slot-win.png           revival spin stopped on 777
 *     preview/taxi-slot-discount.png      fare after the slot discount
 *     preview/taxi-timing.png             timing event (random fare)
 *     preview/taxi-timing-step.png        timing chain, second command
 *     preview/taxi-timing-success.png     timing event succeeded
 *     preview/taxi-timing-tilt.png        timing event, tilt command
 *     preview/taxi-result.png             settlement result (dopamine)
 *     preview/taxi-result-yazaki.png      settlement result (Yazaki)
 *     preview/taxi-soviet.png             Soviet style (Russian)
 *     preview/taxi-soviet-slot.png        Soviet ration lottery
 *     preview/taxi-commune.png            Commune style (French)
 *     preview/taxi-commune-slot.png       Commune ration lottery
 *     preview/taxi-commune-result.png     distribution statement
 * The two gauges (distance / low-speed time) show on every frame.
 */
var Module = require('module'), path = require('path'), fs = require('fs');
var ROOT = path.join(__dirname, '..');
var rec = require(path.join(ROOT, 'kit/runtime/record'));
var Canvas = require(path.join(ROOT, 'kit/runtime/canvas')).Canvas;
var logic = require(path.join(ROOT, 'apps/taxi_meter/logic'));

var fakeNow = 0;
var realNow = Date.now;
Date.now = function () { return fakeNow; };

/* When does the demo drive cross 2,500 yen? Simulate the same trip
 * logic.js runs in the app, so the cut-in frame lands mid-cut-in. */
function cutinSecond() {
  var trip = logic.createTrip({});
  var t0 = new Date(2026, 11, 28, 12, 0, 0).getTime();
  trip.press('jissha', t0);
  trip.poll(t0);
  for (var s = 0; s < 3600; s += 0.5) {
    trip.sample(t0 + s * 1000, logic.demoSpeed(s), true);
    var ev = trip.poll(t0 + s * 1000);
    for (var i = 0; i < ev.length; i++) {
      if (ev[i].type === 'milestone' && ev[i].milestone.at === 2500) return s;
    }
  }
  return 600;
}

/* When does the demo drive reach the random timing threshold?
 * With the slot off and the first gap draw pinned at 0.5 the
 * threshold is the initial 500 yen + 2,500 = 3,000 yen. Mirrors
 * the app feed exactly (500 ms steps, demo speed by elapsed). */
function timingSecond() {
  var trip = logic.createTrip({
    timingRandom: function () { return 0.5; }
  });
  trip.setTimingEnabled(true);
  var t0 = new Date(2026, 11, 28, 12, 0, 0).getTime();
  trip.press('jissha', t0);
  trip.poll(t0);
  for (var step = 1; step < 7200; step++) {
    var now = t0 + step * 500;
    trip.sample(now, logic.demoSpeed(step * 0.5), true);
    var ev = trip.poll(now);
    for (var i = 0; i < ev.length; i++) {
      if (ev[i].type === 'timing') return step * 0.5;
    }
  }
  return 600;
}

function runScenario(style, driveSeconds, frames, randomSeq, opts) {
  fakeNow = new Date(2026, 11, 28, 12, 0, 0).getTime();
  var clicks = {}, intervalCb = null, loopFn = null, lastRec = null;
  var settings = {
    city: 'tokyo', fxEur: 173.7, fxGbp: 207.2, fxRub: 1.98, pickupYen: 500,
    demoProfile: true, theme: 'm_tricolour', layout: 'full',
    renderer: 'auto', demo: 'on', meterStyle: style, ambientLed: false,
    screenFlash: 'on', sound: 'off',
    slotMachine: !(opts && opts.slotMachine === false),
    timingEvent: !(opts && opts.timingEvent === false)
  };
  var ccuHandler = null;
  var ctx = {
    ui: {
      onClick: function (id, fn) { clicks[id] = fn; },
      image: function (n, cv) { lastRec = cv; return Promise.resolve(); }
    },
    settings: {
      get: function (k) { return settings[k]; },
      set: function (k, v) { settings[k] = v; },
      onChange: function () {}
    },
    log: { info: function () {}, warn: function (m) { console.error('warn', m); } },
    canvas: function (w, h) { var r = new rec.Recorder(w, h); r.own = true; return r; },
    loop: function (n, f, fn) { loopFn = fn; },
    hideButton: function () {},
    theme: function () { return {}; },
    signals: {
      proxy: function () { return Promise.reject(new Error('preview')); },
      watch: function (iface, inst, handlers) {
        if (handlers && handlers.statusRotaryEncoderState) {
          ccuHandler = handlers.statusRotaryEncoderState;
        }
        return Promise.resolve({ proxy: null, error: 'preview' });
      },
      set: function () { return Promise.resolve(); },
      on: function () { return Promise.resolve(); },
      onAvailable: function () { return Promise.resolve(); }
    },
    onPanic: function () {}
  };
  var stubs = {
    './kit/mgu': { run: function (s) { s.start(ctx); } },
    './kit/car': function () {
      this.onSample = function () {};
      this.data = function () { return { speed: 38, demo: true }; };
    }
  };
  var orig = Module._load;
  Module._load = function (r) {
    if (stubs[r]) return stubs[r];
    return orig.apply(this, arguments);
  };
  var origSI = global.setInterval;
  global.setInterval = function (cb) { intervalCb = cb; return { unref: function () {} }; };
  ['main.js', 'logic.js', 'fare.js', 'ambient.js', 'flash.js',
   'slot.js', 'timing.js', 'sound.js', 'mix.js', 'sound_clips.js',
   'voice.js', 'voice_clips.js'].forEach(function (f) {
    delete require.cache[path.join(ROOT, 'apps/taxi_meter', f)];
  });
  /* Deterministic slot spins: lose by default, or follow the
   * caller's sequence (win/lose per milestone). */
  var seq = (randomSeq || []).slice();
  Math.random = function () { return seq.length ? seq.shift() : 0.9; };
  require(path.join(ROOT, 'apps/taxi_meter/main.js'));
  global.setInterval = origSI;
  Module._load = orig;

  clicks.BTN_ACTION(); // vacant -> hired
  var steps = Math.floor(driveSeconds * 2);
  for (var s = 0; s < steps; s++) {
    fakeNow += 500;
    if (intervalCb) intervalCb();
  }
  frames.forEach(function (frame) {
    if (frame.cityClicks) {
      for (var c = 0; c < frame.cityClicks; c++) clicks.BTN_PAGE();
    }
    if (frame.payClick) clicks.BTN_ACTION(); // hired -> pay (result)
    if (frame.advanceMs) fakeNow += frame.advanceMs;
    /* Feed FrontCCU states (knob counter / push) to the app. */
    (frame.ccu || []).forEach(function (state) {
      if (ccuHandler) ccuHandler(state);
    });
    loopFn();
    if (!frame.file) return; // input-only frame, nothing to save
    var keys = (lastRec.targets || []).map(function (t) { return t.key; });
    console.log(frame.file, 'targets', keys.join(','));
    if (/slot-(reach|hyper|revival|win)|result|timing/.test(frame.file)) {
      /* A panel covers the meter face: no city tab / bottom /
       * fare target may be registered under it, or the kit draws
       * the controller focus ring over the panel. */
      var covered = keys.filter(function (k) {
        return k.indexOf('city-') === 0 || k.indexOf('bottom-') === 0
          || k === 'fare-city' || k === 'slot-overlay'
          || k === 'timing-overlay';
      });
      if (covered.length) {
        throw new Error(frame.file + ': covered targets registered: '
          + covered.join(','));
      }
    }
    var cv = new Canvas(1600, 520);
    rec.play(lastRec.words(), cv);
    fs.writeFileSync(path.join(ROOT, 'preview', frame.file), cv.png());
    console.log(frame.file, 'words', lastRec.words().length,
      'atlases', Array.from(lastRec.atlases), 'images', Array.from(lastRec.images));
  });
}

runScenario('yazaki', 1170, [
  { file: 'taxi-tokyo.png' },
  { file: 'taxi-paris.png', cityClicks: 1 },
  { file: 'taxi-london.png', cityClicks: 1 },
  { file: 'taxi-moscow.png', cityClicks: 1 }
]);
runScenario('dopa', 1170, [{ file: 'taxi-dopa.png' }]);
var cs = cutinSecond();
console.log('2500 yen cut-in at demo second', cs);
/* The slot spins every 500 yen (timing event off for this
 * scenario, so 2,500 still spins): lose at 1,000 / 1,500 / 2,000,
 * land 775 at 2,500 (reach, then the hyper-chance third-reel
 * respin misses too), then win the revival spin, so the frames
 * show the reels spinning, the reach crawl, the hyper banner,
 * the revival banner, 777, then the discounted fare and the
 * settlement result. Frame times follow slot.timeline: reveal
 * 3.4 s, hyper banner to 4.1 s, hyper stop 5.3 s, revival
 * banner to 6.2 s, revival reveal 8.4 s. */
var lose = [0.9, 0.1, 0.3, 0.5];
runScenario('dopa', cs, [
  { file: 'taxi-flash.png', advanceMs: 80 },
  { file: 'taxi-cutin.png', advanceMs: 520 },
  { file: 'taxi-slot-reach.png', advanceMs: 2000 },
  { file: 'taxi-slot-hyper.png', advanceMs: 1100 },
  { file: 'taxi-slot-revival.png', advanceMs: 2100 },
  { file: 'taxi-slot-win.png', advanceMs: 2800 },
  { file: 'taxi-slot-discount.png', advanceMs: 900 },
  { file: 'taxi-result.png', payClick: true, advanceMs: 100 }
], lose.concat(lose, lose, [0.9, 0.1, 0.1, 0.5, 0.9, 0.5, 0.1]),
  { timingEvent: false });

/* Timing event at a random fare: slot off for this scenario,
 * first gap draw 0.5 puts the threshold at 3,000 yen (no
 * countdown on screen; the next gap is drawn as it fires),
 * then a three-command chain (count draw
 * 0): turn right (0.25), press (0), tilt up (0.55). Frames show
 * the first command, the second with one progress dot filled,
 * then the success banner. A second run picks a two-command
 * chain starting with tilt up. */
function ccu(k, pb, df) {
  return { frontRotaryEncoderOperation: k,
    frontRotaryEncoderPushButton: pb || 0,
    frontRotaryEncoderDeflection: df || 0 };
}
var ts = timingSecond();
console.log('random timing event at demo second', ts);
runScenario('dopa', ts, [
  { file: 'taxi-timing.png', advanceMs: 100, ccu: [ccu(100)] },
  { file: 'taxi-timing-step.png', advanceMs: 600, ccu: [ccu(102)] },
  { advanceMs: 600, ccu: [ccu(102, 1)] },
  { file: 'taxi-timing-success.png', advanceMs: 600,
    ccu: [ccu(102, 0, 1)] }
], [0.5, 0.9, 0, 0.25, 0, 0.55], { slotMachine: false });
runScenario('dopa', ts, [
  { file: 'taxi-timing-tilt.png', advanceMs: 100, ccu: [ccu(100)] },
  { advanceMs: 600, ccu: [ccu(100, 0, 1)] }
], [0.5, 0.9, 0.9, 0.55, 0], { slotMachine: false });
runScenario('yazaki', 1170, [
  { file: 'taxi-result-yazaki.png', payClick: true, advanceMs: 100 }
]);
/* Soviet style (Russian labels) and Commune style (French
 * labels, tricolore band): red faces, the 2,500-yen cut-in band
 * with its ration lottery (timing event off so the slot spins
 * there), and the settlement statement. */
runScenario('soviet', 1170, [{ file: 'taxi-soviet.png' },
  { file: 'taxi-soviet-moscow.png', cityClicks: 3 }]);
runScenario('soviet', cs, [
  { file: 'taxi-soviet-slot.png', advanceMs: 600 }
], lose.concat(lose, lose, [0.1]), { timingEvent: false });
runScenario('commune', 1170, [{ file: 'taxi-commune.png' }]);
runScenario('commune', cs, [
  { file: 'taxi-commune-slot.png', advanceMs: 600 },
  { file: 'taxi-commune-result.png', payClick: true, advanceMs: 100 }
], lose.concat(lose, lose, [0.1]), { timingEvent: false });
Date.now = realNow;
