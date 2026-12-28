'use strict';
/*
 * Offline preview: runs the real main.js against stub mgu/car modules
 * but the real kit Recorder, drives a demo trip, and rasterises one
 * frame per city through the kit's own software playback
 * (record.play into canvas.js), so glyph-atlas text - including the
 * Japanese labels - is drawn exactly as the software path draws it.
 *
 *   node tools/preview.js        (writes preview/taxi-*.png)
 */
var Module=require('module'), path=require('path'), fs=require('fs');
var ROOT=path.join(__dirname,'..');
var rec=require(path.join(ROOT,'kit/runtime/record'));
var Canvas=require(path.join(ROOT,'kit/runtime/canvas')).Canvas;
var fakeNow=new Date(2026,11,28,12,0,0).getTime(); Date.now=function(){return fakeNow;};
var clicks={}, intervalCb=null, loopFn=null, lastRec=null;
var settings={city:'tokyo',fxEur:173.7,fxUsd:161.9,pickupYen:500,demoProfile:true,theme:'m_tricolour',layout:'full',renderer:'auto',demo:'on'};
var ctx={ui:{onClick:function(id,fn){clicks[id]=fn;},image:function(n,cv){lastRec=cv;return Promise.resolve();}},
 settings:{get:function(k){return settings[k];},set:function(k,v){settings[k]=v;}},
 log:{info:function(){},warn:function(m){console.error('warn',m);}},
 canvas:function(w,h){var r=new rec.Recorder(w,h); r.own=true; return r;},
 loop:function(n,f,fn){loopFn=fn;}, hideButton:function(){}, theme:function(){return{};}};
var stubs={'./kit/mgu':{run:function(s){s.start(ctx);}},
 './kit/car':function(){this.onSample=function(){};this.data=function(){return{speed:38,demo:true};};}};
var orig=Module._load;
Module._load=function(r){ if(stubs[r]) return stubs[r]; return orig.apply(this,arguments); };
var origSI=global.setInterval; global.setInterval=function(cb){intervalCb=cb;return{unref:function(){}};};
require(path.join(ROOT,'apps/taxi_meter/main.js'));
global.setInterval=origSI;
clicks.BTN_ACTION();
for(var s=0;s<1170;s++){fakeNow+=1000; if(intervalCb){intervalCb();intervalCb();}}
['tokyo','paris','nyc'].forEach(function(city,i){
  if(i>0) clicks.BTN_PAGE();
  loopFn();
  var cv=new Canvas(1600,520);
  rec.play(lastRec.words(),cv);
  fs.writeFileSync(path.join(ROOT,'preview','taxi-'+city+'.png'),cv.png());
  console.log(city,'words',lastRec.words().length,'atlases',Array.from(lastRec.atlases),'images',Array.from(lastRec.images));
});
