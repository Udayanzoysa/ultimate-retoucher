# Ultimate Retoucher desktop

The Electron app for Windows and the Mac. It opens photos into sessions and exports them through export templates. It also takes photos from Lightroom's *Edit in* and saves them back. All image work is done by a local image engine on this computer.

## Run

The engine runs from source, from the `backend` folder. In PowerShell, from `frontend/`:

```powershell
$env:UR_ENGINE_PYTHON = "<backend>\.venv\Scripts\python.exe"
$env:UR_ENGINE_ROOT = "<backend>"
pnpm dev:retouch
```

On the Mac, `UR_ENGINE_PYTHON` is `<backend>/.venv/bin/python`.

- Without these two settings the app still opens, and shows that the engine couldn't start.
- `UR_USER_DATA` sets another folder for the app's data (for test runs). An installed app ignores it.
- An installed app runs its own frozen engine (`resources/engine/ur-engine`) and needs no settings.

## Account and licence

The app needs a signed-in licence for the retouch tools, saving a skin mask and every export. Sign-in happens once online; after that the app works offline for up to 30 days, spending retouched exports from the licence’s offline credits.

- **Only the main process talks to the server**, and only for sign-in, licence renewal, settling the offline spends and sign-out. The renderer still has no network (`connect-src 'none'`); it sees the account only as `AppState.account` and asks for it through four bridge calls.
- **Settings.** `UR_SERVER_ORIGIN` (the server) and `UR_WEBSITE_ORIGIN` (the sign-in and Licences pages) are fixed into the main bundle by `node scripts/build.mjs`, default `http://127.0.0.1:8011` and `http://127.0.0.1:5183`. `UR_TEST_BUILD=1` at build time makes a test build. At run time `UR_SERVER_ORIGIN`, `UR_WEBSITE_ORIGIN` and `UR_LICENCE_KEYS` (a JSON list of `{kid, publicKey}`) are honoured in a dev run and in a test build, never in an installed release build. Every origin must be `https:` (`http:` only on this computer) with no path; a bad one stops the app at start-up.
- **Files** in the user data folder: `device-key.bin` (this computer’s Ed25519 key) and `licence.bin` (the licence, the session and the offline ledger), both encrypted with the system’s protected storage (Electron `safeStorage`). Without protected storage the app can’t keep a licence and says so.
- **A production key.** `SHIPPED_KEYS` in `src/main/licence/licence-keys.ts` starts empty, so no licence verifies in a release build until a key is added. Once the production signing key is set on the server, its `licence_public_key` command prints the `kid` and the public key; add them as `{ kid: "…", publicKey: "…" }` (43 base64url characters) and build again.

## How it is put together

| Part | Job |
| --- | --- |
| `src/main/main.ts` | Starts everything, opens the window, and answers the window's requests. |
| `src/main/engine.ts` | The engine process: one request at a time, restarts, cancel. |
| `src/main/library.ts` | `sessions.sqlite`: sessions, photos, own templates and the export queue. |
| `src/main/importer.ts` | Opening photos and folders, refusals, and finding moved photos. |
| `src/main/import-report.ts` | Turns the last import into the report the window shows: counts and file by file. |
| `src/main/exporter.ts` | The export queue and *Save back to Lightroom*. |
| `src/main/premium-start.ts` | *Process Premium* for the open photo: the question with the price. When the last try failed or was cancelled, the server is asked how its job stands: one that gives the result, or still may, is taken up again without a new charge. A finished preview whose file was deleted from the cache still asks for a new charge. |
| `src/main/lightroom.ts` | Photos sent by Lightroom's *Edit in*. |
| `src/main/export-folder.ts` | Checks a template's chosen folder before anything is queued, with the plain messages. |
| `src/main/templates.ts` | Ready-made templates and the template checks. |
| `src/main/ipc-args.ts` | Checks every value the window sends. |
| `src/preload` | The only bridge between the window and the main process: one named call per action. |
| `src/renderer` | The React interface. It is sandboxed, with no file or network access. |
| `src/renderer/import-summary.ts`, `tile-state.ts`, `zoom.ts`, `export-facts.ts`, `queue-batches.ts` | The screens' pure rules, each with its own tests: import counts and headline, tile badges, zoom steps and limits, the Export dialog's facts, and the queue's batches. |
| `src/shared/theme.ts` | The shared theme's logic (`packages/studio-theme`): Appearance and the page colours. |

