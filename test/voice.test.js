'use strict';
var assert = require('assert');
var voice = require('../apps/taxi_meter/voice');
var clips = require('../apps/taxi_meter/voice_clips');

/* Every line has both loudness clips and mix PCM, and the texts
 * carry no names that must stay out of public material. */
['start', 'pay', 'startComm', 'payComm'].forEach(function (kind) {
  assert.ok(voice.LINES[kind].length >= 2, kind + ' lines');
  voice.LINES[kind].forEach(function (line) {
    assert.ok(clips.clips[line.key + '_soft'], line.key + ' soft');
    assert.ok(clips.clips[line.key + '_on'], line.key + ' on');
    assert.ok(clips.pcm[line.key], line.key + ' pcm');
    assert.ok(clips.texts[line.key], line.key + ' text');
    assert.ok(!/masa|梨々花/i.test(clips.texts[line.key]),
      'no forbidden name in ' + line.key);
  });
});

/* Weighted pick with injected random: head, middle, rare tail. */
assert.strictEqual(voice.pick('start', function () { return 0; }),
  'voice_start1');
assert.strictEqual(voice.pick('start', function () { return 0.5; }),
  'voice_start5');
assert.strictEqual(voice.pick('start', function () { return 0.999; }),
  'voice_start10', 'rare line only at the tail');
assert.strictEqual(voice.pick('pay', function () { return 0.99; }),
  'voice_pay4');
assert.strictEqual(voice.pick('bogus', function () { return 0; }), null);

/* The rare line really is rare over many draws. */
var counts = {}, seed = 42;
function lcg() {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
}
for (var i = 0; i < 20000; i++) {
  var k = voice.pick('start', lcg);
  counts[k] = (counts[k] || 0) + 1;
}
assert.ok(counts.voice_start10 < counts.voice_start1 / 3,
  'rare line is rare: ' + JSON.stringify(counts));
assert.strictEqual(Object.keys(counts).length, 10, 'all lines reachable');

/* Settlement jingle: both loudness clips + mix PCM, ~15 s, and
 * original wording (no airline name or slogan). */
assert.ok(clips.clips.voice_jingle_soft, 'jingle soft');
assert.ok(clips.clips.voice_jingle_on, 'jingle on');
assert.ok(clips.pcm.voice_jingle, 'jingle pcm');
assert.ok(clips.clips.voice_jingle_on.ms > 12000 &&
  clips.clips.voice_jingle_on.ms < 15500,
  'jingle about 15 s: ' + clips.clips.voice_jingle_on.ms);
assert.ok(!/low fares|masa|梨々花/i.test(clips.texts.voice_jingle),
  'jingle wording is original');

/* Communist lines pick from their own pool. */
assert.strictEqual(voice.pick('startComm', function () { return 0; }),
  'voice_startcomm1');
assert.strictEqual(voice.pick('payComm', function () { return 0.99; }),
  'voice_paycomm2');

/* Anthem fanfare (L'Internationale refrain closing phrase):
 * both loudness clips + mix PCM, about nine seconds,
 * instrumental (no lyrics in the text entry). */
assert.ok(clips.clips.voice_anthem_soft, 'anthem soft');
assert.ok(clips.clips.voice_anthem_on, 'anthem on');
assert.ok(clips.pcm.voice_anthem, 'anthem pcm');
assert.ok(clips.clips.voice_anthem_on.ms > 8000 &&
  clips.clips.voice_anthem_on.ms < 10500,
  'anthem about nine seconds: ' + clips.clips.voice_anthem_on.ms);
assert.ok(!/masa|梨々花/i.test(clips.texts.voice_anthem),
  'no forbidden name in anthem text');
/* Soviet anthem clip: both loudnesses + mix PCM, about 9.6 s. */
assert.ok(clips.clips.voice_anthem_soviet_soft, 'soviet anthem soft');
assert.ok(clips.clips.voice_anthem_soviet_on, 'soviet anthem on');
assert.ok(clips.pcm.voice_anthem_soviet, 'soviet anthem pcm');
assert.ok(clips.clips.voice_anthem_soviet_on.ms > 8000 &&
  clips.clips.voice_anthem_soviet_on.ms < 10500,
  'soviet anthem about nine seconds: ' +
  clips.clips.voice_anthem_soviet_on.ms);

console.log('all voice tests passed');

/* Style settlement jingles: Commune French announcement clip and
 * Soviet instrumental clip, both loudnesses + mix PCM. */
assert.ok(clips.clips.voice_jingle_commune_soft, 'commune jingle soft');
assert.ok(clips.clips.voice_jingle_commune_on, 'commune jingle on');
assert.ok(clips.pcm.voice_jingle_commune, 'commune jingle pcm');
assert.ok(clips.clips.voice_jingle_commune_on.ms > 9000 &&
  clips.clips.voice_jingle_commune_on.ms < 15000,
  'commune jingle length ' + clips.clips.voice_jingle_commune_on.ms);
assert.ok(/Merci/.test(clips.texts.voice_jingle_commune),
  'commune jingle speaks French');
assert.ok(clips.clips.voice_jingle_soviet_soft, 'soviet jingle soft');
assert.ok(clips.clips.voice_jingle_soviet_on, 'soviet jingle on');
assert.ok(clips.pcm.voice_jingle_soviet, 'soviet jingle pcm');
assert.ok(clips.clips.voice_jingle_soviet_on.ms > 4000 &&
  clips.clips.voice_jingle_soviet_on.ms < 7000,
  'soviet jingle length ' + clips.clips.voice_jingle_soviet_on.ms);
assert.ok(/instrumental/.test(clips.texts.voice_jingle_soviet),
  'soviet jingle has no announcement');
