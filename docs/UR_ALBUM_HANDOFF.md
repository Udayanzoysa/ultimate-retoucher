# UR-Album · AI agent handoff

**Repository** [Udayanzoysa/ultimate-retoucher](https://github.com/Udayanzoysa/ultimate-retoucher)

**Branch** [feature/ur-album-desktop](https://github.com/Udayanzoysa/ultimate-retoucher/tree/feature/ur-album-desktop)

**Starting point** origin/main at d50b79e85f33334be70ff1d586fe480900c7a195

**App** [apps/album-desktop](../apps/album-desktop/README.md) · **Version** 0.1.0 · **Platform** Windows x64

## Copy this prompt into the next agent

~~~text
Continue UR-Album in the GitHub repository Udayanzoysa/ultimate-retoucher on branch feature/ur-album-desktop. Use its existing checkout if available. Otherwise clone that branch into a clean directory. Verify git status and the current branch first. Preserve unrelated work.

Read docs/UR_ALBUM_HANDOFF.md, docs/UR_ALBUM_ROADMAP.md and apps/album-desktop/README.md. Run the existing tests and open the Windows app. Then implement the first Phase 1 task below end to end, including automated tests and an updated handoff. Keep the current desktop design, local editing and version 1 project compatibility.

Implement original-photo relinking. A user must be able to pick a folder, match moved JPEG/PNG originals by their saved SHA-256, preview the matches and confirm them. Keep unresolved photos visible through their embedded previews. Reject a same-name file with different bytes as a match. Never silently substitute a newer edit or overwrite a source. Keep local file access in the Electron main process and avoid blocking the UI. Never trust paths from a project file.

Stay within the Album app and its documentation. Leave Retoucher, customer and admin portals, backend, credits, licences and deployment unchanged. Run the unit and both Electron tests, report what passed, list changed files, and state any remaining limitations. Do not merge into main or deploy.
~~~

## Open the right checkout

On the original Windows workstation the additional worktree is the sibling of the original frontend directory. Use the folder named **ur-album-worktree**. The original frontend checkout contains independent local changes. If Git reports a different Windows owner, use a fresh clone in a directory owned by the current user. A Git worktree shares Git history and has its own files and branch.

On another workstation, start in an empty parent directory and run

~~~powershell
git clone --single-branch --branch feature/ur-album-desktop https://github.com/Udayanzoysa/ultimate-retoucher.git ur-album-worktree
Set-Location ur-album-worktree
~~~

From the repository root use Node 22 and pnpm 12.15.0. The filtered install keeps the app independent of the other workspaces. The last command opens the interactive editor.

~~~powershell
git branch --show-current
git status --short
pnpm --filter album-desktop install --frozen-lockfile
Set-Location apps/album-desktop
node --test test/*.test.mjs
node smoke.cjs
node volume-smoke.cjs
node launch.cjs
~~~

The Electron tests open desktop windows and simulate native file selection using disposable test data. On a headless runner, run the model tests and identify any desktop tests still awaiting a Windows session. For a local portable build, run `node package-win.cjs` from the app folder with a fresh output directory as its optional argument. Keep runtime files out of Git.

## Current baseline

- Electron, plain JavaScript modules and Canvas 2D. Shared assets come from packages/studio-theme. No backend or login is needed.
- Import up to 120 JPEG/PNG images. Choose one to six photos per spread. Auto-build preserves order and scores four layouts for crop loss. Manual editing includes drag and drop, crop, spacing, background, captions, undo, redo and spread ordering.
- The version 1 .uralbum file contains embedded JPEG previews and original hashes. It has no original paths or recovery journal. Export produces a 2400 px wide JPEG proof of the selected spread. Preserve originals for future print output.
- See the [full roadmap](UR_ALBUM_ROADMAP.md), [four-page PDF](UR_ALBUM_ROADMAP.pdf) and [reference findings](UR_ALBUM_REFERENCE_FINDINGS.md). Proprietary installers and the private blueprint are unnecessary to continue the first task.

## First Phase 1 task and acceptance checks

1. Add an explicit folder picker and a cancellable scan. Restrict reads to user-approved sources. Keep local path hints outside the portable project. Verify a file again before using it after a restart.
2. Identify exact content matches, missing items, ambiguous duplicate files and changed versions. Present the results before applying them. Choosing a different version must be a separate, undoable operation.
3. Open a v1 project offline and preserve its previews, captions, photo order and crops. Move and rename original files, relink them and reopen the project. Confirm that all source hashes are unchanged.
4. Test an unrelated file with the same name, duplicate copies, missing files, cancelled scans, invalid folders, malformed projects and app restart. Keep the prior state on failure.

## Remaining work in order

| Stage | Work | Completion check |
| --- | --- | --- |
| 1 · Project reliability | After relinking, add versioned project migrations, background decoding, cache, autosave and crash recovery. | Restore a moved 500-photo shoot and 30 spreads after a forced shutdown. This exceeds the current 120-photo cap. |
| 2 · Manual design | Freeform frames, layers, text, masks, guides, covers, reusable templates. | Reopen an edited cover and 20 spreads without losing geometry or fonts. |
| 3 · Assisted layout | Chapters, camera timestamps, hero photos, spread targets and locked spreads. | Review 10 consented weddings for missed images and unwanted crops. |
| 4 · Print | Render selected originals, qualify lab sizes, bleed, ICC and JPEG/TIFF output, then PSD/PDF. | Verify dimensions and obtain a physical lab sample. |
| 5 · Commercial release | Plan shared Django account integration with a separate Album entitlement and signed deployment. | Verify each Album and Retouch access combination without unintended charges. |
| 6 · Optional features | Client picks, proof links, video and other platforms. | Define privacy, retention and customer approval flows before uploads. |

The founder still needs to choose a lab specification, first paid scope, price, offline terms and any page-retouch billing unit. None of these decisions block local relinking.
