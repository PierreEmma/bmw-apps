# bmw-apps — personal BMW iDrive 7 / 8 (MGU) apps

A personal collection of BMW iDrive 7 / 8 (MGU) apps for the
[MGU Store](https://github.com/robertnisipeanu/mgu-store), published
as a single repo-tree source so the car only needs this repository
registered once. New apps and updates appear in the Store list
automatically; there is no per-app source registration.

## Apps

### Taxi Meter (`taxi_meter`)

A Japanese taxi meter on the iDrive screen, modelled on the Yazaki
TD II-66: black body, 賃走 lamp with a next-step bar, big fare in a
blue window, 空車 / 実車 / 支払 / 高速 buttons on the right,
早朝 / 高割 / 障割 / 予約 / 経由地 / 迎車 along the bottom.

Distance is integrated from the vehicle speed signal
(`Vehicle2.statusCarSpeed2`, read-only). Three city meters run on the
same drive at once; switch the display between them:

- **Tokyo** (23 wards, 2026-04-20 fares): ¥500 for the first 1.0 km,
  +¥100 per 232 m, +¥100 per 85 s at ≤10 km/h, ×1.2 from 22:00–05:00.
  €/$ conversion sub-display. 迎車/予約 add the pickup fee (setting,
  default ¥500), 障割 takes 10% off, 高速 suspends the low-speed
  time charge.
- **Paris** (2026 tarifs): 3,00 € pickup, 8,00 € minimum,
  Tarif A/B/C by Paris local time and weekday, horokilometric
  distance/time switching. Réservation +4,00 €, supplément +5,50 €.
- **NYC** yellow cab: $3.00 initial, $0.70 per 1/5 mile or per 60 s
  slow, MTA + improvement surcharges, overnight/rush by NYC local time.

Time-of-day rules use each city's actual local time (EU/US DST rules
computed from UTC), so driving in Tokyo at night shows the Paris
afternoon tarif and the NYC morning state.

