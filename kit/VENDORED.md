# Vendored kit provenance

This `kit/` tree is vendored from
https://github.com/cauliflowermossgrape/idrive7-apps (MIT licence;
see `../LICENSE.MIT`, also shipped inside the app package as
`apps/masa_taxi_meter/LICENSE`).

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

To update: re-copy the same paths from a newer upstream commit,
update the commit hash above, re-run the tests and a
`--preview-only` build, and bump the app version if the runtime
changed behaviour.
