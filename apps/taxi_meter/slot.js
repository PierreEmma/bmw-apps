'use strict';
/*
 * Slot machine spun every 500 yen in dopamine mode (and on the
 * fare cut-ins): three reels, 777 wins a fare discount (logic.js
 * owns the money; this file only decides the outcome and the reel
 * faces). Pure and random-injected so tests are deterministic.
 * Node 8 compatible.
 *
 * Reel faces are single characters drawn as glyph-atlas / latin
 * text - pixel images do not reach the Store renderer.
 */

var WIN_CHANCE = 1 / 6;      // per spin (was 1/3: 4 wins / -710 yen on a 4,100 yen ride)
var DISCOUNT_RATE = 0.10;    // of the displayed fare at the win
/* Digits only on the reels (a yen sign used to ride along and
 * looked wrong in the windows). */
var SYMBOLS = ['7', '3', '5', '9', '1'];

/* Discount for a win at the given displayed fare: 10%, rounded to
 * the nearest 10 yen, never negative. */
function discountFor(fareYen) {
  if (!(fareYen > 0)) return 0;
  return Math.round(fareYen * DISCOUNT_RATE / 10) * 10;
}

/*
 * One spin. random: () -> [0,1). Returns { win, reels: [a,b,c] }.
 * A win is always 777; a loss is three faces that are not all 7
 * (two 7s allowed - the near miss is the point).
 */
function spin(random, winChance) {
  var chance = winChance == null ? WIN_CHANCE : winChance;
  if (random() < chance) return { win: true, reels: ['7', '7', '7'] };
  var reels = [];
  for (var i = 0; i < 3; i++) {
    reels.push(SYMBOLS[Math.floor(random() * SYMBOLS.length) % SYMBOLS.length]);
  }
  if (reels[0] === '7' && reels[1] === '7' && reels[2] === '7') reels[2] = '3';
  return { win: false, reels: reels };
}

/* Face shown on a reel while it is still spinning. During a
 * reach the last reel crawls (slow), so the 7 can be watched
 * coming round - and going past. */
function spinningFace(ageMs, reelIndex, slow) {
  var step = Math.floor(ageMs / (slow ? 240 : 90)) + reelIndex * 2;
  return SYMBOLS[((step % SYMBOLS.length) + SYMBOLS.length) % SYMBOLS.length];
}

/* When each reel stops, ms after the cut-in starts. The stops
 * stretch out (1.2 / 2.0 / 3.0 s) so the spin can be savoured;
 * a reach (first two reels 7) holds the last reel back to 3.4 s
 * while it crawls. The band then lingers ~0.8 s on the result,
 * about 4 s all in (4.2 s on a reach). */
var REEL_STOP_MS = [1200, 2000, 3000];
var REACH_STOP_MS = 3400;
var RESULT_HOLD_MS = 800;

function isReach(reels) {
  return !!reels && reels[0] === '7' && reels[1] === '7';
}

/*
 * Hyper chance: the first two reels land 7-7 and the third misses
 * (7-7-5 and friends). After a short banner the third reel alone
 * respins; landing 7 there still pays as 777. The respin is
 * kinder than a full spin (1/3) because it only happens on the
 * near miss the player just watched crawl past.
 */
var HYPER_CHANCE = 1 / 3;
var HYPER_BANNER_MS = 700;
var HYPER_SPIN_MS = 1200;

function isHyperChance(reels) {
  return isReach(reels) && reels[2] !== '7';
}
function hyperSpin(random, winChance) {
  var chance = winChance == null ? HYPER_CHANCE : winChance;
  if (random() < chance) return { win: true, reels: ['7', '7', '7'] };
  var face = SYMBOLS[Math.floor(random() * SYMBOLS.length)
    % SYMBOLS.length];
  if (face === '7') face = '5';
  return { win: false, reels: ['7', '7', face] };
}
function reelStopMs(reels) {
  return [REEL_STOP_MS[0], REEL_STOP_MS[1],
    isReach(reels) ? REACH_STOP_MS : REEL_STOP_MS[2]];
}
function revealMs(reels) { return reelStopMs(reels)[2]; }
function bandMs(reels) { return revealMs(reels) + RESULT_HOLD_MS; }

/* True while a reach is being milked: two 7s down, last reel
 * still crawling. */
function reachActive(reels, ageMs) {
  return isReach(reels) && ageMs >= REEL_STOP_MS[1] &&
    ageMs < REACH_STOP_MS;
}

