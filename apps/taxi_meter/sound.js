'use strict';
/*
 * Dopamine-mode sound effects through BMW's own app audio channel.
 *
 * There is no beep / PCM API in the kit and the renderer ops are
 * purely visual. The one path a Store app has to the speakers is
 * the one Active Sound (NamelsMissing/mgu-apps, apps/active_sound/
 * overlay.js) found and verified in a G21:
 *
 *   - OAPGenericOverlay is the audio source for Store apps
 *     (MediaEngine4, CF_TS_MEDIA_OVERLAY - meant to sound on top of
 *     the current media). Its player is the SOME/IP MediaPlayer
 *     instance OapGenericOverlay; the only input is playFile.
 *   - Sequence that plays audibly: playFile first, then connect
 *     OAPGenericOverlay -> MediaSink_Front through the GENIVI
 *     AudioManager (CommandControl). Connecting first makes the
 *     first playFile fail with ITEM_UNPLAYABLE; never connecting
 *     leaves the clip running with no route to a speaker.
 *   - The clip file must be readable by the media engine (another
 *     user): /tmp with 0644 works, the app folder does not. The
 *     MP3s are embedded base64 (sound_clips.js, synthesized by
 *     tools/make_sounds.py) and written out once.
 *   - While CarPlay sends audio the car mutes this channel even
 *     though the connection reports connected (Active Sound 0.5.6
 *     finding) - and the announcement channel OapGenericInterrupt
 *     too. So the default channel is 'auto': while CarPlay music
 *     plays, clips are mixed into the music itself through the
 *     Equalizer DSP service (mix.js, needs that service installed
 *     with its CarPlay switch on); otherwise they play here.
 *     The Sound channel setting can force 'overlay', 'interrupt'
 *     (the announcement path - may duck navigation prompts, so
 *     not the default) or 'carplay' (mix, overlay as fallback).
 *
 * Only the connection AudioManager confirmed for this app is ever
 * disconnected, and only on stop(). If the overlay source is
 * already routed by the media app itself, clips just play; if
 * another app holds it, sounds stay off for a while instead of
 * fighting over it. Node 8 compatible; signals is ctx.signals.
 */
var fs = require('fs');
var path = require('path');

var COMMAND = 'org.genivi.am.commandinterface.CommandControl';
var PLAYER = 'de.bmw.infotainment.entertainment.mediaplayer.MediaPlayer';
var CHANNELS = {
  overlay: { instance: 'OapGenericOverlay', source: 'OAPGenericOverlay' },
  interrupt: { instance: 'OapGenericInterrupt',
    source: 'OAPGenericInterrupt' }
};
var SINK = 'MediaSink_Front';
var CALL_MS = 2200;
var MIN_GAP_MS = 800;      // between coin sounds, however fast fares step
var FAIL_COOLDOWN_MS = 30000;
var MAX_FAILURES = 3;      // then stay silent for the session

var MILESTONE_CLIP = { 1000: 'cutin1', 2500: 'cutin2', 5000: 'cutin3',
  7500: 'cutin4', 10000: 'cutin5' };

function ok(r) { return r && (r.amError === 'E_OK' || r.amError === 0); }
function playerOk(r) {
  return r && (r.EntError === 'OK' || r.EntError === 0 ||
    (r.EntError === undefined && !r.error));
}
function validId(n) {
  return typeof n === 'number' && isFinite(n) && Math.floor(n) === n &&
    n > 0 && n <= 65535;
}
function linkId(c) {
  return c.mainConnectionID === undefined ? c.connectionID : c.mainConnectionID;
}
function live(c) {
  return c.connectionState !== 'CS_DISCONNECTED' && c.connectionState !== 4;
}

/* Which clip a fare step / milestone wants, at a setting level
 * ('soft' | 'on'); null when the setting is off. */
function clipForFareUp(combo, level) {
  if (level !== 'soft' && level !== 'on') return null;
  return (combo > 0 && combo % 5 === 0 ? 'combo' : 'coin') + '_' + level;
}
function clipForMilestone(atYen, level) {
  if (level !== 'soft' && level !== 'on') return null;
  var base = MILESTONE_CLIP[atYen];
  return base ? base + '_' + level : null;
}
/* Slot clips: the spin/reach clip carries the tick loop and the
 * reel-stop thuds in sync with the reels; win/lose land on the
 * reveal. kind: 'spin' | 'reach' | 'win' | 'lose' | 'revival'
 * (the revival-chance riser between a losing 2,500-yen spin and
 * its second spin), 'hyper' (hyper-chance banner + third-reel
 * respin after a 77x miss). */
