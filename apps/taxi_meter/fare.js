'use strict';
/*
 * Taxi fare engine for a BMW iDrive 7 (MGU) app.
 * Pure logic, no car APIs: feed it timestamped speed samples.
 *
 * Default rates: Tokyo special wards / Musashino / Mitaka, ordinary car,
 * upper fare in force since 2026-04-20.
 *   initial: 500 yen for the first 1.0 km
 *   distance: +100 yen per 232 m beyond that
 *   time-distance: +100 yen per 85 s spent at <= 10 km/h
 *   night (22:00-05:00): fare units x1.2 (600 yen / 120 yen)
 *
 * Distance is integrated from speed with the trapezoidal rule, so the
 * caller only needs periodic speed samples (the car's
 * Vehicle2.statusCarSpeed2 signal via the idrive7-apps kit).
 */

var TOKYO_2026 = {
  initialMeters: 1000,
  initialYen: 500,
  stepMeters: 232,
  stepYen: 100,
  lowSpeedKmh: 10,
  lowSpeedStepSeconds: 85,
  nightStartHour: 22,
  nightEndHour: 5,
  nightMultiplier: 1.2
};

function isNight(date, rates) {
  var h = date.getHours();
  if (rates.nightStartHour <= rates.nightEndHour) {
    return h >= rates.nightStartHour && h < rates.nightEndHour;
  }
  return h >= rates.nightStartHour || h < rates.nightEndHour;
}

