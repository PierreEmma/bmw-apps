'use strict';
/*
 * Trip state for the taxi meter: one drive, four city meters running
 * at once. Pure logic (no kit / car APIs) so it can be unit-tested on
 * a PC; main.js feeds it speed samples and draws what it returns.
 * Node 8 compatible.
 */
var fare = require('./fare');
var slot = require('./slot');
var timing = require('./timing');

var CITIES = ['tokyo', 'paris', 'london', 'moscow'];

/* Old setting values carry over: the third city was NYC before
 * 0.9.0, so a stored 'nyc' opens as London instead of breaking. */
function normalizeCity(city) {
  if (city === 'nyc') return 'london';
  return CITIES.indexOf(city) >= 0 ? city : 'tokyo';
}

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

/* Soviet / Commune cut-ins: same marks and mechanics as dopamine,
 * deep-red / gold bands and plan-flavoured words, Russian for the
 * Soviet face and French for the Commune face. Generic red and
 * gold styling only - no real party or state emblems. The old
 * single 'communist' style value maps to Soviet. */
var MILESTONES_SOVIET = [
  { at: 1000, text: 'План начался !!', latin: '', bg: '#8f0f14', bg2: '#d4af37', slot: 1 },
  { at: 2500, text: 'Пятилетка идёт !!', latin: '', bg: '#a81218', bg2: '#ffd76a', slot: 1 },
  { at: 5000, text: 'Цель достигнута !!', latin: '', bg: '#7a0a10', bg2: '#d4af37', slot: 5 },
  { at: 7500, text: 'Предел преодолён !!', latin: '', bg: '#5c060a', bg2: '#e05548', slot: 1 },
  { at: 10000, text: 'Большой скачок !!', latin: '', bg: '#8f0f14', bg2: '#ffee00', slot: 5 }
];
var MILESTONES_COMMUNE = [
  { at: 1000, text: 'Le plan commence !!', latin: '', bg: '#8f0f14', bg2: '#d4af37', slot: 1 },
  { at: 2500, text: 'Plan quinquennal !!', latin: '', bg: '#a81218', bg2: '#ffd76a', slot: 1 },
  { at: 5000, text: 'Objectif atteint !!', latin: '', bg: '#7a0a10', bg2: '#d4af37', slot: 5 },
  { at: 7500, text: 'Au-delà des limites !!', latin: '', bg: '#5c060a', bg2: '#e05548', slot: 1 },
  { at: 10000, text: 'Grand Bond en avant !!', latin: '', bg: '#8f0f14', bg2: '#ffee00', slot: 5 }
];

/* The cut-in shown for a mark in a meter style; null off-mark. */
function milestoneFor(style, at) {
  var list = style === 'commune' ? MILESTONES_COMMUNE
    : style === 'soviet' || style === 'communist' ? MILESTONES_SOVIET
    : MILESTONES;
  for (var i = 0; i < list.length; i++) {
    if (list[i].at === at) return list[i];
  }
  return null;
}

/* The slot machine spins at every 500 yen mark the displayed fare
 * crosses (1,000 / 1,500 / 2,000 / ...), not only on cut-ins; a
 * mark that is also a cut-in milestone carries the spin inside
 * the cut-in band. At every 2,500 yen mark a losing spin earns
 * one revival spin. Wins bank 10% of the fare, but the banked
 * total is capped at 20% of the fare before slot discounts, so
 * spinning twice as often cannot discount the trip away. */
var SLOT_STEP_YEN = 500;
var REVIVAL_STEP_YEN = 2500;
/* Timing event at random fare intervals: a chain of two or
 * three controller commands (press / turn / tilt) at 1.3 s
 * apiece banks its reward off, in its own pot beside the slot
 * discount; a miss earns one revival try. The gap to the next
 * event is drawn uniformly from 1,500 to 3,500 yen of displayed
 * fare (mean 2,500, the old fixed step) at the start of the
 * trip and again as each event fires, so the moment cannot be
 * anticipated - nothing on screen counts down to it. The slot
 * spins at every 500-yen mark as usual; when both land in the
 * same poll the timing event queues behind the slot / cut-in
 * band in main.js, so the panels never overlap. Off until
 * setTimingEnabled(true) (main.js ties it to dopamine mode + its
 * setting). A miss costs nothing either way. */
