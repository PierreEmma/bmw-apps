'use strict';
/*
 * Cabin ambient-light colour, through the same SOME/IP fields the
 * car's own menu uses - no diagnostic (UDS) writes, nothing coded:
 *
 *   de.bmw.body.interiorillumination.AmbientLight
 *     currentInteriorLightProfile (rsw): set { currentLightProfileId:
 *     'COLOURn' }, read back the same field. Preferred when the car
 *     reports it (and ambientLightActive is not off).
 *   de.bmw.infotainment.misc.ComfortFunctionIuK
 *     ambientLightInteriorColour (w): set the FARBAUSWAHL_n slot
 *     struct, every other field "not filled" so brightness and the
 *     other modes stay as they are; statusAmbientLightInteriorColour
 *     (rs) reports the slot on.
 *
 * This is the path upstream's Ambient config app
 * (cauliflowermossgrape/idrive7-apps, apps/ambient_config/ambient.js)
 * uses for its by-driving-mode colours, including its 1.5 s minimum
 * gap between writes; the struct below follows that app. Which
 * colour a slot number is depends on the car, so cycling the slots
 * cycles whatever palette the car has - that is all the dopamine
 * mode needs. The driver's own colour (the last one not set here)
 * is remembered and put back on stop().
 *
 * Node 8 compatible; signals is kit/runtime/signals.js (ctx.signals).
 */

var NATIVE = 'de.bmw.body.interiorillumination.AmbientLight';
var PROFILE = 'currentInteriorLightProfile';
var LIGHT = 'de.bmw.infotainment.misc.ComfortFunctionIuK';
var SLOTS = 12;
var MIN_GAP_MS = 1500;
var UNFILLED = 'SIGNAL_UNBEFUELLT';

function slotOf(raw) {
  var m = /^FARBAUSWAHL_(\d+)$/.exec(String(raw));
  var n = m ? Number(m[1]) : Number(raw);
  return isFinite(n) && Math.floor(n) === n && n >= 1 && n <= SLOTS ? n : null;
}

function profileOf(v) {
  var raw = v && v.currentLightProfileId;
  var m = /^(?:COLOUR)?([1-9]\d?)$/.exec(String(raw));
  return m && Number(m[1]) <= 50 ? Number(m[1]) : null;
}

/* The ambientLightInteriorColour struct that sets slot n and nothing else. */
function request(n) {
  return {
    controlMenuAmbientePanoramicRoofInteriorLighting: 'FARBAUSWAHL_' + n,
    controlModeAmbientePanoramicRoofInteriorLighting: UNFILLED,
    controlDynamicInteriorLighting: UNFILLED,
    controlDynamicAmbienteInteriorLighting: UNFILLED,
    controlHueInteriorLighting: 4095,
    controlHueValueLayer1IndividualGroup: 255,
    controlHueValueLayer2IndividualGroup: 255,
    controlHueValueLayer3IndividualGroup: 255,
    controlBrightnessValueBrightnessOffsetAmbientePanoramicRoofInteriorLighting: 255
  };
}

