'use strict';
/**
 * Taxi Meter - a Japanese taxi meter (Yazaki TD II-66 style) on the
 * iDrive screen, with Paris and NYC fare modes.
 *
 * Distance is integrated from the vehicle speed signal
 * (Vehicle2.statusCarSpeed2, read-only via kit/car.js); the three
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
      fxUsd: settings.get('fxUsd')
    });
    trip.trip.city = settings.get('city') || 'tokyo';

    var lastSpeed = null, lastDemo = false;

    /* Dopamine mode: cut-in overlay state and the cabin LED. */
    var cutin = null; // { milestone, slot, startedAtMs }
    var cutinQueue = []; // milestones crossed mid-cut-in, shown next
    var winFlashAtMs = 0; // slot win reveal, for the gold flash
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
    function dopa() { return settings.get('meterStyle') === 'dopa'; }
    function soundLevel() { return dopa() ? settings.get('sound') || 'on' : 'off'; }
    function syncLed() {
      trip.setSlotEnabled(dopa() && settings.get('slotMachine') !== false);
      var on = dopa() && settings.get('ambientLed') !== false;
      if (on && !ambientStarted) { ambientStarted = true; ambient.start(); }
      ambient.setCycling(on);
      if (soundLevel() === 'off') { sound.stop(); mix.stop(); }
      else mix.start();
    }
    if (settings.onChange) settings.onChange(syncLed);
    if (ctx.onPanic) ctx.onPanic(function (on) {
      if (on) { ambient.setCycling(false); sound.stop(); mix.stop(); }
    });
    function cutinBandMs(c) {
      return c.slot ? slotMod.bandMs(c.slot.reels) : 1600;
    }
    function startCutin(e, nowMs) {
      cutin = { milestone: e.milestone, slot: e.slot, startedAtMs: nowMs };
      if (!dopa()) return;
      ambient.flash(e.milestone.slot);
      if (!e.slot) {
        sound.cutin(e.milestone.at, soundLevel());
        return;
      }
      /* Slot spin: the spin/reach clip carries the tick loop and
       * reel-stop thuds in sync; win/lose lands on the reveal. */
      sound.slot(slotMod.isReach(e.slot.reels) ? 'reach' : 'spin',
        soundLevel());
      var reveal = setTimeout(function () {
        if (!dopa()) return;
        if (e.slot.win) {
          winFlashAtMs = Date.now();
          ambient.flash(5);
          sound.slot('win', soundLevel());
        } else {
          sound.slot('lose', soundLevel());
        }
      }, slotMod.revealMs(e.slot.reels));
      if (reveal.unref) reveal.unref();
    }
    function handleEvents(events, nowMs) {
      events.forEach(function (e) {
        if (e.type === 'milestone') {
          /* A milestone crossed while a cut-in is still spinning
           * queues behind it instead of stomping the reels. */
          if (cutin && nowMs - cutin.startedAtMs < cutinBandMs(cutin)) {
            cutinQueue.push(e);
          } else {
            startCutin(e, nowMs);
          }
        }
        if (e.type === 'fareUp' && dopa()) {
          fareFlashAt = { combo: e.combo, atMs: nowMs };
          // A milestone in the same poll gets the fanfare instead
          // of the coin, so the two never stack.
          var milestone = events.some(function (x) {
            return x.type === 'milestone';
          });
          if (!milestone) sound.fareUp(e.combo, soundLevel());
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
      if (cutinQueue.length &&
          (!cutin || now - cutin.startedAtMs >= cutinBandMs(cutin))) {
        startCutin(cutinQueue.shift(), now);
      }
      syncLed();
    }, 500);
    if (feed.unref) feed.unref();

    /* ---------- actions ---------- */
    function setCity(city) {
      trip.trip.city = city;
      settings.set('city', city);
      render();
    }
    function cycle(dir) {
      setCity(trip.cycleCity(dir));
    }
    ui.onClick('BTN_ACTION', function () { trip.pressMain(Date.now()); pollEvents(Date.now()); render(); });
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
      if (jp) drawLabel(cv, jp, 32, x + w / 2, y + h / 2, fg, bg);
      else cv.text(latin, x + w / 2, y + h / 2 + 9, 24, fg,
        { align: 'center', font: 'bold', literal: true });
      target(cv, x, y, w, h, run, key);
    }

    function cityTabs(cv, view, nowMs) {
      var names = [['tokyo', 'TOKYO'], ['paris', 'PARIS'], ['nyc', 'NYC']];
      var x = 48;
      names.forEach(function (n, i) {
        var on = view.city === n[0];
        var w = n[0] === 'nyc' ? 110 : 150;
        var bg = dopa() ? hueColor(nowMs / 20 + i * 120, on ? 0.5 : 0.3)
          : on ? COL.labelBlue : COL.greyDark;
        cv.roundRect(x, 112, w, 40, 8, bg);
        if (dopa() && on) cv.strokeRoundRect(x, 112, w, 40, 8, 3, '#ffee00');
        cv.text(n[1], x + w / 2, 140, 26, on || dopa() ? COL.white : COL.dim,
          { align: 'center', font: 'bold', literal: true });
        (function (city, bx, bw) {
          target(cv, bx, 112, bw, 40, function () { setCity(city); }, 'city-' + city);
        })(n[0], x, w);
        x += w + 12;
      });
      if (dopa()) {
        /* combo / level / next cut-in, right of the city tabs */
        var comboText = view.combo + 'コンボ Lv.' + view.level;
        drawLabel(cv, comboText, 26, 680, 132, '#ffee00', null);
        if (view.nextMilestone && view.fares) {
          var rest = view.nextMilestone.at - view.fares.tokyo;
          drawLabel(cv, '次' + logic.fmtYen(view.nextMilestone.at) + '円 残り'
            + logic.fmtYen(rest) + '円', 24, 975, 132, COL.white, null);
        }
      }
      if (view.demo && !dopa()) {
        cv.text('DEMO', 1120, 140, 26, COL.gold,
          { align: 'right', font: 'bold', literal: true });
      }
    }

    function draw(cv, nowMs) {
      var view = trip.view(nowMs);
      var city = view.city;
      var dp = dopa();
      cv.clear('#050506');
      if (dp) {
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
        : city === 'paris' ? 'TARIF ' + view.parisTarif : 'RATE 01';
      var modeBg = dp ? hueColor(nowMs / 8, 0.5) : COL.labelBlue;
      cv.roundRect(48, 44, 190, 56, 6, modeBg);
      if (dp) cv.strokeRoundRect(48, 44, 190, 56, 6, 3, '#ffee00');
      if (city === 'tokyo') drawLabel(cv, '賃走', 34, 143, 72, COL.white, modeBg);
      else cv.text(modeText, 143, 84, 32, COL.white,
        { align: 'center', font: 'bold', literal: true });

      cv.roundRect(262, 62, 560, 20, 10, '#22262d');
      var pw = Math.max(0, Math.min(1, view.progress)) * 560;
      if (pw > 4 && !dp) cv.roundRect(262, 62, pw, 20, 10, COL.green);
      if (pw > 4 && dp) {
        /* striped fever bar */
        var seg = 28;
        for (var sx2 = 0; sx2 < pw; sx2 += seg) {
          cv.fillRect(262 + sx2, 62, Math.min(seg - 3, pw - sx2), 20,
            hueColor(nowMs / 6 + sx2, 0.55));
        }
        cv.strokeRoundRect(262, 62, 560, 20, 10, 3, COL.white);
      }

      var statusBg = dp
        ? (view.mode === 'kuusha' ? '#ff004c'
          : view.mode === 'jissha' ? hueColor(nowMs / 8 + 180, 0.5) : '#ff8a00')
        : view.mode === 'kuusha' ? COL.red
        : view.mode === 'jissha' ? COL.labelBlue : COL.grey;
      cv.roundRect(846, 44, 286, 56, 6, statusBg);
      if (city === 'tokyo') {
        var st = view.mode === 'kuusha' ? '空車' : view.mode === 'jissha' ? '実車' : '支払';
        drawLabel(cv, st, 46, 989, 72, COL.white, statusBg);
      } else {
        var stLatin = city === 'paris'
          ? (view.mode === 'kuusha' ? 'LIBRE' : view.mode === 'jissha' ? 'EN COURSE' : 'A PAYER')
          : (view.mode === 'kuusha' ? 'VACANT' : view.mode === 'jissha' ? 'HIRED' : 'PAY');
        cv.text(stLatin, 989, 86, 36, COL.white,
          { align: 'center', font: 'bold', literal: true });
      }

      cityTabs(cv, view, nowMs);

      /* fare window */
      /* Solid fill, like the real meter's fare window. */
      if (dp) {
        cv.card(48, 164, 1084, 176, 8, [[0, '#000000'], [1, '#1a0033']]);
        cv.strokeRoundRect(48, 164, 1084, 176, 8, 5, '#ffee00');
      } else {
        cv.card(48, 164, 1084, 176, 8, [[0, '#123863'], [1, '#123863']]);
      }
      target(cv, 48, 164, 1084, 176, function () { cycle(1); }, 'fare-city');
      var fareText = '0', unitJp = null, unitLatin = '';
      if (view.fares) {
        if (city === 'tokyo') { fareText = logic.fmtYen(view.fares.tokyo); unitJp = '円'; }
        else if (city === 'paris') { fareText = logic.fmtEur(view.fares.paris); unitLatin = '€'; }
        else { fareText = logic.fmtUsd(view.fares.nyc); unitLatin = '$'; }
      } else if (city === 'tokyo') unitJp = '円';
      else unitLatin = city === 'paris' ? '€' : '$';

      if (city === 'tokyo') drawLabel(cv, '運賃', 36, 130, 252, '#cfe6ff', '#123863');
      else cv.text(city === 'paris' ? 'PRIX' : 'FARE', 76, 264, 34, '#cfe6ff',
        { font: 'bold', literal: true });

      var fareOpts = { align: 'right', font: 'num', literal: true };
      var popAge = nowMs - view.lastFareUpAtMs;
      var popping = dp && view.lastFareUpAtMs && popAge < 350;
      var fareSize = popping ? 168 : 150;
      var fareCol = dp ? hueColor(nowMs / 10, 0.65) : COL.white;
      var shakeX = popping ? (popAge % 2 ? -6 : 6) : 0;
      if (dp) { /* offset shadows, arcade style */
        cv.text(fareText, 984 + shakeX, 310, fareSize, '#ff004c', fareOpts);
        cv.text(fareText, 976 + shakeX, 302, fareSize, '#00cfff', fareOpts);
      }
      cv.text(fareText, 980 + shakeX, 306, fareSize, fareCol, fareOpts);
      if (unitJp) drawLabel(cv, unitJp, 52, 1040, 278, fareCol, '#123863');
      else cv.text(unitLatin, 1006, 306, 64, fareCol, { font: 'bold', literal: true });

      if (view.slotDiscountYen > 0) {
        drawLabel(cv, 'スロット割引 -' + logic.fmtYen(view.slotDiscountYen) + '円',
          32, 300, 322, COL.gold, null);
      }

      /* sub row: the other cities, distance, time, speed */
      var sub = '';
      if (view.fares) {
        if (city === 'tokyo') {
          sub = '€' + view.converted.EUR.toFixed(2)
            + '  $' + view.converted.USD.toFixed(2)
            + '  Paris €' + logic.fmtEur(view.fares.paris)
            + '  NYC $' + logic.fmtUsd(view.fares.nyc);
        } else if (city === 'paris') {
          sub = 'Tokyo ' + logic.fmtYen(view.fares.tokyo) + ' yen'
            + '   NYC $' + logic.fmtUsd(view.fares.nyc)
            + (view.parisMinimum ? '   minimum 8,00 €' : '');
        } else {
          sub = 'Tokyo ' + logic.fmtYen(view.fares.tokyo) + ' yen'
            + '   Paris €' + logic.fmtEur(view.fares.paris)
            + (view.nycRush ? '   RUSH +$2.50' : view.nycOvernight ? '   NIGHT +$1.00' : '');
        }
      }
      cv.text(sub, 48, 378, 27, COL.gold, { font: 'bold', literal: true });
      var tripText = (view.distanceMeters / 1000).toFixed(2) + ' km · '
        + logic.fmtClock(view.elapsedSeconds) + ' · '
        + (view.speedKmh == null ? '--' : Math.round(view.speedKmh)) + ' km/h';
      cv.text(tripText, 1132, 378, 27, COL.dim,
        { align: 'right', font: 'bold', literal: true });

      /* bottom row */
      var bw = 170, gap = 12, by = 398, bh = 74;
      var bottoms;
      if (city === 'tokyo') {
        bottoms = [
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
      } else {
        bottoms = [
          { latin: 'Initial $3', lit: false },
          { latin: 'Unit 70c', lit: false },
          { latin: 'MTA 50c', lit: false },
          { latin: 'Improv. $1', lit: false },
          { latin: 'Night +$1', lit: view.nycOvernight },
          { latin: 'Rush +$2.50', lit: view.nycRush }
        ];
      }
      bottoms.forEach(function (b, i) {
        (function (index) {
          bottomButton(cv, 48 + i * (bw + gap), by, bw, bh, b.jp, b.latin, b.lit,
            function () { trip.pressBottom(index); pollEvents(Date.now()); render(); }, 'bottom-' + index,
            dp ? hueColor(nowMs / 15 + index * 60, b.lit ? 0.55 : 0.38) : null);
        })(i);
      });

      /* right side: the physical buttons */
      var sx = 1172, sw = 400, sh = 104, sgap = 16;
      var sideLatin = city === 'tokyo' ? null : {
        paris: ['LIBRE', 'EN COURSE', 'A PAYER', 'AUTOROUTE'],
        nyc: ['VACANT', 'HIRED', 'PAY', 'HIGHWAY']
      }[city];
      var sideJp = ['空車', '実車', '支払', '高速'];
      var sideBg = dp ? ['#ff004c', '#00b33c', '#ff8a00', '#0057ff'] : [
        view.mode === 'kuusha' ? COL.redLit : COL.red,
        view.mode === 'jissha' ? '#2f7fc4' : COL.labelBlue,
        view.mode === 'shiharai' ? '#565d68' : COL.grey,
        view.highway ? '#565d68' : COL.greyDark
      ];
      var actions = ['kuusha', 'jissha', 'shiharai', 'kousoku'];
      actions.forEach(function (action, i) {
        sideButton(cv, sx, 28 + i * (sh + sgap), sw, sh,
          city === 'tokyo' ? sideJp[i] : null,
          sideLatin ? sideLatin[i] : null,
          sideBg[i],
          (action === 'kousoku' && view.highway)
            || (action === view.mode),
          function () { trip.press(action, Date.now()); pollEvents(Date.now()); render(); },
          'side-' + action);
      });

      /* screen flash: a full-face rectangle pulse on fare-ups and
       * during cut-ins (dopamine mode only, setting-gated). Drawn
       * under the cut-in band so the band stays readable. */
      if (dp) {
        var strength = settings.get('screenFlash') || 'on';
        var fl = fareFlashAt
          ? flashMod.fareFlash(fareFlashAt.combo, nowMs - fareFlashAt.atMs, strength)
          : null;
        if (cutin) {
          var cf = flashMod.cutinFlash(nowMs - cutin.startedAtMs, strength,
            cutin.milestone.bg2 || cutin.milestone.bg);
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

      /* milestone cut-in: a slanted band across the whole face */
      if (dp && cutin) {
        var age = nowMs - cutin.startedAtMs;
        var cutinMs = cutinBandMs(cutin);
        if (age > cutinMs) cutin = null;
        else {
          var m = cutin.milestone;
          var slide = age < 250 ? (age / 250 - 1) * W
            : age > cutinMs - 250 ? (age - (cutinMs - 250)) / 250 * W : 0;
          var cy = H / 2, bh2 = 110, skew = 90;
          /* Reach: two 7s down, last reel crawling - the band
           * strobes red/gold while it is milked. */
          var reach = !!(cutin.slot &&
            slotMod.reachActive(cutin.slot.reels, age));
          var bandBg = reach
            ? (Math.floor(age / 180) % 2 ? '#c0392b' : '#b8860b') : m.bg;
          cv.quad([[slide - skew, cy + bh2], [slide + W, cy + bh2],
            [slide + W + skew, cy - bh2], [slide, cy - bh2]], bandBg);
          cv.quad([[slide - skew, cy + bh2], [slide + W, cy + bh2],
            [slide + W + 14, cy + bh2 - 14], [slide - skew + 14, cy + bh2 - 14]], m.bg2);
          cv.quad([[slide + 14, cy - bh2 + 14], [slide + W + skew - 14, cy - bh2 + 14],
            [slide + W + skew, cy - bh2], [slide, cy - bh2]], m.bg2);
          var amount = logic.fmtYen(m.at) + '円';
          var words = (m.latin || '') + m.text;
          if (!cutin.slot) {
            drawLabel(cv, amount, 64, W / 2 + slide, cy - 42, '#ffffff', m.bg);
            if (/[\u3000-\u9fff]/.test(words) && m.latin) {
              /* latin + Japanese: draw the two runs side by side */
              cv.text(m.latin, W / 2 + slide - 10, cy + 74, 56, '#ffee00',
                { align: 'right', font: 'bold', literal: true });
              drawLabel(cv, m.text, 52, W / 2 + slide + 130, cy + 52, '#ffee00', m.bg);
            } else {
              drawLabel(cv, words, 64, W / 2 + slide, cy + 52, '#ffee00', m.bg);
            }
          } else {
            /* Slot cut-in: amount on top, three reels in the middle,
             * the milestone words while they spin, then the result. */
            drawLabel(cv, amount, 52, W / 2 + slide, cy - 76, '#ffffff', m.bg);
            var slot = cutin.slot;
            var stops = slotMod.reelStopMs(slot.reels);
            for (var ri = 0; ri < 3; ri++) {
              var rx = W / 2 + slide + (ri - 1) * 104 - 44;
              var stopped = age >= stops[ri];
              var crawling = reach && ri === 2;
              var face = stopped ? slot.reels[ri]
                : slotMod.spinningFace(age, ri, crawling);
              var jitter = stopped ? 0
                : Math.round(Math.sin(age / (crawling ? 90 : 28) + ri * 2)
                  * (crawling ? 9 : 5));
              cv.roundRect(rx, cy - 42 + jitter, 88, 84, 10, '#ffffff');
              cv.strokeRoundRect(rx, cy - 42 + jitter, 88, 84, 10,
                crawling ? 8 : 5,
                crawling || (stopped && slot.win) ? '#ffd700' : '#111111');
              if (face === '円') {
                drawLabel(cv, face, 52, rx + 44, cy + jitter, '#c0392b', '#ffffff');
              } else {
                cv.text(face, rx + 44, cy + 24 + jitter, 64,
                  face === '7' ? '#c0392b' : '#112233',
                  { align: 'center', font: 'num', literal: true });
              }
            }
            if (reach) {
              drawLabel(cv, 'リーチ!!', 52, W / 2 + slide, cy + 80,
                Math.floor(age / 180) % 2 ? '#ffee00' : '#ffffff', bandBg);
            } else if (age < slotMod.revealMs(slot.reels)) {
              if (m.latin) {
                cv.text(m.latin, W / 2 + slide - 8, cy + 94, 42, '#ffee00',
                  { align: 'right', font: 'bold', literal: true });
                drawLabel(cv, m.text, 40, W / 2 + slide + 100, cy + 80, '#ffee00', m.bg);
              } else {
                drawLabel(cv, words, 40, W / 2 + slide, cy + 80, '#ffee00', m.bg);
              }
            } else if (slot.win) {
              drawLabel(cv, '大当たり!! -' + logic.fmtYen(slot.discountYen) + '円',
                46, W / 2 + slide, cy + 80, '#ffd700', m.bg);
            } else {
              drawLabel(cv, '残念…', 40, W / 2 + slide, cy + 80, '#ffffff', m.bg);
            }
          }
        }
      }
    }

    function render() {
      var cv = ctx.canvas(W, H);
      draw(cv, Date.now());
      return ui.image('MAIN_GFX', cv);
    }

    ctx.loop('MAIN', 8, render);
    render().then(function () { log.info('taxi meter first frame'); })
      .catch(function (e) { log.warn('first render: ' + e); });
  }
});
