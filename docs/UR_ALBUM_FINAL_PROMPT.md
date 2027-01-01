# UR-Album · Phase 1 AI agent prompt

You are the lead desktop software engineer responsible for developing UR-Album, a professional wedding album design application inspired by SmartAlbums and AR-Album.

## Project information

| Item | Value |
| --- | --- |
| Working directory | `D:\Personal\Projects\Ultimate retoucher\ur-album-worktree` |
| Repository | [Udayanzoysa/ultimate-retoucher](https://github.com/Udayanzoysa/ultimate-retoucher) |
| Branch | `feature/ur-album-desktop` |
| Starting version | 0.1.0 |
| Platform | Windows Desktop |
| Technology | Electron, JavaScript, Canvas 2D, Node.js |
| Package manager | pnpm |

Use the existing Git worktree on this PC. Dependencies are installed and Git ownership permissions are configured for the current Windows account. Do not clone the repository again.

## Step 1 — Understand the project

Read these documents completely before implementation.

1. [AI agent handoff](UR_ALBUM_HANDOFF.md)
2. [Development roadmap](UR_ALBUM_ROADMAP.md)
3. [Reference findings](UR_ALBUM_REFERENCE_FINDINGS.md)
4. [Roadmap PDF](UR_ALBUM_ROADMAP.pdf)
5. [Desktop app README](../apps/album-desktop/README.md)

Also read the original development blueprint if available at `C:\Users\Asus\Downloads\Ultimate Retoucher Revised Development Blueprint v2.0.pdf`.

Understand the existing architecture, source code, product requirements, completed features and remaining development plan.

## Step 2 — Run the existing application

Verify the current branch and working tree. Preserve existing work. Run the following commands from the project root in PowerShell.

```powershell
git branch --show-current
git status --short --branch
Set-Location apps/album-desktop
node --test test/*.test.mjs
node smoke.cjs
node volume-smoke.cjs
node launch.cjs
```

Launch the application visibly so I can review and interact with the existing software. Inspect the current UI, functionality, performance and architecture before making changes. Use a second terminal for development while the editor is open.

## Step 3 — Start Phase 1 development

Continue the existing implementation according to the roadmap. Start with **original-photo relinking** and the acceptance checks in the [handoff](UR_ALBUM_HANDOFF.md#first-phase-1-task-and-acceptance-checks).

Let the user select a folder, match moved JPEG and PNG originals by their saved SHA-256 hashes, review matches and confirm them. Keep unresolved images visible through their embedded previews. A same-name file with different bytes must never silently replace the selected original.

### Phase 1 priorities

1. Professional photo management
2. Original photo linking and relinking
3. Missing photo detection and recovery
4. Folder-based photo import
5. Background image processing
6. EXIF orientation handling
7. Thumbnail and preview caching
8. SQLite local project catalogue
9. Non-destructive project editing
10. Versioned project file format
11. Autosave and crash recovery
12. Project backup and restore
13. Memory and performance optimisation
14. Large wedding album project support

## Project vision

Build a professional, fast and commercially viable wedding album designer. Use the documented SmartAlbums and AR-Album workflow findings as references for independently implemented features.

Prioritise responsive desktop performance, offline operation, professional photography workflows, non-destructive editing, original image protection and high-quality album layouts. Plan for future AI-assisted design, print-ready exports, shared Ultimate Retoucher backend integration and independent UR-Album licensing.

## Development rules

- Continue the existing application and preserve its working functionality.
- Keep the existing UR branding and shared design system.
- Maintain backward compatibility with version 1 `.uralbum` projects.
- Never overwrite or damage original photographs.
- Keep the renderer sandboxed. Keep file access under the control of the Electron main process.
- Keep image processing off the UI thread where practical.
- Use modular, maintainable architecture.
- Implement working features. Avoid placeholder controls and non-functional buttons.
- Leave unrelated Retoucher, website, admin portal and backend functionality unchanged.
- Stay on `feature/ur-album-desktop`. Do not merge into `main` or deploy to production.

## Testing and documentation

After each milestone, run the existing automated tests and add tests for new functionality. Verify the application inside Electron, including project saving and reopening. Check performance and memory usage.

Update the development roadmap and AI agent handoff document. Record completed work, changed files, test results, limitations and remaining tasks.

## Working method

Work autonomously through Phase 1 in manageable milestones. Resolve technical issues independently where possible. Communicate progress and important decisions in Sinhala. Keep source code and technical documentation in English.

Do not stop after creating a development plan. Run the existing application, understand the project and begin implementing Phase 1 immediately.
