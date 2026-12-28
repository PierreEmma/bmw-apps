'use strict';
/**
 * Screen-flash timing for dopamine mode: pure functions of the age
 * of a fare-up / cut-in, returning { color, alpha } for a full-face
 * rectangle overlay, or null when no flash is showing. Kept apart
 * from main.js so the timing can be unit-tested offline.
 *
 * The render loop runs at display rate on the GPU renderer and at
 * 8 fps on the software path, so pulses are ~300 ms: long enough to
 * land on at least two software frames, short enough to read as a
 * flash. Cut-ins pulse across the band (1.6 s plain, ~4 s with
 * the slot spin), never a sustained strobe.
 */

var PULSE_MS = 300;        // one fare-up pulse
var DOUBLE_GAP_MS = 350;   // start of the second pulse (5-combo)
var CUTIN_PULSES = [0, 400, 800, 1200, 2000, 2800, 3600];
var CUTIN_PULSE_MS = 260;

function peak(strength, base) {
  return strength === 'strong' ? Math.min(0.9, base + 0.25) : base;
}

/* Decaying pulse: full alpha at age 0, gone at dur. Squared so the
 * bright part is brief and the tail is gentle. */
function pulse(ageMs, durMs, peakAlpha) {
  if (ageMs < 0 || ageMs >= durMs) return 0;
  var t = 1 - ageMs / durMs;
  return peakAlpha * t * t;
}

/**
 * Flash for a fare step. Every fifth combo step is a double gold
 * pulse; other steps alternate white / yellow.
 */
function fareFlash(combo, ageMs, strength) {
  if (strength === 'off' || ageMs < 0) return null;
  if (combo > 0 && combo % 5 === 0) {
    var a = Math.max(pulse(ageMs, PULSE_MS, peak(strength, 0.65)),
      pulse(ageMs - DOUBLE_GAP_MS, PULSE_MS, peak(strength, 0.65)));
    return a > 0.01 ? { color: '#ffd700', alpha: a } : null;
  }
  var alpha = pulse(ageMs, PULSE_MS, peak(strength, 0.5));
  if (alpha <= 0.01) return null;
  return { color: combo % 2 ? '#ffffff' : '#ffee00', alpha: alpha };
}

/**
 * Flash during a milestone cut-in: pulses in the milestone
 * colour across the band, thinning out as the slot spin runs.
 */
function cutinFlash(ageMs, strength, color) {
  if (strength === 'off' || ageMs < 0) return null;
  var alpha = 0;
  for (var i = 0; i < CUTIN_PULSES.length; i++) {
    alpha = Math.max(alpha,
      pulse(ageMs - CUTIN_PULSES[i], CUTIN_PULSE_MS, peak(strength, 0.6)));
  }
  return alpha > 0.01 ? { color: color || '#ffffff', alpha: alpha } : null;
}

module.exports = {
  fareFlash: fareFlash,
  cutinFlash: cutinFlash,
  PULSE_MS: PULSE_MS,
  DOUBLE_GAP_MS: DOUBLE_GAP_MS,
  CUTIN_PULSES: CUTIN_PULSES
};
