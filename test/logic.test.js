'use strict';
var assert = require('assert');
var logic = require('../apps/masa_taxi_meter/logic');

/* Same drive as the fare comparison: 3 km flowing + 2 km crawling,
 * started at each city's local noon so daytime rates apply. The trip
 * runs all three meters at once, so use a start time that is daytime
 * in Tokyo; Paris/NYC assertions use their own trips below. */
function drive(trip, startMs, legs) {
  var t = startMs;
  legs.forEach(function (leg) {
    for (var i = 0; i <= leg[1]; i++) trip.sample(t + i * 1000, leg[0], false);
    t += leg[1] * 1000;
  });
  return t;
}

var noon = new Date(2026, 11, 28, 12, 0, 0).getTime(); // Monday noon, local
var trip = logic.createTrip({});
assert.strictEqual(trip.view(noon).mode, 'kuusha');
assert.strictEqual(trip.view(noon).fares, null);

trip.press('jissha', noon);
var end = drive(trip, noon, [[40, 270], [8, 900]]);
var v = trip.view(end);
assert.strictEqual(v.mode, 'jissha');
assert.ok(Math.abs(v.distanceMeters - 5000) < 2, 'distance ' + v.distanceMeters);
assert.strictEqual(v.fares.tokyo, 3300, 'Tokyo fare ' + v.fares.tokyo);
assert.ok(v.converted.EUR > 18 && v.converted.EUR < 20);
assert.ok(v.progress >= 0 && v.progress <= 1);

/* Toggles: pickup +500, disability 10% off (rounded to 10 yen). */
trip.pressBottom(5); // geisha
assert.strictEqual(trip.view(end).fares.tokyo, 3800);
trip.pressBottom(2); // shogai
assert.strictEqual(trip.view(end).fares.tokyo, 3420);
trip.pressBottom(2);
trip.pressBottom(5);
assert.strictEqual(trip.view(end).fares.tokyo, 3300);

/* Pay freezes the meter; vacant resets. */
trip.press('shiharai', end);
drive(trip, end, [[40, 60]]);
assert.strictEqual(trip.view(end + 60000).fares.tokyo, 3300, 'pay: fare frozen');
trip.press('kuusha', end + 60000);
assert.strictEqual(trip.view(end + 60000).fares, null);
assert.strictEqual(trip.view(end + 60000).mode, 'kuusha');

/* Main button cycles and city cycling wraps. */
trip.pressMain(noon);
assert.strictEqual(trip.trip.mode, 'jissha');
trip.pressMain(noon);
assert.strictEqual(trip.trip.mode, 'shiharai');
trip.pressMain(noon);
assert.strictEqual(trip.trip.mode, 'kuusha');
assert.strictEqual(trip.cycleCity(1), 'paris');
assert.strictEqual(trip.cycleCity(1), 'nyc');
assert.strictEqual(trip.cycleCity(1), 'tokyo');
assert.strictEqual(trip.cycleCity(-1), 'nyc');

/* Paris trip at Paris noon (Monday 12:00 CET = 11:00 UTC). */
var parisNoonUtc = Date.UTC(2026, 11, 28, 11, 0, 0);
var pt = logic.createTrip({});
pt.trip.city = 'paris';
pt.press('jissha', parisNoonUtc);
var pend = drive(pt, parisNoonUtc, [[40, 270], [8, 900]]);
var pv = pt.view(pend);
assert.strictEqual(pv.parisTarif, 'A');
assert.ok(Math.abs(pv.fares.paris - 16.79) < 0.02, 'Paris fare ' + pv.fares.paris);
pt.pressBottom(4); // reservation +4
pt.pressBottom(5); // supplement +5.50
assert.ok(Math.abs(pt.view(pend).fares.paris - 26.29) < 0.02);

/* NYC trip at NYC noon (Monday 12:00 EST = 17:00 UTC). */
var nycNoonUtc = Date.UTC(2026, 11, 28, 17, 0, 0);
var nt = logic.createTrip({});
nt.trip.city = 'nyc';
nt.press('jissha', nycNoonUtc);
var nend = drive(nt, nycNoonUtc, [[40, 270], [8, 900]]);
var nv = nt.view(nend);
assert.ok(Math.abs(nv.fares.nyc - 22.00) < 0.01, 'NYC fare ' + nv.fares.nyc);
assert.strictEqual(nv.nycRush, false);
assert.strictEqual(nv.nycOvernight, false);

/* Highway switch stops Tokyo low-speed charging. */
var ht = logic.createTrip({});
ht.press('jissha', noon);
ht.press('kousoku', noon);
var hend = drive(ht, noon, [[0, 200]]);
assert.strictEqual(ht.view(hend).fares.tokyo, 500);
assert.strictEqual(ht.view(hend).highway, true);

/* Demo profile includes stops and crawling, and repeats. */
assert.strictEqual(logic.demoSpeed(0), 38);
assert.strictEqual(logic.demoSpeed(25), 0);
assert.strictEqual(logic.demoSpeed(45), 8);
assert.strictEqual(logic.demoSpeed(90), 38);

/* Formatting. */
assert.strictEqual(logic.fmtYen(2700), '2,700');
assert.strictEqual(logic.fmtEur(16.79), '16,79');
assert.strictEqual(logic.fmtUsd(22), '22.00');
assert.strictEqual(logic.fmtClock(1170), '19:30');

console.log('all logic tests passed');