function createMeter(rates) {
  rates = rates || TOKYO_2026;
  var state = null;

  function unitYen(atMs) {
    var base = rates.stepYen;
    return isNight(new Date(atMs), rates) ? Math.round(base * rates.nightMultiplier) : base;
  }

  function start(atMs) {
    var night = isNight(new Date(atMs), rates);
    state = {
      startedAtMs: atMs,
      lastAtMs: atMs,
      lastSpeedKmh: null,
      distanceMeters: 0,
      lowSpeedSeconds: 0,
      // Fare is accumulated increment by increment so that crossing
      // 22:00 / 05:00 mid-trip only reprices later increments.
      fareYen: night ? Math.round(rates.initialYen * rates.nightMultiplier) : rates.initialYen,
      distanceStepsCharged: 0,
      timeStepsCharged: 0,
      // Progress bar: measured from the last increment (of either
      // kind) towards whichever threshold comes next, so the bar
      // returns to 0 at every increment. Spans are the distance /
      // low-speed seconds remaining to the next threshold, recorded
      // when the baselines are set.
      progressBaseDistance: 0,
      progressBaseLowSeconds: 0,
      progressSpanDistance: rates.initialMeters,
      progressSpanLowSeconds: rates.lowSpeedStepSeconds,
      nightAtStart: night,
      // Highway driving: the time-distance charge does not apply.
      timeChargeEnabled: true
    };
    return snapshot(atMs);
  }

  // speedKmh: current vehicle speed. Samples may arrive at any cadence;
  // gaps over maxGapSeconds are not integrated (app was suspended /
  // car slept), they only reset the trapezoid anchor.
  function sample(atMs, speedKmh, maxGapSeconds) {
    if (!state) start(atMs);
    if (typeof speedKmh !== 'number' || !isFinite(speedKmh) || speedKmh < 0) {
      return snapshot(atMs);
    }
    var gapLimit = (maxGapSeconds == null ? 5 : maxGapSeconds) * 1000;
    var dtMs = atMs - state.lastAtMs;
    if (state.lastSpeedKmh != null && dtMs > 0 && dtMs <= gapLimit) {
      var dtS = dtMs / 1000;
      var avgKmh = (state.lastSpeedKmh + speedKmh) / 2;
      state.distanceMeters += avgKmh * 1000 / 3600 * dtS;
      if (state.timeChargeEnabled && avgKmh <= rates.lowSpeedKmh) {
        state.lowSpeedSeconds += dtS;
      }
      charge(atMs);
    }
    state.lastAtMs = atMs;
    state.lastSpeedKmh = speedKmh;
    return snapshot(atMs);
  }

  function charge(atMs) {
    var charged = false;
    var over = state.distanceMeters - rates.initialMeters;
    var distSteps = over > 0 ? Math.ceil(over / rates.stepMeters) : 0;
    while (state.distanceStepsCharged < distSteps) {
      state.fareYen += unitYen(atMs);
      state.distanceStepsCharged += 1;
      charged = true;
    }
    var timeSteps = Math.floor(state.lowSpeedSeconds / rates.lowSpeedStepSeconds);
    while (state.timeStepsCharged < timeSteps) {
      state.fareYen += unitYen(atMs);
      state.timeStepsCharged += 1;
      charged = true;
    }
    if (charged) {
      state.progressBaseDistance = state.distanceMeters;
      state.progressBaseLowSeconds = state.lowSpeedSeconds;
      state.progressSpanDistance = rates.initialMeters
        + state.distanceStepsCharged * rates.stepMeters
        - state.distanceMeters;
      state.progressSpanLowSeconds = (state.timeStepsCharged + 1)
        * rates.lowSpeedStepSeconds - state.lowSpeedSeconds;
    }
  }

  /*
   * Fraction of the way to the next increment, for the bar. Distance
   * and low-speed time accumulate towards separate thresholds; the
   * next increment comes from whichever fills first, so while the
   * time charge is accumulating (at or below the low-speed limit)
   * the bar shows the fuller of the two. While driving faster the
   * time side is frozen and must not pin the bar near full - the
   * next increment then comes from distance alone. Either way the
   * baselines reset at every increment, so the bar returns to 0.
   */
  function progress() {
    if (!state) return 0;
    function frac(done, span) {
      if (span <= 0) return done > 0 ? 1 : 0;
      var f = done / span;
      return f < 0 ? 0 : f > 1 ? 1 : f;
    }
    var distFrac = frac(state.distanceMeters - state.progressBaseDistance,
      state.progressSpanDistance);
    var timeAccumulating = state.timeChargeEnabled
      && state.lastSpeedKmh != null
      && state.lastSpeedKmh <= rates.lowSpeedKmh;
    if (!timeAccumulating) return distFrac;
    var timeFrac = frac(state.lowSpeedSeconds - state.progressBaseLowSeconds,
      state.progressSpanLowSeconds);
    return Math.max(distFrac, timeFrac);
  }

  /*
   * The two gauges shown separately on the meter face: progress to
   * the next distance step (232 m past the initial 1.0 km) and to
   * the next low-speed time step (85 s at or below 10 km/h). Each
   * fills and resets on its own threshold, unlike `progress`
   * above, which merges them into one bar. The time gauge holds
   * its value while driving fast (the accumulated low-speed
   * seconds are kept) and while the highway switch disables the
   * time charge; timeAccumulating says whether it is filling now.
   */
  function gauges() {
    if (!state) {
      return { distanceProgress: 0, timeProgress: 0,
        distanceRemainingMeters: rates.initialMeters,
        timeRemainingSeconds: rates.lowSpeedStepSeconds,
        timeAccumulating: false };
    }
    var nextThreshold = rates.initialMeters
      + state.distanceStepsCharged * rates.stepMeters;
    var span = state.distanceStepsCharged === 0
      ? rates.initialMeters : rates.stepMeters;
    var remaining = Math.max(0, nextThreshold - state.distanceMeters);
    var timeInStep = state.lowSpeedSeconds
      - state.timeStepsCharged * rates.lowSpeedStepSeconds;
    return {
      distanceProgress: Math.max(0, Math.min(1, 1 - remaining / span)),
      timeProgress: Math.max(0, Math.min(1,
        timeInStep / rates.lowSpeedStepSeconds)),
      distanceRemainingMeters: remaining,
      timeRemainingSeconds: Math.max(0,
        rates.lowSpeedStepSeconds - timeInStep),
      timeAccumulating: state.timeChargeEnabled
        && state.lastSpeedKmh != null
        && state.lastSpeedKmh <= rates.lowSpeedKmh
    };
  }

  function snapshot(atMs) {
    if (!state) return null;
    var g = gauges();
    return {
      fareYen: state.fareYen,
      distanceMeters: state.distanceMeters,
      distanceKm: state.distanceMeters / 1000,
      elapsedSeconds: Math.max(0, (atMs - state.startedAtMs) / 1000),
      lowSpeedSeconds: state.lowSpeedSeconds,
      speedKmh: state.lastSpeedKmh,
      progress: progress(),
      distanceProgress: g.distanceProgress,
      timeProgress: g.timeProgress,
      distanceRemainingMeters: g.distanceRemainingMeters,
      timeRemainingSeconds: g.timeRemainingSeconds,
      timeAccumulating: g.timeAccumulating,
      night: isNight(new Date(atMs), rates),
      timeChargeEnabled: state.timeChargeEnabled
    };
  }

  function setTimeChargeEnabled(enabled) {
    if (state) state.timeChargeEnabled = !!enabled;
  }

  return {
    start: start, sample: sample, snapshot: snapshot, rates: rates,
    setTimeChargeEnabled: setTimeChargeEnabled
  };
}

