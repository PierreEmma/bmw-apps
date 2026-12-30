'use strict';
var assert = require('assert');
var logic = require('../apps/taxi_meter/logic');

/* Same drive as the fare comparison: 3 km flowing + 2 km crawling,
 * started at each city's local noon so daytime rates apply. The trip
 * runs all three meters at once, so use a start time that is daytime
 * in Tokyo; Paris/London assertions use their own trips below. */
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
assert.strictEqual(trip.cycleCity(1), 'london');
assert.strictEqual(trip.cycleCity(1), 'moscow');
assert.strictEqual(trip.cycleCity(1), 'tokyo');
assert.strictEqual(trip.cycleCity(-1), 'moscow');
/* A stored pre-0.9.0 'nyc' city value opens as London. */
assert.strictEqual(logic.normalizeCity('nyc'), 'london');
assert.strictEqual(logic.normalizeCity('paris'), 'paris');
assert.strictEqual(logic.normalizeCity('bogus'), 'tokyo');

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

/* London trip at London noon (Monday 12:00 GMT = 12:00 UTC,
 * Tariff 1). Same drive: 3 km flowing charges by distance
 * (3000/77.9 units), 2 km crawling at 8 km/h charges by time
 * (900/16.8 units); the GBP 4.40 minimum covers the first two
 * 20p units, the rest round up: 4.40 + 91 x 0.20 = GBP 22.60. */
var londonNoonUtc = Date.UTC(2026, 11, 28, 12, 0, 0);
var nt = logic.createTrip({});
nt.trip.city = 'london';
nt.press('jissha', londonNoonUtc);
var nend = drive(nt, londonNoonUtc, [[40, 270], [8, 900]]);
var nv = nt.view(nend);
assert.ok(Math.abs(nv.fares.london - 22.60) < 0.01,
  'London fare ' + nv.fares.london);
assert.strictEqual(nv.londonTariff, 1);
assert.strictEqual(nv.londonLong, false);

/* London tariff bands by London local time (winter, GMT):
 * Mon 19:59 T1, 20:00 T2, 22:00 T3; Sat noon T2; Sun 03:00 T3;
 * Mon 05:00 T1 again. Summer (BST) shifts an hour earlier in UTC. */
var fare = require('../apps/taxi_meter/fare');
assert.strictEqual(fare.londonTariff(Date.UTC(2026, 11, 28, 19, 59)), 1);
assert.strictEqual(fare.londonTariff(Date.UTC(2026, 11, 28, 20, 0)), 2);
assert.strictEqual(fare.londonTariff(Date.UTC(2026, 11, 28, 22, 0)), 3);
assert.strictEqual(fare.londonTariff(Date.UTC(2026, 11, 26, 12, 0)), 2);
assert.strictEqual(fare.londonTariff(Date.UTC(2026, 11, 27, 3, 0)), 3);
assert.strictEqual(fare.londonTariff(Date.UTC(2026, 11, 28, 5, 0)), 1);
assert.strictEqual(fare.londonTariff(Date.UTC(2026, 6, 6, 19, 30)), 2,
  'BST: 19:30 UTC is 20:30 in London');

/* London minimum and unit examples (TfL tariffs from 2026-04-25):
 * parked 33 s stays at the GBP 4.40 minimum, 60 s parked adds
 * two 20p units; one fast mile on Tariff 1 is GBP 8.20; one fast
 * km at night (Tariff 3) is GBP 7.40; past six miles the unit
 * shrinks to the Tariff 2 size. */
function londonFare(startMs, legs) {
  var m = fare.createLondonMeter();
  m.start(startMs);
  var t = startMs;
  legs.forEach(function (leg) {
    for (var i = 0; i <= leg[1]; i++) m.sample(t + i * 1000, leg[0]);
    t += leg[1] * 1000;
  });
  return m.snapshot(t);
}
assert.strictEqual(londonFare(londonNoonUtc, [[0, 33]]).fareGbp, 4.40);
assert.ok(Math.abs(londonFare(londonNoonUtc, [[0, 60]]).fareGbp
  - 4.80) < 0.001);
var mile = londonFare(londonNoonUtc, [[36, 161]]); // 1610 m
assert.ok(Math.abs(mile.fareGbp - 8.20) < 0.001, 'mile ' + mile.fareGbp);
var nightKm = londonFare(Date.UTC(2026, 11, 26, 23, 0, 0),
  [[36, 100]]); // Saturday 23:00, Tariff 3, 1000 m
