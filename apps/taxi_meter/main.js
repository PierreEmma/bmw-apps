'use strict';
/**
 * Taxi Meter - a Japanese taxi meter (Yazaki TD II-66 style) on the
 * iDrive screen, with Paris, London and Moscow fare modes.
 *
 * Distance is integrated from the vehicle speed signal
 * (Vehicle2.statusCarSpeed2, read-only via kit/car.js); the four
 * city meters run on the same drive at once and the display switches
 * between them. Fare rules live in fare.js, trip state in logic.js.
 *
 * Japanese labels are glyph-atlas text from the small Japanese atlas
 * in kit/fonts/japanese.json (tools/make_japanese_atlas.py): the
 * kit's CJK atlas does not carry the kanji a Japanese meter needs,
 * and pixel-image sprites do not reach the Store renderer (its
 * native dialect refuses image uploads; see that tool's header).
 */
var mgu = require('./kit/mgu');
var Car = require('./kit/car');
var logic = require('./logic');
var ambientMod = require('./ambient');
var flashMod = require('./flash');
var soundMod = require('./sound');
var mixMod = require('./mix');
var slotMod = require('./slot');
var timingMod = require('./timing');

var W = 1600, H = 520;

var COL = {
  body: '#17181c', bodyEdge: '#33363e', screen: '#05070a',
  blue: '#14406e', blueDark: '#0d2c52', labelBlue: '#1c5fa8',
  red: '#b03a2e', redLit: '#e05548', grey: '#3a3f47', greyDark: '#22262d',
  green: '#37c978', greenLight: '#9be15d',
  cream: '#dfe6ef', creamEdge: '#aeb9c8', lit: '#f5b942',
  ink: '#112233', white: '#ffffff', dim: '#9fb6cc', gold: '#ffd76a'
};


/* ---- Japanese labels ----
 * Glyph-atlas text (kit/fonts/japanese.json). cv.text takes a
 * baseline; a kanji em box sits 0.875em above it and 0.125em below,
 * so the baseline for a label centred at cy is cy + 0.375 * size.
 * The bg argument is kept at call sites for readability; glyph text
 * blends over whatever is already drawn. */
function drawLabel(cv, text, size, cx, cy, fg, bg) {
  cv.text(text, cx, cy + size * 0.375, size, fg,
    { align: 'center', font: 'japanese', literal: true });
}

/* Dopamine mode colour: hue (degrees) -> #rrggbb, full saturation. */
function hueColor(h, light) {
  h = ((h % 360) + 360) % 360;
  var l = light == null ? 0.55 : light;
  var c = (1 - Math.abs(2 * l - 1));
  var x = c * (1 - Math.abs((h / 60) % 2 - 1));
  var m = l - c / 2, r = 0, g = 0, b = 0;
  if (h < 60) { r = c; g = x; } else if (h < 120) { r = x; g = c; }
  else if (h < 180) { g = c; b = x; } else if (h < 240) { g = x; b = c; }
  else if (h < 300) { r = x; b = c; } else { r = c; b = x; }
  function hex(v) {
    var n = Math.round((v + m) * 255).toString(16);
    return n.length < 2 ? '0' + n : n;
  }
  return '#' + hex(r) + hex(g) + hex(b);
}

