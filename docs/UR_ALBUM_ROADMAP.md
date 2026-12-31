# UR-Album development roadmap

**31 December 2026 · Windows desktop · Internal preview 0.1.0**

The first delivery is a standalone wedding album editor inside the Ultimate Retoucher workspace. It covers local composition and review. The next milestone is a recoverable project linked to original photos. That milestone comes before any promise of print quality.

[App and launch notes](../apps/album-desktop/README.md) · [Reference findings and limits](UR_ALBUM_REFERENCE_FINDINGS.md) · [Agent handoff](UR_ALBUM_HANDOFF.md) · [Printable brief](UR_ALBUM_ROADMAP.pdf)

## Product workflow

1. Start a project named for the couple. Choose a lab and full spread size, then import graded originals or selected Retoucher results. Group the shoot by event, such as preparation, ceremony, portraits and reception.
2. Select the images for each part of the day. Work manually or generate a draft within a target spread count. Preserve chronology. Mark hero shots, lock approved pages and show unused images.
3. Edit the album as a sequence. Switch to one spread for crop, background, text, frame, mask and layer work. Changing the layout should preserve image choices and support undo.
4. Review a client proof. Collect comments against a specific spread and revision. After approval, preflight the same revision, render from the chosen originals and verify every output file.

The steps above describe the product target. The table below identifies what works today.

## Blueprint traceability

Source documents are *Ultimate Retoucher Revised Development Blueprint v2.0*, §§3.15 and 5.7, OD-47, and the project’s December Phase 1 plan. The blueprint originally deferred detailed Album work. The new request starts a separate desktop track now. The commercial model and Retouch release gates remain unchanged.

| Requirement | In 0.1.0 | Remaining before the requirement is met |
| --- | --- | --- |
| FR-ALB-001 · independent paid module | Own Electron entry, Windows executable and local project. No changes to Retoucher login or billing. | Add the Album entitlement and test grant, renewal, expiry, revocation and isolation from Retouch. |
| FR-ALB-002 · projects and manual design | Import, used filter, five spread sizes, four layout choices, drag and drop, crop, frame spacing, paper, caption, history, preview, spread operations and save/reopen. | Folder bins, freeform layers, arbitrary text and frames, single pages, covers, recovery, custom templates and full-resolution sources. |
| FR-ALB-003 · assisted design | A deterministic first draft from unused photos, in import order. | Event grouping, variable density, target spread count, hero weighting and fold protection. Evaluate optional AI with photographer-rated examples. |
| FR-ALB-004 · optional TIFF retouch | No external processing or charges. | Explicit photo version exchange first. Decide the page billing unit, consent and quality threshold before any composed-spread job. |
| FR-ALB-005 · print | Spread proportions and a visual fold guide. Current JPEG is a proof. | Lab presets, safe and bleed guides, physical units, original-resolution rendering, ICC workflow and approved PDF output. |
| Phase 1 · chosen photo version | Embedded JPEG previews with original file hashes prevent silent changes when a source changes. | Verified relink, immutable version IDs, local revisions, manual replacement and a cross-app hand-off. |

## What the two references contribute

The design uses the observed workflows as product ideas. All app code, layout rules and the project format are independent. See the evidence ledger for the strength of each inference.

| Design area | SmartAlbums evidence | AR ALBUM evidence | UR-Album plan |
| --- | --- | --- | --- |
| Draft generation | Progress, image-count bounds and spread-count event names | Build controls, multiple styles, event names and two-camera time adjustment | Score crop loss now. Add optional event boundaries and target length, with a dry run before changing an album. |
| Navigation | Spread, template and page-side identifiers | Album page strip and focused spread designer | Keep a persistent strip. Add page mode, cover mode and locks. |
| Organisation | Indicators for missing images | Folder bins, editable photo links, client picks and relinking | Local cache, used count, verified relink and deliberate selection of newer edits. |
| Design tools | Template saving, text and guide managers | Masks, groups, layer visibility and reusable layouts | Save original layout recipes and support reversible edits to individual frames. |
| Delivery | Bleed, safe zones, proofing and export names, plus colour profiles | Layered PSD, selectable output and video-proof code paths | Separate proofs from production. Qualify JPEG and TIFF first, then PSD, PDF and review links. |