assert.strictEqual(nightKm.tariff, 3);
assert.ok(Math.abs(nightKm.fareGbp - 7.40) < 0.001,
  'night km ' + nightKm.fareGbp);
var longTrip = londonFare(londonNoonUtc, [[36, 1000]]); // 10 km
assert.strictEqual(longTrip.longJourney, true);
assert.ok(Math.abs(longTrip.fareGbp - 30.00) < 0.21,
  'long trip ' + longTrip.fareGbp);

/* Moscow trip: Yandex Go published maximum Econom fare (checked
 * 2026-12-31): RUB 189 including 1 km / 3 min, then 13/km and
 * 13/min, around the clock. Same drive (5 km, 19.5 min):
 * 189 + 4 x 13 + 16.5 x 13 = RUB 455.50. Moscow is UTC+3, so
 * 09:00 UTC is noon there; the tariff itself has no time bands,
 * which the night example pins (same fare at 02:00 MSK). */
var moscowNoonUtc = Date.UTC(2026, 11, 28, 9, 0, 0);
var mt = logic.createTrip({});
mt.trip.city = 'moscow';
mt.press('jissha', moscowNoonUtc);
var mend = drive(mt, moscowNoonUtc, [[40, 270], [8, 900]]);
var mv = mt.view(mend);
assert.ok(Math.abs(mv.fares.moscow - 455.50) < 0.01,
  'Moscow fare ' + mv.fares.moscow);
assert.strictEqual(mv.moscowHour, 12);
assert.strictEqual(mv.moscowMinimum, false);
assert.ok(mv.converted.RUB > 1600 && mv.converted.RUB < 1750,
  'yen fare in roubles ' + mv.converted.RUB);
function moscowFare(startMs, legs) {
  var m = fare.createMoscowMeter();
  m.start(startMs);
  var t = startMs;
  legs.forEach(function (leg) {
    for (var i = 0; i <= leg[1]; i++) m.sample(t + i * 1000, leg[0]);
    t += leg[1] * 1000;
  });
  return m.snapshot(t);
}
/* Inside the included 1 km / 3 min the minimum holds; parked
 * past 3 min only the per-minute rate accrues; fast distance
 * past 1 km accrues both rates. */
assert.strictEqual(moscowFare(moscowNoonUtc, [[36, 100]]).fareRub, 189,
  'exactly 1 km in 100 s is still the minimum');
assert.strictEqual(moscowFare(moscowNoonUtc, [[0, 180]]).fareRub, 189);
assert.ok(Math.abs(moscowFare(moscowNoonUtc, [[0, 600]]).fareRub
  - (189 + 7 * 13)) < 0.001, 'parked 10 min');
assert.ok(Math.abs(moscowFare(moscowNoonUtc, [[36, 200]]).fareRub
  - (189 + 13 + 20 / 60 * 13)) < 0.01, 'fast 2 km');
var moscowNight = moscowFare(Date.UTC(2026, 11, 27, 23, 0, 0),
  [[40, 270], [8, 900]]);
assert.strictEqual(moscowNight.localHour, 2, '23:00 UTC is 02:00 MSK');
assert.ok(Math.abs(moscowNight.fareRub - 455.50) < 0.01,
  'no night band: ' + moscowNight.fareRub);
assert.strictEqual(fare.moscowLocal(Date.UTC(2026, 6, 6, 21, 0)).hour, 0,
  'MSK is UTC+3 in summer too');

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
assert.strictEqual(logic.fmtGbp(22.6), '22.60');
assert.strictEqual(logic.fmtRub(1234.6), '1,235');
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
assert.ok(sev2[0].slot.discountYen >= 0, 'win banks what the 20% cap leaves');
assert.ok(sev2[0].slot.totalDiscountYen
  > 100 + sev2[0].slot.discountYen,
  'winnings accumulate (1500/2000 marks spun too)');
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

/* Slot every 500 yen: plain marks spin without a cut-in, and a
 * discount dip never re-fires a mark. */