var SLOT_CLIP = { spin: 'slotspin', reach: 'slotreach',
  win: 'slotwin', lose: 'slotlose', revival: 'revival',
  hyper: 'hyper' };
function clipForSlot(kind, level) {
  if (level !== 'soft' && level !== 'on') return null;
  var base = SLOT_CLIP[kind];
  return base ? base + '_' + level : null;
}
/* Timing-event clips: the alert when the command appears, then
 * win / lose on the settle. kind: 'alert' | 'win' | 'lose'. */
var TIMING_CLIP = { alert: 'timingalert', win: 'timingwin',
  lose: 'timinglose' };
function clipForTiming(kind, level) {
  if (level !== 'soft' && level !== 'on') return null;
  var base = TIMING_CLIP[kind];
  return base ? base + '_' + level : null;
}
/* Settlement fanfare when the pay button is pressed. */
function clipForPay(level) {
  if (level !== 'soft' && level !== 'on') return null;
  return 'payfare_' + level;
}
/* Settlement arrival-announcement jingle, per meter style:
 * dopamine gets the original synthesized fanfare + English TTS
 * announcement + closing chime (voice_jingle); the Commune face
 * gets the French announcement version (voice_jingle_commune);
 * the Soviet face gets no announcement at all, just the closing
 * phrase of its anthem on sampled orchestra
 * (voice_jingle_soviet). Shipped as voice clips so the CarPlay
 * mix path works. */
function clipForJingle(level, style) {
  if (level !== 'soft' && level !== 'on') return null;
  if (style === 'commune') return 'voice_jingle_commune_' + level;
  if (style === 'soviet' || style === 'communist') {
    return 'voice_jingle_soviet_' + level;
  }
  return 'voice_jingle_' + level;
}
/* Soviet / Commune hired fanfare: the Soviet anthem opening
 * phrase for the Soviet face, the closing phrase of
 * L'Internationale's refrain for the Commune face (voice_anthem
 * clips, rendered in tools/make_voices.py). */
function clipForAnthem(level, style) {
  if (level !== 'soft' && level !== 'on') return null;
  return (style === 'soviet' || style === 'communist'
    ? 'voice_anthem_soviet_' : 'voice_anthem_') + level;
}
/* Random voice line for hired/pay (voice.js owns the weights). */
var voiceMod = require('./voice');
function clipForVoice(kind, level, random) {
  if (level !== 'soft' && level !== 'on') return null;
  var base = voiceMod.pick(kind, random);
  return base ? base + '_' + level : null;
}
function allClips() {
  var merged = {};
  var fx = require('./sound_clips');
  var voice = require('./voice_clips').clips;
  Object.keys(fx).forEach(function (k) { merged[k] = fx[k]; });
  Object.keys(voice).forEach(function (k) { merged[k] = voice[k]; });
  return merged;
}

