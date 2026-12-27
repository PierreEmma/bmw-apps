'use strict';
/*
 * Trip state for the taxi meter: one drive, three city meters running
 * at once. Pure logic (no kit / car APIs) so it can be unit-tested on
 * a PC; main.js feeds it speed samples and draws what it returns.
 * Node 8 compatible.
 */
var fare = require('./fare');

var CITIES = ['tokyo', 'paris', 'nyc'];

/* Demo drive profile: flowing, a stop, crawling, flowing, a stop.
 * [seconds, km/h] segments, repeated. Used when the kit is feeding
 * demo data and the demoProfile setting is on, so the meter can be
 * checked without a car (the kit's own sim rarely stops). */
var DEMO_SEGMENTS = [[20, 38], [15, 0], [25, 8], [20, 45], [10, 0]];
var DEMO_CYCLE = 90;
function demoSpeed(elapsedSeconds) {
  var x = elapsedSeconds % DEMO_CYCLE;
  for (var i = 0; i < DEMO_SEGMENTS.length; i++) {
    if (x < DEMO_SEGMENTS[i][0]) return DEMO_SEGMENTS[i][1];
    x -= DEMO_SEGMENTS[i][0];
  }
  return 0;
}

function fmtYen(n) {
  return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}
function fmtEur(n) { return n.toFixed(2).replace('.', ','); }
function fmtUsd(n) { return n.toFixed(2); }
function fmtClock(seconds) {
  var s = Math.floor(seconds);
  var m = Math.floor(s / 60);
  var r = s % 60;
  return m + ':' + (r < 10 ? '0' : '') + r;
}

/*
 * opts: { pickupYen, fxEur, fxUsd }
 * mode: 'kuusha' (vacant) -> 'jissha' (hired) -> 'shiharai' (pay) -> kuusha
 */