- **Data** is in the app's user data folder: `sessions.sqlite` (with the app's settings, such as Appearance), `photo-cache/` (screen copies and thumbnails) and `snapshots/` (copies of the files Lightroom sends).
- A `sessions.sqlite` made before Appearance (schema version 1, blueprint step 1) is upgraded in place, with everything in it kept.
- **Originals** are only read, and exports always get a new name. The one exception is *Save back to Lightroom*: it replaces the very TIFF or PSD the photo came from. That is Lightroom's edit copy, or an original when it was opened with *Open with* in Windows or dropped on the app's icon: the app can't tell the two apart. So it asks first, names the files and their folders (up to 8 files, then how many more), and *Cancel* is the default.
- The old `library.sqlite` from version 0.1 is left where it is, untouched.

## Camera RAW

Camera RAW files are added like any other photo. A new RAW photo opens in Camera RAW; press *Open in Retoucher* once before it can be exported or take another photo's tools. The engine reads the camera's facts (and its embedded JPEG, when there is one, for a quick first picture), then develops the RAW file into a 16-bit ProPhoto RGB working copy. Every tool, Skin Mask and every export works on that copy; the RAW file itself is only read, never written, moved or renamed, and *Save back to Lightroom* never applies to it.

- **Supported:** the Canon EOS R6 (CR3) is verified, on Windows x64. Other cameras' RAW files may open with the Neutral profile, but they are not claimed as supported. A file the engine can't develop stays in the session as *Can’t open*, with the engine's message.
- **The Camera RAW section** at the top of the Retouch panel shows the camera and holds Profile; Light (Exposure −5.00 to +5.00, Contrast, Highlights, Shadows, Whites and Blacks −100 to +100); Colour (the white-balance list, the eyedropper, Temperature 2000 to 50,000 K, Tint −150 to +150). Light and Colour each have their Reset, and one Reset all is for the whole section. The view says *Developing…* until the developed picture is there, and the view bar shows a *Neutral* tag while the Neutral profile is used.
- **A photo developed with an older app** keeps its picture until a control is changed.
- **A photo whose settings come from a newer app** is left alone until Reset all: it is not developed again, its controls wait and an export of it is refused with the reason.
- **The engine:** the app needs an engine of protocol 13. While a RAW photo is open, that one photo's data stays in the engine's memory, so the next change is quick; it is let go when the photo is left.
- **The recipe is saved with the photo** in `sessions.sqlite`, so the photo opens again as it was left. An export keeps the recipe it was asked with, even when the recipe changes before it runs.
- **Working copies:** the 20 most recent working copies are kept in `photo-cache/`; an older one is made again from the saved recipe when its photo is opened, retouched or exported.
- **The Lightroom way still works:** export a 16-bit TIFF from Lightroom and open that, or use Lightroom's *Edit in*.

## Look

Colours, the Inter font and the UR logos come from the shared theme in `frontend/packages/studio-theme/`. `src/renderer/styles.css` imports its `tokens.css` and `fonts.css` and uses only its tokens. Photos sit on the same neutral matte in both themes, and exports never depend on the theme.

- **Screens.** The Import screen has a drop area (*Choose files*, *Choose folder*) and, after an import, a *Last import* panel with the counts and each file; importing there does not open the session, *Open session* does. In a session the same report is a banner. Photos show a state chip on the tile (Reading…, Missing, Can’t open, Developing…, Develop failed, Waiting, Exporting, Exported, Export failed, and Camera RAW on a RAW photo that was never opened in Retoucher). An open photo has a strip of the session's photos at the bottom, and the view bar hides the info panel and the strip. Zoom is in true screen pixels (Fit, then steps up to the screen copy's size, 2560 px on the long edge, never more than 100%), with a drag or the wheel to pan. The Export dialog lists what a template will do, and the queue is grouped by batch, with *Open folder* and *Retry failed*.
- **Appearance** (System, Light, Dark) is the button in the top bar of both screens. The choice is saved in `sessions.sqlite` and applied through Electron's `nativeTheme`, so the window follows it from the first paint. System follows the computer's setting, also while the app is open.
- `src/renderer/public/` (`theme-init.js` and the logos) and `build/icon.png` (the app icon) are copies from the shared folder. After a change there, run `node packages/studio-theme/scripts/sync.mjs desktop` from `frontend/`; `--check desktop` tells whether they are current.
- From `frontend/`, `node packages/studio-theme/scripts/check-colours.mjs apps/retouch-desktop/src/renderer` must report `0 colours outside the tokens`.

