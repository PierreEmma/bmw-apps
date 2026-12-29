# Vendored kit provenance

This `kit/` tree is vendored from
https://github.com/cauliflowermossgrape/idrive7-apps (MIT licence;
see `../LICENSE.MIT`, also shipped inside the app package as
`apps/taxi_meter/LICENSE`).

- Upstream commit: `25e8f92c4acd6666b0fa56e7a179c1416aef732d`
  (2026-12-26, "Flex Fuel 0.16.1: …")
- Vendored: 2026-12-27, with the repository owner's go-ahead.
- Scope: exactly the paths `mgu-repo.json` lists under
  `apps.build.shared` — `kit/runtime`, `kit/platform`,
  `kit/localization`, `kit/tools/build.py`, `kit/tools/pack_data.py`,
  `kit/tools/localize.py`, `kit/tools/locale-revisions.json`,
  `kit/tools/oapgen` — plus `kit/tools/extract_sdk.js` for local
  builds. `oap-sdk` is BMW's and is never vendored; the MGU Store
  supplies it on the car.
- Not vendored: `kit/emu`, `kit/icons`, `kit/renderd` (the renderer
  and controller gate are installed from the upstream source via the
  app's `requires`), and the rest of `kit/tools` (tests, font baking,
  diagnostics tooling).

Local changes on top of the vendored tree (re-apply after updating):

- `kit/runtime/fonts/japanese.json` + `OFL-NotoSansJP.txt` — small
  Japanese label atlas baked by `tools/make_japanese_atlas.py`
  (Noto Sans CJK JP Bold, OFL-1.1). The upstream CJK atlas lacks
  the kanji a Japanese taxi meter needs, and pixel-image sprites
  do not reach the Store renderer (native dialect refuses image
  uploads), so the labels are glyph-atlas text.
- `kit/runtime/fonts.js` — an explicit `font: 'japanese'` request
  is not redirected to the `cjk` or `cyrillic` family; the
  japanese atlas also carries French accents and Cyrillic for
  the Taxi Meter Soviet/Commune faces, and no `cyrillic` atlas
  is bundled.

To update: re-copy the same paths from a newer upstream commit,
update the commit hash above, re-apply the local changes, re-run
the tests and a `--preview-only` build, and bump the app version
if the runtime changed behaviour.