/*
 * Revival chance: at every 2,500 yen mark a losing spin earns one
 * more spin. Timeline inside the same band: the first result
 * lands, a "revival chance" banner strobes for REVIVAL_BANNER_MS,
 * then the reels spin again (a little faster than the first spin;
 * a reach on the second spin still crawls) and the result holds
 * as usual. All times are ms after the band starts.
 */
var REVIVAL_BANNER_MS = 900;
var REVIVAL_STOP_MS = [700, 1200, 1800];
var REVIVAL_REACH_STOP_MS = 2200;

function revivalTiming(reels, revivalReels) {
  var bannerAt = revealMs(reels);
  var spinAt = bannerAt + REVIVAL_BANNER_MS;
  var stops = [
    spinAt + REVIVAL_STOP_MS[0],
    spinAt + REVIVAL_STOP_MS[1],
    spinAt + (isReach(revivalReels)
      ? REVIVAL_REACH_STOP_MS : REVIVAL_STOP_MS[2])
  ];
  return {
    bannerAt: bannerAt,
    spinAt: spinAt,
    stops: stops,
    revealAt: stops[2],
    bandMs: stops[2] + RESULT_HOLD_MS
  };
}

/* Band lifetime with an optional revival spin attached. */
function bandMsWithRevival(reels, revivalReels) {
  return revivalReels
    ? revivalTiming(reels, revivalReels).bandMs
    : bandMs(reels);
}

/*
 * Full timeline for one slot record as logic.js builds it:
 * { reels, hyper: {reels}|null,
 *   revival: { reels, hyper: {reels}|null }|null }
 * A hyper chance can follow either spin (77x miss); a revival
 * spin follows when the mark earns one and nothing has won yet,
 * so a hyper miss at a 2,500-yen mark still gets its revival.
 * All times are ms after the band starts. Each hyper entry is
 * { bannerAt, spinAt, stopAt } for the third-reel respin.
 */
function hyperTiming(revealAt) {
  var spinAt = revealAt + HYPER_BANNER_MS;
  return { bannerAt: revealAt, spinAt: spinAt,
    stopAt: spinAt + HYPER_SPIN_MS };
}
function timeline(record) {
  var stops = reelStopMs(record.reels);
  var revealAt = stops[2];
  var hyper = record.hyper ? hyperTiming(revealAt) : null;
  var afterFirst = hyper ? hyper.stopAt : revealAt;
  var revival = null;
  if (record.revival) {
    var spinAt = afterFirst + REVIVAL_BANNER_MS;
    var rstops = [
      spinAt + REVIVAL_STOP_MS[0],
      spinAt + REVIVAL_STOP_MS[1],
      spinAt + (isReach(record.revival.reels)
        ? REVIVAL_REACH_STOP_MS : REVIVAL_STOP_MS[2])
    ];
    revival = {
      bannerAt: afterFirst,
      spinAt: spinAt,
      stops: rstops,
      revealAt: rstops[2],
      hyper: record.revival.hyper ? hyperTiming(rstops[2]) : null
    };
  }
  var finalRevealAt = revival
    ? (revival.hyper ? revival.hyper.stopAt : revival.revealAt)
    : afterFirst;
  return {
    stops: stops,
    revealAt: revealAt,
    hyper: hyper,
    revival: revival,
    finalRevealAt: finalRevealAt,
    bandMs: finalRevealAt + RESULT_HOLD_MS
  };
}
function bandMsFor(record) { return timeline(record).bandMs; }

module.exports = {
  WIN_CHANCE: WIN_CHANCE,
  DISCOUNT_RATE: DISCOUNT_RATE,
  SYMBOLS: SYMBOLS,
  REEL_STOP_MS: REEL_STOP_MS,
  REACH_STOP_MS: REACH_STOP_MS,
  RESULT_HOLD_MS: RESULT_HOLD_MS,
  REVIVAL_BANNER_MS: REVIVAL_BANNER_MS,
  REVIVAL_STOP_MS: REVIVAL_STOP_MS,
  REVIVAL_REACH_STOP_MS: REVIVAL_REACH_STOP_MS,
  HYPER_CHANCE: HYPER_CHANCE,
  HYPER_BANNER_MS: HYPER_BANNER_MS,
  HYPER_SPIN_MS: HYPER_SPIN_MS,
  discountFor: discountFor,
  spin: spin,
  hyperSpin: hyperSpin,
  spinningFace: spinningFace,
  isReach: isReach,
  isHyperChance: isHyperChance,
  reelStopMs: reelStopMs,
  revealMs: revealMs,
  bandMs: bandMs,
  reachActive: reachActive,
  revivalTiming: revivalTiming,
  bandMsWithRevival: bandMsWithRevival,
  timeline: timeline,
  bandMsFor: bandMsFor
};
