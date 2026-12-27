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
 * Japanese labels are baked sprites (labels.js): the kit's CJK glyph
 * atlas does not carry the kanji a Japanese meter needs.
 */
var zlib = require('zlib');
var mgu = require('./kit/mgu');
var Car = require('./kit/car');
var logic = require('./logic');
var LABELS = require('./labels');

var setImage = null;
try { setImage = require('./kit/record').setImage; } catch (e) { /* software canvas only */ }

var W = 1600, H = 520;

var COL = {
  body: '#17181c', bodyEdge: '#33363e', screen: '#05070a',
  blue: '#14406e', blueDark: '#0d2c52', labelBlue: '#1c5fa8',
  red: '#b03a2e', redLit: '#e05548', grey: '#3a3f47', greyDark: '#22262d',
  green: '#37c978', greenLight: '#9be15d',
  cream: '#dfe6ef', creamEdge: '#aeb9c8', lit: '#f5b942',
  ink: '#112233', white: '#ffffff', dim: '#9fb6cc', gold: '#ffd76a'
};

function hexRgb(hex) {
  return [
    parseInt(hex.slice(1, 3), 16),
    parseInt(hex.slice(3, 5), 16),
    parseInt(hex.slice(5, 7), 16)
  ];
}

/* ---- Japanese label sprites ---- */
var spriteCache = {};
var nextImageId = 7100;
function sprite(text, size, fg, bg) {
  var key = text + '@' + size + '|' + fg + '|' + bg;
  if (spriteCache[key]) return spriteCache[key];
  var spec = LABELS[text + '@' + size];
  if (!spec) return null;
  var alpha = zlib.inflateSync(Buffer.from(spec.a, 'base64'));
  var f = hexRgb(fg), b = hexRgb(bg);
  var data = new Uint8Array(spec.w * spec.h * 4);
  for (var i = 0; i < spec.w * spec.h; i++) {
    var a = alpha[i] / 255;
    data[i * 4] = Math.round(f[0] * a + b[0] * (1 - a));
    data[i * 4 + 1] = Math.round(f[1] * a + b[1] * (1 - a));
    data[i * 4 + 2] = Math.round(f[2] * a + b[2] * (1 - a));
    data[i * 4 + 3] = 255;
  }
  var s = { w: spec.w, h: spec.h, data: data, id: nextImageId++ };
  if (setImage) {
    try { setImage(s.id, s.w, s.h, data); } catch (e) { s.id = 0; }
  } else {
    s.id = 0;
  }
  spriteCache[key] = s;
  return s;
}
/* Draw a Japanese label centred at (cx, cy) over a solid background. */
function drawLabel(cv, text, size, cx, cy, fg, bg) {
  var s = sprite(text, size, fg, bg);
  if (!s) return;
  var x = Math.round(cx - s.w / 2), y = Math.round(cy - s.h / 2);
  if (s.id && cv.image) cv.image(s.id, x, y, s.w, s.h);
  else if (cv.drawImage) cv.drawImage(s.data, s.w, s.h, x, y, s.w, s.h);
}
function labelWidth(text, size) {
  var spec = LABELS[text + '@' + size];
  return spec ? spec.w : 0;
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
    ui.onClick('BTN_ACTION', function () { trip.pressMain(Date.now()); render(); });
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

    function bottomButton(cv, x, y, w, h, jp, latin, lit, run, key) {
      var bg = lit ? COL.lit : COL.cream;
      cv.roundRect(x, y, w, h, 16, bg);
      cv.strokeRoundRect(x, y, w, h, 16, 2, COL.creamEdge);
      if (jp) drawLabel(cv, jp, 32, x + w / 2, y + h / 2, COL.ink, bg);
      else cv.text(latin, x + w / 2, y + h / 2 + 9, 24, COL.ink,
        { align: 'center', font: 'bold', literal: true });
      target(cv, x, y, w, h, run, key);
    }

    function cityTabs(cv, view) {
      var names = [['tokyo', 'TOKYO'], ['paris', 'PARIS'], ['nyc', 'NYC']];
      var x = 48;
      names.forEach(function (n) {
        var on = view.city === n[0];
        var w = n[0] === 'nyc' ? 110 : 150;
        cv.roundRect(x, 112, w, 40, 8, on ? COL.labelBlue : COL.greyDark);
        cv.text(n[1], x + w / 2, 140, 26, on ? COL.white : COL.dim,
          { align: 'center', font: 'bold', literal: true });
        (function (city, bx, bw) {
          target(cv, bx, 112, bw, 40, function () { setCity(city); }, 'city-' + city);
        })(n[0], x, w);
        x += w + 12;
      });
      if (view.demo) {
        cv.text('DEMO', 1120, 140, 26, COL.gold,
          { align: 'right', font: 'bold', literal: true });
      }
    }

    function draw(cv, nowMs) {
      var view = trip.view(nowMs);
      var city = view.city;
      cv.clear('#050506');
      cv.roundRect(8, 8, W - 16, H - 16, 18, COL.body);
      cv.strokeRoundRect(8, 8, W - 16, H - 16, 18, 2, COL.bodyEdge);
      cv.roundRect(28, 28, 1124, 464, 10, COL.screen);

      /* top row: mode label, next-step bar, status lamp */
      var modeText = city === 'tokyo' ? null
        : city === 'paris' ? 'TARIF ' + view.parisTarif : 'RATE 01';
      cv.roundRect(48, 44, 190, 56, 6, COL.labelBlue);
      if (city === 'tokyo') drawLabel(cv, '賃走', 34, 143, 72, COL.white, COL.labelBlue);
      else cv.text(modeText, 143, 84, 32, COL.white,
        { align: 'center', font: 'bold', literal: true });

      cv.roundRect(262, 62, 560, 20, 10, '#22262d');
      var pw = Math.max(0, Math.min(1, view.progress)) * 560;
      if (pw > 4) cv.roundRect(262, 62, pw, 20, 10, COL.green);

      var statusBg = view.mode === 'kuusha' ? COL.red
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

      cityTabs(cv, view);

      /* fare window */
      /* Solid fill (not a gradient) so the Japanese label sprites,
       * composited over this exact colour, blend in seamlessly. */
      cv.card(48, 164, 1084, 176, 8, [[0, '#123863'], [1, '#123863']]);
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
      cv.text(fareText, 980, 306, 150, COL.white, fareOpts);
      if (unitJp) drawLabel(cv, unitJp, 52, 1040, 278, COL.white, '#123863');
      else cv.text(unitLatin, 1006, 306, 64, COL.white, { font: 'bold', literal: true });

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
          { latin: 'Réserv.', lit: view.toggles.parisResa },
          { latin: 'Suppl.', lit: view.toggles.parisSupp }
        ];
      } else {
        bottoms = [
          { latin: 'Initial $3', lit: false },
          { latin: 'Unit 70¢', lit: false },
          { latin: 'MTA 50¢', lit: false },
          { latin: 'Improv. $1', lit: false },
          { latin: 'Night +$1', lit: view.nycOvernight },
          { latin: 'Rush +$2.50', lit: view.nycRush }
        ];
      }
      bottoms.forEach(function (b, i) {
        (function (index) {
          bottomButton(cv, 48 + i * (bw + gap), by, bw, bh, b.jp, b.latin, b.lit,
            function () { trip.pressBottom(index); render(); }, 'bottom-' + index);
        })(i);
      });

      /* right side: the physical buttons */
      var sx = 1172, sw = 400, sh = 104, sgap = 16;
      var sideLatin = city === 'tokyo' ? null : {
        paris: ['LIBRE', 'EN COURSE', 'A PAYER', 'AUTOROUTE'],
        nyc: ['VACANT', 'HIRED', 'PAY', 'HIGHWAY']
      }[city];
      var sideJp = ['空車', '実車', '支払', '高速'];
      var sideBg = [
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
          function () { trip.press(action, Date.now()); render(); },
          'side-' + action);
      });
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
