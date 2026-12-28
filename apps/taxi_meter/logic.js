'use strict';
/*
 * Trip state for the taxi meter: one drive, three city meters running
 * at once. Pure logic (no kit / car APIs) so it can be unit-tested on
 * a PC; main.js feeds it speed samples and draws what it returns.
 * Node 8 compatible.
 */
var fare = require('./fare');
var slot = require('./slot');

var CITIES = ['tokyo', 'paris', 'nyc'];

/* Dopamine-mode cut-ins: shown once per trip when the displayed Tokyo
 * fare crosses each amount (the three meters run together, so the
 * cut-in is keyed to the Tokyo fare whatever city is on screen; fees
 * and the disability discount count, as they move the displayed
 * fare). `slot` is the ambient-light colour slot flashed for it. */
var MILESTONES = [
  { at: 1000, text: '初乗り突破!!', latin: '', bg: '#0057ff', bg2: '#00cfff', slot: 3 },
  { at: 2500, text: '突入!!', latin: 'FEVER ', bg: '#ff004c', bg2: '#ff8a00', slot: 6 },
  { at: 5000, text: '大台突破!!', latin: '', bg: '#7c00ff', bg2: '#ff00c8', slot: 9 },
  { at: 7500, text: '限界突破!!', latin: '', bg: '#000000', bg2: '#ff004c', slot: 1 },
  { at: 10000, text: '万超え', latin: ' LEGEND!!', bg: '#b8860b', bg2: '#ffee00', slot: 5 }
];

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
 * opts: { pickupYen, fxEur, fxUsd, random, slotWinChance }
 * The cut-in slot machine is off until setSlotEnabled(true) (main.js
 * ties it to dopamine mode + its setting); random is injectable so
 * tests can force wins and losses.
 * mode: 'kuusha' (vacant) -> 'jissha' (hired) -> 'shiharai' (pay) -> kuusha
 */
function createTrip(opts) {
  opts = opts || {};
  var pickupYen = opts.pickupYen == null ? 500 : opts.pickupYen;
  var fx = {
    EUR: opts.fxEur || fare.DEFAULT_FX.EUR,
    USD: opts.fxUsd || fare.DEFAULT_FX.USD
  };

  var random = opts.random || function () { return Math.random(); };
  var slotEnabled = false;
  var slotDiscountYen = 0;   // accumulated slot winnings this trip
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
    demo: false,
    combo: 0,          // fare steps taken this trip (dopamine mode)
    lastFareUpAtMs: 0
  };
  var meters = null;
  var prevMeterYen = null;   // Tokyo meter fare at the last poll
  var prevShownYen = null;   // displayed Tokyo fare at the last poll
  var shownMilestones = {};  // at -> true, once per trip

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
    trip.combo = 0;
    trip.lastFareUpAtMs = 0;
    slotDiscountYen = 0;
    meters = null;
    prevMeterYen = null;
    prevShownYen = null;
    shownMilestones = {};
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
    trip.combo = 0;
    trip.lastFareUpAtMs = 0;
    slotDiscountYen = 0;
    prevMeterYen = null;
    prevShownYen = null;
    shownMilestones = {};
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
    /* Slot winnings come off last, after fees and the disability
     * discount, as a fixed yen amount banked at each win. */
    if (slotDiscountYen > 0) tokyo = Math.max(0, tokyo - slotDiscountYen);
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
      /* fare.js measures from the last increment to the next
       * threshold (distance or low-speed time, whichever fills
       * first) and resets to 0 at every increment. The old
       * max(distance %, time %) pinned the bar near full whenever
       * one accumulator sat high while the other charged. */
      return s.tokyo.progress;
    }
    if (trip.city === 'paris') {
      // No discrete steps: show progress to the 8 EUR minimum, then
      // the fractional euro.
      if (s.paris.minimumApplied) return s.paris.accruedEur / 8;
      return s.paris.fareEur - Math.floor(s.paris.fareEur);
    }
    return (s.nyc.units % 5) / 5;
  }

  /*
   * Fare-up / milestone events since the last poll, for the dopamine
   * mode's pop and cut-ins. Call after feeding samples and after any
   * button that moves the fare. Returns a list of
   * { type: 'fareUp', steps } and { type: 'milestone', milestone }.
   * The first poll of a trip only sets the baseline (the initial
   * fare is not a combo step, and a pickup fee already on at the
   * start does not fire a cut-in until the fare crosses upwards).
   */
  function poll(nowMs) {
    var events = [];
    var f = fares(nowMs);
    if (!f) { prevMeterYen = null; prevShownYen = null; return events; }
    var meterYen = f.snap.tokyo.fareYen;
    if (prevMeterYen != null && meterYen > prevMeterYen) {
      var steps = Math.max(1, Math.round((meterYen - prevMeterYen) / 100));
      trip.combo += steps;
      trip.lastFareUpAtMs = nowMs;
      events.push({ type: 'fareUp', steps: steps, combo: trip.combo });
    }
    if (prevShownYen != null && f.tokyo > prevShownYen) {
      for (var i = 0; i < MILESTONES.length; i++) {
        var m = MILESTONES[i];
        if (prevShownYen < m.at && f.tokyo >= m.at && !shownMilestones[m.at]) {
          shownMilestones[m.at] = true;
          var ev = { type: 'milestone', milestone: m, slot: null };
          if (slotEnabled) {
            var result = slot.spin(random, opts.slotWinChance);
            var won = result.win ? slot.discountFor(f.tokyo) : 0;
            slotDiscountYen += won;
            ev.slot = {
              win: result.win, reels: result.reels,
              discountYen: won, totalDiscountYen: slotDiscountYen
            };
            /* The discount may pull the fare back under the
             * milestone; shownMilestones keeps the cut-in (and the
             * spin) to once per trip regardless. Refresh the
             * baseline so the drop is not read as a new crossing
             * of a lower milestone later. */
            f = fares(nowMs);
          }
          events.push(ev);
        }
      }
    }
    prevMeterYen = meterYen;
    prevShownYen = f.tokyo;
    return events;
  }

  /* The next cut-in above the current displayed Tokyo fare, or null. */
  function nextMilestone(nowMs) {
    var f = fares(nowMs);
    if (!f) return MILESTONES[0];
    for (var i = 0; i < MILESTONES.length; i++) {
      /* Skip milestones already shown: a slot discount can pull
       * the fare back under one, and it will not fire again. */
      if (!shownMilestones[MILESTONES[i].at]
        && f.tokyo < MILESTONES[i].at) return MILESTONES[i];
    }
    return null;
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
      },
      combo: trip.combo,
      slotDiscountYen: slotDiscountYen,
      level: 1 + Math.floor(trip.combo / 5),
      lastFareUpAtMs: trip.lastFareUpAtMs,
      nextMilestone: nextMilestone(nowMs)
    };
  }

  return {
    trip: trip,
    press: press,
    pressMain: pressMain,
    pressBottom: pressBottom,
    cycleCity: cycleCity,
    setSlotEnabled: function (on) { slotEnabled = !!on; },
    sample: sample,
    poll: poll,
    nextMilestone: nextMilestone,
    view: view,
    reset: reset
  };
}

module.exports = {
  CITIES: CITIES,
  MILESTONES: MILESTONES,
  createTrip: createTrip,
  demoSpeed: demoSpeed,
  fmtYen: fmtYen,
  fmtEur: fmtEur,
  fmtUsd: fmtUsd,
  fmtClock: fmtClock
};
