'use strict';
/*
 * Timing event at every 2,500 yen mark (dopamine mode), taking
 * the slot spin's place there: the screen shouts one controller
 * command - press the knob, turn it right, turn it left - and
 * doing it inside the window banks a small discount (logic.js
 * owns the money). A miss earns one revival try with a fresh
 * command - the revival chance, moved over from the slot. Pure
 * and random-injected so tests are deterministic. Node 8
 * compatible.
 *
 * Controller input comes from the car's own FrontCCU messages
 * (de.bmw.infotainment.controlelements.FrontCCU,
 * statusRotaryEncoderState), which kit/tools/build.py adds to every
 * app's manifest; main.js watches it through ctx.signals. The state
 * carries the knob counter (frontRotaryEncoderOperation, + =
 * clockwise, kit/runtime/sheet.js), the push button and the tilt.
 * The kit also consumes the same input for focus navigation, so
 * main.js absorbs meter-button actions while an event runs.
 */

var COMMANDS = ['press', 'right', 'left'];
var LABELS = {
  press: '押せ!!',
  right: '右に回せ!!',
  left: '左に回せ!!'
};
/* Long enough to react without hurrying while driving; missing it
 * costs nothing. */
var WINDOW_MS = 4000;
/* Result banner hold after success / final timeout. */
var RESULT_MS = 1200;
/* Revival: banner between a miss and the second try (the slot's
 * revival banner length), and its slightly shorter window. */
var REVIVAL_BANNER_MS = 900;
var REVIVAL_WINDOW_MS = 3000;
/* Knob clicks needed for a turn command (net, so a click the wrong
 * way first can still be recovered). Two clicks keeps one stray
 * detent from navigation momentum from counting. */
var TURN_CLICKS = 2;
/* Success reward, banked per event (logic.js applies it). */
var REWARD_YEN = 100;

function pickCommand(random) {
  var i = Math.floor(random() * COMMANDS.length) % COMMANDS.length;
  return COMMANDS[i];
}

/* FrontCCU enum names (the SDK may deliver names or numbers). */
var PRESS_NAMES = {
  KEINE_BETAETIGUNG: 0,
  DREHGEBER_KURZ_GEDRUECKT: 1,
  DREHGEBER_LANG_GEDRUECKT: 2
};
var TILT_NAMES = {
  MITTELSTELLUNG: 0, NORD_KURZ_GEDRUECKT: 1, NORD_LANG_GEDRUECKT: 2,
  OST_KURZ_GEDRUECKT: 4, OST_LANG_GEDRUECKT: 5,
  SUED_KURZ_GEDRUECKT: 7, SUED_LANG_GEDRUECKT: 8,
  WEST_KURZ_GEDRUECKT: 10, WEST_LANG_GEDRUECKT: 11
};
var TILT_DIR = { 1: 'N', 2: 'N', 4: 'E', 5: 'E', 7: 'S', 8: 'S',
  10: 'W', 11: 'W' };

function num(v, names) {
  if (typeof v === 'number' && isFinite(v)) return v;
  if (names && names[v] !== undefined) return names[v];
  return 15; // no controller behind it (kit/runtime/display.js)
}

/*
 * One FrontCCU state -> the actions it means, given the previous
 * state. prev is the object this returned last time (or null).
 * Returns { state, press, clicks, tilt }: press is the push edge,
 * clicks the signed knob movement (+ clockwise / right), tilt the
 * new tilt direction ('N'|'E'|'S'|'W') or null. A counter jump
 * over 64 is a reset, not a spin (same guard as the kit).
 */
function decode(prev, v) {
  var k = Number(v && v.frontRotaryEncoderOperation);
  var pb = num(v && v.frontRotaryEncoderPushButton, PRESS_NAMES);
  var df = num(v && v.frontRotaryEncoderDeflection, TILT_NAMES);
  var state = { k: k, pb: pb, df: df };
  if (!isFinite(k) || (pb === 15 && df === 15)) {
    return { state: state, press: false, clicks: 0, tilt: null };
  }
  var clicks = 0;
  if (prev && isFinite(prev.k)) {
    clicks = ((k - prev.k + 32768) & 0xffff) - 32768;
    if (Math.abs(clicks) > 64) clicks = 0;
  }
  var down = function (x) { return x === 1 || x === 2; };
  var press = down(pb) && !(prev && down(prev.pb));
  var tilt = TILT_DIR[df] && !(prev && TILT_DIR[prev.df] === TILT_DIR[df])
    ? TILT_DIR[df] : null;
  return { state: state, press: press, clicks: clicks, tilt: tilt };
}

