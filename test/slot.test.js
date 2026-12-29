'use strict';
var assert = require('assert');
var slot = require('../apps/taxi_meter/slot');

function seq(values) {
  var i = 0;
  return function () { return values[Math.min(i++, values.length - 1)]; };
}

/* Win: first random under 1/6, always 777. */
var win = slot.spin(seq([0.1]));
assert.strictEqual(win.win, true);
assert.deepStrictEqual(win.reels, ['7', '7', '7']);
assert.strictEqual(slot.spin(seq([0.16])).win, true);
assert.strictEqual(slot.spin(seq([1 / 6])).win, false, 'boundary loses');

/* Loss: faces from the symbol set, never 777 (near miss allowed). */
var lose = slot.spin(seq([0.9, 0, 0, 0])); // would be 777 by faces
assert.strictEqual(lose.win, false);
assert.notDeepStrictEqual(lose.reels, ['7', '7', '7']);
var lose2 = slot.spin(seq([0.9, 0.25, 0.45, 0.85]));
assert.strictEqual(lose2.win, false);
lose2.reels.forEach(function (r) {
  assert.ok(slot.SYMBOLS.indexOf(r) >= 0, 'face ' + r);
});

/* Discount: 10% of the fare, nearest 10 yen. */
assert.strictEqual(slot.discountFor(1000), 100);
assert.strictEqual(slot.discountFor(2500), 250);
assert.strictEqual(slot.discountFor(10000), 1000);
assert.strictEqual(slot.discountFor(1234), 120);
assert.strictEqual(slot.discountFor(0), 0);
assert.strictEqual(slot.discountFor(-500), 0);

/* Spinning faces cycle through the symbols. */
var faces = {};
for (var t = 0; t < 1000; t += 90) faces[slot.spinningFace(t, 0)] = true;
assert.strictEqual(Object.keys(faces).length, slot.SYMBOLS.length);
/* Longer spin: stops stretch to 1.2 / 2.0 / 3.0 s, band ~3.8 s. */
assert.deepStrictEqual(slot.REEL_STOP_MS, [1200, 2000, 3000]);
assert.deepStrictEqual(slot.reelStopMs(['3', '5', '9']), [1200, 2000, 3000]);
assert.strictEqual(slot.revealMs(['3', '5', '9']), 3000);
assert.strictEqual(slot.bandMs(['3', '5', '9']), 3800);

/* Reach: two 7s hold the last reel to 3.4 s, band ~4.2 s, win
 * or lose - the near miss is milked either way. */
assert.strictEqual(slot.isReach(['7', '7', '7']), true);
assert.strictEqual(slot.isReach(['7', '7', '3']), true);
assert.strictEqual(slot.isReach(['7', '3', '7']), false);
assert.deepStrictEqual(slot.reelStopMs(['7', '7', '3']), [1200, 2000, 3400]);
assert.strictEqual(slot.bandMs(['7', '7', '7']), 4200);
assert.strictEqual(slot.reachActive(['7', '7', '3'], 1999), false);
assert.strictEqual(slot.reachActive(['7', '7', '3'], 2000), true);
assert.strictEqual(slot.reachActive(['7', '7', '3'], 3399), true);
assert.strictEqual(slot.reachActive(['7', '7', '3'], 3400), false);
assert.strictEqual(slot.reachActive(['3', '5', '9'], 2500), false);

/* The crawling last reel changes face far less often. */
var fastChanges = 0, slowChanges = 0, prevF = null, prevS = null;
for (var t2 = 2000; t2 < 3400; t2 += 30) {
  var f2 = slot.spinningFace(t2, 2), s2 = slot.spinningFace(t2, 2, true);
  if (prevF !== null && f2 !== prevF) fastChanges++;
  if (prevS !== null && s2 !== prevS) slowChanges++;
  prevF = f2; prevS = s2;
}
assert.ok(slowChanges < fastChanges / 2,
  'reach crawl is slow: ' + slowChanges + ' vs ' + fastChanges);

/* Reel faces are digits only - no yen sign in the windows. */
slot.SYMBOLS.forEach(function (s) {
  assert.ok(/^[0-9]$/.test(s), 'digit face ' + s);
});
assert.strictEqual(slot.SYMBOLS.indexOf('円'), -1);
for (var t3 = 0; t3 < 2000; t3 += 37) {
  assert.ok(/^[0-9]$/.test(slot.spinningFace(t3, 1)));
}