var ft = logic.createTrip({ random: seqRandom([0.1, 0.9, 0.1, 0.3, 0.5]) });
ft.setSlotEnabled(true);
ft.press('jissha', noon);
ft.poll(noon); // baseline 500
ft.pressBottom(5); // pickup -> 1000: cut-in + spin, win -100
var fev = ft.poll(noon);
assert.strictEqual(fev.filter(function (e) {
  return e.type === 'milestone';
}).length, 1);
assert.strictEqual(ft.view(noon).fares.tokyo, 900);
assert.strictEqual(ft.view(noon).nextSlotMark, 1500);
ft.pressBottom(3); // reservation -> 1400, no mark crossed
assert.strictEqual(ft.poll(noon).filter(function (e) {
  return e.type === 'slot' || e.type === 'milestone';
}).length, 0);
var ftEnd = drive(ft, noon, [[40, 100]]); // past 1 km: shown fare 1500
var fev2 = ft.poll(ftEnd).filter(function (e) { return e.type === 'slot'; });
assert.strictEqual(fev2.length, 1, 'plain 1500 mark spins');
assert.strictEqual(fev2[0].at, 1500);
assert.strictEqual(fev2[0].slot.win, false);
assert.strictEqual(fev2[0].slot.revival, null, 'no revival off 2500 marks');
assert.strictEqual(ft.view(ftEnd).slotWins, 1);
assert.strictEqual(ft.view(ftEnd).slotSpins, 2);

/* Revival chance: a losing 2,500-yen spin spins again, once. */
var rt2 = logic.createTrip({
  random: seqRandom([0.9, 0.1, 0.3, 0.5,   // 1000 lose
    0.9, 0.1, 0.3, 0.5,                     // 1500 lose
    0.9, 0.1, 0.3, 0.5,                     // 2000 lose
    0.9, 0.1, 0.1, 0.5,                     // 2500 lose 775 (reach)
    0.9, 0.5,                               // hyper chance miss
    0.1])                                    // revival win
});
rt2.setSlotEnabled(true);
rt2.press('jissha', noon);
rt2.poll(noon);
var rtEnd = drive(rt2, noon, [[40, 560]]); // well past 2500
var rev = rt2.poll(rtEnd);
var slotEvs = rev.filter(function (e) {
  return e.type === 'slot' || e.type === 'milestone';
});
assert.deepStrictEqual(slotEvs.map(function (e) {
  return e.type === 'milestone' ? e.milestone.at : e.at;
}), [1000, 1500, 2000, 2500], 'marks in order');
var last = slotEvs[slotEvs.length - 1];
assert.strictEqual(last.slot.win, false);
assert.ok(last.slot.hyper, 'hyper chance after 775');
assert.strictEqual(last.slot.hyper.win, false);
assert.ok(last.slot.revival, 'revival still follows a hyper miss');
assert.strictEqual(last.slot.revival.win, true);
assert.strictEqual(last.slot.finalWin, true);
assert.ok(last.slot.revival.discountYen >= 250);
assert.strictEqual(rt2.view(rtEnd).slotWins, 1);
assert.strictEqual(rt2.view(rtEnd).slotSpins, 6,
  '4 marks + 1 hyper + 1 revival');
/* No second revival: the next poll is quiet. */
assert.deepStrictEqual(rt2.poll(rtEnd), []);

/* Revival loss: both spins lose, no discount. */
var rl = logic.createTrip({
  random: seqRandom([0.9, 0.1, 0.3, 0.5, 0.9, 0.1, 0.3, 0.5,
    0.9, 0.1, 0.3, 0.5, 0.9, 0.1, 0.3, 0.5, 0.9, 0.1, 0.3, 0.5])
});
rl.setSlotEnabled(true);
rl.press('jissha', noon);
rl.poll(noon);
var rlEnd = drive(rl, noon, [[40, 560]]);
var rlEvs = rl.poll(rlEnd).filter(function (e) {
  return e.type === 'milestone' && e.milestone.at === 2500;
});
assert.strictEqual(rlEvs[0].slot.revival.win, false);
assert.strictEqual(rlEvs[0].slot.finalWin, false);
assert.strictEqual(rl.view(rlEnd).slotDiscountYen, 0);