Two meter styles (setting **Meter style**): the Yazaki face above,
and **Dopamine** (default since 0.2.0) - flowing rainbow bands,
striped gauges, combo/level counter, amount remaining to the
next slot spin, and a slanted cut-in band when the Tokyo fare crosses
1,000 / 2,500 / 5,000 / 7,500 / 10,000 yen (once per trip; fees and
the disability discount count, as they move the displayed fare).
Since 0.2.1 the whole face also flashes (setting **Screen flash
(dopamine mode)**: Off / On / Strong, default On): a ~300 ms
white/yellow pulse at every fare step, a double gold pulse every
fifth combo step, and four pulses in the milestone colour across
each cut-in. Yazaki style never flashes.
Since 0.2.2 there are sound effects too (setting **Sound
(dopamine mode)**: Off / Soft / On, default On): a short coin ping
at every fare step, a rising arpeggio every fifth combo step, and
a fanfare at each cut-in, transposed up per milestone. The clips
are synthesized (`tools/make_sounds.py`, no samples) and played
through BMW's own app audio channel (`OapGenericOverlay` player +
GENIVI AudioManager routing to the front speakers, the sequence
Active Sound verified in a G21). While CarPlay sends audio the car
mutes both that channel and the announcement (interrupt) channel,
so since 0.2.3 the default **Sound channel** is Auto: while
CarPlay music plays, clips are mixed into the music itself through
the Equalizer DSP service's CarPlay filter (`mix.js`, PCM over
`/run/mgu-equalizer-dsp/mix.sock`, the path Active Sound uses for
its engine sound); otherwise the overlay channel plays them. The
mix needs **Equalizer DSP 0.4.0+** installed from the
`namelsmissing/mgu-apps` source, the CarPlay switch on in the
Equalizer app (EQ may stay flat), and one MGU restart so CarPlay
loads the filter. Without it Auto falls back to overlay (silent
during CarPlay). The setting can also force CarPlay mix, Overlay,
or Interrupt (the announcement path, which may duck navigation
prompts). Siri, calls and navigation prompts are untouched by the
mix. Yazaki style is silent.
Since 0.4.1 the slot machine takes over most of the meter face
while it spins - three big white reels (7 in red, the reach reel
in a gold frame), the live fare, distance and speed kept small at
the top, the right-hand buttons left visible - and the top-left
lamp reads 珍走 instead of 賃走 in dopamine mode (Yazaki keeps
賃走).
Since 0.3.0 a three-reel slot machine spins in the band (setting
**Slot machine every 500 yen (dopamine mode)**, default on; since
0.3.1 the reels stop at 1.2 / 2.0 / 3.0 s and the band stays up
~3.8 s, with a reachshow - two 7s hold the last reel back to
3.4 s while it crawls, the band strobes red/gold and shows
リーチ!!, win or lose). Since 0.4.0 it spins at every 500 yen
mark the fare crosses (a smaller band off cut-ins; digit faces
only), and a losing spin at a 2,500 yen mark earns one revival
spin behind a 復活チャンス!! banner. One spin in three lands
777 and wins 10% of the displayed Tokyo fare at that moment
(rounded to 10 yen) off the fare; wins accumulate, apply after
fees and the disability discount, reset on vacant, and the
banked total is capped at 30% of the fare before slot discounts. The banked amount shows in the fare
window as a slot-discount label (yen, whatever city is displayed;
the euro/dollar conversions of the Tokyo fare already reflect it,
while the Paris/NYC meters themselves are unchanged). A win that
pulls the fare back under its milestone does not re-fire that
cut-in. Since 0.3.1 the spin has its own sound: a tick loop with
reel-stop thuds baked into one clip per outcome (a reach adds a
riser over a tightening drumroll), a fanfare with a coin shower
on a win, a short descending line on a loss - all through the
same channels and Sound setting as the coin sounds, and fare-up
coins during the spin are dropped rather than stacked. A win
also flashes gold and flashes the cabin LED at the reveal.
Yazaki style never spins.
Since 0.4.0 the top of the face carries two separate gauges -
distance to the next 232 m step and low-speed time to the next
85 s step, each with its remaining metres/seconds; the time
gauge greys out (高速中 / OFF) while the highway switch stops it
charging. Pressing pay plays a settlement fanfare (dopamine
mode) and holds a result panel - distance, ride time, fare,
pickup/reservation/disability toggles, slot wins and discount,
final amount with euro/dollar conversion - until vacant.
With **Cabin LED follows dopamine mode** on, the cabin ambient light
cycles its colour slots while dopamine mode is on and flashes at
each cut-in, through the same SOME/IP fields the car's own menu
uses (`AmbientLight.currentInteriorLightProfile`, or the
`ComfortFunctionIuK` colour slots on cars that report those) - no
diagnostic writes. The driver's own colour is put back when the
mode or the LED setting is switched off. Which colour a slot number
is depends on the car.

Status: installed and run on a real car (BMW F44, iDrive 7) on
2026-12-28. The first build's Japanese labels were blank there:
they were pixel-image sprites, and the Store renderer's native
dialect refuses pixel-image uploads (op 18 is upstream only).
0.1.1 draws them as glyph-atlas text from a small Japanese atlas
(`kit/runtime/fonts/japanese.json`, baked by
`tools/make_japanese_atlas.py`), confirmed on the car the same day.
0.2.0 adds the dopamine style and fixes the next-step bar, which
could stay pinned near full: it now measures from the last
increment to the next threshold and returns to 0 at every
increment. Dopamine style and LED cycling await in-car check.
Verified 2026-12-27:
`python3 kit/tools/build.py taxi_meter --preview-only` stages
the full package (app code, kit runtime, manifest with the
`Vehicle2.statusCarSpeed2` proxy, licence); without `--preview-only`
it stops at the expected point, the missing BMW `oap-sdk`, which the
Store supplies on the car.

### CarTV — Japanese titles (`av_cartv` 0.3.5 + `av-cartv-d` 0.3.3)

