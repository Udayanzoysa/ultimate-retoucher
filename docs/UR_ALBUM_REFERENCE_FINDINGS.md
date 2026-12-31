# UR-Album reference findings

**Scope** · Static inspection of the two supplied Windows installers and the matching installed SmartAlbums application. This note records product design evidence. No reference installer or reference application was launched. Only UR-Album was run. No third-party source, template files, icons or photos are bundled in UR-Album.

## Inputs and reproducibility

| ID | Observed artifact | SHA-256 |
| --- | --- | --- |
| S1 | SmartAlbums-2026.12.2-x64.exe · 247,059,320 bytes · x86 PE setup wrapper · Inno Setup text at byte 70,156 | `1e3e80efea254bad22fb467468ca3f13f60186f4d6459cc5dd421fd50b113e07` |
| S2 | Installed SmartAlbums.exe · 80,133,072 bytes · x64 PE · version 2026.12.2.0 | `2206afebf2d9f25306a27e48b1fa0c69f3518c4c20fa5969834d2cdc769bdeb9` |
| A1 | AR-ALBUM-Windows.exe · 489,664,000 bytes · x64 PE setup wrapper · version 6.11.0.0 | `b41151fd81dd3972f969b593485f40da16002f4bc22ddfcc1656705cd9834745` |
| A2 | resources/app.asar in A1 · 29,493,328 bytes · package.json reports 6.11.0 and main.js | `88f00be4ce8c901a83dfb5c9b8507deb8cb05df93c12c79ae8ed4ebb359fd29c` |

The installed SmartAlbums application was selected by name and matching product version under Program Files. This is a separate observation from the setup file. The application inside S1 was not extracted or proved byte-identical to S2. Installer architecture alone is insufficient to identify the editor architecture.

The AR installer contains a ZIP archive starting at byte 7,956,704. The end-of-central-directory record starts at 489,345,559. Parsing that archive yielded 4,734 entries. Only the application archive was read out for the REA inspection. The ASAR inventory was complete at the container level. A focused REA JavaScript analysis parsed nine selected files with zero parse failures and 213 files outside the selection. A separate local pass read the ASAR file index, manifest and selected renderer labels, without evaluating the scripts. Runtime behaviour is unknown.

## Findings ledger

| Question | Observed evidence | Confidence and limit | Decision |
| --- | --- | --- | --- |
| How might SmartAlbums constrain a draft? | S2 at 0x255cae0 has AutoBuildDialogController and adjacent labels for image count, spread count, progress, cancellation and per-spread bounds. See S3. | High for the labels, medium for user workflow. The ranking algorithm is unknown. | Support a quick draft, then add optional lower and upper density bounds, preview and cancel. |
| How does SmartAlbums represent design tools? | S2 at 0x2544fb4 has template saving, text, guides, page side, empty frame and missing-image indicators. See S4. SpreadPatternsModel was found at 0x2543e20. | High for strings, medium for the workflow. | Add editable frame templates with placeholder slots, plus explicit source-version tracking. |
| How should physical print rules be modelled? | S2 at 0x2545224 has inside bleed, safe-zone and size-without-bleed names. See S5. Nearby application resources include the print_album_properties database filename, libraries, and Adobe RGB, ProPhoto and sRGB profile files. | High for names and file presence. No colour transform or lab profile was validated. | Keep trim, fold, safe area, ICC and output policies separate. Validate using the studio’s own lab. |
| Does SmartAlbums indicate proofs and exports? | Local S2 byte scan found LegacyProofingPdfSpreadsWriter at 0x253f1a0, SAExportManager at 0x253f888 and proofing panel names near 0x254715f. | Medium for intended functions. Service and output availability were not tested. | Separate review copies from production files. |
| What is AR ALBUM built with? | A2 includes Electron preload and main files. Selected analysis includes preload, folder bins, import, backups, save checks, proof video, external editors, layout lookup and raw-file handling. See A3. | High for packaged modules, partial for relationships across them. | Use the existing local Electron runtime with a narrow bridge. |
| How does AR ALBUM organise wedding work? | A2 renderer/js/autobuild-ui.js labels include event naming and camera clock adjustment. autobuild.js and layoutgen.js identify multiple styles. folderbins.js mentions XMP rating and label. photolinks.js has missing, moved and edited photo prompts. | Medium for intended interactions. No evidence of a specific AI model or scoring equation. | Prioritise folders, used-state filters, events, orientation and deliberate relinking. |
| What manual features should follow? | A2 renderer/js/designer.js, layers.js, mytemplates.js and albumpages.js expose names related to alignment, layout reuse, ordering, groups, locks, backgrounds and template exchange. | Medium for user actions. No reusable template geometry was taken. | Build a UR-owned layer model and gallery of original layouts. |
| Which output paths matter? | A2 renderer/js/psdwrite.js includes layer and flattened-output indicators. proofvideo.js refers to H.264 availability. proof-flat.js mentions covers and page turning. clientselect.js mentions imported picks. | Medium for intended features. Output fidelity, supported devices and online services remain unknown. | Build JPEG review first, qualify TIFF and PSD separately, defer video and hosted review. |

## REA evidence index

Use the full record IDs below with the same REA investigation or its local checkpoint. Byte offsets are file offsets in the observed artifact. Labels are evidence of content, not proof of execution.

| Label | Operation | Evidence ID |
| --- | --- | --- |
| S1 | PE resource inventory | `ev_6d85bf0a9a6f47d195f57417e14b390dca8a8811187a30d484ff3be6fb134b6d` |
| S3 | S2 Auto-build window, 460 bytes | `ev_01a27f7b8e65c863b82176e7d252795fe78f60fca6a13e86ef3965dd544a8371` |
| S4 | S2 template window, 460 bytes | `ev_38ef6ac810c878bde7daecf9e8181781186bdca4c430b3d2b11ae146fb59f137` |
| S5 | S2 print window, 460 bytes | `ev_1f87b8dda97e4b3338cb850e356e394c85e47f87d84d1cd9e90ace1c976cf75d` |
| A1 | PE resource inventory | `ev_314b27f8a7b4eeb463f78caac5d184a4c3b4d9143002d2801e7bbb01bb8fff9d` |
| A2 | ASAR inventory | `ev_07302124dab7e32f83feff4628c532d9f8adb38cd39ded9bcc00dc59728c01bd` |
| A3 | Focused static JavaScript analysis | `ev_898871eb5f9cadb96767c790ba9d5a3e4016d59315ccbb292f28f5498ec87a80` |

## Coverage

**Answered** — File identity, application packaging, the broad feature map, blueprint comparison and a working independent implementation of the initial workflow.

**Partial** — The reference workflows are inferred from static data. REA opened S2 with Ghidra 12.2. The first native import exceeded the 330-second provider budget. The retry used a 700-second provider budget, but the MCP client stopped waiting after 450 seconds. No completed native query was present in the retained evidence. The direct file windows above were captured independently of the native provider. No Ghidra pseudocode is claimed.

**Unresolved** — Exact internal procedures, runtime behaviour, format compatibility, print fidelity and feature availability for a particular account. Reference code and proprietary project formats are unnecessary for the proposed independent implementation.

[Back to development roadmap](UR_ALBUM_ROADMAP.md)
