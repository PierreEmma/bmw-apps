'use strict';
var assert = require('assert');
var slot = require('../apps/taxi_meter/slot');

function seq(values) {
  var i = 0;
  return function () { return values[Math.min(i++, values.length - 1)]; };
}

/* Win: first random under 1/3, always 777. */
var win = slot.spin(seq([0.1]));
assert.strictEqual(win.win, true);
assert.deepStrictEqual(win.reels, ['7', '7', '7']);
assert.strictEqual(slot.spin(seq([0.33])).win, true);
assert.strictEqual(slot.spin(seq([1 / 3])).win, false, 'boundary loses');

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
assert.deepStrictEqual(slot.REEL_STOP_MS, [700, 1050, 1400]);
assert.strictEqual(slot.REVEAL_MS, 1400);

console.log('all slot tests passed');