## Delivery sequence

### 0 · Working prototype delivered

Use **Choose photos → Auto-build from unused → Preview → Save as → Export proof**. A project embeds reduced JPEG copies and remembers each original's SHA-256. No original paths are read on reopen. The editor runs offline and does not consume Retouch credits.

**Scope** — 120 photos, 50 MiB per input, a 96 MiB file, six frames per spread and 500 spreads. Page size selects proportions. The proof is 2400 pixels wide regardless of physical size. There is no autosave. PNG transparency is flattened.

**Verified** — Unit checks cover geometry for all 120 combinations of size, frame count and style, order, layout scoring and malformed project data. An Electron test uses four UR brand images, with simulated native file choices. It exercises drag, auto-build, crop, caption, photo order, duplicate, move, delete, undo, redo, preview, save, new, reopen, proof size, refusal to overwrite a JPEG and rejection of an unsupported project version. The Windows executable also passed this test. A second packaged test loaded 120 distinct 420 × 600 or 600 × 420 JPEG fixtures into 30 spreads, checked duplicate and over-limit skips, verified saved order and reopening, re-imported the proof and compared source hashes. A full wedding shoot, print lab and commercial server have not been tested.

### 1 · Make real wedding projects recoverable

- Move import and image decoding off the Electron main thread. Use bounded jobs for EXIF orientation, dimension checks, hashes, previews and thumbnails. Add cancellation and partial failures.
- Introduce a versioned project manifest with stable project, spread, frame and asset-version IDs. Keep relative source hints, checksums and an optional portable source folder. Migrate v1 without discarding its previews.
- Store local catalogue data and recovery journals in SQLite. Cache thumbnails separately, virtualise the photo bin and strip, and keep the project portable without machine-specific cache files.
- Add **Find missing photos**, **Locate folder**, **Use newer edit** and **Restore revision**. Match the content hash before relinking a file. If bytes differ, require a new selected version. Preserve the previous link.
- Save by temporary file and atomic replacement. Add autosave, rotating backups and recovery after a forced shutdown. Opening a document must never grant arbitrary access to external paths.

**Exit test** — On a named studio PC, import 500 mixed-orientation photos, reopen 30 spreads offline, move the source folder, relink it and restore a prior edit. Compare hashes of all originals before and after. Log peak memory, time to first thumbnail, total import time and p95 interaction latency. Proposed targets are first thumbnails within two seconds on a local SSD and p95 under 100 ms for cached edits. Confirm the hardware and baseline before committing to targets.

### 2 · Complete the manual designer

- Separate page, spread and cover definitions. Add custom dimensions, unit conversion, gutters, guides, snap, alignment, distribution, multi-select and duplicate across pages.
- Add moveable photo frames, text, solid shapes, backgrounds and masks. Provide a layer stack, lock, hide, groups, z-order, copy style and a font fallback warning.
- Add a reusable template library with blank slots, crop rules and preview thumbnails. Start with original templates for portraits, family groups, panoramic ceremonies and detail sequences.
- Support project-level undo, spread locking and shortcuts. Preserve the current side-by-side overview and single-spread editing workflow.

**Exit test** — Build and reopen a cover plus 20 spreads. Move, lock, duplicate and delete pages. Check every frame and label against a reference rendering after undo, save and reopen. A template must load without carrying the previous client's photographs.

### 3 · Automate a first draft without losing control

The current engine scores four generated frame arrangements. For each frame it computes the visible fraction after proportional cover cropping. Its score is the sum of these fractions plus half the smallest fraction. This favours layouts with fewer severe crops. It preserves order and makes no judgement about faces.

