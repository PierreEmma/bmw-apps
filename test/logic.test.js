'use strict';
var assert = require('assert');
var logic = require('../apps/taxi_meter/logic');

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

/* Dopamine mode: combo steps and milestone cut-ins, once per trip. */
var dt = logic.createTrip({});
dt.press('jissha', noon);
assert.deepStrictEqual(dt.poll(noon), [], 'first poll sets the baseline');
var dtEnd = drive(dt, noon, [[40, 270]]); // 3 km -> 500 + 9 steps = 1400
var dev = dt.poll(dtEnd);
assert.strictEqual(dt.view(dtEnd).fares.tokyo, 1400);
assert.strictEqual(dt.view(dtEnd).combo, 9, 'combo ' + dt.view(dtEnd).combo);
assert.strictEqual(dt.view(dtEnd).level, 2);
var miles = dev.filter(function (e) { return e.type === 'milestone'; });
assert.strictEqual(miles.length, 1, 'one cut-in crossing 1000');
assert.strictEqual(miles[0].milestone.at, 1000);
assert.deepStrictEqual(dt.poll(dtEnd), [], 'no repeat events');
assert.strictEqual(dt.view(dtEnd).nextMilestone.at, 2500);
/* Pickup fee crossing a milestone fires its cut-in too. */
dt.pressBottom(5); // +500 -> 1900, no crossing
assert.strictEqual(dt.poll(dtEnd).filter(function (e) {
  return e.type === 'milestone';
}).length, 0);
dt.pressBottom(3); // +500 -> 2400, still below 2500
dt.poll(dtEnd);
var dtEnd2 = drive(dt, dtEnd, [[40, 60]]); // +0.67 km, fare steps past 2500
var miles2 = dt.poll(dtEnd2).filter(function (e) { return e.type === 'milestone'; });
assert.strictEqual(miles2.length, 1);
assert.strictEqual(miles2[0].milestone.at, 2500);
/* Vacant resets combo and cut-ins for the next trip. */
dt.press('kuusha', dtEnd2);
assert.strictEqual(dt.view(dtEnd2).combo, 0);
dt.press('jissha', dtEnd2);
dt.poll(dtEnd2);
var dtEnd3 = drive(dt, dtEnd2, [[40, 270]]);
var miles3 = dt.poll(dtEnd3).filter(function (e) { return e.type === 'milestone'; });
assert.strictEqual(miles3.length, 1, 'cut-in fires again next trip');
assert.strictEqual(miles3[0].milestone.at, 1000);

/* Slot machine on cut-ins: win banks 10% off, once per milestone. */
function seqRandom(values) {
  var i = 0;
  return function () { return values[Math.min(i++, values.length - 1)]; };
}
var st = logic.createTrip({ random: seqRandom([0.1, 0.1]) });
st.setSlotEnabled(true);
st.press('jissha', noon);
st.poll(noon); // baseline 500
st.pressBottom(5); // pickup +500 -> 1000, cut-in + spin
var sev = st.poll(noon).filter(function (e) { return e.type === 'milestone'; });
assert.strictEqual(sev.length, 1);
assert.strictEqual(sev[0].slot.win, true);
assert.deepStrictEqual(sev[0].slot.reels, ['7', '7', '7']);
assert.strictEqual(sev[0].slot.discountYen, 100, '10% of 1000');
assert.strictEqual(st.view(noon).fares.tokyo, 900, 'fare after discount');
assert.strictEqual(st.view(noon).slotDiscountYen, 100);
assert.strictEqual(st.view(noon).nextMilestone.at, 2500,
  'next cut-in skips the discounted-under milestone');
/* Re-crossing 1000 does not re-fire the cut-in or re-spin. */
st.pressBottom(5); // pickup off -> 400
st.poll(noon);
st.pressBottom(5); // pickup on -> 900... meter 500 + 500 - 100
assert.strictEqual(st.view(noon).fares.tokyo, 900);
st.pressBottom(3); // reservation +500 -> 1400, crosses 1000 again
assert.strictEqual(st.poll(noon).filter(function (e) {
  return e.type === 'milestone';
}).length, 0, 'no re-fire after discount dip');
/* Disability discount applies first, slot amount comes off after. */
st.pressBottom(2); // shogai: (500+500+500)*0.9 - 100 = 1250
assert.strictEqual(st.view(noon).fares.tokyo, 1250, 'shogai + slot');
st.pressBottom(2);
/* Second win accumulates. Drive until the fare crosses 2500. */
var stEnd = drive(st, noon, [[40, 600]]); // +6.67 km
var sev2 = st.poll(stEnd).filter(function (e) { return e.type === 'milestone'; });
assert.strictEqual(sev2.length, 1);
assert.strictEqual(sev2[0].milestone.at, 2500);
assert.strictEqual(sev2[0].slot.win, true);
assert.ok(sev2[0].slot.discountYen >= 250);
assert.strictEqual(sev2[0].slot.totalDiscountYen,
  100 + sev2[0].slot.discountYen, 'winnings accumulate');
assert.strictEqual(st.view(stEnd).slotDiscountYen,
  sev2[0].slot.totalDiscountYen);
/* Vacant resets the discount. */
st.press('kuusha', stEnd);
assert.strictEqual(st.view(stEnd).slotDiscountYen, 0);

/* Losing spin: no discount, fare untouched. */
var lt = logic.createTrip({ random: seqRandom([0.9, 0.25, 0.45, 0.85]) });
lt.setSlotEnabled(true);
lt.press('jissha', noon);
lt.poll(noon);
lt.pressBottom(5); // -> 1000
var lev = lt.poll(noon).filter(function (e) { return e.type === 'milestone'; });
assert.strictEqual(lev[0].slot.win, false);
assert.strictEqual(lev[0].slot.discountYen, 0);
assert.strictEqual(lt.view(noon).fares.tokyo, 1000);
assert.strictEqual(lt.view(noon).slotDiscountYen, 0);

/* Slot off (Yazaki / setting): milestone carries no spin. */
var ot = logic.createTrip({ random: seqRandom([0.1]) });
ot.press('jissha', noon);
ot.poll(noon);
ot.pressBottom(5);
var oev = ot.poll(noon).filter(function (e) { return e.type === 'milestone'; });
assert.strictEqual(oev[0].slot, null);
assert.strictEqual(ot.view(noon).fares.tokyo, 1000);

console.log('all logic tests passed');