/* Discount cap: always winning cannot bank past 20% of the fare. */
var ct = logic.createTrip({ random: function () { return 0.1; } });
ct.setSlotEnabled(true);
ct.press('jissha', noon);
ct.poll(noon);
var ctEnd = drive(ct, noon, [[40, 1800]]); // 20 km
ct.poll(ctEnd);
var cv2 = ct.view(ctEnd);
var beforeSlot = cv2.fares.tokyo + cv2.slotDiscountYen;
assert.ok(cv2.slotDiscountYen <= Math.floor(beforeSlot * 0.20 / 10) * 10,
  'capped at 20%: ' + cv2.slotDiscountYen + ' of ' + beforeSlot);
assert.ok(cv2.slotDiscountYen > beforeSlot * 0.15,
  'but wins still bank a lot: ' + cv2.slotDiscountYen);
assert.ok(cv2.slotWins >= 10, 'many wins: ' + cv2.slotWins);

/* Settlement result: frozen at pay, full breakdown, vacant clears. */
var pt2 = logic.createTrip({ random: seqRandom([0.1]) });
pt2.setSlotEnabled(true);
pt2.press('jissha', noon);
pt2.poll(noon);
pt2.pressBottom(5); // pickup, crosses 1000, win -100
pt2.poll(noon);
var ptEnd = drive(pt2, noon, [[40, 270]]); // 3 km
pt2.poll(ptEnd);
pt2.press('shiharai', ptEnd);
var res = pt2.view(ptEnd + 3600000).result;
assert.ok(res, 'result while paying');
assert.ok(Math.abs(res.distanceMeters - 3000) < 2);
assert.strictEqual(Math.round(res.elapsedSeconds), 270,
  'elapsed frozen at pay');
assert.strictEqual(res.geisha, true);
assert.strictEqual(res.yoyaku, false);
assert.strictEqual(res.shogai, false);
assert.ok(res.slotWins >= 1);
assert.strictEqual(res.finalYen,
  res.fareBeforeSlotYen - res.slotDiscountYen);
assert.ok(res.converted.EUR > 0 && res.converted.GBP > 0);
assert.strictEqual(pt2.view(ptEnd).elapsedSeconds, 270);
pt2.press('kuusha', ptEnd);
assert.strictEqual(pt2.view(ptEnd).result, null);
assert.strictEqual(pt2.view(ptEnd).slotWins, 0, 'wins reset');

/* Two gauges in the view. */
var gt = logic.createTrip({});
gt.press('jissha', noon);
var gtEnd = drive(gt, noon, [[36, 50], [0, 42]]);
var gv = gt.view(gtEnd);
assert.ok(Math.abs(gv.distanceProgress - 0.5) < 0.02);
assert.ok(Math.abs(gv.timeProgress - 42 / 85) < 0.02);
assert.strictEqual(gv.timeAccumulating, true);
gt.press('kousoku', gtEnd);
assert.strictEqual(gt.view(gtEnd).highway, true);

/* Lamp label: 珍走 only in dopamine mode, 賃走 on the Yazaki face,
 * nothing for Paris/London (they show tariff text). */
assert.strictEqual(logic.modeLampLabel('tokyo', true), '珍走');
assert.strictEqual(logic.modeLampLabel('tokyo', false), '賃走');
assert.strictEqual(logic.modeLampLabel('paris', true), null);
assert.strictEqual(logic.modeLampLabel('london', false), null);
assert.strictEqual(logic.modeLampLabel('moscow', 'soviet'), null);

/* Soviet / Commune modes: Товарищ / Camarade lamps, Russian and
 * French plan-flavoured cut-ins at the same
 * marks, dopamine words untouched. */
