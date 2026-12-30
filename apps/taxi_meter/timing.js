'use strict';
/*
 * Timing event at every 2,500 yen mark (dopamine mode), taking
 * the slot spin's place there: the screen shouts a short chain
 * of controller commands - press the knob, turn it right or
 * left, tilt it up, down or right - one after another, and
 * clearing the whole chain inside each command's window banks
 * a small discount (logic.js owns the money). A miss earns one
 * revival try with a fresh, slightly easier chain - the revival
 * chance, moved over from the slot. Pure and random-injected so
 * tests are deterministic. Node 8 compatible.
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

/* No tilt-left command: the kit treats a west tilt with nothing
 * to its left as BACK and closes the screen (display.js _ccu /
 * _back), and the HMI takes west as BACK itself when there is no
 * controller gate, so asking for it could leave the app. Up,
 * down and right tilts only move the kit's focus, which the
 * event absorbs. */
var COMMANDS = ['press', 'right', 'left',
  'tiltUp', 'tiltDown', 'tiltRight'];
var LABELS = {
  press: '押せ!!',
  right: '右に回せ!!',
  left: '左に回せ!!',
  tiltUp: '上に倒せ!!',
  tiltDown: '下に倒せ!!',
  tiltRight: '右に倒せ!!'
};
/* Tilt commands by the decode() direction they want. */
var TILT_COMMAND = { tiltUp: 'N', tiltDown: 'S', tiltRight: 'E' };
/* Per-command window: one action was too easy at 4 s, so the
 * chain runs at 1.3 s a command (the 200 ms grace below is
 * inside that). Missing it costs nothing but the discount. */
var WINDOW_MS = 1300;
/* Result banner hold after success / final timeout. */
var RESULT_MS = 1200;
/* Revival: banner between a miss and the second try (the slot's
 * revival banner length). The revival chain is one command
 * shorter (never under two) and a touch slower per command, so
 * it reads as a second chance rather than a repeat. */
var REVIVAL_BANNER_MS = 900;
var REVIVAL_WINDOW_MS = 1500;
/* Knob clicks needed for a turn command, all in the commanded
 * direction: one click the wrong way fails the try at once, as
 * does any other wrong input (a press during a turn or tilt
 * command, a turn or tilt during a press command, a tilt the
 * wrong way). Two clicks keeps one stray detent from navigation
 * momentum from counting as a success. */
var TURN_CLICKS = 2;
/* Inputs in the first moments after the command appears are
 * ignored: residual knob momentum or a press already on its way
 * when the command showed must not fail (or pass) the try. The
 * knob counter baseline is the state decode() last saw, which
 * main.js keeps updating even between events, so movement from
 * before the command never counts either. */
var GRACE_MS = 200;
/* Chain length: two commands usually, three as the rarer,
 * better-paying draw. The reward follows the chain cleared. */
var THREE_CHANCE = 0.3;
var REWARD_YEN = 100;        // two-command chain
var REWARD_THREE_YEN = 200;  // three-command chain

function pickCommand(random) {
  var i = Math.floor(random() * COMMANDS.length) % COMMANDS.length;
  return COMMANDS[i];
}

function pickCount(random) {
  return random() < THREE_CHANCE ? 3 : 2;
}

function rewardFor(count) {
  return count >= 3 ? REWARD_THREE_YEN : REWARD_YEN;
}

/* A chain of `count` commands, never the same one twice in a
 * row (a repeated command would read as one longer action).
 * One random draw per command: each pick is taken from the
 * commands other than the previous one. */
function pickSequence(random, count) {
  var seq = [];
  while (seq.length < count) {
    var prev = seq.length ? seq[seq.length - 1] : null;
    var pool = COMMANDS.filter(function (c) { return c !== prev; });
    var i = Math.floor(random() * pool.length) % pool.length;
    seq.push(pool[i]);
  }
  return seq;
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
 * { press, clicks, tilt }; poll(nowMs) settles a timeout. phase:
 * 'waiting' -> 'success' | 'missed', then done after RESULT_MS.
 * Any input other than the commanded one fails the try at once
 * (the run then offers the revival try); only the grace window
 * at the start is ignored.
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
    if (nowMs < startedAtMs + GRACE_MS) return null;
    if (!action) return null;
    var clicks = action.clicks || 0;
    if (command === 'press') {
      if (clicks || action.tilt) return settle('missed', nowMs);
      if (action.press) return settle('success', nowMs);
      return null;
    }
    if (TILT_COMMAND[command]) {
      if (action.press || clicks) return settle('missed', nowMs);
      if (action.tilt) {
        return settle(action.tilt === TILT_COMMAND[command]
          ? 'success' : 'missed', nowMs);
      }
      return null;
    }
    /* Turn commands: a press, a tilt, or one click the wrong
     * way fails; clicks the commanded way add up to TURN_CLICKS. */
    if (action.press || action.tilt) return settle('missed', nowMs);
    if (clicks) {
      if ((command === 'right' && clicks < 0)
          || (command === 'left' && clicks > 0)) {
        return settle('missed', nowMs);
      }
      ev.netClicks += clicks;
      if (Math.abs(ev.netClicks) >= TURN_CLICKS) {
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
 * A whole timing event at one mark: a chain of two or three
 * commands back to back, each with its own WINDOW_MS clock
 * starting when it appears (grace included, so the tail of the
 * previous action cannot fail the next command). Clearing a
 * command short of the last returns 'step'; clearing the chain
 * returns 'success'. A miss - wrong input or a command timing
 * out - offers the revival: banner, then a fresh chain one
 * command shorter (minimum two) at REVIVAL_WINDOW_MS a command.
 * Phases: 'waiting' -> ('success' | 'revival' banner -> 'waiting'
 * again) -> 'success' | 'missed'. input()/poll() return the
 * phase just entered ('step', 'success', 'revival',
 * 'revivalStart', 'missed') or null, so main.js can fire sounds
 * and bank the reward exactly once. `tryIndex` is 0 for the
 * first try, 1 for the revival; `commands` / `stepIndex` /
 * `rewardYen` describe the chain currently on screen.
 */
function createRun(atYen, random, startedAtMs) {
  var firstCount = pickCount(random);
  var run = {
    at: atYen,
    phase: 'waiting',
    tryIndex: 0,
    commands: [],
    stepIndex: 0,
    rewardYen: REWARD_YEN,
    current: null,
    bannerUntilMs: 0,
    settledAtMs: 0
  };
  function startChain(count, nowMs, windowMs) {
    run.commands = pickSequence(random, count);
    run.stepIndex = 0;
    run.rewardYen = rewardFor(count);
    run.current = create(atYen, run.commands[0], nowMs, windowMs);
    run.windowMs = windowMs;
  }
  startChain(firstCount, startedAtMs, WINDOW_MS);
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
    if (r === 'success') {
      if (run.stepIndex < run.commands.length - 1) {
        run.stepIndex += 1;
        run.current = create(atYen, run.commands[run.stepIndex],
          nowMs, run.windowMs);
        return 'step';
      }
      return settle('success', nowMs);
    }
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
      startChain(Math.max(2, firstCount - 1), nowMs,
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
  GRACE_MS: GRACE_MS,
  TILT_COMMAND: TILT_COMMAND,
  REWARD_YEN: REWARD_YEN,
  REWARD_THREE_YEN: REWARD_THREE_YEN,
  THREE_CHANCE: THREE_CHANCE,
  pickCommand: pickCommand,
  pickCount: pickCount,
  pickSequence: pickSequence,
  rewardFor: rewardFor,
  decode: decode,
  create: create,
  createRun: createRun
};