function createSound(signals, log, opts) {
  opts = opts || {};
  var clips = opts.clips || allClips();
  var tmpDir = opts.tmpDir || '/tmp';
  var mix = opts.mix || null;
  /* Channel setting, read per clip so a settings change applies
   * to the next fare step: 'auto' | 'overlay' | 'interrupt' |
   * 'carplay'. Auto/carplay use the CarPlay mix while it is
   * actually mixing, else the overlay channel. */
  var channelOf = typeof opts.channel === 'function'
    ? opts.channel : function () { return opts.channel || 'auto'; };
  var activeChannel = 'overlay';  // channel ids/player belong to
  var am = null, player = null, ids = null;
  var owner = null;        // connection id AudioManager gave us
  var foreign = false;     // media app routed the source itself
  var busyUntil = 0, lastStartAt = -Infinity;
  var pending = null;      // queued cut-in clip key
  var timer = null;
  var failures = 0, cooldownUntil = 0, disabled = false;
  var written = {};        // clip key -> file path
  var dir = null;
  var playing = false;     // a play sequence is in flight

  function warn(msg) { if (log) log.warn('sound: ' + msg); }
  function info(msg) { if (log) log.info('sound: ' + msg); }

  function call(p, method, args) {
    return signals.call(p, method, args || {}, CALL_MS);
  }
  function list(method, key) {
    return call(am, method).then(function (r) {
      var keys = [key, 'listConnections', 'listMainConnections'];
      for (var i = 0; i < keys.length; i++) {
        if (ok(r) && Array.isArray(r[keys[i]])) return r[keys[i]];
      }
      throw new Error('AudioManager: ' + method + ' unavailable');
    });
  }
  function proxies() {
    var jobs = [];
    if (!am) jobs.push(Promise.resolve(signals.proxy(COMMAND, '1'))
      .then(function (p) { am = p; }));
    if (!player) jobs.push(Promise.resolve(signals.proxy(PLAYER,
      CHANNELS[activeChannel].instance)).then(function (p) { player = p; }));
    return Promise.all(jobs);
  }
  function clipFile(key) {
    if (written[key]) return written[key];
    if (!dir) {
      dir = fs.mkdtempSync(path.join(tmpDir, 'taxi-meter-sound-'));
      fs.chmodSync(dir, 0o755);
    }
    var file = path.join(dir, key + '.mp3');
    fs.writeFileSync(file, Buffer.from(clips[key].mp3, 'base64'));
    fs.chmodSync(file, 0o644);
    written[key] = file;
    return file;
  }

  /* Resolve source/sink ids and who currently routes the source.
   * Sets foreign when the media app already connected it to the
   * front speakers; throws when another app holds it. */
  function route() {
    var want = channelOf() === 'interrupt' ? 'interrupt' : 'overlay';
    if (want !== activeChannel) {
      // Channel switched in settings: remove only the connection
      // we made on the old channel, then re-route from scratch.
      var oldOwner = owner;
      activeChannel = want;
      ids = null; player = null; foreign = false; owner = null;
      if (oldOwner && am) {
        return call(am, 'disconnect', { mainConnectionID: oldOwner })
          .catch(function () {})
          .then(function () { return route(); });
      }
    }
    if (ids && (owner || foreign)) return Promise.resolve();
    return proxies().then(function () {
      return Promise.all([
        list('getListMainSources', 'listMainSources'),
        list('getListMainSinks', 'listMainSinks'),
        list('getListMainConnections', 'listMainConnections')
      ]);
    }).then(function (res) {
      var src = res[0].filter(function (x) { return x.name === CHANNELS[activeChannel].source; });
      var snk = res[1].filter(function (x) { return x.name === SINK; });
      if (src.length !== 1 || !validId(src[0].sourceID)) {
        throw new Error(CHANNELS[activeChannel].source + ' not found');
      }
      if (snk.length !== 1 || !validId(snk[0].sinkID)) {
        throw new Error(SINK + ' not found');
      }
      ids = { source: src[0].sourceID, sink: snk[0].sinkID };
      var mine = res[2].filter(function (c) {
        return c.sourceID === ids.source && live(c);
      });
      foreign = mine.some(function (c) { return c.sinkID === ids.sink; });
      if (mine.length && !foreign) {
        throw new Error(CHANNELS[activeChannel].source +
          ' is used by another app');
      }
    });
  }

  function connect() {
    return list('getListMainConnections', 'listMainConnections')
      .then(function (before) {
        var existing = before.filter(function (c) {
          return c.sourceID === ids.source && c.sinkID === ids.sink && live(c);
        });
        if (existing.length) { foreign = true; return; }
        return call(am, 'connect', { sourceID: ids.source, sinkID: ids.sink })
          .then(function (reply) {
            if (!ok(reply) || !validId(reply.mainConnectionID) ||
                before.some(function (c) {
                  return linkId(c) === reply.mainConnectionID;
                })) {
              throw new Error('AudioManager refused the ' + activeChannel +
                ' connection' +
                (reply && reply.amError ? ' (' + reply.amError + ')' : ''));
            }
            owner = reply.mainConnectionID;
          }, function (e) {
            // Unconfirmed connect: never touch audio again this
            // session rather than guess at the car's routing.
            disabled = true;
            throw new Error(activeChannel + ' connect unconfirmed: ' +
              (e && e.message || e));
          });
      });
  }

  function playOnce(key) {
    var ch = channelOf();
    if (mix && (ch === 'auto' || ch === 'carplay') && mix.ready()) {
      return mix.play(key).then(function () {
        info('played ' + key + ' via CarPlay mix');
      }, function (e) {
        warn('CarPlay mix failed (' + (e && e.message || e) +
          '); falling back to overlay');
        return playViaPlayer(key);
      });
    }
    return playViaPlayer(key);
  }

  function playViaPlayer(key) {
    return route().then(function () {
      var file = clipFile(key);
      return call(player, 'playFile', { path: file, languageCode: 0 })
        .then(function (played) {
          if (!playerOk(played)) {
            throw new Error('playFile refused' +
              (played && played.EntError ? ' (' + played.EntError + ')' : ''));
          }
          // First clip: connect only after playFile (see header).
          if (!owner && !foreign) return connect();
        });
    });
  }

  function schedule() {
    if (timer || !pending) return;
    var wait = Math.max(0, busyUntil - Date.now());
    timer = setTimeout(function () {
      timer = null;
      var key = pending;
      pending = null;
      if (key) start(key.key, true, key.tight);
    }, wait);
    if (timer.unref) timer.unref();
  }

  function start(key, isCutin, tight) {
    if (disabled || !signals || !clips[key]) return;
    var now = Date.now();
    if (now < cooldownUntil) return;
    if (playing || now < busyUntil) {
      // A cut-in waits its turn; a coin that would overlap is
      // dropped, so fast fare steps never pile up.
      if (isCutin) { pending = { key: key, tight: tight }; schedule(); }
      return;
    }
    if (!isCutin && now - lastStartAt < MIN_GAP_MS) return;
    playing = true;
    lastStartAt = now;
    busyUntil = now + clips[key].ms + (tight ? 0 : 250);
    playOnce(key).then(function () {
      failures = 0;
      info('played ' + key);
    }, function (e) {
      failures += 1;
      cooldownUntil = Date.now() + FAIL_COOLDOWN_MS;
      warn(key + ' failed (' + (e && e.message || e) + '); quiet for ' +
        (FAIL_COOLDOWN_MS / 1000) + ' s');
      if (failures >= MAX_FAILURES) {
        disabled = true;
        warn('giving up for this session');
      }
      // A failed sequence may have left the route half-set; the
      // next attempt re-reads it. Our own connection is left in
      // place - disconnecting it is stop()'s job.
      ids = null; foreign = false;
    }).then(function () {
      playing = false;
      schedule();
    });
  }

  return {
    fareUp: function (combo, level) {
      var key = clipForFareUp(combo, level);
      if (key) start(key, false);
    },
    cutin: function (atYen, level) {
      var key = clipForMilestone(atYen, level);
      if (key) start(key, true);
    },
    /* Slot sequence clips queue like cut-ins (never dropped, the
     * 800 ms coin gap does not apply) and run tight back to back:
     * spin/reach first, win/lose queued onto the reveal. Fare-up
     * coins during the spin fall in the busy window and drop. */
    slot: function (kind, level) {
      var key = clipForSlot(kind, level);
      if (key) start(key, true, true);
    },
    /* Timing event: queued like a cut-in, never dropped, so the
     * alert lands as the command shows and win/lose on the settle. */
    timing: function (kind, level) {
      var key = clipForTiming(kind, level);
      if (key) start(key, true, true);
    },
    /* Settlement fanfare: queued like a cut-in, never dropped. */
    pay: function (level) {
      var key = clipForPay(level);
      if (key) start(key, true, true);
    },
    /* Settlement jingle: queued like a cut-in, never dropped. */
    jingle: function (level, style) {
      var key = clipForJingle(level, style);
      if (key) start(key, true, true);
    },
    /* Anthem fanfare: queued like a cut-in, never dropped; the
     * hired voice line queues behind it. */
    anthem: function (level, style) {
      var key = clipForAnthem(level, style);
      if (key) start(key, true, true);
    },
    /* Voice line: queued like a cut-in so it lands after the
     * settlement fanfare instead of stacking on it. */
    voice: function (kind, level, random) {
      var key = clipForVoice(kind, level, random);
      if (key) start(key, true, true);
    },
    /* Mode or setting switched off: stop the player and remove
     * only the connection this app made. */
    stop: function () {
      pending = null;
      if (timer) { clearTimeout(timer); timer = null; }
      if (!player && !owner) return Promise.resolve();
      var jobs = [];
      if (player) {
        jobs.push(call(player, 'sendButtonEvent',
          { button: 'STOP', action: 'PRESS' }).catch(function () {}));
        jobs.push(call(player, 'sendButtonEvent',
          { button: 'STOP', action: 'RELEASE' }).catch(function () {}));
      }
      return Promise.all(jobs).then(function () {
        if (!owner || !am) return;
        var id = owner;
        owner = null; ids = null; foreign = false;
        return call(am, 'disconnect', { mainConnectionID: id })
          .catch(function (e) {
            warn('disconnect refused: ' + (e && e.message || e));
          });
      });
    },
    state: function () {
      return { owner: owner, foreign: foreign, disabled: disabled,
        failures: failures, pending: pending ? pending.key : null,
        channel: activeChannel };
    }
  };
}

module.exports = {
  createSound: createSound,
  CHANNELS: CHANNELS,
  clipForFareUp: clipForFareUp,
  clipForMilestone: clipForMilestone,
  clipForSlot: clipForSlot,
  clipForTiming: clipForTiming,
  clipForPay: clipForPay,
  clipForJingle: clipForJingle,
  clipForAnthem: clipForAnthem,
  clipForVoice: clipForVoice
};