var TIMING_MIN_GAP_YEN = 1500;
var TIMING_MAX_GAP_YEN = 3500;
function timingGapYen(random) {
  var r = (random || Math.random)();
  if (!(r >= 0)) r = 0;
  if (r > 1) r = 1;
  return Math.round(TIMING_MIN_GAP_YEN
    + r * (TIMING_MAX_GAP_YEN - TIMING_MIN_GAP_YEN));
}
var SLOT_DISCOUNT_CAP_RATE = 0.20;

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

/* The top-left lamp: 賃走 on the Yazaki face, 珍走 in dopamine
 * mode (a pun the owner asked for), Товарищ on the Soviet face
 * (labelled in Russian) and Camarade on the Commune face
 * (labelled in French).
 * Accepts the style name, or the old boolean (true = dopamine).
 * Tokyo only; other cities show their tarif/rate text instead. */
function modeLampLabel(city, style) {
  if (city !== 'tokyo') return null;
  if (style === 'commune') return 'Camarade';
  if (style === 'soviet' || style === 'communist') return 'Товарищ';
  return style === 'dopa' || style === true ? '珍走' : '賃走';
}

function fmtYen(n) {
  return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}
function fmtEur(n) { return n.toFixed(2).replace('.', ','); }
function fmtGbp(n) { return n.toFixed(2); }
function fmtRub(n) { return fmtYen(n); }
function fmtClock(seconds) {
  var s = Math.floor(seconds);
  var m = Math.floor(s / 60);
  var r = s % 60;
  return m + ':' + (r < 10 ? '0' : '') + r;
}