CarTV (adivro-hub/cartv 0.3.2, GPL-3.0-or-later) with a Japanese
glyph atlas (kana + JIS level-1 kanji, Noto Sans CJK JP, OFL-1.1) so
Japanese Jellyfin titles draw whole, a **Video quality** setting you
can set before playback (360p = 450 kbps for Jellyfin over a tunnel),
and `av-cartv-d` 0.3.3, which trims the Jellyfin sound's head by the
segment-0 video/audio PTS offset so TS recordings (whose audio stream
starts before the video) play in sync; MP4s are unchanged. Live TV
from your own M3U/HLS sources, Xtream Codes and Jellyfin, as upstream.
Source in `apps/av_cartv/src/` (its own kit copy, because the Japanese
atlas and the title-font bundling live in that kit's `fonts.js` /
`build.py`); the service is prebuilt in `native/av-cartv-d/`
(byte-identical to the verified `av-cartv-d@0.3.3.tgz`).

**Verified on a real car (BMW F44, iDrive 7) on 2026-12-27:**
Japanese titles display and playback works.

### RideTube — Japanese titles (`jap_ridetube` 0.7.5 + `jap-ridetube-d` 0.5.15)

RideTube (JustAnotherPU/ridetube 0.7.4, GPL-3.0-or-later), an
unofficial YouTube client, with the same Japanese glyph atlas so
Japanese video titles draw whole. Upstream publishes RideTube as a
built package rather than kit source, so `apps/jap_ridetube/` carries
the exact verified package (`package/jap_ridetube@0.7.5.tgz`) and its
build script simply emits it; the service is upstream
`jap-ridetube-d` 0.5.15 prebuilt in `native/jap-ridetube-d/`
(sha256-verified against the upstream catalog).

**Verified on a real car (BMW F44, iDrive 7) on 2026-12-27:**
Japanese titles display and playback works.

