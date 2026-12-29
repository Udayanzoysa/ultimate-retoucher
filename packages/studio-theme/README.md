# studio-theme

One shared look for the desktop app, the customer website and the admin console. Colours, type, spacing, corners, the Inter font, the before-first-paint script, the theme logic and the UR logos live here. This folder has no `package.json` on purpose: apps import it by relative path until `pnpm install` is allowed.

Open `preview.html` from disk to see every token and control in both themes.

## Tokens

`tokens.css` is the only place a colour, size or corner is defined. Light values sit on `:root, [data-theme="light"]`, Dark values on `[data-theme="dark"]`. The page root carries `data-theme="light|dark"`. Use `var(--color-…)` in app code, never a hex, `rgb()`, `hsl()` or colour name.

| Use | Token |
| --- | --- |
| window or page background | `--color-page` |
| navigation, sidebars, top bars | `--color-chrome` |
| cards, menus, panels, dialogs | `--color-surface` |
| inputs, secondary buttons, hover | `--color-surface-raised` |
| decorative dividers | `--color-border-subtle` |
| outlines of inputs and controls | `--color-border-control` |
| primary button | `--color-accent` + `--color-on-accent` |
| links, active tab | `--color-accent` |
| focus | 2px `--color-focus` outline, 2px offset |
| status | `--color-success`, `--color-warning`, `--color-danger`, `--color-info` (text or icon, always with a label) |
| area around a photo | `--color-photo-matte` (no filter, blend or opacity on the photo) |

Extra tokens of ours: `--color-on-danger`, `--color-overlay`, `--shadow-pop` (menus and dialogs only).

## Using it in an app

1. Import by relative path from one local file: `tokens.css`, then `fonts.css`.
2. Load `theme-init.js` as a classic script in the page head, with `data-key="<app storage key>"`. It sets `data-theme` before the first paint and never throws.
3. For the Appearance control (System, Light, Dark) use `src/theme.ts`: `browserStore(pageStorage(), key)` plus `startTheme({ store, root: document.documentElement, media: matchMedia("(prefers-color-scheme: dark)") })`. The desktop app supplies its own store.
4. Run `node scripts/sync.mjs <desktop|admin|customer>` to copy `theme-init.js` and the logo sizes into the app. `node scripts/sync.mjs --check [app]` exits 1 and lists any copy that is missing or differs. `--root DIR` points it at another frontend folder.

## Changing a colour or the font

Edit `tokens.css` (one place, both themes), then run, from `frontend`, `node --test --experimental-strip-types --disable-warning=ExperimentalWarning --disable-warning=MODULE_TYPELESS_PACKAGE_JSON "packages/studio-theme/test/*.test.ts"`. The tests pin every value and check contrast. Also update `PAGE_COLOR` in `src/theme.ts` if `--color-page` changes. For the font, replace `fonts/InterVariable.woff2` and `fonts/LICENSE.txt` (SIL OFL 1.1) and edit `fonts.css`; `--font-ui` is in `tokens.css`.

## Commands

- `node scripts/sync.mjs <app>` and `node scripts/sync.mjs --check [app]` (see above).
- `node scripts/check-colours.mjs <paths>` lists colours written outside the tokens in `.css`, `.ts`, `.tsx`, `.html` files (skips `node_modules`, `dist`, `.next`, `*.test.ts`). A line that truly needs a literal carries the comment `colour-ok: <reason>`.
- `python -I scripts/make-brand.py` rebuilds the sized logos in `brand/` from the 2048 px masters (needs Pillow).

## Places that cannot use tokens

- The browser bar colour (`theme-color`) and similar meta tags: the admin's `theme-color` metas use the two `--color-chrome` values (light and dark); the desktop window uses `PAGE_COLOR`.
- The Electron window background: set from `PAGE_COLOR[theme]` in the main process.
- Exports do not depend on the theme.

## Later: a workspace package

Once `pnpm install` is allowed: add a `package.json` here (name, `"type": "module"`, `exports` for `tokens.css`, `fonts.css`, `theme-init.js`, `src/theme.ts`), list the folder in `pnpm-workspace.yaml`, add it to each app as a `workspace:*` dependency and replace the relative imports.