function createAmbient(signals, log) {
  var native = false;       // the car reports AmbientLight profiles
  var active = null;        // ambientLightActive, when reported
  var slot = null;          // colour the car shows now
  var own = null;           // the driver's own colour (restore target)
  var ours = null;          // last slot we set, until the car shows another
  var proxyNative = null, proxyLegacy = null;
  var busy = false, want = null, lastWriteAt = -Infinity, timer = null;
  var cycling = false, cycleTimer = null, cycleSlot = 1;
  var palette = null; // optional slot subset to cycle (communist red/gold)
  var started = false;

  function available() {
    if (native) return active === true && slot !== null && !!proxyNative;
    return !!proxyLegacy && slot !== null;
  }

  function onColour(n) {
    if (n === null || n === slot) return;
    slot = n;
    if (n !== ours) {
      // Not one of ours: the driver (or BMW's menu) chose it.
      own = n;
      ours = null;
    }
  }

  function write(n, why) {
    if (!available()) return;
    want = { n: n, why: why };
    next();
  }

  function next() {
    if (busy || !want) return;
    var wait = lastWriteAt + MIN_GAP_MS - Date.now();
    if (wait > 0) {
      if (!timer) timer = setTimeout(function () { timer = null; next(); }, wait);
      return;
    }
    var w = want;
    want = null;
    if (w.n === slot) return;
    if (!available()) {
      if (log) log.warn('ambient: colour ' + w.n + ' not set: no answer from the car');
      return;
    }
    busy = true;
    lastWriteAt = Date.now();
    ours = w.why === 'restore' ? null : w.n;
    if (log) log.info('ambient: setting colour ' + w.n + ' (' + w.why + ')');
    var p = native
      ? signals.set(proxyNative, PROFILE, { currentLightProfileId: 'COLOUR' + w.n })
      : signals.set(proxyLegacy, 'ambientLightInteriorColour', request(w.n));
    Promise.resolve(p).then(function () {}, function (e) {
      if (log) log.warn('ambient: setting colour ' + w.n + ': ' + (e && e.message || e));
    }).then(function () { busy = false; next(); });
  }

  function start() {
    if (started || !signals) return Promise.resolve();
    started = true;
    var jobs = [];
    jobs.push(Promise.resolve(signals.proxy(NATIVE, '1')).then(function (p) {
      proxyNative = p;
      return signals.onAvailable(p, function (up) {
        if (!up) { active = null; return; }
        ['ambientLightActive', PROFILE].forEach(function (name) {
          if (p.getValue) p.getValue(name, 3000).then(function (v) {
            onNativeField(name, v);
          }).catch(function () {});
        });
      }).then(function () {
        return Promise.all(['ambientLightActive', PROFILE].map(function (name) {
          return signals.on(p, name, function (v) { onNativeField(name, v); }, log)
            .catch(function () {});
        }));
      });
    }).catch(function (e) {
      if (log) log.info('ambient: native profiles unavailable: ' + e);
    }));
    jobs.push(Promise.resolve(signals.watch(LIGHT, '1', {
      statusAmbientLightInteriorColour: function (v) {
        if (!native) onColour(slotOf(v && v.statusMenuAmbientePanoramicRoofInteriorLighting));
      }
    }, log)).then(function (res) {
      proxyLegacy = res && res.proxy;
      if (res && res.error && log) log.info('ambient: legacy colour unavailable: ' + res.error);
    }).catch(function (e) {
      if (log) log.info('ambient: legacy colour unavailable: ' + e);
    }));
    return Promise.all(jobs);
  }

  function onNativeField(name, v) {
    if (name === 'ambientLightActive') {
      if (typeof v === 'boolean') { native = true; active = v; }
    } else if (name === PROFILE) {
      var n = profileOf(v);
      if (n !== null) { native = true; onColour(n); }
    }
  }

  /* Cycle the colour slots while on; stop() puts the driver's own
   * back. `slots` optionally restricts the cycle to a palette
   * subset (communist mode alternates two slots instead of
   * running the whole rainbow); changing the palette mid-cycle
   * restarts the cycle on the new subset. */
  function setCycling(on, slots) {
    var nextPalette = on && slots && slots.length ? slots.slice() : null;
    var samePalette = JSON.stringify(nextPalette) === JSON.stringify(palette);
    if (on === cycling && samePalette) return;
    if (cycleTimer) clearInterval(cycleTimer);
    cycleTimer = null;
    palette = nextPalette;
    cycling = on;
    if (on) {
      cycleSlot = palette ? palette[0] : (slot || 1);
      var step = function () {
        if (palette) {
          var i = palette.indexOf(cycleSlot);
          cycleSlot = palette[(i + 1) % palette.length];
        } else {
          cycleSlot = cycleSlot % SLOTS + 1;
        }
        write(cycleSlot, palette ? 'palette cycle' : 'dopamine cycle');
      };
      step();
      cycleTimer = setInterval(step, 2000);
      if (cycleTimer.unref) cycleTimer.unref();
    } else {
      restore();
    }
  }

  /* Flash one slot (a cut-in), then the cycle carries on. */
  function flash(n) {
    if (!cycling) return;
    cycleSlot = n;
    write(n, 'cut-in flash');
  }

  function restore() {
    if (own !== null && own !== slot) write(own, 'restore');
    ours = null;
  }

  return {
    start: start,
    setCycling: setCycling,
    flash: flash,
    restore: restore,
    available: available,
    state: function () {
      return { native: native, active: active, slot: slot, own: own, cycling: cycling, palette: palette };
    }
  };
}

module.exports = {
  createAmbient: createAmbient,
  slotOf: slotOf,
  profileOf: profileOf,
  request: request,
  SLOTS: SLOTS
};
