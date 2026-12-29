'use strict';
var assert = require('assert');
var timing = require('../apps/taxi_meter/timing');
var logic = require('../apps/taxi_meter/logic');
var sound = require('../apps/taxi_meter/sound');

/* Command pick: press / turn right / turn left / tilt up / down /
 * right by random sixth. No tilt-left: the kit closes the screen
 * on a west tilt with nothing to its left (BACK). */
assert.deepStrictEqual(timing.COMMANDS,
  ['press', 'right', 'left', 'tiltUp', 'tiltDown', 'tiltRight']);
assert.strictEqual(timing.pickCommand(function () { return 0; }), 'press');
assert.strictEqual(timing.pickCommand(function () { return 0.25; }), 'right');
assert.strictEqual(timing.pickCommand(function () { return 0.4; }), 'left');
assert.strictEqual(timing.pickCommand(function () { return 0.55; }), 'tiltUp');
assert.strictEqual(timing.pickCommand(function () { return 0.75; }), 'tiltDown');
assert.strictEqual(timing.pickCommand(function () { return 0.99; }), 'tiltRight');
assert.strictEqual(timing.LABELS.press, '押せ!!');
assert.strictEqual(timing.LABELS.right, '右に回せ!!');
assert.strictEqual(timing.LABELS.left, '左に回せ!!');
assert.strictEqual(timing.LABELS.tiltUp, '上に倒せ!!');
assert.strictEqual(timing.LABELS.tiltDown, '下に倒せ!!');
assert.strictEqual(timing.LABELS.tiltRight, '右に倒せ!!');
assert.strictEqual(timing.TILT_COMMAND.tiltUp, 'N');
assert.strictEqual(timing.TILT_COMMAND.tiltDown, 'S');
assert.strictEqual(timing.TILT_COMMAND.tiltRight, 'E');

/* FrontCCU decoding: knob counter delta (+ clockwise), push edge,
 * tilt edge, enum names, counter reset, no-controller sentinel. */
function st(k, pb, df) {
  return { frontRotaryEncoderOperation: k,
    frontRotaryEncoderPushButton: pb,
    frontRotaryEncoderDeflection: df };
}
var d = timing.decode(null, st(100, 0, 0));
assert.strictEqual(d.clicks, 0);
assert.strictEqual(d.press, false);
d = timing.decode(d.state, st(103, 0, 0));
assert.strictEqual(d.clicks, 3); // clockwise = right
d = timing.decode(d.state, st(101, 1, 0));
assert.strictEqual(d.clicks, -2); // anticlockwise = left
assert.strictEqual(d.press, true); // push edge
d = timing.decode(d.state, st(101, 1, 0));
assert.strictEqual(d.press, false); // held, no new edge
d = timing.decode(d.state, st(101, 0, 4));
assert.strictEqual(d.tilt, 'E');
d = timing.decode(d.state, st(101, 0, 5));
assert.strictEqual(d.tilt, null); // same direction, long push
/* Wrap-around counter and reset guard. */
d = timing.decode({ k: 65534, pb: 0, df: 0 }, st(1, 0, 0));
assert.strictEqual(d.clicks, 3);
d = timing.decode({ k: 100, pb: 0, df: 0 }, st(5000, 0, 0));
assert.strictEqual(d.clicks, 0);
/* Enum names and the no-controller sentinel. */
d = timing.decode({ k: 10, pb: 0, df: 0 }, {
  frontRotaryEncoderOperation: 10,
  frontRotaryEncoderPushButton: 'DREHGEBER_KURZ_GEDRUECKT',
  frontRotaryEncoderDeflection: 'MITTELSTELLUNG'
});
assert.strictEqual(d.press, true);
d = timing.decode(null, st(0, 15, 15));
assert.strictEqual(d.press, false);
assert.strictEqual(d.clicks, 0);

/* One event: press succeeds; a turn or a tilt during a press
 * command fails it at once. Inputs inside the grace window at
 * the start (residual momentum) count for nothing either way. */
