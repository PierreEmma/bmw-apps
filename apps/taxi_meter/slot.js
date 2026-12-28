'use strict';
/*
 * Slot machine spun on each dopamine-mode fare cut-in: three reels,
 * 777 wins a fare discount (logic.js owns the money; this file only
 * decides the outcome and the reel faces). Pure and random-injected
 * so tests are deterministic. Node 8 compatible.
 *
 * Reel faces are single characters drawn as glyph-atlas / latin
 * text - pixel images do not reach the Store renderer.
 */

var WIN_CHANCE = 1 / 3;      // per cut-in
var DISCOUNT_RATE = 0.10;    // of the displayed fare at the win
var SYMBOLS = ['7', '3', '5', '9', '円'];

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

module.exports = {
  WIN_CHANCE: WIN_CHANCE,
  DISCOUNT_RATE: DISCOUNT_RATE,
  SYMBOLS: SYMBOLS,
  REEL_STOP_MS: REEL_STOP_MS,
  REACH_STOP_MS: REACH_STOP_MS,
  RESULT_HOLD_MS: RESULT_HOLD_MS,
  discountFor: discountFor,
  spin: spin,
  spinningFace: spinningFace,
  isReach: isReach,
  reelStopMs: reelStopMs,
  revealMs: revealMs,
  bandMs: bandMs,
  reachActive: reachActive
};
