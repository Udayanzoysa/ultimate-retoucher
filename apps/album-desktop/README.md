# UR-Album · 0.1.0

Local Windows design preview for the Ultimate Retoucher workspace. The app uses Electron, Canvas 2D, the shared UR logo, Inter and the studio theme. It runs without a server, account, Python engine or payment. Keep this internal until the entitlement and release checks in the [roadmap](../../docs/UR_ALBUM_ROADMAP.md) pass.

[Branch, remaining work and AI agent prompt](../../docs/UR_ALBUM_HANDOFF.md)

## First album

1. Name the album at the top. Pick a spread size in inches on the right. A spread is the full two-page canvas.
2. Import JPEG or PNG images from the file picker. Select 1–6 photos per spread and click **Auto-build from unused**. This keeps the import order and scores four candidate arrangements for visible photo area. An untouched blank spread is filled first. Other designs are kept.
3. Click a photo in the bin to append it. Drag one onto a frame to replace that frame. Drag onto paper outside the frames to append. Click a frame to change its zoom, drag inside to pan, or use the Photo arrows to reorder it. Reset recentres the crop. Remove takes it off this spread.
4. Change paper, layout, spacing and caption. Use the bottom strip to add, duplicate, move or delete spreads. Undo and redo cover design edits, leaving imported assets in the library.
5. **Save as…** writes a version 1 `.uralbum` document with embedded previews and original content IDs. Save manually before leaving. **Open** restores those previews without reading the source files.
6. **Preview** hides guides and selection. **Export proof** writes the current spread as a 2400 px wide JPEG. Pick a fresh name each time. This file is for client review. Keep originals for full-resolution rendering in a later build.

Keyboard shortcuts include Ctrl+I, Ctrl+O, Ctrl+S, Ctrl+Z, Ctrl+Y and the left/right arrows outside text fields. Escape closes Preview.

## Limits

- 120 photos, 50 MiB per input, 96 MiB total project file, 500 spreads. Inputs that cannot be read, duplicates and over-limit selections are skipped. Use smaller batches on low-memory PCs. Image decoding still runs in the main process.
- The project stores filenames, JPEG previews up to 1600 px on the long edge, and the SHA-256 of each original. Treat it as private client material. The file has no automatic backup, full-resolution image, source path or encryption. PNG transparency is flattened. Keep original files separately.
- No print fidelity claim, ICC proof, manufacturer profile, layered file, PDF, commercial licence, AI, sync or Retoucher hand-off. Use trusted files with this internal preview.

## Development

From this directory, with Node 22 and the workspace dependencies present, run

```powershell
node launch.cjs
node --test test/*.test.mjs
node smoke.cjs
node volume-smoke.cjs
node package-win.cjs
node smoke.cjs ".\release\UR-Album-0.1.0-win-x64\UR-Album.exe"
```

The workspace shortcut is `pnpm dev:album` from `frontend`. The launcher can resolve the installed Electron and Playwright versions from the adjacent retouch-desktop development dependencies before the next workspace install. It never launches Retoucher. The Windows build copies the runtime, app and selected shared assets into a clean directory without overwriting an earlier build. Pass a destination parent to the build script to create another copy. Keep the entire folder together. The development build is unsigned.

The smoke test opens a separate test profile and uses mock file pickers with the project's four brand images. It checks the actual renderer, IPC, file writes and reopening. Set UR_ALBUM_SCREEN_DIR to an existing directory for screenshots. The volume test takes the same optional executable path. It makes small numbered JPEGs using the project logo, then checks the import limit, duplicate handling, 30 spreads, saved order, reopening, proof reimport and input hashes. These tests do not model full camera files or validate colour management.