var ev = timing.create(2500, 'press', 1000);
assert.strictEqual(ev.input({ clicks: 5 }, 1000 + timing.GRACE_MS - 1),
  null);
assert.strictEqual(ev.phase, 'waiting');
assert.strictEqual(ev.input({ press: true }, 2000), 'success');
assert.ok(ev.done(2000 + timing.RESULT_MS));
ev = timing.create(2500, 'press', 1000);
assert.strictEqual(ev.input({ clicks: 1 }, 1500), 'missed');
ev = timing.create(2500, 'press', 1000);
assert.strictEqual(ev.input({ tilt: 'N' }, 1500), 'missed');

/* Turn commands need TURN_CLICKS clicks the commanded way; one
 * click the wrong way, a press, or a tilt fails at once. */
ev = timing.create(5000, 'right', 0);
assert.strictEqual(ev.input({ clicks: 1 }, 500), null);
assert.strictEqual(ev.input({ clicks: 1 }, 600), 'success');
ev = timing.create(5000, 'right', 0);
assert.strictEqual(ev.input({ clicks: -1 }, 500), 'missed');
ev = timing.create(5000, 'right', 0);
assert.strictEqual(ev.input({ press: true }, 500), 'missed');
ev = timing.create(5000, 'right', 0);
assert.strictEqual(ev.input({ tilt: 'E' }, 500), 'missed');
ev = timing.create(5000, 'left', 0);
assert.strictEqual(ev.input({ clicks: -2 }, 500), 'success');
ev = timing.create(5000, 'left', 0);
assert.strictEqual(ev.input({ clicks: 1 }, 500), 'missed');
ev = timing.create(5000, 'left', 0);
assert.strictEqual(ev.input({ press: true }, 500), 'missed');

/* Tilt commands: the matching tilt succeeds; a turn, a press,
 * or a tilt another way (west included) fails at once. */
ev = timing.create(2500, 'tiltUp', 0);
assert.strictEqual(ev.input({ tilt: 'N' }, 500), 'success');
ev = timing.create(2500, 'tiltDown', 0);
assert.strictEqual(ev.input({ tilt: 'S' }, 500), 'success');
ev = timing.create(2500, 'tiltRight', 0);
assert.strictEqual(ev.input({ tilt: 'E' }, 500), 'success');
ev = timing.create(2500, 'tiltUp', 0);
assert.strictEqual(ev.input({ tilt: 'S' }, 500), 'missed');
ev = timing.create(2500, 'tiltUp', 0);
assert.strictEqual(ev.input({ tilt: 'W' }, 500), 'missed');
ev = timing.create(2500, 'tiltDown', 0);
assert.strictEqual(ev.input({ clicks: 1 }, 500), 'missed');
ev = timing.create(2500, 'tiltRight', 0);
assert.strictEqual(ev.input({ press: true }, 500), 'missed');

/* Timeout misses; late input cannot rescue it. */
ev = timing.create(2500, 'press', 0);
assert.strictEqual(ev.remaining(0), 1);
assert.strictEqual(ev.remaining(timing.WINDOW_MS / 2), 0.5);
assert.strictEqual(ev.poll(timing.WINDOW_MS + 1), 'missed');
ev = timing.create(2500, 'press', 0);
assert.strictEqual(ev.input({ press: true }, timing.WINDOW_MS + 1),
  'missed');

/* A run: miss -> revival banner -> fresh command -> success. */
var seq = [0, 0.25]; // press, then right
var run = timing.createRun(2500, function () {
  return seq.length ? seq.shift() : 0;
}, 1000);
assert.strictEqual(run.current.command, 'press');
assert.strictEqual(run.tryIndex, 0);
assert.strictEqual(run.poll(1000 + timing.WINDOW_MS + 1), 'revival');
assert.strictEqual(run.phase, 'revival');
assert.strictEqual(run.input({ press: true }, 6000), null);
assert.strictEqual(
  run.poll(1000 + timing.WINDOW_MS + 1 + timing.REVIVAL_BANNER_MS),
  'revivalStart');