// Sub-display conversion. Rates are JPY per unit, configurable in the
// app settings; defaults are reference rates (EUR/JPY 173.7 from
// 2026-12-26, GBP/JPY 207.2 and RUB/JPY 1.98 from 2026-12-30).
// The car is usually
// offline, so the meter must not depend on fetching live rates.
var DEFAULT_FX = { EUR: 173.7, GBP: 207.2, RUB: 1.98 };

function convertYen(fareYen, fx) {
  fx = fx || DEFAULT_FX;
  return {
    EUR: fareYen / fx.EUR,
    GBP: fareYen / fx.GBP,
    RUB: fareYen / (fx.RUB || DEFAULT_FX.RUB)
  };
}

/*
 * Paris, London and Moscow modes. These run the meter on the local fare rules
 * themselves, not on a converted yen fare. Time-of-day rules use the
 * actual local time in Paris / London / Moscow (computed from UTC
 * with the EU / UK DST rules; Moscow is UTC+3 all year), so driving
 * in Tokyo at 21:00 shows each city's tariff for that hour.
 */

function lastSundayUtcMs(year, monthIndex, hourUtc) {
  var d = new Date(Date.UTC(year, monthIndex + 1, 0, hourUtc, 0, 0));
  d.setUTCDate(d.getUTCDate() - d.getUTCDay());
  return d.getTime();
}
// Returns {hour, day} in the zone; day is 0=Sunday.
function parisLocal(atMs) {
  var year = new Date(atMs).getUTCFullYear();
  var dst = atMs >= lastSundayUtcMs(year, 2, 1) && atMs < lastSundayUtcMs(year, 9, 1);
  var d = new Date(atMs + (dst ? 2 : 1) * 3600 * 1000);
  return { hour: d.getUTCHours(), day: d.getUTCDay() };
}
function londonLocal(atMs) {
  var year = new Date(atMs).getUTCFullYear();
  var dst = atMs >= lastSundayUtcMs(year, 2, 1)
    && atMs < lastSundayUtcMs(year, 9, 1);
  var d = new Date(atMs + (dst ? 1 : 0) * 3600 * 1000);
  return { hour: d.getUTCHours(), day: d.getUTCDay() };
}

function moscowLocal(atMs) {
  var d = new Date(atMs + 3 * 3600 * 1000);
  return { hour: d.getUTCHours(), day: d.getUTCDay() };
}

// Paris taxis, intra-muros, 2026 rates (arrete prefectoral 2026-00088).
var PARIS_2026 = {
  pickupEur: 3.00,
  minimumEur: 8.00,
  tarifs: {
    A: { perKm: 1.30, perHour: 39.55 },
    B: { perKm: 1.66, perHour: 52.56 },
    C: { perKm: 1.76, perHour: 43.15 }
  }
};
// Public holidays are not modelled; Sundays follow the Sunday rule.
function parisTarif(atMs) {
  var t = parisLocal(atMs);
  if (t.day === 0 && t.hour < 7) return 'C';
  if (t.day >= 1 && t.day <= 6 && t.hour >= 10 && t.hour < 17) return 'A';
  return 'B';
}

function createParisMeter() {
  var state = null;
  function start(atMs) {
    state = {
      startedAtMs: atMs, lastAtMs: atMs, lastSpeedKmh: null,
      distanceMeters: 0, accruedEur: PARIS_2026.pickupEur
    };
    return snapshot(atMs);
  }
  function sample(atMs, speedKmh, maxGapSeconds) {
    if (!state) start(atMs);
    if (typeof speedKmh !== 'number' || !isFinite(speedKmh) || speedKmh < 0) return snapshot(atMs);
    var gapLimit = (maxGapSeconds == null ? 5 : maxGapSeconds) * 1000;
    var dtMs = atMs - state.lastAtMs;
    if (state.lastSpeedKmh != null && dtMs > 0 && dtMs <= gapLimit) {
      var dtS = dtMs / 1000;
      var avgKmh = (state.lastSpeedKmh + speedKmh) / 2;
      var meters = avgKmh * 1000 / 3600 * dtS;
      state.distanceMeters += meters;
      // Horokilometric meter: above the threshold speed it charges by
      // distance, below it by time. Threshold = perHour / perKm.
      var tarif = PARIS_2026.tarifs[parisTarif(atMs)];
      if (avgKmh >= tarif.perHour / tarif.perKm) {
        state.accruedEur += meters / 1000 * tarif.perKm;
      } else {
        state.accruedEur += dtS / 3600 * tarif.perHour;
      }
    }
    state.lastAtMs = atMs;
    state.lastSpeedKmh = speedKmh;
    return snapshot(atMs);
  }
  function snapshot(atMs) {
    if (!state) return null;
    return {
      fareEur: Math.max(PARIS_2026.minimumEur, state.accruedEur),
      accruedEur: state.accruedEur,
      minimumApplied: state.accruedEur < PARIS_2026.minimumEur,
      tarif: parisTarif(atMs),
      distanceMeters: state.distanceMeters,
      elapsedSeconds: Math.max(0, (atMs - state.startedAtMs) / 1000),
      speedKmh: state.lastSpeedKmh
    };
  }
  return { start: start, sample: sample, snapshot: snapshot };
}

