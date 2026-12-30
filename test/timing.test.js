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

/* Chain shape: two commands usually, three on the rarer draw;
 * never the same command twice in a row; reward follows length. */
assert.strictEqual(timing.pickCount(function () { return 0; }), 3);
assert.strictEqual(timing.pickCount(function () { return 0.29; }), 3);
assert.strictEqual(timing.pickCount(function () { return 0.3; }), 2);
assert.strictEqual(timing.pickCount(function () { return 0.99; }), 2);
assert.strictEqual(timing.rewardFor(2), 100);
assert.strictEqual(timing.rewardFor(3), 200);
assert.strictEqual(timing.WINDOW_MS, 1300);
assert.strictEqual(timing.REVIVAL_WINDOW_MS, 1500);
for (var trial = 0; trial < 200; trial++) {
  var chain = timing.pickSequence(Math.random, 3);
  assert.strictEqual(chain.length, 3);
  assert.notStrictEqual(chain[0], chain[1]);
  assert.notStrictEqual(chain[1], chain[2]);
  chain.forEach(function (c) {
    assert.ok(timing.COMMANDS.indexOf(c) >= 0, c);
  });
}
/* Deterministic chain: count draw first, then one draw per
 * command from the pool without the previous command. */
var seqC = [0.9, 0, 0.25]; // count 2, press, then left
var runC = timing.createRun(2500, function () {
  return seqC.length ? seqC.shift() : 0.5;
}, 0);
assert.deepStrictEqual(runC.commands, ['press', 'left']);
assert.strictEqual(runC.rewardYen, 100);
assert.strictEqual(runC.stepIndex, 0);

/* A two-command chain: clearing the first returns 'step' and
 * puts the next command up with a fresh clock (grace included,
 * so the tail of the first action cannot fail it); clearing
 * the second succeeds. */
assert.strictEqual(runC.input({ press: true }, 500), 'step');
assert.strictEqual(runC.stepIndex, 1);
assert.strictEqual(runC.current.command, 'left');
assert.strictEqual(runC.input({ clicks: 3 }, 500 + 100), null);
assert.strictEqual(runC.phase, 'waiting');
assert.strictEqual(runC.input({ clicks: -2 }, 500 + 900), 'success');
assert.ok(runC.done(500 + 900 + timing.RESULT_MS));

/* A three-command chain pays 200; a wrong input on the last
 * command still fails the whole try into the revival, whose
 * chain is one shorter (two) at the slower revival window. */
var seq3 = [0, 0, 0.25, 0.55]; // count 3: press, left, tiltUp
var run3 = timing.createRun(5000, function () {
  return seq3.length ? seq3.shift() : 0.5;
}, 0);
assert.deepStrictEqual(run3.commands, ['press', 'left', 'tiltUp']);
assert.strictEqual(run3.rewardYen, 200);
assert.strictEqual(run3.input({ press: true }, 400), 'step');
assert.strictEqual(run3.input({ clicks: -2 }, 900), 'step');
assert.strictEqual(run3.current.command, 'tiltUp');
assert.strictEqual(run3.input({ tilt: 'S' }, 1400), 'revival');
assert.strictEqual(run3.poll(1400 + timing.REVIVAL_BANNER_MS),
  'revivalStart');
assert.strictEqual(run3.tryIndex, 1);
assert.strictEqual(run3.commands.length, 2);
assert.strictEqual(run3.rewardYen, 100);
assert.strictEqual(run3.current.windowMs, timing.REVIVAL_WINDOW_MS);

/* Per-command timeout: the second command gets its own clock
 * from when it appears, and letting it lapse fails the try. */
var seqT = [0.9, 0, 0.25];
var runT = timing.createRun(2500, function () {
  return seqT.length ? seqT.shift() : 0.5;
}, 0);
assert.strictEqual(runT.input({ press: true }, 1200), 'step');
assert.strictEqual(runT.poll(1200 + timing.WINDOW_MS), null);
assert.strictEqual(runT.poll(1200 + timing.WINDOW_MS + 1), 'revival');

/* A run: miss -> revival banner -> fresh chain -> success.
 * The revival of a two-command chain stays two commands. */
var seq = [0.9, 0, 0.25, 0.25, 0]; // press,left then right,press
var run = timing.createRun(2500, function () {
  return seq.length ? seq.shift() : 0;
}, 1000);
assert.deepStrictEqual(run.commands, ['press', 'left']);
assert.strictEqual(run.tryIndex, 0);
assert.strictEqual(run.poll(1000 + timing.WINDOW_MS + 1), 'revival');
assert.strictEqual(run.phase, 'revival');
assert.strictEqual(run.input({ press: true }, 6000), null);
var t2 = 1000 + timing.WINDOW_MS + 1 + timing.REVIVAL_BANNER_MS;
assert.strictEqual(run.poll(t2), 'revivalStart');
assert.strictEqual(run.tryIndex, 1);
assert.deepStrictEqual(run.commands, ['right', 'press']);
assert.strictEqual(run.current.windowMs, timing.REVIVAL_WINDOW_MS);
assert.strictEqual(run.input({ clicks: 2 }, t2 + 500), 'step');
assert.strictEqual(run.input({ press: true }, t2 + 1000), 'success');
assert.ok(run.done(t2 + 1000 + timing.RESULT_MS));