assert.strictEqual(run.tryIndex, 1);
assert.strictEqual(run.current.command, 'right');
assert.strictEqual(run.current.windowMs, timing.REVIVAL_WINDOW_MS);
var t2 = 1000 + timing.WINDOW_MS + 1 + timing.REVIVAL_BANNER_MS;
assert.strictEqual(run.input({ clicks: 2 }, t2 + 500), 'success');
assert.ok(run.done(t2 + 500 + timing.RESULT_MS));

/* A run missed twice ends missed, no third try. */
run = timing.createRun(7500, function () { return 0; }, 0);
assert.strictEqual(run.poll(timing.WINDOW_MS + 1), 'revival');
var t3 = timing.WINDOW_MS + 1 + timing.REVIVAL_BANNER_MS;
assert.strictEqual(run.poll(t3), 'revivalStart');
assert.strictEqual(run.poll(t3 + timing.REVIVAL_WINDOW_MS + 1), 'missed');
assert.strictEqual(run.phase, 'missed');
assert.ok(run.done(t3 + timing.REVIVAL_WINDOW_MS + 1 + timing.RESULT_MS));

/* First-try success skips the revival entirely. */
run = timing.createRun(2500, function () { return 0.4; }, 0);
assert.strictEqual(run.current.command, 'left');
assert.strictEqual(run.input({ clicks: -2 }, 900), 'success');

/* A wrong input fails the first try into the revival, and the
 * same strict rule applies on the revival try: a second wrong
 * input ends the run missed. */
var seq2 = [0.25, 0.55]; // right, then tiltUp
run = timing.createRun(2500, function () {
  return seq2.length ? seq2.shift() : 0;
}, 0);
assert.strictEqual(run.current.command, 'right');
assert.strictEqual(run.input({ clicks: -1 }, 500), 'revival');
assert.strictEqual(run.phase, 'revival');
assert.strictEqual(run.poll(500 + timing.REVIVAL_BANNER_MS),
  'revivalStart');
assert.strictEqual(run.current.command, 'tiltUp');
var t4 = 500 + timing.REVIVAL_BANNER_MS;
assert.strictEqual(run.input({ tilt: 'E' }, t4 + 500), 'missed');
assert.strictEqual(run.phase, 'missed');
assert.ok(run.done(t4 + 500 + timing.RESULT_MS));

/* Sound clip selection respects the level setting. */
assert.strictEqual(sound.clipForTiming('alert', 'on'), 'timingalert_on');
assert.strictEqual(sound.clipForTiming('win', 'soft'), 'timingwin_soft');
assert.strictEqual(sound.clipForTiming('lose', 'off'), null);
assert.strictEqual(sound.clipForTiming('bogus', 'on'), null);
var clips = require('../apps/taxi_meter/sound_clips');
['timingalert_on', 'timingwin_on', 'timinglose_on'].forEach(function (k) {
  assert.ok(clips[k] && clips[k].mp3 && clips[k].ms > 0, k);
});

/* Logic: at 2,500-yen marks the slot rests and the timing event
 * fires instead; 500-yen spins in between stay. Drive at a steady
 * speed until the fare passes 2,500 and collect every event. */
var noon = new Date(2026, 11, 28, 12, 0, 0).getTime();
function driveCollect(trip) {
  var events = [];
  trip.press('jissha', noon);
  events = events.concat(trip.poll(noon));
  for (var s = 1; s <= 1800; s++) {
    trip.sample(noon + s * 1000, 40, false);
    events = events.concat(trip.poll(noon + s * 1000));
    if (trip.view(noon + s * 1000).fares.tokyo >= 2600) break;
  }
  return events;
}
var trip = logic.createTrip({ random: function () { return 0.9; } });
trip.setSlotEnabled(true);
trip.setTimingEnabled(true);
var events = driveCollect(trip);
var slotMarks = events.filter(function (e) { return e.type === 'slot'; })
  .map(function (e) { return e.at; });
