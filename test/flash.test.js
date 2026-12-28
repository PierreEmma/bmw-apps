'use strict';
var assert = require('assert');
var flash = require('../apps/taxi_meter/flash');

/* fare-up: bright at once, gone after the pulse */
var f = flash.fareFlash(1, 0, 'on');
assert(f && f.alpha > 0.4 && f.color === '#ffffff', 'fare flash starts bright');
assert(flash.fareFlash(1, 150, 'on').alpha < f.alpha, 'fare flash decays');
assert.strictEqual(flash.fareFlash(1, 300, 'on'), null, 'fare flash ends');
assert.strictEqual(flash.fareFlash(2, 0, 'on').color, '#ffee00', 'colours alternate');

/* every fifth combo: double gold pulse */
assert.strictEqual(flash.fareFlash(5, 0, 'on').color, '#ffd700');
assert(flash.fareFlash(5, 360, 'on'), 'second pulse of the double flash');
assert.strictEqual(flash.fareFlash(5, 700, 'on'), null, 'double flash ends');

/* strength setting */
assert.strictEqual(flash.fareFlash(1, 0, 'off'), null, 'off means off');
assert(flash.fareFlash(1, 0, 'strong').alpha > flash.fareFlash(1, 0, 'on').alpha,
  'strong is brighter');
assert(flash.fareFlash(1, 0, 'strong').alpha <= 0.9, 'strong stays capped');

/* cut-in: pulses across the band (slot spin runs ~4 s) */
[0, 400, 800, 1200, 2000, 2800, 3600].forEach(function (t) {
  var c = flash.cutinFlash(t, 'on', '#ff8a00');
  assert(c && c.color === '#ff8a00' && c.alpha > 0.5, 'cut-in pulse at ' + t);
});
assert.strictEqual(flash.cutinFlash(330, 'on', '#ff8a00'), null, 'dark between pulses');
assert.strictEqual(flash.cutinFlash(1600, 'on', '#ff8a00'), null, 'dark between pulses');
assert.strictEqual(flash.cutinFlash(4200, 'on', '#ff8a00'), null, 'done with the band');
assert.strictEqual(flash.cutinFlash(0, 'off', '#ff8a00'), null, 'off means off');

console.log('flash tests passed');