/* A run missed twice ends missed, no third try. */
run = timing.createRun(7500, function () { return 0.9; }, 0);
assert.strictEqual(run.poll(timing.WINDOW_MS + 1), 'revival');
var t3 = timing.WINDOW_MS + 1 + timing.REVIVAL_BANNER_MS;
assert.strictEqual(run.poll(t3), 'revivalStart');
assert.strictEqual(run.poll(t3 + timing.REVIVAL_WINDOW_MS + 1), 'missed');
assert.strictEqual(run.phase, 'missed');
assert.ok(run.done(t3 + timing.REVIVAL_WINDOW_MS + 1 + timing.RESULT_MS));

/* A wrong input fails the first try into the revival, and the
 * same strict rule applies on the revival chain: a second wrong
 * input ends the run missed. */
var seq2 = [0.9, 0.25, 0.55, 0.55, 0]; // right,tiltUp then tiltUp,press
run = timing.createRun(2500, function () {
  return seq2.length ? seq2.shift() : 0;
}, 0);
assert.deepStrictEqual(run.commands, ['right', 'tiltUp']);
assert.strictEqual(run.input({ clicks: -1 }, 500), 'revival');
assert.strictEqual(run.phase, 'revival');
var t4 = 500 + timing.REVIVAL_BANNER_MS;
assert.strictEqual(run.poll(t4), 'revivalStart');
assert.deepStrictEqual(run.commands, ['tiltUp', 'press']);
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

/* Random gap: uniform 1,500-3,500 yen, mean 2,500. */
assert.strictEqual(logic.TIMING_MIN_GAP_YEN, 1500);
assert.strictEqual(logic.TIMING_MAX_GAP_YEN, 3500);
assert.strictEqual(logic.timingGapYen(function () { return 0; }), 1500);
assert.strictEqual(logic.timingGapYen(function () { return 0.5; }), 2500);
assert.strictEqual(logic.timingGapYen(function () { return 1; }), 3500);
var gapSum = 0;
for (var gi = 0; gi < 2000; gi++) {
  var gap = logic.timingGapYen(Math.random);
  assert.ok(gap >= 1500 && gap <= 3500, 'gap in range: ' + gap);
  gapSum += gap;
}
assert.ok(Math.abs(gapSum / 2000 - 2500) < 120,
  'gap mean near 2,500: ' + (gapSum / 2000));

/* Logic: the timing event fires at a random fare, not at the
 * 2,500-yen marks, and the slot spins at every 500-yen mark
 * again (2,500 included, revival and all). Drive at a steady
 * speed and collect every event. timingRandom is injected so
 * the schedule is pinned: first gap draw 0 -> threshold at the
 * initial 500 yen + 1,500 = 2,000 yen exactly, landing in the
 * same poll as the 2,000-yen slot spin. */
var noon = new Date(2026, 11, 28, 12, 0, 0).getTime();
function driveCollect(trip, targetYen) {
  var events = [];
  trip.press('jissha', noon);
  events = events.concat(trip.poll(noon));
  for (var s = 1; s <= 3600; s++) {
    trip.sample(noon + s * 1000, 40, false);
    events = events.concat(trip.poll(noon + s * 1000));
    if (trip.view(noon + s * 1000).fares.tokyo >= (targetYen || 2600)) break;
  }
  return events;
}
function seqRandom(seq) {
  var rest = seq.slice();
  return function () { return rest.length ? rest.shift() : 0.9; };
}
var trip = logic.createTrip({
  random: function () { return 0.9; },
  timingRandom: seqRandom([0, 1])
});
trip.setSlotEnabled(true);
trip.setTimingEnabled(true);
var events = driveCollect(trip);
var slotMarks = events.filter(function (e) { return e.type === 'slot'; })
  .map(function (e) { return e.at; });
var milestone2500 = events.filter(function (e) {
  return e.type === 'milestone' && e.milestone.at === 2500;
})[0];
var timingAts = events.filter(function (e) { return e.type === 'timing'; })
  .map(function (e) { return e.at; });
assert.deepStrictEqual(slotMarks, [1500, 2000],
  'slot spins at every 500-yen mark: ' + slotMarks);
assert.ok(milestone2500, '2,500 cut-in still shows');
assert.ok(milestone2500.slot, 'slot spins inside the 2,500 cut-in again');
assert.ok(milestone2500.slot.revival,
  'slot revival at 2,500 is back too');
assert.deepStrictEqual(timingAts, [2000],
  'timing fires at the random threshold, not 2,500: ' + timingAts);
/* Overlap in one poll: the slot event comes first, the timing
 * event after it (main.js queues it behind the band). */