Both services need `jap-node22` 22.23.4, included here in
`native/jap-node22/` (Node.js, MIT; the xz-packed program and its
unpack/check scripts are pinguinooo's, from pinguinooo/idrive7-apps,
and install byte-identically to upstream RideTube's jap-node22).
`mgu-render`, `mgu-inputgate`, `mgu-deploy` and `mgu-python` come
from the MGU Store's own source, as before.

> **Important — official sources must stay deleted.** If the official
> `adivro-hub/cartv` or `JustAnotherPU/ridetube` source is present in
> the Store's Sources list (even disabled), the installed components'
> origin stays fixed to the official source and this repository's
> versions are blocked from installing/updating ("no source has").
> Delete the official sources from the list entirely. The older
> `PierreEmma/cartv-ja` and `PierreEmma/ridetube-ja` sources are no
> longer needed once this repository is registered — remove them too
> (the repositories themselves stay as a fallback). Installed
> components keep their settings; their origin simply moves to this
> source on the next install/update from it.

## Installing (register once)

This is an MGU Store repo-tree source. The Store builds each app on
the head unit and supplies BMW's `oap-sdk` from the car itself; the
SDK is never committed (`.gitignore`).

1. In the car, make sure the `cauliflowermossgrape/idrive7-apps`
   source is registered and `idrive7-renderd` + `mgu-inputgate` are
   installed (Taxi Meter's `requires`); CarTV/RideTube additionally
   use `mgu-render` from the Store's own source. Delete the official
   `adivro-hub/cartv` / `JustAnotherPU/ridetube` sources from the
   Sources list entirely (see the warning above), and remove the old
   `PierreEmma/cartv-ja` / `PierreEmma/ridetube-ja` sources once
   this one is registered.
2. In MGU Store > Sources > Add source, enter `PierreEmma/bmw-apps`
   and choose the **main** branch. This is the only registration
   needed — every current and future app in this repository shows up
   in the Store list from then on.
3. Install the app you want (e.g. **Taxi Meter**). No internet is
   needed at runtime; nothing is written to the car.

First drive with Taxi Meter: compare the integrated distance against
the trip meter, and check touch/controller focus and the Japanese
labels.

Local build for checking: `python3 kit/tools/build.py <app_id>`
(needs `oap-sdk/` extracted from your own head unit with
`kit/tools/extract_sdk.js`, or `--preview-only` for an offline
preview).

## Adding an app

`mgu-repo.json` lists every component explicitly (`components`:
apps with their build, tools by folder), because the apps here build
differently — Taxi Meter on the shared `kit/`, CarTV on its own kit
copy under `apps/av_cartv/src/`, RideTube from its verified prebuilt
package, and the services as prebuilt tools in `native/`.

1. Create `apps/<app_id>/` with `app.json` (unique id and loggingId,
   signal declarations, `requires`), `main.js`, and `icon.png`
   (140×140). Copy an existing app as the starting point.
2. Add a `components` entry for it in `mgu-repo.json` (and a `tool`
   entry for any service in `native/<id>/`).
3. Add a section for it under **Apps** above.
4. Push to `main`. The Store picks it up on its next refresh; the
   car needs no new source registration.

The `kit/` tree from cauliflowermossgrape/idrive7-apps (MIT) is
vendored for Taxi Meter — see `kit/VENDORED.md` for the upstream
commit and scope, `LICENSE.MIT` for the licence (also shipped inside
each app package). CarTV carries its own kit copy (GPL-3.0-or-later,
`apps/av_cartv/src/kit/LICENSE`) because its Japanese atlas lives
there.

## Development (Taxi Meter)

- `apps/taxi_meter/main.js` — screen drawing and input (kit APIs)
- `apps/taxi_meter/logic.js` — trip state, toggles, formatting
- `apps/taxi_meter/fare.js` — the three fare engines (pure)
- Japanese labels — glyph-atlas text. The kit's CJK glyph atlas
  lacks most kanji a Japanese meter needs （賃・運・車・実・払・
  割・予・約・経・円…), and pixel-image sprites never reach the
  Store renderer, so `tools/make_japanese_atlas.py` bakes just the
  label characters from Noto Sans CJK JP Bold (OFL-1.1) into
  `kit/runtime/fonts/japanese.json`.
- `tools/make_icon.py` — regenerates the Taxi Meter `icon.png`
- Tests: `node test/logic.test.js`
- Preview: `node tools/preview.js`
  (runs the real `main.js` against stub mgu/car modules but the real
  kit Recorder, drives the demo profile for 19.5 minutes, rasterises
  one frame per city through the kit's software playback)

Demo mode: with the kit's demo data on (setting `demo`), Taxi Meter
can drive its own stop-and-crawl speed profile (setting
`demoProfile`, default on) instead of the kit simulator, so the
meter can be checked parked. On the car with live data it uses the
real speed signal.

## Contributors

- **PierreEmma** — repository owner; direction, requirements, and
  in-car testing.
- **Muse (Meta's personal AI agent)** — designed and
  implemented Taxi Meter (fare engines for Tokyo / Paris / NYC,
  Yazaki-style screen, tests, and packaging) under PierreEmma's
  direction; also the Japanese glyph atlas, CarTV quality preset and
  TS audio-sync trim, and this consolidation.
- **adivro-hub** — CarTV and `av-cartv-d` (GPL-3.0-or-later), the
  base of the Japanese-titles CarTV here.
- **JustAnotherPU** — RideTube and `jap-ridetube-d`
  (GPL-3.0-or-later), the base of the Japanese-titles RideTube here.
- **pinguinooo** — the `jap-node22` repo-tree packaging
  (`native/jap-node22/`), from pinguinooo/idrive7-apps.
- **cauliflowermossgrape** — the app kit (MIT) Taxi Meter builds on.
- **robertnisipeanu** — the MGU Store itself.

Commits made together with Muse carry the trailer
`Co-authored-by: Muse <noreply@meta.com>`.

Not affiliated with BMW AG or Yazaki. Fares are for fun; this is not
a certified taximeter.
