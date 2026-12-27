'use strict';
/*
 * Offline preview harness: runs the real main.js against stub kit
 * modules, drives a demo trip, and records the draw operations of
 * one frame per city as JSON. tools/preview.py rasterises them.
 *
 *   node tools/preview.js > /tmp/taxi-ops.json
 *   python3 tools/preview.py /tmp/taxi-ops.json preview/
 */
var Module = require('module');
var path = require('path');

var fakeNow = new Date(2026, 11, 28, 12, 0, 0).getTime(); // Monday noon local
Date.now = function () { return fakeNow; };

var images = {};
var ops = [];
var clickHandlers = {};
var intervalCb = null;
var loopFn = null;

function makeCanvas(w, h) {
  var cv = { w: w, h: h, own: true };
  cv.clear = function (c) { ops.push(['clear', c]); return cv; };
  cv.roundRect = function (x, y, rw, rh, r, c) { ops.push(['roundRect', x, y, rw, rh, r, c]); return cv; };
  cv.strokeRoundRect = function (x, y, rw, rh, r, lw, c) { ops.push(['strokeRoundRect', x, y, rw, rh, r, lw, c]); return cv; };
  cv.card = function (x, y, rw, rh, r, stops) { ops.push(['card', x, y, rw, rh, r, stops]); return cv; };
  cv.text = function (str, x, y, size, c, opts) {
    ops.push(['text', String(str), x, y, size, c, opts || {}]);
    return String(str).length * size * 0.55;
  };
  cv.textWidth = function (str, size) { return String(str).length * size * 0.55; };
  cv.image = function (id, x, y, iw, ih) { ops.push(['image', id, x, y, iw, ih]); return cv; };
  cv.drawImage = function (data, sw, sh, x, y, iw, ih) {
    ops.push(['rawImage', sw, sh, x, y, iw, ih, Buffer.from(data).toString('base64')]);
    return cv;
  };
  cv.target = function () { return cv; };
  return cv;
}

var settingsValues = {
  city: 'tokyo', fxEur: 173.7, fxUsd: 161.9, pickupYen: 500,
  demoProfile: true, theme: 'm_tricolour', layout: 'full',
  renderer: 'auto', demo: 'on'
};
var ctx = {
  ui: {
    onClick: function (id, fn) { clickHandlers[id] = fn; },
    image: function () { return Promise.resolve(); }
  },
  settings: {
    get: function (k) { return settingsValues[k]; },
    set: function (k, v) { settingsValues[k] = v; }
  },
  log: { info: function () {}, warn: function (m) { console.error('warn: ' + m); } },
  canvas: makeCanvas,
  loop: function (name, fps, fn) { loopFn = fn; },
  hideButton: function () {},
  theme: function () { return {}; }
};

var stubs = {
  './kit/mgu': { run: function (spec) { spec.start(ctx); } },
  './kit/car': function Car() {
    this.onSample = function () {};
    this.data = function () { return { speed: 38, demo: true }; };
  },
  './kit/record': {
    setImage: function (id, w, h, data) {
      images[id] = { w: w, h: h, data: Buffer.from(data).toString('base64') };
    }
  }
};
var origLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (Object.prototype.hasOwnProperty.call(stubs, request)) return stubs[request];
  return origLoad.apply(this, arguments);
};
var origSetInterval = global.setInterval;
global.setInterval = function (cb) { intervalCb = cb; return { unref: function () {} }; };

require(path.join(__dirname, '..', 'apps', 'masa_taxi_meter', 'main.js'));
global.setInterval = origSetInterval;

/* Hire the cab, then drive the demo profile for 19.5 minutes. */
clickHandlers.BTN_ACTION();
for (var s = 0; s < 1170; s++) {
  fakeNow += 1000;
  if (intervalCb) { intervalCb(); intervalCb(); }
}

var frames = {};
['tokyo', 'paris', 'nyc'].forEach(function (city, i) {
  ops = [];
  if (i > 0) clickHandlers.BTN_PAGE();
  ops = [];
  loopFn();
  frames[city] = ops.slice();
});

process.stdout.write(JSON.stringify({ images: images, frames: frames }));