/* Revival timing: banner after the first reveal, second spin
 * stops faster, result holds as usual. */
var rt = slot.revivalTiming(['3', '5', '9'], ['7', '7', '7']);
assert.strictEqual(rt.bannerAt, 3000);
assert.strictEqual(rt.spinAt, 3900);
assert.deepStrictEqual(rt.stops, [4600, 5100, 6100],
  'reach on the revival spin holds the last reel');
assert.strictEqual(rt.revealAt, 6100);
assert.strictEqual(rt.bandMs, 6900);
assert.strictEqual(slot.bandMsWithRevival(['3', '5', '9'], ['3', '5', '9']),
  3900 + 1800 + 800);
assert.strictEqual(slot.bandMsWithRevival(['3', '5', '9'], null), 3800);
var rt2 = slot.revivalTiming(['7', '7', '3'], ['3', '5', '9']);
assert.strictEqual(rt2.bannerAt, 3400, 'reach first spin reveals later');

/* Hyper chance: only a 77x miss earns the third-reel respin. */
assert.strictEqual(slot.isHyperChance(['7', '7', '5']), true);
assert.strictEqual(slot.isHyperChance(['7', '7', '7']), false);
assert.strictEqual(slot.isHyperChance(['7', '3', '5']), false);
var hyperWin = slot.hyperSpin(seq([0.1]));
assert.strictEqual(hyperWin.win, true);
assert.deepStrictEqual(hyperWin.reels, ['7', '7', '7']);
assert.strictEqual(slot.hyperSpin(seq([1 / 3, 0.5])).win, false,
  'hyper boundary loses');
var hyperLose = slot.hyperSpin(seq([0.9, 0])); // face draw would be 7
assert.strictEqual(hyperLose.win, false);
assert.notStrictEqual(hyperLose.reels[2], '7', 'hyper miss stays a miss');
assert.deepStrictEqual(hyperLose.reels.slice(0, 2), ['7', '7']);

/* Reel stops are strictly left -> middle -> right, with a felt
 * gap between each, reach or not. */
[['3', '5', '9'], ['7', '7', '5'], ['7', '7', '7']].forEach(function (r) {
  var stops = slot.reelStopMs(r);
  assert.ok(stops[0] < stops[1] && stops[1] < stops[2],
    'left to right: ' + stops);
  assert.ok(stops[1] - stops[0] >= 700 && stops[2] - stops[1] >= 900,
    'stops are felt one by one: ' + stops);
});

/* Timeline: hyper after the first reveal; a hyper miss at a
 * 2,500-yen mark still gets its revival, which can hyper too. */
var tl1 = slot.timeline({ reels: ['7', '7', '5'],
  hyper: { reels: ['7', '7', '7'] }, revival: null });
assert.strictEqual(tl1.revealAt, 3400);
assert.deepStrictEqual(tl1.hyper,
  { bannerAt: 3400, spinAt: 4100, stopAt: 5300 });
assert.strictEqual(tl1.finalRevealAt, 5300);
assert.strictEqual(tl1.bandMs, 6100);
var tl2 = slot.timeline({ reels: ['7', '7', '5'],
  hyper: { reels: ['7', '7', '3'] },
  revival: { reels: ['7', '7', '9'], hyper: { reels: ['7', '7', '7'] } } });
assert.strictEqual(tl2.revival.bannerAt, 5300, 'revival after hyper miss');
assert.strictEqual(tl2.revival.spinAt, 6200);
assert.deepStrictEqual(tl2.revival.stops, [6900, 7400, 8400]);
assert.deepStrictEqual(tl2.revival.hyper,
  { bannerAt: 8400, spinAt: 9100, stopAt: 10300 });
assert.strictEqual(tl2.bandMs, 11100);
var tl3 = slot.timeline({ reels: ['3', '5', '9'], hyper: null,
  revival: null });
assert.strictEqual(tl3.hyper, null);
assert.strictEqual(tl3.bandMs, slot.bandMs(['3', '5', '9']));
assert.strictEqual(slot.bandMsFor({ reels: ['7', '7', '5'],
  hyper: { reels: ['7', '7', '7'] }, revival: null }), 6100);

console.log('all slot tests passed');