var slot2000 = events.findIndex(function (e) {
  return e.type === 'slot' && e.at === 2000;
});
assert.ok(slot2000 >= 0
  && slot2000 < events.findIndex(function (e) { return e.type === 'timing'; }),
  'timing queues behind the same-poll slot spin');

/* Successive events stay a random gap apart and land off the
 * old fixed marks: shortest gaps (draw 0) from the initial fare
 * put thresholds near 2,000 / 3,500 / 5,000, never exactly on a
 * 2,500 multiple after the first. */
var tripGaps = logic.createTrip({
  random: function () { return 0.9; },
  timingRandom: function () { return 0; }
});
tripGaps.setSlotEnabled(true);
tripGaps.setTimingEnabled(true);
var gapEvents = driveCollect(tripGaps, 5600);
var gapAts = gapEvents.filter(function (e) { return e.type === 'timing'; })
  .map(function (e) { return e.at; });
assert.ok(gapAts.length >= 3, 'several random events: ' + gapAts);
assert.strictEqual(gapAts[0], 2000);
for (var ai = 1; ai < gapAts.length; ai++) {
  var apart = gapAts[ai] - gapAts[ai - 1];
  assert.ok(apart >= 1500 && apart <= 1700,
    'shortest gap spacing: ' + apart);
}

/* No countdown: the next timing moment is never exposed, while
 * the next slot mark still is. */
var trip2 = logic.createTrip({ timingRandom: seqRandom([0.5]) });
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
assert.strictEqual(v2.nextTimingMark, null,
  'no timing countdown is exposed');
assert.strictEqual(trip2.nextTimingMark(noon), null);
assert.strictEqual(v2.nextSlotMark, 2500);

/* Banking a success takes the reward off, in its own pot, and
 * the result panel counts it. */
var before = trip.view(noon + 1800 * 1000).fares.tokyo;
assert.strictEqual(trip.bankTimingSuccess(timing.REWARD_THREE_YEN),
  timing.REWARD_THREE_YEN);
var vAfter = trip.view(noon + 1800 * 1000);
assert.strictEqual(vAfter.fares.tokyo,
  before - timing.REWARD_THREE_YEN);
assert.strictEqual(vAfter.timingDiscountYen,
  timing.REWARD_THREE_YEN);
assert.strictEqual(vAfter.timingWins, 1);
trip.press('shiharai', noon + 1800 * 1000);
var res = trip.result(noon + 1800 * 1000);
assert.strictEqual(res.timingWins, 1);
assert.strictEqual(res.timingEvents, 1);
assert.strictEqual(res.timingDiscountYen, timing.REWARD_THREE_YEN);
assert.strictEqual(res.finalYen, before - timing.REWARD_THREE_YEN);

/* Timing off: no timing event fires at any fare, and the
 * 2,500-yen slot spin (with its revival) runs as usual. */
var trip3 = logic.createTrip({
  random: function () { return 0.9; },
  timingRandom: function () { return 0; }
});
trip3.setSlotEnabled(true);
var events3 = driveCollect(trip3, 3600);
var m3 = events3.filter(function (e) {
  return e.type === 'milestone' && e.milestone.at === 2500;
})[0];
assert.ok(m3.slot, 'slot spins at 2,500 when timing is off');
assert.ok(m3.slot.revival, 'slot revival at 2,500 when timing is off');
assert.strictEqual(events3.filter(function (e) {
  return e.type === 'timing';
}).length, 0);
assert.strictEqual(trip3.view(noon).nextTimingMark, null);

/* Timing on, slot off: the random event still fires. */
var trip4 = logic.createTrip({ timingRandom: seqRandom([0, 1]) });
trip4.setTimingEnabled(true);
var events4 = driveCollect(trip4);
assert.strictEqual(events4.filter(function (e) {
  return e.type === 'slot';
}).length, 0);
assert.deepStrictEqual(events4.filter(function (e) {
  return e.type === 'timing';
}).map(function (e) { return e.at; }), [2000]);

/* Switching the event off and back on mid-trip draws a fresh
 * gap from the fare then, instead of firing at once. */
var trip5 = logic.createTrip({
  random: function () { return 0.9; },
  timingRandom: seqRandom([0, 0])
});
trip5.setTimingEnabled(true);
trip5.press('jissha', noon);
trip5.poll(noon);
trip5.setTimingEnabled(false);
trip5.setTimingEnabled(true);
var events5 = [];
for (var s5 = 1; s5 <= 1800; s5++) {
  trip5.sample(noon + s5 * 1000, 40, false);
  events5 = events5.concat(trip5.poll(noon + s5 * 1000));
  if (trip5.view(noon + s5 * 1000).fares.tokyo >= 2100) break;
}
assert.deepStrictEqual(events5.filter(function (e) {
  return e.type === 'timing';
}).map(function (e) { return e.at; }), [2000]);

/* Reset clears the timing pot. */
trip.press('kuusha', noon + 1800 * 1000);
assert.strictEqual(trip.view(noon).timingDiscountYen, 0);
assert.strictEqual(trip.view(noon).timingWins, 0);

console.log('timing.test.js ok');