mgu.run({
  start: function (ctx) {
    var ui = ctx.ui, settings = ctx.settings, log = ctx.log;
    var car = new Car(ctx, ['speed']);
    var trip = logic.createTrip({
      pickupYen: settings.get('pickupYen'),
      fxEur: settings.get('fxEur'),
      fxGbp: settings.get('fxGbp'),
      fxRub: settings.get('fxRub')
    });
    trip.trip.city = logic.normalizeCity(settings.get('city'));

    var lastSpeed = null, lastDemo = false;

    /* Dopamine mode: cut-in overlay state and the cabin LED. */
    var cutin = null; // { milestone, slot, startedAtMs }
    var cutinQueue = []; // milestones crossed mid-cut-in, shown next
    /* Timing event at random fare intervals (timing.js): the
     * run on screen, events queued behind a slot / cut-in band,
     * and the last FrontCCU state for decoding knob edges. */
    var timingRun = null;
    var timingQueue = [];
    var ccuPrev = null;
    var winFlashAtMs = 0; // slot win reveal, for the gold flash
    /* True while a slot / timing / result panel covers the meter
     * face: targets under the panel are not registered, so the
     * kit's controller focus ring cannot be drawn over the panel
     * at a covered tab/button (the Paris-tab frame seen on the
     * slot and result screens). Set at the top of draw(). */
    var overlayActive = false;
    var fareFlashAt = null; // { combo, atMs } for the screen flash
    var ambient = ambientMod.createAmbient(ctx.signals, log);
    var ambientStarted = false;
    /* CarPlay mix: while CarPlay music plays the car mutes the
     * app audio channels, so clips are mixed into the music via
     * the Equalizer DSP service when it is present (mix.js). */
    var mix = mixMod.createMix(log);
    var sound = soundMod.createSound(ctx.signals, log, {
      mix: mix,
      channel: function () {
        return settings.get('soundChannel') || 'auto';
      }
    });
    /* The old single 'communist' setting value carries over to
     * the Soviet face. */
    function style() {
      var v = settings.get('meterStyle') || 'dopa';
      return v === 'communist' ? 'soviet' : v;
    }
    function dopa() { return style() === 'dopa'; }
    function sov() { return style() === 'soviet'; }
    function fr() { return style() === 'commune'; }
    function comm() { return sov() || fr(); }
    /* Label picker for the three festive faces: French on the
     * Commune face, Russian on the Soviet face, Japanese else. */
    function T(frText, ruText, jpText) {
      return fr() ? frText : sov() ? ruText : jpText;
    }
    /* Dopamine, Soviet and Commune share the party machinery
     * (cut-ins, slot, timing event, flash, LED, sound, voices);
     * only the face and the words differ. */
    function festive() { return dopa() || comm(); }
    function soundLevel() { return festive() ? settings.get('sound') || 'on' : 'off'; }
    function syncLed() {
      trip.setSlotEnabled(festive() && settings.get('slotMachine') !== false);
      trip.setTimingEnabled(festive()
        && settings.get('timingEvent') !== false);
      var on = festive() && settings.get('ambientLed') !== false;
      if (on && !ambientStarted) { ambientStarted = true; ambient.start(); }
      /* Soviet/Commune alternates two slots (red/gold intent; the
       * palette itself is the car's) instead of the rainbow. */
      ambient.setCycling(on, comm() ? [1, 5] : null);
      if (soundLevel() === 'off') { sound.stop(); mix.stop(); }
      else mix.start();
    }
    if (settings.onChange) settings.onChange(syncLed);
    if (ctx.onPanic) ctx.onPanic(function (on) {
      if (on) { ambient.setCycling(false); sound.stop(); mix.stop(); }
    });
    function cutinBandMs(c) {
      if (!c.slot) return 1600;
      return slotMod.bandMsFor(c.slot);
    }
    function later(ms, fn) {
      var t = setTimeout(fn, ms);
      if (t.unref) t.unref();
    }
    /* One band: a cut-in milestone (big, with words) or a plain
     * 500-yen slot mark (smaller). The slot spin/reach clip
     * carries the tick loop and reel-stop thuds in sync; win/lose
     * lands on the reveal. A losing 2,500-yen spin gets the
     * revival banner, its riser, a second spin and its result. */
    function startCutin(e, nowMs) {
      var milestone = e.type === 'milestone' ? e.milestone : null;
      if (milestone && comm()) {
        milestone = logic.milestoneFor(style(), milestone.at) || milestone;
      }
      cutin = {
        milestone: milestone,
        at: milestone ? milestone.at : e.at,
        slot: e.slot, startedAtMs: nowMs
      };
      if (!festive()) return;
      ambient.flash(milestone ? milestone.slot : 9);
      if (!e.slot) {
        sound.cutin(milestone.at, soundLevel());
        return;
      }
      /* Sound schedule follows slot.timeline: spin/reach clip,
       * hyper-chance banner + third-reel respin on a 77x miss,
       * revival banner + second spin at 2,500-yen marks (which
       * can itself hyper), win/lose on the final reveal. A hyper
       * win is the final reveal; a hyper miss that still has a
       * revival coming stays quiet until that result. */
      var slot = e.slot;
      var tl = slotMod.timeline(slot);
      function reveal(win, delayMs) {
        later(delayMs, function () {
          if (!festive()) return;
          if (win) {
            winFlashAtMs = Date.now();
            ambient.flash(5);
            sound.slot('win', soundLevel());
          } else {
            sound.slot('lose', soundLevel());
          }
        });
      }
      function hyperSounds(hyper, rec, nextFollows) {
        later(hyper.bannerAt, function () {
          if (!festive()) return;
          ambient.flash(1);
          sound.slot('hyper', soundLevel());
        });
        if (rec.hyper.win || !nextFollows) {
          reveal(rec.hyper.win, hyper.stopAt);
        }
      }
      sound.slot(slotMod.isReach(slot.reels) ? 'reach' : 'spin',
        soundLevel());
      if (tl.hyper) hyperSounds(tl.hyper, slot, !!tl.revival);
      else if (!tl.revival) reveal(slot.win, tl.revealAt);
      if (tl.revival) {
        later(tl.revival.bannerAt, function () {
          if (!festive()) return;
          ambient.flash(1);
          sound.slot('revival', soundLevel());
        });
        later(tl.revival.spinAt, function () {
          if (!festive()) return;
          sound.slot(slotMod.isReach(slot.revival.reels)
            ? 'reach' : 'spin', soundLevel());
        });
        if (tl.revival.hyper) {
          hyperSounds(tl.revival.hyper, slot.revival, false);
        } else {
          reveal(slot.revival.win, tl.revival.revealAt);
        }
      }
    }
    /* Timing event: starts once any slot / cut-in band on
     * screen is done, a chain of controller commands against
     * the clock, a revival try on a miss. Success banks the
     * reward in logic.js. */
    function timingOn() {
      return festive() && settings.get('timingEvent') !== false;
    }
    function startTiming(at, nowMs) {
      if (!timingOn() || trip.trip.mode !== 'jissha') return;
      timingRun = timingMod.createRun(at, Math.random, nowMs);
      ambient.flash(9);
      sound.timing('alert', soundLevel());
    }
    function onTimingPhase(phase, nowMs) {
      if (!phase || !festive()) return;
      if (phase === 'step') {
        /* One command of the chain cleared: a short alert for
         * the next command now on screen. */
        ambient.flash(9);
        sound.timing('alert', soundLevel());
      } else if (phase === 'success') {
        trip.bankTimingSuccess(timingRun ? timingRun.rewardYen : 0);
        winFlashAtMs = nowMs;
        ambient.flash(5);
        sound.timing('win', soundLevel());
        pollEvents(nowMs);
      } else if (phase === 'revival') {
        /* The miss itself (wrong input or timeout) gets the lose
         * sound first; the revival tease queues behind it. */
        ambient.flash(1);
        sound.timing('lose', soundLevel());
        sound.slot('revival', soundLevel());
      } else if (phase === 'revivalStart') {
        sound.timing('alert', soundLevel());
      } else if (phase === 'missed') {
        sound.timing('lose', soundLevel());
      }
    }
    /* Advance the run (timeout, revival banner, result hold) and
     * start a queued mark once the screen is free. Called from
     * the feed and from render, so transitions land on a frame. */
    function pollTiming(nowMs) {
      if (timingRun) {
        onTimingPhase(timingRun.poll(nowMs), nowMs);
        if (timingRun.done(nowMs)) timingRun = null;
      }
      if (!timingRun && timingQueue.length && !cutinQueue.length
          && (!cutin || nowMs - cutin.startedAtMs >= cutinBandMs(cutin))) {
        startTiming(timingQueue.shift(), nowMs);
      }
    }
    /* The controller itself: FrontCCU state (knob counter, push,
     * tilt) watched directly - build.py puts the interface in
     * every app's manifest. The kit also uses it for focus
     * navigation, so meter actions are absorbed while a run is
     * on screen (pressMeter / cycle / bottom buttons check). */
    function onCcuState(v) {
      var action = timingMod.decode(ccuPrev, v);
      ccuPrev = action.state;
      if (!timingRun || !festive()) return;
      var nowMs = Date.now();
      onTimingPhase(timingRun.input(action, nowMs), nowMs);
      render();
    }
    if (ctx.signals && ctx.signals.watch) {
      try {
        var watchP = ctx.signals.watch(
          'de.bmw.infotainment.controlelements.FrontCCU', '1',
          { statusRotaryEncoderState: onCcuState }, log);
        if (watchP && watchP.catch) {
          watchP.catch(function (e) {
            log.warn('timing: controller watch: '
              + (e && e.message || e));
          });
        }
      } catch (e) {
        log.warn('timing: controller watch: ' + (e && e.message || e));
      }
    }
    function handleEvents(events, nowMs) {
      events.forEach(function (e) {
        if (e.type === 'milestone' || e.type === 'slot') {
          /* A band crossed while another is still spinning - or
           * while a timing event runs - queues behind it instead
           * of stomping the reels / the commands. */
          if (timingRun || timingQueue.length
              || (cutin && nowMs - cutin.startedAtMs < cutinBandMs(cutin))) {
            cutinQueue.push(e);
          } else {
            startCutin(e, nowMs);
          }
        }
        if (e.type === 'timing') {
          /* Behind any slot / cut-in band (queued ones too), and
           * behind a run already on screen, so the panels never
           * overlap. */
          if (timingRun || cutinQueue.length || (cutin
              && nowMs - cutin.startedAtMs < cutinBandMs(cutin))) {
            timingQueue.push(e.at);
          } else {
            startTiming(e.at, nowMs);
          }
        }
        if (e.type === 'fareUp' && festive()) {
          fareFlashAt = { combo: e.combo, atMs: nowMs };
          // A band in the same poll gets its own sound instead of
          // the coin, so the two never stack.
          var band = events.some(function (x) {
            return x.type === 'milestone' || x.type === 'slot'
              || x.type === 'timing';
          });
          if (!band) sound.fareUp(e.combo, soundLevel());
        }
      });
    }
    function pollEvents(nowMs) { handleEvents(trip.poll(nowMs), nowMs); }
    car.onSample(function (d) {
      if (typeof d.speed === 'number') lastSpeed = d.speed;
      lastDemo = !!d.demo;
    }, function () { lastSpeed = null; });

    function currentSpeed(nowMs) {
      var d = car.data();
      var demo = !!d.demo;
      if (demo && settings.get('demoProfile')) {
        var elapsed = trip.trip.startedAtMs
          ? (nowMs - trip.trip.startedAtMs) / 1000 : 0;
        return { kmh: logic.demoSpeed(elapsed), demo: true };
      }
      var kmh = typeof d.speed === 'number' ? d.speed : lastSpeed;
      return { kmh: kmh, demo: demo };
    }

    /* Feed the meters twice a second with the held speed: the car
     * only notifies on change, and low-speed time must keep charging
     * at a standstill. fare.js integrates by timestamp, so repeated
     * samples of the same speed are exact. */
    var feed = setInterval(function () {
      var now = Date.now();
      var s = currentSpeed(now);
      if (s.kmh != null) trip.sample(now, s.kmh, s.demo);
      pollEvents(now);
      if (cutinQueue.length && !timingRun &&
          (!cutin || now - cutin.startedAtMs >= cutinBandMs(cutin))) {
        startCutin(cutinQueue.shift(), now);
      }
      pollTiming(now);
      syncLed();
    }, 500);
    if (feed.unref) feed.unref();

    /* ---------- actions ---------- */
    function setCity(city) {
      if (timingRun) return;
      trip.trip.city = city;
      settings.set('city', city);
      render();
    }
    function cycle(dir) {
      if (timingRun) return; // knob press absorbed by the event
      setCity(trip.cycleCity(dir));
    }
    /* Press a meter button; entering pay plays the settlement
     * fanfare (dopamine mode; the sound setting still applies). */
    function pressMeter(action) {
      /* While a timing event runs, controller presses belong to
       * it: the kit moves focus with the knob and a press would
       * otherwise land on whatever button is focused. */
      if (timingRun) return;
      var before = trip.trip.mode;
      if (action === 'main') trip.pressMain(Date.now());
      else trip.press(action, Date.now());
      var voiceOn = festive() && settings.get('voiceLines') !== false;
      if (before !== 'jissha' && trip.trip.mode === 'jissha'
          && voiceOn) {
        /* Random hired line (voice.js weights, one rare line);
         * Soviet/Commune gets its anthem phrase first (Soviet
         * anthem opening / L'Internationale refrain closing),
         * then a plan-flavoured line behind it. */
        if (comm()) sound.anthem(soundLevel(), style());
        if (!sov()) {
          sound.voice(fr() ? 'startComm' : 'start', soundLevel());
        }
      }
      if (before !== 'shiharai' && trip.trip.mode === 'shiharai') {
        cutin = null;
        cutinQueue = [];
        timingRun = null;
        timingQueue = [];
        if (festive()) {
          winFlashAtMs = Date.now();
          ambient.flash(5);
          if (settings.get('settlementJingle') !== false) {
            /* Arrival-announcement jingle instead of the plain
             * fanfare + thank-you line. */
            sound.jingle(soundLevel(), style());
          } else {
            sound.pay(soundLevel());
            /* Queued behind the fanfare, never stacked on it. */
            if (voiceOn && !sov()) sound.voice(fr() ? 'payComm' : 'pay', soundLevel());
          }
        }
      }
      pollEvents(Date.now());
      render();
    }
    ui.onClick('BTN_ACTION', function () { pressMeter('main'); });
    ui.onClick('BTN_PAGE', function () { cycle(1); });
    ui.onClick('BTN_PREV', function () { cycle(-1); });
    if (ctx.hideButton) {
      // Where the kit runs the screen, the meter's own buttons do the
      // work; elsewhere the HMI bar buttons above remain.
      ctx.hideButton('BTN_ACTION');
      ctx.hideButton('BTN_PAGE');
      ctx.hideButton('BTN_PREV');
    }

    /* ---------- drawing ---------- */
    function target(cv, x, y, w, h, run, key) {
      if (overlayActive && key && (key.indexOf('city-') === 0
          || key.indexOf('bottom-') === 0 || key === 'fare-city'
          || key === 'slot-overlay' || key === 'timing-overlay')) {
        return;
      }
      if (cv.own && cv.target) cv.target(x, y, w, h, run, key, 10);
    }

    function sideButton(cv, x, y, w, h, jp, latin, bg, active, run, key) {
      cv.roundRect(x, y, w, h, 12, bg);
      cv.strokeRoundRect(x, y, w, h, 12, 2, active ? COL.gold : COL.bodyEdge);
      if (jp) drawLabel(cv, jp, 46, x + w / 2, y + h / 2, COL.white, bg);
      else cv.text(latin, x + w / 2, y + h / 2 + 16, 40, COL.white,
        { align: 'center', font: 'bold', literal: true });
      target(cv, x, y, w, h, run, key);
    }

    function bottomButton(cv, x, y, w, h, jp, latin, lit, run, key, dopaBg) {
      var bg = dopaBg || (lit ? COL.lit : COL.cream);
      var fg = dopaBg ? COL.white : COL.ink;
      cv.roundRect(x, y, w, h, 16, bg);
      cv.strokeRoundRect(x, y, w, h, 16, dopaBg ? 4 : 2,
        dopaBg ? (lit ? '#ffee00' : COL.white) : COL.creamEdge);
      if (jp) drawLabel(cv, jp, jp.length > 10 ? 22 : jp.length > 7 ? 26 : 32,
        x + w / 2, y + h / 2, fg, bg);
      else cv.text(latin, x + w / 2, y + h / 2 + 9, 24, fg,
        { align: 'center', font: 'bold', literal: true });
      target(cv, x, y, w, h, run, key);
    }

    function cityTabs(cv, view, nowMs) {
      var names = [['tokyo', 'TOKYO'], ['paris', 'PARIS'],
        ['london', 'LONDON'], ['moscow', 'MOSCOW']];
      var x = 48;
      names.forEach(function (n, i) {
        var on = view.city === n[0];
        var w = n[0] === 'moscow' ? 158 : n[0] === 'london' ? 138 : 118;
        var bg = dopa() ? hueColor(nowMs / 20 + i * 120, on ? 0.5 : 0.3)
          : comm() ? (on ? '#a81218' : '#4a0d10')
          : on ? COL.labelBlue : COL.greyDark;
        cv.roundRect(x, 112, w, 40, 8, bg);
        if ((dopa() || comm()) && on) {
          cv.strokeRoundRect(x, 112, w, 40, 8, 3, comm() ? '#d4af37' : '#ffee00');
        }
        cv.text(n[1], x + w / 2, 139, 23, on || festive() ? COL.white : COL.dim,
          { align: 'center', font: 'bold', literal: true });
        (function (city, bx, bw) {
          target(cv, bx, 112, bw, 40, function () { setCity(city); }, 'city-' + city);
        })(n[0], x, w);
        x += w + 8;
      });
      if (festive()) {
        /* combo / level / next slot, right of the four city tabs
         * (which end at x=604): one right-aligned line, small
         * enough that the long Russian / French words stay clear
         * of the MOSCOW tab and the right edge. */
        var comboText = view.combo + T(' Solidarité Nv.', ' Единство ур.', 'コンボ Lv.')
          + view.level;
        var headText = comboText;
        if (view.fares) {
          /* Next slot spin only. The timing event fires at a
           * random fare and deliberately gets no countdown, so
           * its moment cannot be anticipated. */
          var mark = view.nextSlotMark;
          var rest = mark - view.fares.tokyo;
          headText += comm()
            ? ' · ' + T('Loterie ', 'Лотерея ', '')
              + logic.fmtYen(mark) + ' \u00a5 · '
              + T('reste ', 'осталось ', '')
              + logic.fmtYen(rest) + ' \u00a5'
            : ' · 次スロット' + logic.fmtYen(mark) + '円 残り'
              + logic.fmtYen(rest) + '円';
        }
        drawLabel(cv, headText, headText.length > 44 ? 20 : 22, 875, 132,
          comm() ? '#ffd76a' : '#ffee00', null);
      }
      if (view.demo && !festive()) {
        cv.text('DEMO', 1120, 140, 26, COL.gold,
          { align: 'right', font: 'bold', literal: true });
      }
    }

    /* Cut-in / slot overlay. With the slot on, the machine takes
     * over most of the meter face (~70% of the screen): three big
     * white reels side by side, the fare kept small at the top,
     * the physical buttons on the right left visible and usable.
     * Cut-ins, plain 500-yen marks and the revival spin all use
     * the same big panel. With the slot off, a cut-in is the old
     * slanted band with its words. */
    function drawBand(cv, nowMs, view) {
      var age = nowMs - cutin.startedAtMs;
      var bandMs = cutinBandMs(cutin);
      if (age > bandMs) { cutin = null; return; }
      var m = cutin.milestone;
      var slot = cutin.slot;
      var bg = m ? m.bg : comm() ? '#8f0f14' : '#4a0072';
      var bg2 = m ? m.bg2 : comm() ? '#d4af37' : '#ff00c8';
      /* Which segment of slot.timeline is on screen: the first
       * spin, a hyper-chance banner / third-reel respin after a
       * 77x miss, the revival banner / second spin, or that
       * spin's own hyper chance. Reels stop left, middle, right
       * in every full spin; a hyper respin moves only the third. */
      var tl = slot ? slotMod.timeline(slot) : null;
      var reels = slot && slot.reels;
      var stops = tl ? tl.stops : null;
      var spinAge = age;
      var banner = null;      // 'hyper' | 'revival' | null
      var hyperSpinning = false;
      var inRevival = !!(tl && tl.revival && age >= tl.revival.bannerAt);
      if (tl && tl.hyper && age >= tl.hyper.bannerAt && !inRevival) {
        if (age < tl.hyper.spinAt) {
          banner = 'hyper';
          stops = [0, 0, 0];
        } else {
          hyperSpinning = true;
          reels = slot.hyper.reels;
          stops = [0, 0, tl.hyper.stopAt];
          spinAge = age - tl.hyper.spinAt;
        }
      }
      if (inRevival) {
        var rv = tl.revival;
        if (age < rv.spinAt) {
          banner = 'revival';
          reels = slot.hyper ? slot.hyper.reels : slot.reels;
          stops = [0, 0, 0];
        } else if (rv.hyper && age >= rv.hyper.bannerAt) {
          if (age < rv.hyper.spinAt) {
            banner = 'hyper';
            reels = slot.revival.reels;
            stops = [0, 0, 0];
          } else {
            hyperSpinning = true;
            reels = slot.revival.hyper.reels;
            stops = [0, 0, rv.hyper.stopAt];
            spinAge = age - rv.hyper.spinAt;
          }
        } else {
          reels = slot.revival.reels;
          stops = rv.stops;
          spinAge = age - rv.spinAt;
        }
      }
      var revealAt = tl ? tl.finalRevealAt : 0;
      var reach = !!(slot && !banner && !hyperSpinning
        && slotMod.isReach(reels) && age >= stops[1] && age < stops[2]);
      var bandBg = comm()
        ? (banner || hyperSpinning || reach
          ? (Math.floor(age / 160) % 2 ? '#a81218' : '#6d0a0f') : bg)
        : banner === 'hyper' || hyperSpinning
        ? (Math.floor(age / 140) % 2 ? '#ff00c8' : '#b8860b')
        : banner === 'revival'
          ? (Math.floor(age / 140) % 2 ? '#c0392b' : '#7c00ff')
          : reach
            ? (Math.floor(age / 180) % 2 ? '#c0392b' : '#b8860b') : bg;
      var amount = logic.fmtYen(cutin.at) + (comm() ? ' \u00a5' : '円');
      if (!slot) {
        /* Slot off: the old slanted cut-in band. */
        var slide = age < 250 ? (age / 250 - 1) * W
          : age > bandMs - 250 ? (age - (bandMs - 250)) / 250 * W : 0;
        var cy = H / 2, bh2 = 110, skew = 90;
        cv.quad([[slide - skew, cy + bh2], [slide + W, cy + bh2],
          [slide + W + skew, cy - bh2], [slide, cy - bh2]], bandBg);
        cv.quad([[slide - skew, cy + bh2], [slide + W, cy + bh2],
          [slide + W + 14, cy + bh2 - 14], [slide - skew + 14, cy + bh2 - 14]], bg2);
        cv.quad([[slide + 14, cy - bh2 + 14], [slide + W + skew - 14, cy - bh2 + 14],
          [slide + W + skew, cy - bh2], [slide, cy - bh2]], bg2);
        var words = (m.latin || '') + m.text;
        drawLabel(cv, amount, 64, W / 2 + slide, cy - 42, '#ffffff', bg);
        if (/[\u3000-\u9fff]/.test(words) && m.latin) {
          cv.text(m.latin, W / 2 + slide - 10, cy + 74, 56, '#ffee00',
            { align: 'right', font: 'bold', literal: true });
          drawLabel(cv, m.text, 52, W / 2 + slide + 130, cy + 52, '#ffee00', bg);
        } else {
          drawLabel(cv, words, 64, W / 2 + slide, cy + 52, '#ffee00', bg);
        }
        return;
      }
      /* Big slot panel over the meter face. It slides in from the
       * left and back out at the end; the right-hand physical
       * buttons stay uncovered. A dummy target absorbs taps on
       * the panel so the buttons under it do not fire. */
      var pw = 1108, ph = 464;
      var pslide = age < 250 ? (age / 250 - 1) * (pw + 80)
        : age > bandMs - 250 ? (age - (bandMs - 250)) / 250 * (pw + 80) : 0;
      var px = 36 + pslide, py = 28;
      cv.roundRect(px, py, pw, ph, 18, bandBg);
      cv.strokeRoundRect(px, py, pw, ph, 18, 6, bg2);
      cv.strokeRoundRect(px + 10, py + 10, pw - 20, ph - 20, 14, 3, '#ffffff');
      target(cv, px, py, pw, ph, function () {}, 'slot-overlay');
      /* Top strip: the mark that fired, the cut-in words, and the
       * live fare / distance / speed kept small. */
      drawLabel(cv, amount, 52, px + 170, py + 50, '#ffffff', bandBg);
      if (m && m.latin) {
        cv.text(m.latin, px + pw / 2 - 8, py + 66, 44, '#ffee00',
          { align: 'right', font: 'bold', literal: true });
        drawLabel(cv, m.text, 44, px + pw / 2 + 110, py + 50, '#ffee00', bandBg);
      } else {
        drawLabel(cv, m ? m.text : T('Loterie de distribution !!', 'Лотерея выдачи !!', 'スロット!!'), 44, px + pw / 2, py + 50,
          '#ffee00', bandBg);
      }
      if (view && view.fares) {
        drawLabel(cv, logic.fmtYen(view.fares.tokyo) + (comm() ? ' \u00a5' : '円'), 40,
          px + pw - 150, py + 42, '#ffffff', bandBg);
      }
      if (view) {
        cv.text((view.distanceMeters / 1000).toFixed(2) + ' km · '
          + (view.speedKmh == null ? '--' : Math.round(view.speedKmh))
          + ' km/h', px + pw - 36, py + 84, 24, '#ffffff',
          { align: 'right', font: 'bold', literal: true });
      }
      /* The machine: dark cabinet, three big white reels. */
      var mx = px + 44, my = py + 96, mw = pw - 88, mh = 272;
      cv.roundRect(mx, my, mw, mh, 16, comm() ? '#2b0507' : '#12002b');
      cv.strokeRoundRect(mx, my, mw, mh, 16, 6, comm() ? '#d4af37' : '#ffd700');
      var finalWin = slot.finalWin;
      var discount = slot.win ? slot.discountYen
        : slot.hyper && slot.hyper.win ? slot.hyper.discountYen
        : slot.revival && slot.revival.win ? slot.revival.discountYen
        : slot.revival && slot.revival.hyper
          && slot.revival.hyper.win
          ? slot.revival.hyper.discountYen : 0;
      var rw = 300, rh = 216, rgap = 36;
      var rx0 = mx + (mw - (rw * 3 + rgap * 2)) / 2, ry = my + 28;
      for (var ri = 0; ri < 3; ri++) {
        var rx = rx0 + ri * (rw + rgap);
        var stopped = !!banner || age >= stops[ri];
        var crawling = (reach || hyperSpinning) && ri === 2 && !stopped;
        var face = stopped ? reels[ri]
          : slotMod.spinningFace(spinAge, ri, crawling);
        var jitter = stopped ? 0
          : Math.round(Math.sin(spinAge / (crawling ? 90 : 28) + ri * 2)
            * (crawling ? 14 : 8));
        var grow = crawling ? 14 : 0;
        cv.roundRect(rx - grow, ry + jitter - grow, rw + grow * 2,
          rh + grow * 2, 18, comm() ? '#f7ecd2' : '#ffffff');
        cv.strokeRoundRect(rx - grow, ry + jitter - grow, rw + grow * 2,
          rh + grow * 2, 18, crawling ? 14 : 7,
          crawling || (stopped && finalWin && age >= revealAt)
            ? (comm() ? '#d4af37' : '#ffd700') : '#111111');
        cv.text(face, rx + rw / 2, ry + rh / 2 + 64 + jitter, 184,
          face === '7' ? '#c0392b' : comm() ? '#3a0a0c' : '#112233',
          { align: 'center', font: 'num', literal: true });
      }
      var labelY = py + ph - 48;
      var cm = comm();
      if (banner === 'hyper' || hyperSpinning) {
        drawLabel(cv, T('Distribution spéciale !!', 'Особая выдача !!', 'ハイパーチャンス!!'), 60, px + pw / 2, labelY,
          Math.floor(age / 140) % 2 ? '#ffee00' : '#ffffff', bandBg);
      } else if (banner === 'revival') {
        drawLabel(cv, T('Nouvelle demande !!', 'Новая заявка !!', '復活チャンス!!'), 60, px + pw / 2, labelY,
          Math.floor(age / 140) % 2 ? '#ffee00' : '#ffffff', bandBg);
      } else if (reach) {
        drawLabel(cv, T("Plus qu'un !!", 'Ещё один !!', 'リーチ!!'), 60, px + pw / 2, labelY,
          Math.floor(age / 180) % 2 ? '#ffee00' : '#ffffff', bandBg);
      } else if (age < revealAt) {
        drawLabel(cv, inRevival
          ? (T('Nouvelle demande !!', 'Новая заявка !!', '復活チャンス!!'))
          : T('Loterie de distribution !!', 'Лотерея выдачи !!', 'スロット!!'),
          48, px + pw / 2, labelY, '#ffee00', bandBg);
      } else if (finalWin) {
        drawLabel(cv, (T('Distribution accordée !! -', 'Выдача одобрена !! -', '大当たり!! -'))
          + logic.fmtYen(discount) + (cm ? ' \u00a5' : '円'),
          56, px + pw / 2, labelY, '#ffd700', bandBg);
      } else {
        drawLabel(cv, T('Pas de distribution…', 'Нет выдачи…', '残念…'), 48, px + pw / 2, labelY, '#ffffff', bandBg);
      }
    }

    /* Timing-event panel, same footprint as the slot machine:
     * the current command big, dots for the chain's progress,
     * a shrinking per-command time gauge, the
     * fare kept small at the top and the physical buttons on the
     * right left visible. A dummy target absorbs taps; knob
     * presses are absorbed in pressMeter / cycle / bottom row. */
    function drawTiming(cv, nowMs, view) {
      var run = timingRun;
      var pw = 1108, ph = 464, px = 36, py = 28;
      var phase = run.phase;
      var cm = comm();
      var bg = cm
        ? (phase === 'success' ? '#7a5200'
          : phase === 'revival'
            ? (Math.floor(nowMs / 140) % 2 ? '#a81218' : '#5c060a')
            : phase === 'missed' ? '#2a2a35' : '#6d0a0f')
        : phase === 'success' ? '#7a5200'
        : phase === 'revival'
          ? (Math.floor(nowMs / 140) % 2 ? '#c0392b' : '#7c00ff')
          : phase === 'missed' ? '#2a2a35' : '#3d0066';
      cv.roundRect(px, py, pw, ph, 18, bg);
      cv.strokeRoundRect(px, py, pw, ph, 18, 6, cm ? '#d4af37' : '#ff00c8');
      cv.strokeRoundRect(px + 10, py + 10, pw - 20, ph - 20, 14, 3, '#ffffff');
      target(cv, px, py, pw, ph, function () {}, 'timing-overlay');
      drawLabel(cv, logic.fmtYen(run.at) + (cm ? ' \u00a5' : '円'), 52, px + 170, py + 50,
        '#ffffff', bg);
      drawLabel(cv, T("Événement d'ordre", 'Событие приказа', 'タイミングイベント'), 44, px + pw / 2, py + 50,
        '#ffee00', bg);
      if (view && view.fares) {
        drawLabel(cv, logic.fmtYen(view.fares.tokyo) + (comm() ? ' \u00a5' : '円'), 40,
          px + pw - 150, py + 42, '#ffffff', bg);
      }
      /* Chain progress dots under the title: cleared commands
       * filled gold, the one on screen blinking, the rest dim
       * rings. Shown while waiting and on the success banner. */
      if (phase === 'waiting' || phase === 'success') {
        var nDots = run.commands.length;
        var dotGap = 64, dotR = 17;
        var dotX = px + pw / 2 - (nDots - 1) * dotGap / 2;
        for (var di = 0; di < nDots; di++) {
          var dx = dotX + di * dotGap, dy = py + 108;
          if (phase === 'success' || di < run.stepIndex) {
            cv.roundRect(dx - dotR, dy - dotR, dotR * 2, dotR * 2,
              dotR, '#ffd700');
          } else if (di === run.stepIndex) {
            var dotBlink = Math.floor(nowMs / 220) % 2;
            cv.roundRect(dx - dotR, dy - dotR, dotR * 2, dotR * 2,
              dotR, dotBlink ? '#ffee00' : '#ffffff');
            cv.strokeRoundRect(dx - dotR - 6, dy - dotR - 6,
              (dotR + 6) * 2, (dotR + 6) * 2, dotR + 6, 4,
              cm ? '#d4af37' : '#ff00c8');
          } else {
            cv.strokeRoundRect(dx - dotR, dy - dotR, dotR * 2,
              dotR * 2, dotR, 5, '#8a8f98');
          }
        }
      }
      var cy = py + 220;
      if (phase === 'revival') {
        drawLabel(cv, T('Mission échouée…', 'Задание провалено…', '残念…'), 44, px + pw / 2, cy - 88,
          '#ffffff', bg);
        drawLabel(cv, T('Nouvelle demande !!', 'Новая заявка !!', '復活チャンス!!'), 84, px + pw / 2, cy,
          Math.floor(nowMs / 140) % 2 ? '#ffee00' : '#ffffff', bg);
        drawLabel(cv, T('Encore une fois, camarade !!', 'Ещё раз, товарищ !!', 'もう1回!!'), 44, px + pw / 2, cy + 84,
          '#ffffff', bg);
      } else if (phase === 'success') {
        drawLabel(cv, (T('Mission accomplie !! -', 'Задание выполнено !! -', '成功!! -'))
          + logic.fmtYen(run.rewardYen) + (cm ? ' \u00a5' : '円'),
          84, px + pw / 2, cy, '#ffd700', bg);
      } else if (phase === 'missed') {
        drawLabel(cv, T('Mission échouée…', 'Задание провалено…', '残念…'), 72, px + pw / 2, cy, '#ffffff', bg);
      } else {
        /* The command, big and blinking, with its arrow / ring. */
        var cmd = run.current.command;
        var blink = Math.floor(nowMs / 220) % 2;
        var cmdLabel = cm ? (fr() ? {
          press: 'Appuie, camarade !!',
          right: 'À droite, camarade !!',
          left: 'À gauche, camarade !!',
          tiltUp: 'Pousse en haut, camarade !!',
          tiltDown: 'Pousse en bas, camarade !!',
          tiltRight: 'Pousse à droite, camarade !!'
        } : {
          press: 'Жми, товарищ !!',
          right: 'Вправо, товарищ !!',
          left: 'Влево, товарищ !!',
          tiltUp: 'Толкай вверх, товарищ !!',
          tiltDown: 'Толкай вниз, товарищ !!',
          tiltRight: 'Толкай вправо, товарищ !!'
        })[cmd] : run.current.label;
        drawLabel(cv, cmdLabel,
          cm ? (cmdLabel.length > 22 ? 60 : 76) : 104,
          px + pw / 2, cy - 30,
          blink ? '#ffee00' : '#ffffff', bg);
        var ax = px + pw / 2, ay = cy + 78;
        if (cmd === 'press') {
          cv.strokeRoundRect(ax - 46, ay - 46, 92, 92, 46, 10, (cm ? '#ffd76a' : '#00cfff'));
          cv.roundRect(ax - 16, ay - 16, 32, 32, 16, (cm ? '#ffd76a' : '#00cfff'));
        } else if (timingMod.TILT_COMMAND[cmd]) {
          /* Tilt: the knob ring with an arrow out of it the way
           * to push it (up / down / right; never left, that is
           * the kit's BACK). */
          var td = timingMod.TILT_COMMAND[cmd];
          cv.strokeRoundRect(ax - 120, ay - 40, 80, 80, 40, 8, (cm ? '#ffd76a' : '#00cfff'));
          cv.roundRect(ax - 96, ay - 16, 32, 32, 16, (cm ? '#ffd76a' : '#00cfff'));
          var arrow = [[-16, -14], [16, -14], [16, -44], [44, -44],
            [0, -84], [-44, -44], [-16, -44]];
          cv.fill(arrow.map(function (pt) {
            /* rotate the up arrow to the tilt direction */
            var x = pt[0], y = pt[1] + 42;
            if (td === 'S') { x = -x; y = -y; }
            if (td === 'E') { var t = x; x = -y; y = t; }
            return [ax + 80 + x, ay + y];
          }), (cm ? '#ffd76a' : '#00cfff'));
        } else {
          var dir = cmd === 'right' ? 1 : -1;
          cv.fill([[ax - dir * 90, ay - 26], [ax + dir * 30, ay - 26],
            [ax + dir * 30, ay - 58], [ax + dir * 110, ay],
            [ax + dir * 30, ay + 58], [ax + dir * 30, ay + 26],
            [ax - dir * 90, ay + 26]], (cm ? '#ffd76a' : '#00cfff'));
        }
        drawLabel(cv, T('Manette', 'Пульт', 'コントローラー'), 32, px + pw / 2, py + ph - 96,
          COL.dim, bg);
        /* Shrinking time gauge: green to red as it runs out. */
        var frac = run.remaining(nowMs);
        var gx = px + 90, gw = pw - 180, gy = py + ph - 64;
        cv.roundRect(gx, gy, gw, 26, 13, '#22262d');
        if (frac > 0.01) {
          cv.roundRect(gx, gy, Math.max(26, gw * frac), 26, 13,
            frac > 0.5 ? COL.green : frac > 0.25 ? '#f5b942' : '#e05548');
        }
        cv.strokeRoundRect(gx, gy, gw, 26, 13, 3, '#ffffff');
      }
    }

    /* Settlement result panel over the fare window, held while
     * the mode is pay; vacant clears it. Dopamine gets the gold
     * frame, Yazaki a plain dark panel. */
    function drawResult(cv, view, nowMs) {
      var r = view.result;
      var dp = dopa();
      var cm = comm();
      var x = 48, y = 164, w = 1084, h = 308;
      cv.roundRect(x, y, w, h, 10,
        cm ? '#2b0507' : dp ? '#12002b' : '#0d2c52');
      cv.strokeRoundRect(x, y, w, h, 10, dp || cm ? 6 : 3,
        cm ? '#d4af37' : dp ? hueColor(nowMs / 10, 0.6) : COL.creamEdge);
      drawLabel(cv, T('Détail de distribution', 'Детали выдачи', '精算リザルト'), 44, x + w / 2, y + 42,
        dp || cm ? '#ffd700' : COL.white, null);
      var rows = cm ? [
        [T('Distance', 'Расстояние', ''), (r.distanceMeters / 1000).toFixed(2) + ' km'],
        [T('Durée', 'Время', ''), logic.fmtClock(r.elapsedSeconds)],
        [T('Tarif égalitaire', 'Равный тариф', ''), logic.fmtYen(r.fareBeforeSlotYen) + ' \u00a5'],
        [T('Prise', 'Подача', ''), r.geisha ? '+' + logic.fmtYen(r.pickupYen) + ' \u00a5' : '-'],
        [T('Demande', 'Заявка', ''), r.yoyaku ? '+' + logic.fmtYen(r.pickupYen) + ' \u00a5' : '-'],
        [T('Réduction', 'Скидка', ''), r.shogai ? '-10%' : '-'],
        [T('Loterie', 'Лотерея', ''), r.slotWins + ' x  -'
          + logic.fmtYen(r.slotDiscountYen) + ' \u00a5'],
        [T('Ordres', 'Приказы', ''), r.timingWins + ' x  -'
          + logic.fmtYen(r.timingDiscountYen) + ' \u00a5']
      ] : [
        ['走行距離', (r.distanceMeters / 1000).toFixed(2) + ' km'],
        ['乗車時間', logic.fmtClock(r.elapsedSeconds)],
        ['運賃', logic.fmtYen(r.fareBeforeSlotYen) + '円'],
        ['迎車', r.geisha ? '+' + logic.fmtYen(r.pickupYen) + '円' : '-'],
        ['予約', r.yoyaku ? '+' + logic.fmtYen(r.pickupYen) + '円' : '-'],
        ['障割', r.shogai ? '-10%' : '-'],
        ['スロット当選', r.slotWins + '回  -'
          + logic.fmtYen(r.slotDiscountYen) + '円'],
        ['タイミング成功', r.timingWins + '回  -'
          + logic.fmtYen(r.timingDiscountYen) + '円']
      ];
      rows.forEach(function (row, i) {
        var col = i % 2, line = Math.floor(i / 2);
        var rx = x + 70 + col * 540, ry = y + 84 + line * 38;
        drawLabel(cv, row[0], 30, rx + 90, ry, COL.dim, null);
        drawLabel(cv, row[1], 32, rx + 330, ry, COL.white, null);
      });
      drawLabel(cv, T('Total à distribuer', 'Итого к выдаче', '最終支払額'), 40, x + 240, y + h - 44,
        dp || cm ? '#ffd700' : COL.cream, null);
      cv.text(logic.fmtYen(r.finalYen), x + 760, y + h - 22, 84,
        dp || cm ? '#ffee00' : COL.white,
        { align: 'right', font: 'num', literal: true });
      drawLabel(cv, cm ? '\u00a5' : '円', 44, x + 812, y + h - 44,
        dp || cm ? '#ffee00' : COL.white, null);
      drawLabel(cv, '€' + r.converted.EUR.toFixed(2)
        + '  £' + r.converted.GBP.toFixed(2)
        + '  ₽' + logic.fmtRub(r.converted.RUB),
        24, x + w - 190, y + h - 40, COL.gold, null);
    }

    function draw(cv, nowMs) {
      var view = trip.view(nowMs);
      overlayActive = !!((cutin
          && nowMs - cutin.startedAtMs < cutinBandMs(cutin))
        || timingRun
        || (view.mode === 'shiharai' && view.result));
      var city = view.city;
      var dp = dopa();
      var cm = comm();
      cv.clear('#050506');
      if (cm) {
        /* Soviet face: deep red with gold trim and a plain gold
         * star motif (generic styling, no emblems). The Commune
         * face keeps the red but swaps the gold frame for a thin
         * tricolore band along the top, Paris Commune style. */
        cv.roundRect(8, 8, W - 16, H - 16, 18, '#4a0d10');
        cv.strokeRoundRect(8, 8, W - 16, H - 16, 18, 5,
          fr() ? '#e8e2d4' : '#d4af37');
        cv.roundRect(28, 28, 1124, 464, 10, '#2b0507');
        cv.strokeRoundRect(28, 28, 1124, 464, 10, 3, '#8f0f14');
        if (fr()) {
          var tw = (W - 56) / 3;
          cv.fillRect(28, 14, tw, 8, '#0055a4');
          cv.fillRect(28 + tw, 14, tw, 8, '#f5f0e6');
          cv.fillRect(28 + tw * 2, 14, tw, 8, '#ef4135');
        }
        var star = [];
        for (var si = 0; si < 10; si++) {
          var sr = si % 2 ? 13 : 32;
          var sa = -Math.PI / 2 + si * Math.PI / 5;
          star.push([1078 + sr * Math.cos(sa), 204 + sr * Math.sin(sa)]);
        }
        cv.fill(star, '#d4af37');
      } else if (dp) {
        /* rainbow bands flowing across the whole face */
        var bandW = 160;
        for (var bx = -H; bx < W + H; bx += bandW) {
          var hue = nowMs / 12 + bx / 4;
          cv.quad([[bx, H], [bx + bandW, H], [bx + bandW + H, 0], [bx + H, 0]],
            hueColor(hue, 0.45));
        }
        cv.alpha(0.82);
        cv.roundRect(28, 28, 1124, 464, 10, '#000000');
        cv.alpha(1);
        cv.strokeRoundRect(8, 8, W - 16, H - 16, 18, 5, '#ffffff');
      } else {
        cv.roundRect(8, 8, W - 16, H - 16, 18, COL.body);
        cv.strokeRoundRect(8, 8, W - 16, H - 16, 18, 2, COL.bodyEdge);
        cv.roundRect(28, 28, 1124, 464, 10, COL.screen);
      }

      /* top row: mode label, next-step bar, status lamp */
      var modeText = city === 'tokyo' ? null
        : city === 'paris' ? 'TARIF ' + view.parisTarif
        : city === 'moscow' ? 'ЭКОНОМ'
        : 'TARIFF ' + view.londonTariff;
      var modeBg = cm ? '#a81218' : dp ? hueColor(nowMs / 8, 0.5) : COL.labelBlue;
      cv.roundRect(48, 44, 190, 56, 6, modeBg);
      if (dp || cm) cv.strokeRoundRect(48, 44, 190, 56, 6, 3, cm ? '#d4af37' : '#ffee00');
      if (city === 'tokyo' || city === 'moscow') {
        drawLabel(cv, city === 'moscow' ? modeText
          : logic.modeLampLabel(city, style()), 34, 143, 72, COL.white, modeBg);
      } else cv.text(modeText, 143, 84, 32, COL.white,
        { align: 'center', font: 'bold', literal: true });

      /* Two separate gauges: distance to the next 232 m step
       * (top) and low-speed time to the next 85 s step (bottom).
       * The time gauge greys out while the highway switch stops
       * it charging, and dims while driving too fast to fill. */
      var gaugeRows = [
        { label: T('Distance', 'Путь', '距離'), frac: view.distanceProgress, active: true,
          note: Math.round(view.distanceRemainingMeters) + 'm' },
        { label: view.highway ? T('Autoroute', 'Трасса', '高速中')
            : T('Temps', 'Время', '時間'),
          frac: view.timeProgress,
          active: !view.highway && view.timeAccumulating,
          stopped: view.highway,
          note: view.highway ? 'OFF'
            : Math.ceil(view.timeRemainingSeconds) + 's' }
      ];
      gaugeRows.forEach(function (g, gi) {
        var gy = 46 + gi * 28, gh = 18, gx = 340, gw = 482;
        drawLabel(cv, g.label, cm ? 21 : 24, cm ? 288 : 298, gy + gh / 2,
          g.stopped ? COL.dim : COL.cream, null);
        cv.roundRect(gx, gy, gw, gh, 9, '#22262d');
        var pw = Math.max(0, Math.min(1, g.frac)) * gw;
        if (pw > 4 && (dp || cm) && g.active) {
          /* striped fever bar (red/gold stripes when communist) */
          var seg = 28;
          for (var sx2 = 0; sx2 < pw; sx2 += seg) {
            cv.fillRect(gx + sx2, gy, Math.min(seg - 3, pw - sx2), gh,
              cm ? (Math.floor((sx2 + nowMs / 40) / seg) % 2
                ? '#a81218' : '#d4af37')
              : hueColor(nowMs / 6 + sx2 + gi * 90, 0.55));
          }
        } else if (pw > 4) {
          cv.roundRect(gx, gy, pw, gh, 9,
            g.stopped ? '#4a5058' : g.active ? COL.green : '#2e7d52');
        }
        cv.strokeRoundRect(gx, gy, gw, gh, 9, dp || cm ? 3 : 1,
          cm ? '#d4af37' : dp ? COL.white : COL.bodyEdge);
        cv.text(g.note, gx + gw - 10, gy + 14, 18,
          g.stopped ? COL.dim : COL.white,
          { align: 'right', font: 'bold', literal: true });
      });

      var statusBg = cm
        ? (view.mode === 'kuusha' ? '#5c060a'
          : view.mode === 'jissha' ? '#a81218' : '#7a5200')
        : dp
        ? (view.mode === 'kuusha' ? '#ff004c'
          : view.mode === 'jissha' ? hueColor(nowMs / 8 + 180, 0.5) : '#ff8a00')
        : view.mode === 'kuusha' ? COL.red
        : view.mode === 'jissha' ? COL.labelBlue : COL.grey;
      cv.roundRect(846, 44, 286, 56, 6, statusBg);
      if (cm) cv.strokeRoundRect(846, 44, 286, 56, 6, 3, '#d4af37');
      if (city === 'tokyo') {
        var st = cm
          ? (view.mode === 'kuusha' ? T('En attente', 'Ожидание', '')
            : view.mode === 'jissha' ? T('En course', 'В пути', '')
            : T('Distribution', 'Выдача', ''))
          : view.mode === 'kuusha' ? '空車' : view.mode === 'jissha' ? '実車' : '支払';
        drawLabel(cv, st, 46, 989, 72, COL.white, statusBg);
      } else if (city === 'moscow') {
        drawLabel(cv, view.mode === 'kuusha' ? 'СВОБОДЕН'
          : view.mode === 'jissha' ? 'ЗАНЯТ' : 'ОПЛАТА',
          40, 989, 72, COL.white, statusBg);
      } else {
        var stLatin = city === 'paris'
          ? (view.mode === 'kuusha' ? 'LIBRE' : view.mode === 'jissha' ? 'EN COURSE' : 'A PAYER')
          : (view.mode === 'kuusha' ? 'FOR HIRE' : view.mode === 'jissha' ? 'HIRED' : 'PAY');
        cv.text(stLatin, 989, 86, 36, COL.white,
          { align: 'center', font: 'bold', literal: true });
      }

      cityTabs(cv, view, nowMs);

      /* fare window */
      /* Solid fill, like the real meter's fare window. */
      if (cm) {
        cv.card(48, 164, 1084, 176, 8, [[0, '#5c060a'], [1, '#2b0507']]);
        cv.strokeRoundRect(48, 164, 1084, 176, 8, 5, '#d4af37');
      } else if (dp) {
        cv.card(48, 164, 1084, 176, 8, [[0, '#000000'], [1, '#1a0033']]);
        cv.strokeRoundRect(48, 164, 1084, 176, 8, 5, '#ffee00');
      } else {
        cv.card(48, 164, 1084, 176, 8, [[0, '#123863'], [1, '#123863']]);
      }
      target(cv, 48, 164, 1084, 176, function () { cycle(1); }, 'fare-city');
      var fareText = '0', unitJp = null, unitLatin = '';
      if (view.fares) {
        if (city === 'tokyo') { fareText = logic.fmtYen(view.fares.tokyo); unitJp = cm ? '\u00a5' : '円'; }
        else if (city === 'paris') { fareText = logic.fmtEur(view.fares.paris); unitLatin = '€'; }
        else if (city === 'moscow') { fareText = logic.fmtRub(view.fares.moscow); unitJp = '₽'; }
        else { fareText = logic.fmtGbp(view.fares.london); unitJp = '£'; }
      } else if (city === 'tokyo') unitJp = cm ? '\u00a5' : '円';
      else if (city === 'paris') unitLatin = '€';
      else if (city === 'moscow') unitJp = '₽';
      else unitJp = '£';

      if (city === 'tokyo') {
        drawLabel(cv, T('Tarif égalitaire', 'Равный тариф', '運賃'),
          cm ? 30 : 36, cm ? 215 : 130, 238,
          cm ? '#ffd76a' : '#cfe6ff', '#123863');
      } else if (city === 'moscow') {
        drawLabel(cv, 'ЦЕНА', 36, 130, 238, '#cfe6ff', '#123863');
      } else cv.text(city === 'paris' ? 'PRIX' : 'FARE', 76, 250, 34, '#cfe6ff',
        { font: 'bold', literal: true });

      var fareOpts = { align: 'right', font: 'num', literal: true };
      var popAge = nowMs - view.lastFareUpAtMs;
      var popping = (dp || cm) && view.lastFareUpAtMs && popAge < 350;
      var fareSize = popping ? 156 : 140;
      var fareCol = cm ? '#ffd76a'
        : dp ? hueColor(nowMs / 10, 0.65) : COL.white;
      var shakeX = popping ? (popAge % 2 ? -6 : 6) : 0;
      if (dp || cm) { /* offset shadows, arcade style */
        cv.text(fareText, 984 + shakeX, 292, fareSize,
          cm ? '#a81218' : '#ff004c', fareOpts);
        cv.text(fareText, 976 + shakeX, 284, fareSize,
          cm ? '#7a5200' : '#00cfff', fareOpts);
      }
      cv.text(fareText, 980 + shakeX, 288, fareSize, fareCol, fareOpts);
      if (unitJp) drawLabel(cv, unitJp, 52, 1040, 264, fareCol, '#123863');
      else cv.text(unitLatin, 1006, 292, 64, fareCol, { font: 'bold', literal: true });

      var discountParts = [];
      if (view.slotDiscountYen > 0) {
        discountParts.push((T('Réduction loterie -', 'Скидка лотереи -', 'スロット割引 -'))
          + logic.fmtYen(view.slotDiscountYen) + (cm ? ' \u00a5' : '円'));
      }
      if (view.timingDiscountYen > 0) {
        discountParts.push((T('Réduction ordre -', 'Скидка приказа -', 'タイミング割引 -'))
          + logic.fmtYen(view.timingDiscountYen) + (cm ? ' \u00a5' : '円'));
      }
      if (discountParts.length) {
        /* Dedicated strip along the fare window's bottom edge,
         * below the fare digits (baseline 292), so the discount
         * text can never sit on the fare or the window border -
         * even with both discounts and the long Russian / French
         * labels, which shrink to fit the strip. */
        var dText = discountParts.join('   ');
        var dSize = dText.length > 42 ? 23 : dText.length > 30 ? 26 : 30;
        cv.alpha(0.55);
        cv.roundRect(64, 310, 1052, 26, 8, '#000000');
        cv.alpha(1);
        drawLabel(cv, dText, dSize, 590, 323, COL.gold, null);
      }

      /* sub row: the other cities, distance, time, speed */
      var sub = '';
      if (view.fares) {
        if (city === 'tokyo') {
          sub = '€' + view.converted.EUR.toFixed(2)
            + ' £' + view.converted.GBP.toFixed(2)
            + ' ₽' + logic.fmtRub(view.converted.RUB)
            + ' · Paris €' + logic.fmtEur(view.fares.paris)
            + ' · London £' + logic.fmtGbp(view.fares.london)
            + ' · Moscow ₽' + logic.fmtRub(view.fares.moscow);
        } else if (city === 'paris') {
          sub = 'Tokyo ' + logic.fmtYen(view.fares.tokyo) + ' yen'
            + ' · London £' + logic.fmtGbp(view.fares.london)
            + ' · Moscow ₽' + logic.fmtRub(view.fares.moscow)
            + (view.parisMinimum ? ' · min. 8,00 €' : '');
        } else if (city === 'moscow') {
          sub = 'Tokyo ' + logic.fmtYen(view.fares.tokyo) + ' yen'
            + ' · Paris €' + logic.fmtEur(view.fares.paris)
            + ' · London £' + logic.fmtGbp(view.fares.london)
            + (view.moscowMinimum ? ' · минимум 189 ₽' : '');
        } else {
          sub = 'Tokyo ' + logic.fmtYen(view.fares.tokyo) + ' yen'
            + ' · Paris €' + logic.fmtEur(view.fares.paris)
            + ' · Moscow ₽' + logic.fmtRub(view.fares.moscow)
            + (view.londonLong ? ' · over 6 miles' : '');
        }
      }
      cv.text(sub, 48, 378, 22, COL.gold,
        { font: 'japanese', literal: true });
      var tripText = (view.distanceMeters / 1000).toFixed(2) + ' km · '
        + logic.fmtClock(view.elapsedSeconds) + ' · '
        + (view.speedKmh == null ? '--' : Math.round(view.speedKmh)) + ' km/h';
      cv.text(tripText, 1132, 378, 24, COL.dim,
        { align: 'right', font: 'bold', literal: true });

      /* bottom row */
      var bw = 170, gap = 12, by = 398, bh = 74;
      var bottoms;
      if (city === 'tokyo') {
        bottoms = cm ? [
          { jp: T('Nuit', 'Ночь', ''), lit: view.night },
          { jp: T('Plan', 'План', ''), lit: view.highway },
          { jp: T('Égalité', 'Равенство', ''), lit: view.toggles.shogai },
          { jp: T('Demande', 'Заявка', ''), lit: view.toggles.yoyaku },
          { jp: T('Étape', 'Пункт', ''), lit: view.toggles.keiyuchi > 0 },
          { jp: T('Prise', 'Подача', ''), lit: view.toggles.geisha }
        ] : [
          { jp: '早朝', lit: view.night },
          { jp: '高割', lit: view.highway },
          { jp: '障割', lit: view.toggles.shogai },
          { jp: '予約', lit: view.toggles.yoyaku },
          { jp: '経由地', lit: view.toggles.keiyuchi > 0 },
          { jp: '迎車', lit: view.toggles.geisha }
        ];
      } else if (city === 'paris') {
        bottoms = [
          { latin: 'Tarif A', lit: view.parisTarif === 'A' },
          { latin: 'Tarif B', lit: view.parisTarif === 'B' },
          { latin: 'Tarif C', lit: view.parisTarif === 'C' },
          { latin: 'Min. 8 €', lit: view.parisMinimum },
          { latin: 'Reserv.', lit: view.toggles.parisResa },
          { latin: 'Suppl.', lit: view.toggles.parisSupp }
        ];
      } else if (city === 'moscow') {
        bottoms = [
          { jp: 'Эконом', lit: true },
          { jp: 'Мин. 189 ₽', lit: view.moscowMinimum },
          { jp: '13 ₽/км', lit: false },
          { jp: '13 ₽/мин', lit: false },
          { jp: '1 км / 3 мин', lit: view.moscowMinimum },
          { jp: 'МСК ' + view.moscowHour + ':00', lit: false }
        ];
      } else {
        bottoms = [
          { jp: 'Tariff 1', lit: view.londonTariff === 1 },
          { jp: 'Tariff 2', lit: view.londonTariff === 2 },
          { jp: 'Tariff 3', lit: view.londonTariff === 3 },
          { jp: 'Min £4.40', lit: false },
          { jp: '20p unit', lit: false },
          { jp: 'Over 6 mi', lit: view.londonLong }
        ];
      }
      bottoms.forEach(function (b, i) {
        (function (index) {
          bottomButton(cv, 48 + i * (bw + gap), by, bw, bh, b.jp, b.latin, b.lit,
            function () {
              if (timingRun) return;
              trip.pressBottom(index); pollEvents(Date.now()); render();
            }, 'bottom-' + index,
            cm ? (b.lit ? '#a81218' : '#4a0d10')
            : dp ? hueColor(nowMs / 15 + index * 60, b.lit ? 0.55 : 0.38) : null);
        })(i);
      });

      /* right side: the physical buttons */
      var sx = 1172, sw = 400, sh = 104, sgap = 16;
      var sideLatin = city === 'tokyo' || city === 'moscow' ? null : {
        paris: ['LIBRE', 'EN COURSE', 'A PAYER', 'AUTOROUTE'],
        london: ['FOR HIRE', 'HIRED', 'PAY', 'MOTORWAY']
      }[city];
      var sideMoscow = ['СВОБОДЕН', 'ЗАНЯТ', 'ОПЛАТА', 'ТРАССА'];
      var sideJp = cm ? [T('En attente', 'Ожидание', ''), T('En course', 'В пути', ''),
          T('Distribution', 'Выдача', ''), T('Autoroute', 'Трасса', '')]
        : ['空車', '実車', '支払', '高速'];
      var sideBg = cm ? ['#5c060a', '#a81218', '#7a5200', '#4a0d10']
        : dp ? ['#ff004c', '#00b33c', '#ff8a00', '#0057ff'] : [
        view.mode === 'kuusha' ? COL.redLit : COL.red,
        view.mode === 'jissha' ? '#2f7fc4' : COL.labelBlue,
        view.mode === 'shiharai' ? '#565d68' : COL.grey,
        view.highway ? '#565d68' : COL.greyDark
      ];
      var actions = ['kuusha', 'jissha', 'shiharai', 'kousoku'];
      actions.forEach(function (action, i) {
        sideButton(cv, sx, 28 + i * (sh + sgap), sw, sh,
          city === 'moscow' ? sideMoscow[i]
            : city === 'tokyo' ? sideJp[i] : null,
          sideLatin ? sideLatin[i] : null,
          sideBg[i],
          (action === 'kousoku' && view.highway)
            || (action === view.mode),
          function () { pressMeter(action); },
          'side-' + action);
      });

      /* screen flash: a full-face rectangle pulse on fare-ups and
       * during cut-ins (dopamine mode only, setting-gated). Drawn
       * under the cut-in band so the band stays readable. */
      if (dp || cm) {
        var strength = settings.get('screenFlash') || 'on';
        var fl = fareFlashAt
          ? flashMod.fareFlash(fareFlashAt.combo, nowMs - fareFlashAt.atMs, strength)
          : null;
        if (cutin) {
          var cf = flashMod.cutinFlash(nowMs - cutin.startedAtMs, strength,
            cutin.milestone ? (cutin.milestone.bg2 || cutin.milestone.bg) : cm ? '#d4af37' : '#ff00c8');
          if (cf && (!fl || cf.alpha > fl.alpha)) fl = cf;
        }
        if (winFlashAtMs) {
          var wf = flashMod.fareFlash(10, nowMs - winFlashAtMs, strength);
          if (wf && (!fl || wf.alpha > fl.alpha)) fl = wf;
        }
        if (fl) {
          cv.alpha(fl.alpha);
          cv.fillRect(0, 0, W, H, fl.color);
          cv.alpha(1);
        }
      }

      /* cut-in / slot band: a slanted band across the whole face */
      if ((dp || cm) && cutin) drawBand(cv, nowMs, view);

      /* timing event panel (after any slot / cut-in band) */
      if ((dp || cm) && timingRun) drawTiming(cv, nowMs, view);

      /* settlement result, held until vacant is pressed */
      if (view.mode === 'shiharai' && view.result) {
        drawResult(cv, view, nowMs);
      }
    }

    function render() {
      pollTiming(Date.now());
      var cv = ctx.canvas(W, H);
      draw(cv, Date.now());
      return ui.image('MAIN_GFX', cv);
    }

    ctx.loop('MAIN', 8, render);
    render().then(function () { log.info('taxi meter first frame'); })
      .catch(function (e) { log.warn('first render: ' + e); });
  }
});