// London black cab meter: TfL taxi tariffs in force from
// 2026-04-25 (tfl.gov.uk/how-to-pay/check-travel-costs/taxi-fares/
// tariffs). Minimum fare GBP 4.40 at all times, covering the first
// two 20p units; then 20p per unit of distance or time, whichever
// is reached first (time charging below 10.4 mph). Tariff 1:
// Mon-Fri 05:00-20:00; Tariff 2: Mon-Fri 20:00-22:00 and Sat/Sun
// 05:00-22:00; Tariff 3: every night 22:00-05:00 and public
// holidays (holidays are not modelled, like Paris). On Tariffs 1
// and 3 the unit shrinks to the Tariff 2 size once the journey
// reaches about six miles ("Tariff 4" for longer journeys).
var LONDON_2026 = {
  minimumGbp: 4.40,
  unitGbp: 0.20,
  includedUnits: 2,
  tariffs: {
    1: { stepMeters: 77.9, stepSeconds: 16.8, longAfterMeters: 9581.7 },
    2: { stepMeters: 64.5, stepSeconds: 13.9, longAfterMeters: null },
    3: { stepMeters: 60.9, stepSeconds: 13.1, longAfterMeters: 9622.2 }
  },
  longStep: { stepMeters: 64.5, stepSeconds: 13.9 }
};

function londonTariff(atMs) {
  var t = londonLocal(atMs);
  if (t.hour >= 22 || t.hour < 5) return 3;
  if (t.day >= 1 && t.day <= 5 && t.hour < 20) return 1;
  return 2;
}

function createLondonMeter() {
  var state = null;
  function start(atMs) {
    state = {
      startedAtMs: atMs, lastAtMs: atMs, lastSpeedKmh: null,
      distanceMeters: 0, unitFraction: 0
    };
    return snapshot(atMs);
  }
  function stepFor(atMs) {
    var tariff = LONDON_2026.tariffs[londonTariff(atMs)];
    var long = tariff.longAfterMeters != null
      && state.distanceMeters >= tariff.longAfterMeters;
    return long ? LONDON_2026.longStep : tariff;
  }
  function sample(atMs, speedKmh, maxGapSeconds) {
    if (!state) start(atMs);
    if (typeof speedKmh !== 'number' || !isFinite(speedKmh) || speedKmh < 0) return snapshot(atMs);
    var gapLimit = (maxGapSeconds == null ? 5 : maxGapSeconds) * 1000;
    var dtMs = atMs - state.lastAtMs;
    if (state.lastSpeedKmh != null && dtMs > 0 && dtMs <= gapLimit) {
      var dtS = dtMs / 1000;
      var avgKmh = (state.lastSpeedKmh + speedKmh) / 2;
      var meters = avgKmh * 1000 / 3600 * dtS;
      var step = stepFor(atMs);
      // Distance and slow-time fractions combine into one unit
      // stream: above the threshold speed (stepMeters/stepSeconds,
      // 10.4 mph) the meter charges by distance, below it by time.
      if (avgKmh >= step.stepMeters / step.stepSeconds * 3.6) {
        state.unitFraction += meters / step.stepMeters;
      } else {
        state.unitFraction += dtS / step.stepSeconds;
      }
      state.distanceMeters += meters;
    }
    state.lastAtMs = atMs;
    state.lastSpeedKmh = speedKmh;
    return snapshot(atMs);
  }
  function snapshot(atMs) {
    if (!state) return null;
    var tariffNo = londonTariff(atMs);
    var tariff = LONDON_2026.tariffs[tariffNo];
    var long = tariff.longAfterMeters != null
      && state.distanceMeters >= tariff.longAfterMeters;
    // The minimum covers the first two units; each further unit,
    // or part of one, adds 20p.
    var extra = Math.max(0, state.unitFraction
      - LONDON_2026.includedUnits);
    var units = Math.ceil(extra - 1e-9);
    return {
      fareGbp: LONDON_2026.minimumGbp + units * LONDON_2026.unitGbp,
      tariff: tariffNo,
      longJourney: long,
      units: units,
      unitFraction: state.unitFraction,
      distanceMeters: state.distanceMeters,
      elapsedSeconds: Math.max(0, (atMs - state.startedAtMs) / 1000),
      speedKmh: state.lastSpeedKmh
    };
  }
  return { start: start, sample: sample, snapshot: snapshot };
}

