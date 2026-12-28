'use strict';
var assert = require('assert');
var ambient = require('../apps/taxi_meter/ambient');

/* Struct / parsing helpers. */
assert.strictEqual(ambient.slotOf('FARBAUSWAHL_7'), 7);
assert.strictEqual(ambient.slotOf(12), 12);
assert.strictEqual(ambient.slotOf(13), null);
assert.strictEqual(ambient.slotOf('SIGNAL_UNBEFUELLT'), null);
assert.strictEqual(ambient.profileOf({ currentLightProfileId: 'COLOUR3' }), 3);
assert.strictEqual(ambient.profileOf({ currentLightProfileId: 'MODE1' }), null);
var req = ambient.request(4);
assert.strictEqual(req.controlMenuAmbientePanoramicRoofInteriorLighting, 'FARBAUSWAHL_4');
assert.strictEqual(req.controlHueInteriorLighting, 4095);

/* Legacy ComfortFunctionIuK path: cycle writes slots, stop restores
 * the driver's own colour. Writes are rate-limited, so drive the
 * clock by hand. */
var writes = [];
var legacyHandler = null;
var signals = {
  proxy: function () { return Promise.reject(new Error('no native')); },
  watch: function (iface, inst, handlers) {
    legacyHandler = handlers.statusAmbientLightInteriorColour;
    return Promise.resolve({ proxy: { legacy: true } });
  },
  set: function (proxy, field, value) {
    writes.push([field, value]);
    return Promise.resolve();
  },
  on: function () { return Promise.resolve(); },
  onAvailable: function () { return Promise.resolve(); }
};
var realNow = Date.now;
var now = 1000000;
Date.now = function () { return now; };

var a = ambient.createAmbient(signals, null);
a.start().then(function () {
  // The car reports the driver's colour: slot 2.
  legacyHandler({ statusMenuAmbientePanoramicRoofInteriorLighting: 'FARBAUSWAHL_2' });
  assert.strictEqual(a.available(), true);
  assert.strictEqual(a.state().own, 2);

  a.setCycling(true); // first cycle step writes immediately
  assert.strictEqual(writes.length, 1);
  assert.strictEqual(
    writes[0][1].controlMenuAmbientePanoramicRoofInteriorLighting, 'FARBAUSWAHL_3');
  // The car echoes our slot; that must not become the restore target.
  legacyHandler({ statusMenuAmbientePanoramicRoofInteriorLighting: 'FARBAUSWAHL_3' });
  assert.strictEqual(a.state().own, 2);

  // A cut-in flash inside the rate-limit gap waits, then writes.
  a.flash(9);
  assert.strictEqual(writes.length, 1, 'flash held by the 1.5 s gap');
  now += 1600;
  return new Promise(function (resolve) { setTimeout(resolve, 1700); });
}).then(function () {
  assert.strictEqual(writes.length, 2);
  assert.strictEqual(
    writes[1][1].controlMenuAmbientePanoramicRoofInteriorLighting, 'FARBAUSWAHL_9');
  legacyHandler({ statusMenuAmbientePanoramicRoofInteriorLighting: 'FARBAUSWAHL_9' });

  // Switching off restores the driver's colour (after the gap).
  now += 1600;
  a.setCycling(false);
  return new Promise(function (resolve) { setTimeout(resolve, 100); });
}).then(function () {
  var last = writes[writes.length - 1];
  assert.strictEqual(
    last[1].controlMenuAmbientePanoramicRoofInteriorLighting, 'FARBAUSWAHL_2',
    'restore writes the driver colour back');
  Date.now = realNow;
  console.log('all ambient tests passed');
}).catch(function (e) {
  Date.now = realNow;
  console.error(e);
  process.exit(1);
});