function createTrip(opts) {
  opts = opts || {};
  var pickupYen = opts.pickupYen == null ? 500 : opts.pickupYen;
  var fx = {
    EUR: opts.fxEur || fare.DEFAULT_FX.EUR,
    USD: opts.fxUsd || fare.DEFAULT_FX.USD
  };

  var trip = {
    mode: 'kuusha',
    city: 'tokyo',
    highway: false,
    // Tokyo bottom-row toggles
    shogai: false,    // disability discount, 10% off
    yoyaku: false,    // reservation fee (same amount as pickup)
    geisha: false,    // pickup fee
    keiyuchi: 0,      // waypoints passed (display only)
    // Paris supplements
    parisResa: false, // reservation, immediate: 4.00 EUR
    parisSupp: false, // 5th passenger supplement: 5.50 EUR
    startedAtMs: 0,
    lastSpeedKmh: null,
    demo: false
  };
  var meters = null;

  function reset() {
    trip.mode = 'kuusha';
    trip.highway = false;
    trip.shogai = false;
    trip.yoyaku = false;
    trip.geisha = false;
    trip.keiyuchi = 0;
    trip.parisResa = false;
    trip.parisSupp = false;
    trip.startedAtMs = 0;
    trip.lastSpeedKmh = null;
    meters = null;
  }

  function startHired(nowMs) {
    meters = {
      tokyo: fare.createMeter(),
      paris: fare.createParisMeter(),
      nyc: fare.createNycMeter()
    };
    meters.tokyo.start(nowMs);
    meters.paris.start(nowMs);
    meters.nyc.start(nowMs);
    meters.tokyo.setTimeChargeEnabled(!trip.highway);
    trip.startedAtMs = nowMs;
    trip.mode = 'jissha';
  }

  /* The big side buttons. Returns the new mode. */
  function press(action, nowMs) {
    if (action === 'kuusha') {
      reset();
    } else if (action === 'jissha') {
      if (trip.mode === 'kuusha') startHired(nowMs);
      else if (trip.mode === 'shiharai') startHired(nowMs);
    } else if (action === 'shiharai') {
      if (trip.mode === 'jissha') trip.mode = 'shiharai';
    } else if (action === 'kousoku') {
      trip.highway = !trip.highway;
      if (meters) meters.tokyo.setTimeChargeEnabled(!trip.highway);
    }
    return trip.mode;
  }

  /* One press of the main bar button cycles vacant -> hired -> pay -> vacant. */
  function pressMain(nowMs) {
    if (trip.mode === 'kuusha') return press('jissha', nowMs);
    if (trip.mode === 'jissha') return press('shiharai', nowMs);
    return press('kuusha', nowMs);
  }

  function cycleCity(dir) {
    var i = CITIES.indexOf(trip.city);
    i = (i + dir + CITIES.length) % CITIES.length;
    trip.city = CITIES[i];
    return trip.city;
  }

  /* Bottom-row buttons, per city. index 0..5. */
  function pressBottom(index) {
    if (trip.city === 'tokyo') {
      if (index === 2) trip.shogai = !trip.shogai;
      else if (index === 3) trip.yoyaku = !trip.yoyaku;
      else if (index === 4) trip.keiyuchi += 1;
      else if (index === 5) trip.geisha = !trip.geisha;
      // 0 (early-morning surcharge) and 1 (highway discount) are
      // indicators: the surcharge is automatic, the discount is the
      // highway button's job.
    } else if (trip.city === 'paris') {
      if (index === 4) trip.parisResa = !trip.parisResa;
      else if (index === 5) trip.parisSupp = !trip.parisSupp;
    }
  }

  /* Feed one speed sample. Only counts while hired. */
  function sample(nowMs, speedKmh, isDemo) {
    trip.demo = !!isDemo;
    if (typeof speedKmh === 'number' && isFinite(speedKmh) && speedKmh >= 0) {
      trip.lastSpeedKmh = speedKmh;
    }
    if (trip.mode !== 'jissha' || !meters) return;
    meters.tokyo.sample(nowMs, speedKmh);
    meters.paris.sample(nowMs, speedKmh);
    meters.nyc.sample(nowMs, speedKmh);
  }

  function snapshots(nowMs) {
    if (!meters) return null;
    return {
      tokyo: meters.tokyo.snapshot(nowMs),
      paris: meters.paris.snapshot(nowMs),
      nyc: meters.nyc.snapshot(nowMs)
    };
  }

  /* Displayed fares with the toggle adjustments applied. */
  function fares(nowMs) {
    var s = snapshots(nowMs);
    if (!s) return null;
    var tokyo = s.tokyo.fareYen
      + (trip.geisha ? pickupYen : 0)
      + (trip.yoyaku ? pickupYen : 0);
    if (trip.shogai) tokyo = Math.round(tokyo * 0.9 / 10) * 10;
    var paris = s.paris.fareEur
      + (trip.parisResa ? 4.00 : 0)
      + (trip.parisSupp ? 5.50 : 0);
    return { tokyo: tokyo, paris: paris, nyc: s.nyc.fareUsd, snap: s };
  }

  /*
   * Fraction (0..1) of the way to the next fare step, for the bar at
   * the top of the meter face.
   */
  function progress(nowMs) {
    var s = snapshots(nowMs);
    if (!s) return 0;
    if (trip.city === 'tokyo') {
      var d = s.tokyo.distanceMeters;
      var distFrac = d <= 1000
        ? d / 1000
        : ((d - 1000) % 232) / 232;
      var timeFrac = (s.tokyo.lowSpeedSeconds % 85) / 85;
      return Math.max(distFrac, trip.highway ? 0 : timeFrac);
    }
    if (trip.city === 'paris') {
      // No discrete steps: show progress to the 8 EUR minimum, then
      // the fractional euro.
      if (s.paris.minimumApplied) return s.paris.accruedEur / 8;
      return s.paris.fareEur - Math.floor(s.paris.fareEur);
    }
    return (s.nyc.units % 5) / 5;
  }

  function view(nowMs) {
    var f = fares(nowMs);
    var elapsed = trip.startedAtMs ? (nowMs - trip.startedAtMs) / 1000 : 0;
    var conv = f ? fare.convertYen(f.tokyo, fx) : null;
    return {
      mode: trip.mode,
      city: trip.city,
      highway: trip.highway,
      demo: trip.demo,
      speedKmh: trip.lastSpeedKmh,
      elapsedSeconds: elapsed,
      distanceMeters: f ? f.snap.tokyo.distanceMeters : 0,
      progress: progress(nowMs),
      fares: f,
      converted: conv,
      night: f ? f.snap.tokyo.night : false,
      parisTarif: fare.parisTarif(nowMs),
      parisMinimum: f ? f.snap.paris.minimumApplied : false,
      nycOvernight: f ? f.snap.nyc.overnight : false,
      nycRush: f ? f.snap.nyc.rush : false,
      toggles: {
        shogai: trip.shogai, yoyaku: trip.yoyaku, geisha: trip.geisha,
        keiyuchi: trip.keiyuchi,
        parisResa: trip.parisResa, parisSupp: trip.parisSupp
      }
    };
  }

  return {
    trip: trip,
    press: press,
    pressMain: pressMain,
    pressBottom: pressBottom,
    cycleCity: cycleCity,
    sample: sample,
    view: view,
    reset: reset
  };
}

module.exports = {
  CITIES: CITIES,
  createTrip: createTrip,
  demoSpeed: demoSpeed,
  fmtYen: fmtYen,
  fmtEur: fmtEur,
  fmtUsd: fmtUsd,
  fmtClock: fmtClock
};