var milestone2500 = events.filter(function (e) {
  return e.type === 'milestone' && e.milestone.at === 2500;
})[0];
var timingMarks = events.filter(function (e) { return e.type === 'timing'; })
  .map(function (e) { return e.at; });
assert.deepStrictEqual(slotMarks, [1500, 2000],
  'slot spins only between timing marks: ' + slotMarks);
assert.ok(milestone2500, '2,500 cut-in still shows');
assert.strictEqual(milestone2500.slot, null,
  'no slot spin inside the 2,500 cut-in');
assert.deepStrictEqual(timingMarks, [2500]);
/* Order at the mark: cut-in first, timing event after it. */
assert.ok(events.indexOf(milestone2500)
  < events.findIndex(function (e) { return e.type === 'timing'; }));

/* Next-event marks: slot skips 2,500 while timing is on. */
var trip2 = logic.createTrip({});
trip2.setSlotEnabled(true);
trip2.setTimingEnabled(true);
trip2.press('jissha', noon);
trip2.poll(noon);
for (var s2 = 1; s2 <= 1800; s2++) {
  trip2.sample(noon + s2 * 1000, 40, false);
  trip2.poll(noon + s2 * 1000);
  if (trip2.view(noon + s2 * 1000).fares.tokyo >= 2100) break;
}
var v2 = trip2.view(noon + s2 * 1000);
assert.strictEqual(v2.nextTimingMark, 2500);
assert.strictEqual(v2.nextSlotMark, 3000);

/* Banking a success takes the reward off, in its own pot, and
 * the result panel counts it. */
var before = trip.view(noon + 1800 * 1000).fares.tokyo;
assert.strictEqual(trip.bankTimingSuccess(), timing.REWARD_YEN);
var vAfter = trip.view(noon + 1800 * 1000);
assert.strictEqual(vAfter.fares.tokyo, before - timing.REWARD_YEN);
assert.strictEqual(vAfter.timingDiscountYen, timing.REWARD_YEN);
assert.strictEqual(vAfter.timingWins, 1);
trip.press('shiharai', noon + 1800 * 1000);
var res = trip.result(noon + 1800 * 1000);
assert.strictEqual(res.timingWins, 1);
assert.strictEqual(res.timingEvents, 1);
assert.strictEqual(res.timingDiscountYen, timing.REWARD_YEN);
assert.strictEqual(res.finalYen, before - timing.REWARD_YEN);

/* Timing off: the 2,500-yen slot spin (with its revival) is back,
 * and no timing event fires. */
var trip3 = logic.createTrip({ random: function () { return 0.9; } });
trip3.setSlotEnabled(true);
var events3 = driveCollect(trip3);
var m3 = events3.filter(function (e) {
  return e.type === 'milestone' && e.milestone.at === 2500;
})[0];
assert.ok(m3.slot, 'slot spins at 2,500 when timing is off');
assert.ok(m3.slot.revival, 'slot revival at 2,500 when timing is off');
assert.strictEqual(events3.filter(function (e) {
  return e.type === 'timing';
}).length, 0);
assert.strictEqual(trip3.view(noon).nextTimingMark, null);

/* Timing on, slot off: cut-in band alone, then the event. */
var trip4 = logic.createTrip({});
trip4.setTimingEnabled(true);
var events4 = driveCollect(trip4);
assert.strictEqual(events4.filter(function (e) {
  return e.type === 'slot';
}).length, 0);
assert.deepStrictEqual(events4.filter(function (e) {
  return e.type === 'timing';
}).map(function (e) { return e.at; }), [2500]);

/* Reset clears the timing pot and marks. */
trip.press('kuusha', noon + 1800 * 1000);
assert.strictEqual(trip.view(noon).timingDiscountYen, 0);
assert.strictEqual(trip.view(noon).timingWins, 0);

console.log('timing.test.js ok');