/*
 * Moscow has no single official meter tariff for street taxis, so
 * this uses Yandex Go's published maximum Econom fare for Moscow
 * (taxi.yandex.ru/moscow/tariff/, tariff page checked 2026-12-31,
 * then valid to 2026-12-29): minimum RUB 189 including the first
 * 1 km and 3 minutes, then up to RUB 13 per km and RUB 13 per
 * minute in the city, around the clock. Demand ("hot hour")
 * coefficients, pickup fees and partner differences are not
 * modelled. Distance and time both accrue past the included
 * allowance, as on the published per-km + per-minute tariff.
 * Moscow time is UTC+3 all year; the tariff has no time bands,
 * so the local hour is reported for display only.
 */
var MOSCOW_2026 = {
  minimumRub: 189,
  includedMeters: 1000,
  includedSeconds: 180,
  perKmRub: 13,
  perMinuteRub: 13
};

function createMoscowMeter() {
  var state = null;
  function start(atMs) {
    state = {
      startedAtMs: atMs, lastAtMs: atMs, lastSpeedKmh: null,
      distanceMeters: 0, elapsedSeconds: 0
    };
    return snapshot(atMs);
  }
  function sample(atMs, speedKmh, maxGapSeconds) {
    if (!state) start(atMs);
    if (typeof speedKmh !== 'number' || !isFinite(speedKmh) || speedKmh < 0) return snapshot(atMs);
    var gapLimit = (maxGapSeconds == null ? 5 : maxGapSeconds) * 1000;
    var dtMs = atMs - state.lastAtMs;
    if (state.lastSpeedKmh != null && dtMs > 0 && dtMs <= gapLimit) {
      var dtS = dtMs / 1000;
      var avgKmh = (state.lastSpeedKmh + speedKmh) / 2;
      state.distanceMeters += avgKmh * 1000 / 3600 * dtS;
      state.elapsedSeconds += dtS;
    }
    state.lastAtMs = atMs;
    state.lastSpeedKmh = speedKmh;
    return snapshot(atMs);
  }
  function snapshot(atMs) {
    if (!state) return null;
    var extraKm = Math.max(0,
      state.distanceMeters - MOSCOW_2026.includedMeters) / 1000;
    var extraMin = Math.max(0,
      state.elapsedSeconds - MOSCOW_2026.includedSeconds) / 60;
    var fare = MOSCOW_2026.minimumRub
      + extraKm * MOSCOW_2026.perKmRub
      + extraMin * MOSCOW_2026.perMinuteRub;
    return {
      fareRub: fare,
      minimumApplied: extraKm === 0 && extraMin === 0,
      localHour: moscowLocal(atMs).hour,
      distanceMeters: state.distanceMeters,
      elapsedSeconds: state.elapsedSeconds,
      speedKmh: state.lastSpeedKmh
    };
  }
  return { start: start, sample: sample, snapshot: snapshot };
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    createMeter: createMeter,
    TOKYO_2026: TOKYO_2026,
    isNight: isNight,
    convertYen: convertYen,
    DEFAULT_FX: DEFAULT_FX,
    createParisMeter: createParisMeter,
    PARIS_2026: PARIS_2026,
    parisTarif: parisTarif,
    parisLocal: parisLocal,
    createLondonMeter: createLondonMeter,
    LONDON_2026: LONDON_2026,
    londonTariff: londonTariff,
    londonLocal: londonLocal,
    createMoscowMeter: createMoscowMeter,
    MOSCOW_2026: MOSCOW_2026,
    moscowLocal: moscowLocal
  };
}