/*
 * One timing event. create(atYen, command, startedAtMs); feed
 * decoded actions with input(action, nowMs) where action is
 * { press, clicks }; poll(nowMs) settles a timeout. phase:
 * 'waiting' -> 'success' | 'missed', then done after RESULT_MS.
 * Wrong inputs never fail the event - they just do not count.
 */
function create(atYen, command, startedAtMs, windowMs) {
  var ev = {
    at: atYen,
    command: command,
    label: LABELS[command],
    startedAtMs: startedAtMs,
    windowMs: windowMs || WINDOW_MS,
    deadlineMs: startedAtMs + (windowMs || WINDOW_MS),
    phase: 'waiting',
    settledAtMs: 0,
    netClicks: 0
  };
  function settle(phase, nowMs) {
    ev.phase = phase;
    ev.settledAtMs = nowMs;
    return phase;
  }
  ev.input = function (action, nowMs) {
    if (ev.phase !== 'waiting') return null;
    if (nowMs > ev.deadlineMs) return settle('missed', nowMs);
    if (command === 'press') {
      if (action && action.press) return settle('success', nowMs);
      return null;
    }
    if (action && action.clicks) {
      ev.netClicks += action.clicks;
      if (command === 'right' && ev.netClicks >= TURN_CLICKS) {
        return settle('success', nowMs);
      }
      if (command === 'left' && ev.netClicks <= -TURN_CLICKS) {
        return settle('success', nowMs);
      }
    }
    return null;
  };
  ev.poll = function (nowMs) {
    if (ev.phase === 'waiting' && nowMs > ev.deadlineMs) {
      return settle('missed', nowMs);
    }
    return null;
  };
  /* 1 at the start, 0 at the deadline (the shrinking gauge). */
  ev.remaining = function (nowMs) {
    if (ev.phase !== 'waiting') return 0;
    var f = (ev.deadlineMs - nowMs) / ev.windowMs;
    return Math.max(0, Math.min(1, f));
  };
  ev.done = function (nowMs) {
    return ev.phase !== 'waiting'
      && nowMs - ev.settledAtMs >= RESULT_MS;
  };
  return ev;
}

/*
 * A whole timing event at one mark: first try, and on a miss the
 * revival banner then a second try with a fresh command. Phases:
 * 'waiting' -> ('success' | 'revival' banner -> 'waiting' again)
 * -> 'success' | 'missed'. input()/poll() return the phase just
 * entered ('success', 'revival', 'missed') or null, so main.js can
 * fire sounds and bank the reward exactly once. `tryIndex` is 0
 * for the first try, 1 for the revival.
 */
function createRun(atYen, random, startedAtMs) {
  var run = {
    at: atYen,
    phase: 'waiting',
    tryIndex: 0,
    current: create(atYen, pickCommand(random), startedAtMs),
    bannerUntilMs: 0,
    settledAtMs: 0
  };
  function settle(phase, nowMs) {
    run.phase = phase;
    run.settledAtMs = nowMs;
    return phase;
  }
  function missed(nowMs) {
    if (run.tryIndex === 0) {
      run.phase = 'revival';
      run.bannerUntilMs = nowMs + REVIVAL_BANNER_MS;
      return 'revival';
    }
    return settle('missed', nowMs);
  }
  run.input = function (action, nowMs) {
    if (run.phase !== 'waiting') return null;
    var r = run.current.input(action, nowMs);
    if (r === 'success') return settle('success', nowMs);
    if (r === 'missed') return missed(nowMs);
    return null;
  };
  run.poll = function (nowMs) {
    if (run.phase === 'waiting') {
      var r = run.current.poll(nowMs);
      if (r === 'missed') return missed(nowMs);
      return null;
    }
    if (run.phase === 'revival' && nowMs >= run.bannerUntilMs) {
      run.tryIndex = 1;
      run.current = create(atYen, pickCommand(random), nowMs,
        REVIVAL_WINDOW_MS);
      run.phase = 'waiting';
      return 'revivalStart';
    }
    return null;
  };
  run.remaining = function (nowMs) {
    return run.phase === 'waiting' ? run.current.remaining(nowMs) : 0;
  };
  run.done = function (nowMs) {
    return (run.phase === 'success' || run.phase === 'missed')
      && nowMs - run.settledAtMs >= RESULT_MS;
  };
  return run;
}

module.exports = {
  COMMANDS: COMMANDS,
  LABELS: LABELS,
  WINDOW_MS: WINDOW_MS,
  RESULT_MS: RESULT_MS,
  REVIVAL_BANNER_MS: REVIVAL_BANNER_MS,
  REVIVAL_WINDOW_MS: REVIVAL_WINDOW_MS,
  TURN_CLICKS: TURN_CLICKS,
  REWARD_YEN: REWARD_YEN,
  pickCommand: pickCommand,
  decode: decode,
  create: create,
  createRun: createRun
};