/*
 * opts: { pickupYen, fxEur, fxGbp, fxRub, random, timingRandom, slotWinChance }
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
    GBP: opts.fxGbp || fare.DEFAULT_FX.GBP,
    RUB: opts.fxRub || fare.DEFAULT_FX.RUB
  };

  var random = opts.random || function () { return Math.random(); };
  /* Separate draw for the timing-event gaps so tests can pin the
   * schedule without disturbing the slot sequence; in the car
   * both fall through to Math.random. */
  var timingRandom = opts.timingRandom || random;
  var slotEnabled = false;
  var slotDiscountYen = 0;   // accumulated slot winnings this trip
  var slotWins = 0;          // 777s this trip (revival wins count)
  var slotSpins = 0;         // spins taken this trip, revivals included
  var timingEnabled = false;
  var timingDiscountYen = 0; // banked timing-event rewards this trip
  var timingWins = 0;        // timing events succeeded this trip
  var timingEvents = 0;      // timing events offered this trip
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
    paidAtMs: 0,
    lastSpeedKmh: null,
    demo: false,
    combo: 0,          // fare steps taken this trip (dopamine mode)
    lastFareUpAtMs: 0
  };
  var meters = null;
  var prevMeterYen = null;   // Tokyo meter fare at the last poll
  var prevShownYen = null;   // displayed Tokyo fare at the last poll
  var shownMilestones = {};  // at -> true, once per trip
  var shownSlotMarks = {};   // 500-yen mark -> true, once per trip
  var nextTimingAtYen = null; // displayed fare the next event fires at
  var timingBaselineYen = null; // displayed fare when it was drawn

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
    trip.paidAtMs = 0;
    trip.lastSpeedKmh = null;
    trip.combo = 0;
    trip.lastFareUpAtMs = 0;
    slotDiscountYen = 0;
    slotWins = 0;
    slotSpins = 0;
    timingDiscountYen = 0;
    timingWins = 0;
    timingEvents = 0;
    meters = null;
    prevMeterYen = null;
    prevShownYen = null;
    shownMilestones = {};
    shownSlotMarks = {};
    nextTimingAtYen = null;
    timingBaselineYen = null;
  }

  function startHired(nowMs) {
    meters = {
      tokyo: fare.createMeter(),
      paris: fare.createParisMeter(),
      london: fare.createLondonMeter(),
      moscow: fare.createMoscowMeter()
    };
    meters.tokyo.start(nowMs);
    meters.paris.start(nowMs);
    meters.london.start(nowMs);
    meters.moscow.start(nowMs);
    meters.tokyo.setTimeChargeEnabled(!trip.highway);
    trip.startedAtMs = nowMs;
    trip.paidAtMs = 0;
    trip.mode = 'jissha';
    trip.combo = 0;
    trip.lastFareUpAtMs = 0;
    slotDiscountYen = 0;
    slotWins = 0;
    slotSpins = 0;
    timingDiscountYen = 0;
    timingWins = 0;
    timingEvents = 0;
    prevMeterYen = null;
    prevShownYen = null;
    shownMilestones = {};
    shownSlotMarks = {};
    nextTimingAtYen = null;
    timingBaselineYen = null;
  }

  /* The big side buttons. Returns the new mode. */
  function press(action, nowMs) {
    if (action === 'kuusha') {
      reset();
    } else if (action === 'jissha') {
      if (trip.mode === 'kuusha') startHired(nowMs);
      else if (trip.mode === 'shiharai') startHired(nowMs);
    } else if (action === 'shiharai') {
      if (trip.mode === 'jissha') {
        trip.mode = 'shiharai';
        trip.paidAtMs = nowMs;
      }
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
    trip.city = normalizeCity(trip.city);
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
    meters.london.sample(nowMs, speedKmh);
    meters.moscow.sample(nowMs, speedKmh);
  }

  function snapshots(nowMs) {
    if (!meters) return null;
    return {
      tokyo: meters.tokyo.snapshot(nowMs),
      paris: meters.paris.snapshot(nowMs),
      london: meters.london.snapshot(nowMs),
      moscow: meters.moscow.snapshot(nowMs)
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
     * discount, as a fixed yen amount banked at each win. Timing
     * rewards are their own pot, taken off after the slot's. */
    if (slotDiscountYen > 0) tokyo = Math.max(0, tokyo - slotDiscountYen);
    if (timingDiscountYen > 0) {
      tokyo = Math.max(0, tokyo - timingDiscountYen);
    }
    var paris = s.paris.fareEur
      + (trip.parisResa ? 4.00 : 0)
      + (trip.parisSupp ? 5.50 : 0);
    return { tokyo: tokyo, paris: paris, london: s.london.fareGbp,
      moscow: s.moscow.fareRub, snap: s };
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
    if (trip.city === 'london') {
      return s.london.unitFraction - Math.floor(s.london.unitFraction);
    }
    /* Moscow: progress through the included 1 km / 3 min, then
     * the fractional rouble. */
    if (s.moscow.minimumApplied) {
      return Math.max(s.moscow.distanceMeters / 1000,
        s.moscow.elapsedSeconds / 180);
    }
    return s.moscow.fareRub - Math.floor(s.moscow.fareRub);
  }

  /*
   * One slot spin at a 500-yen mark, with a hyper-chance third-
   * reel respin on a 77x miss and the revival spin when a
   * 2,500-yen mark still has not won. Banks winnings (capped) and returns
   * the slot record for the event. `shownYen` is the displayed
   * fare at the crossing, before this spin's discount.
   */
  function spinAt(markYen, shownYen) {
    function bank(win) {
      if (!win) return 0;
      slotWins += 1;
      var beforeSlot = shownYen + slotDiscountYen;
      var cap = Math.floor(beforeSlot * SLOT_DISCOUNT_CAP_RATE / 10) * 10;
      var room = Math.max(0, cap - slotDiscountYen);
      var won = Math.min(slot.discountFor(shownYen), room);
      slotDiscountYen += won;
      return won;
    }
    /* One full spin, plus its hyper chance when the reels land
     * 77x: the third reel respins once (slot.hyperSpin). */
    function oneSpin() {
      var result = slot.spin(random, opts.slotWinChance);
      slotSpins += 1;
      var rec = {
        win: result.win, reels: result.reels,
        discountYen: bank(result.win),
        hyper: null
      };
      if (!result.win && slot.isHyperChance(result.reels)) {
        var h = slot.hyperSpin(random, opts.hyperWinChance);
        slotSpins += 1;
        rec.hyper = {
          win: h.win, reels: h.reels,
          discountYen: bank(h.win)
        };
      }
      rec.won = rec.win || !!(rec.hyper && rec.hyper.win);
      return rec;
    }
    var first = oneSpin();
    var record = {
      at: markYen,
      win: first.win, reels: first.reels,
      discountYen: first.discountYen,
      hyper: first.hyper,
      revival: null,
      totalDiscountYen: slotDiscountYen
    };
    /* A hyper miss at a 2,500-yen mark still earns the revival
     * spin (which can itself hyper); only a win ends the chain. */
    if (!first.won && markYen % REVIVAL_STEP_YEN === 0) {
      record.revival = oneSpin();
      record.totalDiscountYen = slotDiscountYen;
    }
    record.finalWin = first.won
      || !!(record.revival && record.revival.won);
    return record;
  }

  /*
   * Fare-up / milestone / slot events since the last poll, for the
   * dopamine mode's pop, cut-ins and slot bands. Call after
   * feeding samples and after any button that moves the fare.
   * Returns { type: 'fareUp', steps }, { type: 'milestone',
   * milestone, slot } for cut-ins, and { type: 'slot', at, slot }
   * for plain 500-yen marks. The first poll of a trip only sets
   * the baseline (the initial fare is not a combo step, and a
   * pickup fee already on at the start does not fire until the
   * fare crosses upwards).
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
    /* Draw the first gap once the trip is under way (and again
     * if the event is switched on mid-trip): the threshold is
     * the displayed fare now plus a random 1,500-3,500 yen. The
     * baseline poll itself never fires, so a pickup fee already
     * on at the start cannot trigger it instantly. */
    if (timingEnabled && nextTimingAtYen == null
        && trip.mode === 'jissha') {
      timingBaselineYen = f.tokyo;
      nextTimingAtYen = f.tokyo + timingGapYen(timingRandom);
    }
    if (prevShownYen != null && f.tokyo > prevShownYen) {
      /* Every 500-yen mark crossed, in order. A mark that is also
       * a cut-in milestone becomes the milestone event (the spin
       * rides inside its band); other marks are slot-only. Marks
       * and milestones each fire once per trip, so a slot discount
       * pulling the fare back under a mark never re-fires it. The
       * slot spins at every mark, 2,500-yen marks included. */
      var firstMark = Math.floor(prevShownYen / SLOT_STEP_YEN) * SLOT_STEP_YEN
        + SLOT_STEP_YEN;
      for (var mark = firstMark; mark <= f.tokyo; mark += SLOT_STEP_YEN) {
        if (mark < SLOT_STEP_YEN * 2) continue; // initial fare, no spin
        var milestone = null;
        for (var i = 0; i < MILESTONES.length; i++) {
          if (MILESTONES[i].at === mark) milestone = MILESTONES[i];
        }
        if (milestone && !shownMilestones[mark]) {
          shownMilestones[mark] = true;
          shownSlotMarks[mark] = true;
          var ev = { type: 'milestone', milestone: milestone, slot: null };
          if (slotEnabled) {
            ev.slot = spinAt(mark, f.tokyo);
            f = fares(nowMs);
          }
          events.push(ev);
        } else if (!milestone && slotEnabled && !shownSlotMarks[mark]) {
          shownSlotMarks[mark] = true;
          var record = spinAt(mark, f.tokyo);
          f = fares(nowMs);
          events.push({ type: 'slot', at: mark, slot: record });
        }
      }
      /* The random timing event: fires when the displayed fare
       * reaches the drawn threshold, after any slot / milestone
       * event from the same poll (main.js queues it behind that
       * band). The next gap is drawn at once from the fare now,
       * before any reward discount, so successive events stay
       * 1,500-3,500 yen of fare apart. */
      if (timingEnabled && nextTimingAtYen != null
          && prevShownYen < nextTimingAtYen
          && f.tokyo >= nextTimingAtYen) {
        var atYen = nextTimingAtYen;
        timingEvents += 1;
        events.push({ type: 'timing', at: atYen });
        timingBaselineYen = f.tokyo;
        nextTimingAtYen = f.tokyo + timingGapYen(timingRandom);
      }
    }
    prevMeterYen = meterYen;
    prevShownYen = f.tokyo;
    return events;
  }

  /* A timing event succeeded: bank the chain's reward (100 yen
   * for two commands, 200 for three; main.js passes the run's
   * rewardYen). Returns the yen taken off (the whole reward;
   * the fare floor is in fares()). */
  function bankTimingSuccess(rewardYen) {
    var yen = rewardYen > 0 ? rewardYen : timing.REWARD_YEN;
    timingWins += 1;
    timingDiscountYen += yen;
    return yen;
  }

  /* The next 500-yen slot mark above the displayed fare. */
  function nextSlotMark(nowMs) {
    var f = fares(nowMs);
    if (!f) return SLOT_STEP_YEN * 2;
    var mark = Math.floor(f.tokyo / SLOT_STEP_YEN) * SLOT_STEP_YEN
      + SLOT_STEP_YEN;
    while (shownSlotMarks[mark]) mark += SLOT_STEP_YEN;
    return mark;
  }

  /* The next timing event is deliberately not exposed: it fires
   * at a random fare, and a countdown would give the moment
   * away. Kept as an always-null accessor so no display code can
   * accidentally start counting down to it. */
  function nextTimingMark() { return null; }

  /*
   * Settlement summary for the pay screen: what the trip was, what
   * the slot took off, and what is finally owed. Null before the
   * first hire; main.js shows it while the mode is 'shiharai'.
   */
  function result(nowMs) {
    var f = fares(nowMs);
    if (!f) return null;
    var endMs = trip.mode === 'shiharai' && trip.paidAtMs
      ? trip.paidAtMs : nowMs;
    return {
      distanceMeters: f.snap.tokyo.distanceMeters,
      elapsedSeconds: trip.startedAtMs
        ? Math.max(0, (endMs - trip.startedAtMs) / 1000) : 0,
      fareBeforeSlotYen: f.tokyo + slotDiscountYen + timingDiscountYen,
      slotWins: slotWins,
      slotSpins: slotSpins,
      slotDiscountYen: slotDiscountYen,
      timingWins: timingWins,
      timingEvents: timingEvents,
      timingDiscountYen: timingDiscountYen,
      geisha: trip.geisha,
      yoyaku: trip.yoyaku,
      shogai: trip.shogai,
      pickupYen: pickupYen,
      finalYen: f.tokyo,
      converted: fare.convertYen(f.tokyo, fx),
      parisEur: f.paris,
      londonGbp: f.london,
      moscowRub: f.moscow
    };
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
    var endMs = trip.mode === 'shiharai' && trip.paidAtMs
      ? trip.paidAtMs : nowMs;
    var elapsed = trip.startedAtMs ? (endMs - trip.startedAtMs) / 1000 : 0;
    var conv = f ? fare.convertYen(f.tokyo, fx) : null;
    var tk = f ? f.snap.tokyo : null;
    return {
      mode: trip.mode,
      city: trip.city,
      highway: trip.highway,
      demo: trip.demo,
      speedKmh: trip.lastSpeedKmh,
      elapsedSeconds: elapsed,
      distanceMeters: f ? f.snap.tokyo.distanceMeters : 0,
      progress: progress(nowMs),
      /* The two separate gauges: next distance step / next
       * low-speed time step (fare.js gauges()). */
      distanceProgress: tk ? tk.distanceProgress : 0,
      timeProgress: tk ? tk.timeProgress : 0,
      distanceRemainingMeters: tk ? tk.distanceRemainingMeters : 0,
      timeRemainingSeconds: tk ? tk.timeRemainingSeconds : 0,
      timeAccumulating: tk ? tk.timeAccumulating : false,
      result: trip.mode === 'shiharai' ? result(nowMs) : null,
      fares: f,
      converted: conv,
      night: f ? f.snap.tokyo.night : false,
      parisTarif: fare.parisTarif(nowMs),
      parisMinimum: f ? f.snap.paris.minimumApplied : false,
      londonTariff: fare.londonTariff(nowMs),
      londonLong: f ? f.snap.london.longJourney : false,
      moscowHour: fare.moscowLocal(nowMs).hour,
      moscowMinimum: f ? f.snap.moscow.minimumApplied : false,
      toggles: {
        shogai: trip.shogai, yoyaku: trip.yoyaku, geisha: trip.geisha,
        keiyuchi: trip.keiyuchi,
        parisResa: trip.parisResa, parisSupp: trip.parisSupp
      },
      combo: trip.combo,
      slotDiscountYen: slotDiscountYen,
      slotWins: slotWins,
      slotSpins: slotSpins,
      timingDiscountYen: timingDiscountYen,
      timingWins: timingWins,
      level: 1 + Math.floor(trip.combo / 5),
      lastFareUpAtMs: trip.lastFareUpAtMs,
      nextMilestone: nextMilestone(nowMs),
      nextSlotMark: nextSlotMark(nowMs),
      nextTimingMark: nextTimingMark(nowMs)
    };
  }

  return {
    trip: trip,
    press: press,
    pressMain: pressMain,
    pressBottom: pressBottom,
    cycleCity: cycleCity,
    setSlotEnabled: function (on) { slotEnabled = !!on; },
    setTimingEnabled: function (on) {
      timingEnabled = !!on;
      /* Switching off drops the drawn threshold; switching back
       * on draws a fresh gap from the fare at the next poll. */
      if (!timingEnabled) {
        nextTimingAtYen = null;
        timingBaselineYen = null;
      }
    },
    bankTimingSuccess: bankTimingSuccess,
    sample: sample,
    poll: poll,
    nextMilestone: nextMilestone,
    nextSlotMark: nextSlotMark,
    nextTimingMark: nextTimingMark,
    result: result,
    view: view,
    reset: reset
  };
}

module.exports = {
  CITIES: CITIES,
  MILESTONES: MILESTONES,
  MILESTONES_SOVIET: MILESTONES_SOVIET,
  MILESTONES_COMMUNE: MILESTONES_COMMUNE,
  milestoneFor: milestoneFor,
  SLOT_STEP_YEN: SLOT_STEP_YEN,
  REVIVAL_STEP_YEN: REVIVAL_STEP_YEN,
  SLOT_DISCOUNT_CAP_RATE: SLOT_DISCOUNT_CAP_RATE,
  TIMING_MIN_GAP_YEN: TIMING_MIN_GAP_YEN,
  TIMING_MAX_GAP_YEN: TIMING_MAX_GAP_YEN,
  timingGapYen: timingGapYen,
  createTrip: createTrip,
  demoSpeed: demoSpeed,
  modeLampLabel: modeLampLabel,
  fmtYen: fmtYen,
  fmtEur: fmtEur,
  fmtGbp: fmtGbp,
  fmtRub: fmtRub,
  normalizeCity: normalizeCity,
  fmtClock: fmtClock
};