Next, let the designer group by event, correct camera clock differences, choose a total spread count, set minimum and maximum photos per spread and flag hero images. Rank candidate sequences by crop, fold conflicts, rhythm and chapter boundaries. Let the designer regenerate only unlocked spreads and undo the entire operation. Keep AI-assisted selection and storytelling optional until an evaluation shows clear improvement.

**Exit test** — Compare against 10 consented wedding sets. Track manual replacement count, crop fixes, missed hero shots and time to first acceptable draft. Reject a build that loses selected photos, duplicates them unexpectedly, changes a locked spread or creates an impossible page count silently.

### 4 · Qualify production export

- Obtain a real print lab specification. Record trim, binding, gutter, bleed on each edge, safe zone, cover wrap, spine, page naming, ICC, accepted file formats and resolution. A 24 × 12 inch spread at 300 ppi is 7200 × 3600 px before bleed. This is a calculation example, not a lab preset.
- Render full-resolution sources in a separate local worker. Share geometry with the preview. Preserve originals, resolve EXIF rotation, handle embedded profiles and preflight missing assets, low effective PPI, text overflow and fold risks.
- Export selected spreads or single pages to numbered JPEG/TIFF files with a job report. Add layered PSD only after testing masks and text transfer into Photoshop. Qualify a print-ready PDF variant only for labs that specify it.
- Keep watermarked proofs, production files and source packages separate. Support cancellation, safe retry and per-file failure reporting.

**Exit test** — Compare geometry with approved reference spreads at print size. Check dimensions, page order, trim, ICC tags and effective resolution. Obtain a physical sample from the target lab before advertising print readiness.

### 5 · Connect the shared platform before paid release

Reuse Django accounts and the customer/admin portals. The current desktop licence verifier expects `ur-desktop`. The inspected backend route lists do not establish support for Album activation. Confirm which server owns desktop sign-in before implementing this integration. Never treat an existing Retouch licence or wallet balance as an Album purchase.

| Proposed contract | Owner and behaviour |
| --- | --- |
| GET /api/v1/me/entitlements/ | The server returns product, state and expiry for the signed-in user. Include a distinct ur-album grant. |
| Desktop activation and renewal | Enforce account, device and product scope on the server. Keep any offline access policy independent from Retouch. Store product state separately. |
| Explicit photo hand-off | Pass only the selected image version and metadata after user action. Persist a new album revision when the designer chooses a different result. |
| Optional review links | Upload approved proofs only after opt-in. Scope comments to revision and spread, with revocation and expiry. |

These are proposals. The preview does not call them. Keep project content local by default. Retouch individual photos before layout where practical. Leave composed-page retouch disabled until the cost unit, retry policy and effect on already-paid photos are resolved.

**Exit test** — Verify all four account combinations of Album and Retouch access. Granting or revoking one must leave the other unchanged. Local design operations must create zero AI credit transactions. Test activation expiry, offline recovery and failed payments. Run a signed Windows installer, update and rollback on a clean machine.

### 6 · Optional studio extensions

Evaluate review links, client picks, slideshows, MP4 proofs and additional operating systems after projects and exports are reliable. Keep Thank You Card and Smart Culling separately scoped. Do not force an upload or AI call to enable local design.

## Decisions for the first lab pilot

| Decision | Current working choice | What settles it |
| --- | --- | --- |
| OD-47 surface | Separate Windows desktop app | Current user request |
| First release | Offline composition, recovery and verified lab export | Studio acceptance test with real albums |
| Physical dimensions | Demonstration spread sizes only | One target lab’s production sheet and sample |
| Price and offline access | Independent entitlement, terms open | Founder-approved pricing and device policy |
| Page retouch | Disabled | Explicit unit, quality trial and duplicate-charge controls |
| Delivery dates | No fixed estimate yet | Measure the recovery and rendering work on the target PC first |