## Test

From `frontend/`:

```powershell
pnpm --filter retouch-desktop test
pnpm --filter retouch-desktop typecheck
```

### End-to-end run

The whole app with the engine from source, from an empty data folder through exports to a Lightroom *Edit in* round trip. It makes its own sample photos (never a client photo) and writes only inside `UR_E2E_DIR`. Native dialogs are answered by the run itself. It ends only the processes it started. In PowerShell, from `frontend/`:

```powershell
$env:UR_ENGINE_PYTHON = "<backend>\.venv\Scripts\python.exe"
$env:UR_ENGINE_ROOT = "<backend>"
$env:UR_E2E_DIR = "D:\build\tmp\ur-foundation\<new empty folder>"
pnpm --filter retouch-desktop run e2e
node apps/retouch-desktop/e2e/raw.mjs
```

- `UR_E2E_DIR` must be a new or empty folder under `UR_E2E_ROOT`. On Windows `UR_E2E_ROOT` defaults to `D:\build\tmp\ur-foundation\` (the Step 2 runs set it to `D:\build\tmp\ur-raw\e2e`); on the Mac it must be set.
- The run order is `foundation.mjs`, `tools.mjs`, `hand-tools.mjs`, then `raw.mjs`, all in the same `UR_E2E_DIR`. The sample folder holds `camera.dng` (developed and ready) and a fake `camera.CR3` (refused by the engine, with its message).
- It takes a few minutes. Every check prints `check <n> passed`, and the run ends with `foundation: all checks passed`. Pictures of the window are saved in `UR_E2E_DIR`.
- Every end-to-end script, the packaged smoke run included, starts the app with Chromium's switches that keep a covered window painting (`--disable-features=CalculateNativeWinOcclusion`, `--disable-backgrounding-occluded-windows`, `--disable-renderer-backgrounding`), which removes the usual cause of screenshot and frame timeouts while other windows are in front; a run can still time out once and pass on a rerun.
- The `piece 2 <n> passed` checks (1 to 10) cover the Import screen, the tiles, the layout at 1280 × 800, zoom, the export folder check, Open folder and long names. They save `screen-1-import-light.png`, `screen-1-import-dark.png`, `screen-2-library.png`, `screen-3-photo.png`, `screen-3-zoom.png`, `screen-4-export.png` and `screen-5-queue.png` in `UR_E2E_DIR`.
- After that comes `e2e/tools.mjs`, in the folder `tools` inside the same `UR_E2E_DIR` (it must not exist yet). It copies the repository's generated sample portrait (not a real person) and opens it, with a mirrored copy and a flat grey picture made from it. Checks 1 to 7 set Heal’s Even tone to 50 (it starts at 0, and this portrait has no spots), tick Heal and check that the After picture changes only inside the face and keeps the corners, Before and Space, Undo and Redo, a restart, and that an export with Heal on differs from one with Heal off; they also log the time of 20 slider steps. Checks 8 to 19 cover Skin Mask: opening and closing the section, Overlay and Mask against the maps the engine wrote and in clear areas of the portrait, the cut that keeps eyes and lips out, Sensitivity 0, the saved mask (the photo's size, 8-bit grey, no part file, also during a drag), a photo switch while the skin is being found, save lines that stay with their photo, the flat picture's *No face found in this photo.*, a lost graphics context, and an export that a mask leaves unchanged. Check 20 finds the original photos unchanged. It needs WebGL2 and ends with `tools: all checks passed`.
- Then comes `e2e/hand-tools.mjs`, in the folder `hand-tools` inside the same `UR_E2E_DIR` (it must not exist yet), on the same sample portrait. It checks Heal by hand (one click changes the canvas only inside the spot, Escape, Undo and Redo), the Portrait Volume brush (Erase over a cheek, ↺ All), Fabric (two marks change the canvas only inside the marks), Show changes (the tint shows and goes, Before shows the screen copy), a restart (spots, marks and mask are kept and the tools are ready again) and an export with and without the hand spots, marks and mask. With WebGL2 it also compares the canvas with the CPU formula (`combinePixels`) for that picture. It ends with `hand tools: all checks passed`.
- `e2e/eyes.mjs` runs on its own (it is not part of `pnpm run e2e`), after the dev build, in `UR_E2E_DIR` itself (a new empty folder under `D:\build\tmp\ur-foundation\`, for example `e2e-eyes-1`). Since 0.7.0 the tools are licence-gated, so it needs `UR_LICENCE_KEYS` (the dev key list) and `UR_E2E_SIGNED_IN` (the `user-data` folder an earlier `e2e/licence.mjs` run left signed in: only `device-key.bin`, `licence.bin` and `Local State` are copied, never read (`Local State` holds the key Electron's safeStorage uses for the other two)), besides `UR_ENGINE_PYTHON` and `UR_ENGINE_ROOT`; it names any that is missing and stops before it starts anything. On a PC with Photoshop installed it also stops, because the layered PSD export would start Photoshop. The Mac makes no such check, so run it there only on a Mac without Photoshop. The app starts with an unreachable server and website origin, so it never talks to the server and spends nothing on the account. The photo is a 3× nearest-neighbour copy of the generated sample portrait (every pixel a 3 × 3 block), so the screen copy cannot keep the block edges that the engine's eye atlases keep. Twelve checks: (1) the two rows with their checkbox, disabled Zoom to eyes, Strength to 100 and Reset; (2) the prepare replies (change names, two eyes of one face, the eye points inside the boxes, the change and atlas files); (3) the After canvas differs from the screen copy only inside the eye boxes; (4) Strength 0, 100 and a refused 150; (5) Compare's two panes, disabled buttons, zoom and wheel pan; (6) Zoom to eyes at 100 % shows the PNG's real pixels, not the screen copy's; (7) After differs from Before inside the eye boxes and not on the cheek; (8) Space shows Before in the After pane; (9) leaving Compare keeps zoom and pan; (10) a narrow window stacks the panes; (11) exports with and without the eye tools differ only in the boxes, and the layered PSD has an Eye Brilliance layer; (12) the photo is unchanged, every file lies under the run folder and no process is left. It ends with `eyes: all checks passed`.
- Then comes `e2e/raw.mjs`, in the folder `raw` inside the same `UR_E2E_DIR` (it must not exist yet), on the generated `camera.dng` (no embedded preview). It needs `UR_LICENCE_KEYS` and `UR_E2E_SIGNED_IN` as `eyes.mjs` does, names any setting that is missing and stops before it starts or writes anything, and needs an engine of protocol 13. Twelve checks: (1) the tile's *Developing…* chip and then *Camera RAW*; (2) the Camera RAW section with every control at its default, Profile with only Neutral and its note, the Light group closed and opened, the *Neutral* tag, and Photo info; (3) going through the controls with Tab sends nothing; (4) Exposure by keyboard, with a held key sent as one change, darkens the picture; (5) Highlights and Shadows, and Reset Light, which gives the first pixels again; (6) Tungsten, and `5,500` typed into Temperature; (7) the eyedropper: a blown point is refused, a grey one takes Tungsten to Custom, Escape and closing the row end the mode, and starting it turns Compare off; (8) Print Adobe RGB 16-bit TIFF exports before and right after a change of one stop (the export waits for the change to be stored), read back by the engine (16-bit, upright 188 × 248, Adobe RGB (1998)), with the DNG unchanged; (9) a change made right before the session is left is stored; (10) the photo opened again shows it and reuses the working copy; (11) a change made right before the app is quit is there after a new start; (12) the app quits cleanly. With `UR_RAW_SAMPLE` set to a real RAW file (read in place, never copied, never named in the output) it also adds that file, checks its camera (Canon EOS R6) and size, and exports it through a 16-bit TIFF template made in the Export dialog; it prints only `private sample passed`. It ends with `raw: all checks passed`.
- It also checks Appearance (`appearance <n> passed`): the first launch follows the computer, Light and Dark by mouse and keyboard, after a relaunch the saved choice (the theme the computer does not have) from the first paint, the same photo matte in both themes, and the same exported pixels in both themes.

## Package

The installer holds the app and the frozen engine. Freeze the engine first (see `backend/desktop/ur_engine/README.md`), then, from `frontend/`:

```powershell
$env:UR_ENGINE_DIR = "<build folder>\engine-dist\ur-engine"
$env:UR_UNSIGNED = "1"
pnpm --filter retouch-desktop run package:win
```

- `UR_ENGINE_DIR` is the frozen engine's folder, the one that holds `ur-engine.exe` (`ur-engine` on the Mac). The build stops without it.
- `UR_UNSIGNED=1` builds without signing, for internal tests only. Its installer is named `Ultimate-Retoucher-<version>-win-x64-UNSIGNED.exe` and must never be released.
- A signed Windows build needs `UR_WIN_CERT_SHA1`, the thumbprint of the code-signing certificate in the certificate store (and `UR_WIN_TIMESTAMP` for another time-stamp server). It signs the `.exe` files and the engine's `.dll` and `.pyd` files. A Mac build (`package:mac`, on a Mac) needs `APPLE_API_KEY`, `APPLE_API_KEY_ID` and `APPLE_API_ISSUER` for signing and notarisation. These come only from the environment, never from this repo.
- The installer and the unpacked app are written to `release/`.
- `THIRD-PARTY-NOTICES.txt` lies beside the engine in the app's resources folder. `scripts/build.mjs` writes it into `dist/`: the licence text of every npm package that the bundlers put into the app, as it is installed, the one of the font Inter (`packages/studio-theme/fonts/LICENSE.txt`), and those of PyYAML, expat and mpdecimal (`scripts/PyYAML-6.0.4-LICENSE.txt`, `scripts/expat-2.8.2-LICENSE.txt`, `scripts/mpdecimal-LICENSE.txt`), which the engine holds without one. The build stops when a text is missing. When the engine is frozen with another PyYAML, expat or mpdecimal, replace that file and its version in `scripts/third-party-notices.mjs`.

Then check the unpacked app with the short smoke run. It starts the packaged app with its own frozen engine, opens generated samples and exports them, then opens the sample portrait and prepares Dodge & Burn, heals one spot by hand, prepares Fabric with one mark and exports a layered PSD. It also switches on Eye Brilliance on the portrait and checks that the packaged engine finds both eyes and prepares their change and atlas files. It then opens Skin Mask, waits for it to be ready and saves the mask, which must have the photo's size. It also checks that the licence notices are in the packaged engine: the two face models' and those of rawpy and LibRaw 0.22.2, the Camera RAW decoder (`licenses/rawpy/LICENSE` and `licenses/rawpy/LICENSE.LibRaw`, LGPL 2.1 / CDDL 1.0), which the installer build also requires in `UR_ENGINE_DIR`, and that `THIRD-PARTY-NOTICES.txt` names what it must. It needs a new empty `UR_E2E_DIR` and the engine's Python only to make the samples:

```powershell
$env:UR_E2E_DIR = "D:\build\tmp\ur-foundation\<new empty folder>"
pnpm --filter retouch-desktop run package:smoke
```

## Waiting for the owner

- **Installing on this PC:** the NSIS installer has not been run here. Run it only with the owner's yes.
- **A signed Windows build:** needs the owner's code-signing certificate (`UR_WIN_CERT_SHA1`). Until then only `-UNSIGNED` test builds exist.
- **The Mac build:** `package:mac` and its smoke run need the owner's Mac and Apple Developer account. The Mac build is prepared and unrun: there is no Mac on this PC. `electron-builder.config.cjs` needs no change for Camera RAW beyond the two rawpy notices, which its check requires for both platforms; the engine's `build.sh` freezes the engine on the Mac (Apple silicon) and collects rawpy's binaries and notices. Not verified on a Mac: that freeze, the arm64 rawpy/LibRaw decode, the dmg, signing and notarisation, and the Camera RAW part of the smoke run.