assert.strictEqual(logic.modeLampLabel('tokyo', 'commune'), 'Camarade');
assert.strictEqual(logic.modeLampLabel('tokyo', 'soviet'), 'Товарищ');
/* The old single 'communist' value carries over to Soviet. */
assert.strictEqual(logic.modeLampLabel('tokyo', 'communist'), 'Товарищ');
assert.strictEqual(logic.modeLampLabel('tokyo', 'dopa'), '珍走');
assert.strictEqual(logic.modeLampLabel('tokyo', 'yazaki'), '賃走');
assert.strictEqual(logic.modeLampLabel('paris', 'commune'), null);
assert.strictEqual(logic.modeLampLabel('paris', 'soviet'), null);
assert.strictEqual(logic.milestoneFor('commune', 1000).text, 'Le plan commence !!');
assert.strictEqual(logic.milestoneFor('commune', 2500).text, 'Plan quinquennal !!');
assert.strictEqual(logic.milestoneFor('commune', 5000).text, 'Objectif atteint !!');
assert.strictEqual(logic.milestoneFor('commune', 7500).text, 'Au-delà des limites !!');
assert.strictEqual(logic.milestoneFor('commune', 10000).text, 'Grand Bond en avant !!');
assert.strictEqual(logic.milestoneFor('soviet', 1000).text, 'План начался !!');
assert.strictEqual(logic.milestoneFor('soviet', 2500).text, 'Пятилетка идёт !!');
assert.strictEqual(logic.milestoneFor('soviet', 5000).text, 'Цель достигнута !!');
assert.strictEqual(logic.milestoneFor('soviet', 7500).text, 'Предел преодолён !!');
assert.strictEqual(logic.milestoneFor('soviet', 10000).text, 'Большой скачок !!');
assert.strictEqual(logic.milestoneFor('communist', 2500).text, 'Пятилетка идёт !!');
assert.strictEqual(logic.milestoneFor('dopa', 2500).text, '突入!!');
assert.strictEqual(logic.milestoneFor('commune', 1500), null);
assert.strictEqual(logic.milestoneFor('soviet', 1500), null);
assert.deepStrictEqual(
  logic.MILESTONES_COMMUNE.map(function (m) { return m.at; }),
  logic.MILESTONES.map(function (m) { return m.at; }),
  'commune cut-ins fire at the dopamine marks');
assert.deepStrictEqual(
  logic.MILESTONES_SOVIET.map(function (m) { return m.at; }),
  logic.MILESTONES.map(function (m) { return m.at; }),
  'soviet cut-ins fire at the dopamine marks');


/* Hyper chance win: 775 at a plain mark, third reel respins to
 * 777 and banks the discount; no revival off 2,500 marks. */
var ht = logic.createTrip({
  random: seqRandom([0.9, 0.1, 0.1, 0.5, 0.1]) // 775, hyper win
});
ht.setSlotEnabled(true);
ht.press('jissha', noon);
ht.poll(noon);
ht.pressBottom(5); // pickup -> 1000 cut-in, 775 + hyper
var hev = ht.poll(noon).filter(function (e) {
  return e.type === 'milestone';
});
assert.strictEqual(hev[0].slot.win, false);
assert.deepStrictEqual(hev[0].slot.reels, ['7', '7', '5']);
assert.ok(hev[0].slot.hyper, 'hyper chance attached');
assert.strictEqual(hev[0].slot.hyper.win, true);
assert.deepStrictEqual(hev[0].slot.hyper.reels, ['7', '7', '7']);
assert.strictEqual(hev[0].slot.hyper.discountYen, 100);
assert.strictEqual(hev[0].slot.revival, null);
assert.strictEqual(hev[0].slot.finalWin, true);
assert.strictEqual(ht.view(noon).fares.tokyo, 900);
assert.strictEqual(ht.view(noon).slotWins, 1);
assert.strictEqual(ht.view(noon).slotSpins, 2, 'spin + hyper respin');

/* Hyper miss at a plain mark: no revival, no discount. */
var hm = logic.createTrip({
  random: seqRandom([0.9, 0.1, 0.1, 0.5, 0.9, 0.5])
});
hm.setSlotEnabled(true);
hm.press('jissha', noon);
hm.poll(noon);
hm.pressBottom(5);
var hmev = hm.poll(noon).filter(function (e) {
  return e.type === 'milestone';
});
assert.strictEqual(hmev[0].slot.hyper.win, false);
assert.strictEqual(hmev[0].slot.revival, null);
assert.strictEqual(hmev[0].slot.finalWin, false);
assert.strictEqual(hm.view(noon).slotDiscountYen, 0);

/* No hyper chance without the 77 reach. */
var nh = logic.createTrip({
  random: seqRandom([0.9, 0.25, 0.45, 0.85])
});
nh.setSlotEnabled(true);
nh.press('jissha', noon);
nh.poll(noon);
nh.pressBottom(5);
var nhev = nh.poll(noon).filter(function (e) {
  return e.type === 'milestone';
});
assert.strictEqual(nhev[0].slot.hyper, null);

console.log('all logic tests passed');
