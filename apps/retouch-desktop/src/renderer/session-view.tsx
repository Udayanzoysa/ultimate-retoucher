import { resolveSelection } from "../shared/selection.ts";
import { useEffect, useLayoutEffect, useReducer, useRef, useState, type ReactNode } from "react";
import type { AppState, PhotoView } from "../shared/contract.ts";
import type { RetouchSettings } from "../shared/retouch.ts";
import type { EngineId } from "../shared/catalogue.ts";
import { isCloudTool } from "../shared/cloud-tools.ts";
import { photoCount, settle, type Act } from "./app.tsx";
import { AccountPanel, AccountStatus } from "./account-panel.tsx";
import { lockedWords, toolsLocked } from "./account-state.ts";
import { appliedLine, applyTargets } from "./apply-words.ts";
import { sameCloud, sameValues, type ToolValues } from "./cloud-state.ts";
import { EngineChoice, useEngineFacts } from "./engine-choice.tsx";
import { ExportDialog } from "./export-dialog.tsx";
import { ExportQueue } from "./export-queue.tsx";
import { HAND_TOOL, isShowChangesKey, maskBytes, showModeOf, sizeKey, spaceShowsBefore, stepSize, StrokeQueue } from "./hand-input.ts";
import { columnsOf, PhotoGrid } from "./photo-grid.tsx";
import { PhotoDetails, PhotoInfo } from "./photo-info.tsx";
import { NOTHING, only, opened, picked, range, type PickHow, type Selection } from "./photo-selection.ts";
import { RESULT_VIEW, viewFor, viewWords } from "./original-view.ts";
import { OpenPhoto, type Box, type SettingsEdit } from "./photo-view.tsx";
import { EMPTY_HISTORY, forget, forgetPlaces, push, reframed, sameSettings, undoOrRedo, withoutPlaces, type Framings, type History } from "./retouch-history.ts";
import { START_SIZES, type HandMode, type HandSizes } from "./marks.ts";
import { useMenu } from "./menu-commands.ts";
import { sessionMenu } from "./menu-state.ts";
import { EditorIcon, EditorRail } from "./editor-rail.tsx";
import { RawHistogram } from "./raw-histogram.tsx";
import { rawPreviewFilter } from "./raw-preview-filter.ts";
import { RawSection, useRaw } from "./raw-panel.tsx";
import { DEFAULT_RETOUCH } from "../shared/retouch.ts";
import { panelModel, parseRecipe, recipeFromModel, sameRecipe, upgradeRecipe, type RawRecipeV2 } from "../shared/raw.ts";
import { nearestColorBand, type ColorBand } from "../shared/raw-stage-b-color.ts";
import { RawCropDialog } from "./raw-crop-dialog.tsx";
import { leftOutLine, newRaw } from "./raw-left-out.ts";
import { canSampleRawScreen, pickAllowed } from "./raw-pick.ts";
import { adjustCurveAtTone, DEFAULT_CURVE } from "../shared/raw-curve.ts";
import { screenColorSample, screenCurveTone } from "./raw-curve-target.ts";
import type { ColorTarget } from "./raw-stage-b-color-panel.tsx";
import { usesNeutral } from "./raw-state.ts";
import { useRawPick } from "./use-raw-pick.ts";
import { RetouchPanel, type PanelRow } from "./retouch-panel.tsx";
import { COMPARE_LARGEST, eyesOf, eyesViewport, NO_PAN, zoomToEyesState, type Compare, type Held } from "./compare-state.ts";
import { EYE_WORDS } from "../shared/eyes.ts";
import { NameField, useFileDrop } from "./sessions-screen.tsx";
import { SkinLooks, useSkinMask } from "./skin-mask-panel.tsx";
import { viewOf } from "./skin-state.ts";
import { ShowChangesToggle, ViewBar } from "./view-bar.tsx";
import { fitScale, largestScale, scaleOf, zoomable, zoomIn, zoomOut, zoomText, type Zoom } from "./zoom.ts";
import { ZoomControls } from "./zoom-controls.tsx";

const { retouch } = window;

type Session = NonNullable<AppState["current"]>;
const STEPS: Record<string, "back" | "on" | "up" | "down"> = { ArrowLeft: "back", ArrowRight: "on", ArrowUp: "up", ArrowDown: "down" };

/** Keys typed into a field, or while a dialog is open, are not the grid's. A checkbox takes only Space (`takesSpace`). */
function belongsElsewhere(target: EventTarget | null): boolean {
  if (document.querySelector("dialog[open]")) return true;
  return target instanceof Element && target.closest("input:not([type='checkbox']), textarea, select, [contenteditable='true']") !== null;
}

const TEXT_INPUTS = new Set(["text", "search", "email", "url", "tel", "password", "number"]);
/** Focus where text is typed: its own Undo and Space stay there. */
function typesText(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  if (target.closest("textarea, [contenteditable]:not([contenteditable='false'])")) return true;
  return target instanceof HTMLInputElement && TEXT_INPUTS.has(target.type);
}
/** Focus on which Space has its own use (a button, a switch, a list), or types. A slider is not one: Space shows Original. */
function takesSpace(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  return typesText(target) || target.closest(
    "button, select, summary, a[href], input[type='checkbox'], input[type='radio'], [role='switch'], [role='button']",
  ) !== null;
}

/** A change of a photo's tools on its way to the main process: shown until a state that follows the reply arrives. */
type Pending = { values: ToolValues; token: object; done: boolean };

function BackIcon() {
  return (
    <svg className="icon" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true" focusable="false">
      <path d="M10 3 5 8l5 5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/**
 * One session: the top bar, the photos (a grid, or a strip under the open photo), the photo's info on the grid or the
 * Retouch panel in the photo view, and the export queue. A Lightroom session takes photos only from Lightroom: a drop
 * there starts a new session, and its photos offer no Find…. Undo and Redo cover every retouch change of the session.
 */
export function SessionView({ state, session, act, children }: { state: AppState; session: Session; act: Act; children: ReactNode }) {
  const { photos } = session;
  const lightroom = session.kind === "lightroom";
  const [selection, setSelection] = useState<Selection>(NOTHING);
  const [openId, setOpenId] = useState<string | null>(null);
  const [renaming, setRenaming] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [panelHidden, setPanelHidden] = useState(false);
  // A single photo needs no strip; the choice is kept from then on.
  const [stripHidden, setStripHidden] = useState(photos.length === 1);
  // The zoom is kept when another photo opens; the box is the open photo's stage, or Compare's first pane (`pane`), in
  // CSS pixels. The pan is held here for the open photo, so the Before and After panes of Compare share it.
  const [zoom, setZoom] = useState<Zoom>({ mode: "fit" });
  const [box, setBox] = useState<(Box & { pane: boolean }) | null>(null);
  const [compare, setCompare] = useState<Compare>({ on: false });
  const [held, setHeld] = useState<Held>({ id: "", scale: 1, ...NO_PAN });
  // Zoom to eyes waits for Compare's pane to be measured, then frames the eyes once.
  const [wantEyes, setWantEyes] = useState(false);
  const gridRef = useRef<HTMLDivElement>(null);
  const [accountOpen, setAccountOpen] = useState(false);
  // Retouch: changes on their way to the main process, a drag's live values, Undo (in memory, this session only), and
  // Original by the button or while Space is held.
  const pending = useRef(new Map<string, Pending>());
  const [, repaint] = useReducer((n: number) => n + 1, 0);
  const [live, setLive] = useState<{ photoId: string; values: ToolValues } | null>(null);
  const history = useRef<History<ToolValues>>(EMPTY_HISTORY);
  // Hand spots, marks and the painted mask lie on the photo as it was framed when they were made: once it is framed anew, Undo leaves them out.
  const framings = useRef<Framings>(new Map());
  useLayoutEffect(() => {
    const now = reframed(framings.current, photos);
    framings.current = now.framings;
    if (now.changed.length > 0) {
      history.current = forgetPlaces(history.current, now.changed, (values) => ({ ...values, retouch: withoutPlaces(values.retouch) }), sameValues);
    }
  }, [photos]);
  // The hand mode that is on and the hand modes' sizes; the row open in the panel; Show changes; and whether the last
  // Volume brush stroke could not be saved (its row says so until a stroke is saved or the mode is left).
  const [handMode, setHandMode] = useState<HandMode>(null);
  const [handSizes, setHandSizes] = useState<HandSizes>(START_SIZES);
  const [openRow, setOpenRow] = useState<PanelRow | null>(null);
  const [showChanges, setShowChanges] = useState(false);
  // The photo whose last Volume stroke could not be saved, and the mask a photo's settings name that could not be read.
  const [strokeFailedFor, setStrokeFailedFor] = useState<string | null>(null);
  const [maskMissing, setMaskMissing] = useState<{ photoId: string; name: string } | null>(null);
  // What the last Apply to other photos did, for the photo it was made from, until that photo's tools change.
  const [applied, setApplied] = useState<{ photoId: string; line: string } | null>(null);
  const [chosenView, setChosenView] = useState(RESULT_VIEW);
  const [spaceHeld, setSpaceHeld] = useState(false);

  const open = photos.find((photo) => photo.id === openId) ?? null;
  const editingRaw = open?.rawWorkspace?.editing === true;
  const [rawRowOpen, setRawRowOpen] = useState(true);
  const [rawTransition, setRawTransition] = useState<string | null>(null);
  const rawBusy = rawTransition !== null;
  const [leaveRaw, setLeaveRaw] = useState<(() => void) | null>(null);
  const leaveRawDialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = leaveRawDialog.current;
    if (!dialog) return;
    dialog.showModal();
    return () => dialog.close();
  }, [leaveRaw]);
  // Another photo opens in Result: set while rendering, so it is never drawn in the last photo's Original first.
  const view = viewFor(chosenView, open?.id ?? null);
  if (view !== chosenView) setChosenView(view);
  const { engine } = session;
  const { facts, refresh } = useEngineFacts(state.account);
  const [checkingEngine, setCheckingEngine] = useState(false);
  // Previews, hand tools and masks are of our own engine: with Retouch4me Cloud the photo shows as it is.
  const ownEngine = engine === "local";
  const kept = (photo: PhotoView): ToolValues => pending.current.get(photo.id)?.values ?? { retouch: photo.retouch, cloud: photo.cloudTools };
  // The open photo's settings as shown and drawn, and its tools when the main process has them for this photo.
  const openValues = open && (live?.photoId === open.id ? live.values : kept(open));
  const openSettings = openValues && openValues.retouch;
  const openTools = open && !editingRaw && ownEngine && state.tools?.photoId === open.id ? state.tools : null;
  const premium = ownEngine ? undefined : open?.premiumPreview;
  const premiumUrl = premium?.url ?? null;
  const [premiumStarting, setPremiumStarting] = useState(false);
  const premiumWorking = premiumStarting || premium?.status === "working" || premium?.status === "waiting";
  const premiumTools = !!(open && resolveSelection(open.retouch, open.cloudTools, "retouch4me").tools.length);
  const processPremium = async () => {
    if (!open || !premiumTools || editingRaw || premiumWorking || pending.current.has(open.id)) return;
    setPremiumStarting(true);
    try {
      setChosenView({ photoId: open.id, original: false });
      await act(retouch.processPremium(open.id));
    } finally {
      setPremiumStarting(false);
    }
  };
  const canCompare = open !== null && !editingRaw && open.status === "ready" && (ownEngine || premiumUrl !== null);
  // While Skin Mask is open its view takes the place of Result, Original and Show changes, which keep their choices for
  // when it closes. Opening it ends the hand mode, as opening another tool does: the hand tool's row closes (RetouchPanel).
  const skinOpen = open !== null && !editingRaw && ownEngine && openRow === "skinMask";
  const expandedTool = openRow === null || openRow === "skinMask" || openRow === "raw" || isCloudTool(openRow) ? null : openRow;
  const skin = useSkinMask(open, skinOpen, act);
  const raw = useRaw(open, act);
  const readyPreview = useRef<{ id: string; url: string; recipe: RawRecipeV2 } | null>(null);
  const stored = raw.raw;
  if (editingRaw && open?.screenUrl && stored?.state === "ready" && !stored.newer && stored.recipe.v === 2) {
    readyPreview.current = { id: open.id, url: open.screenUrl, recipe: stored.recipe };
  } else if (!editingRaw || readyPreview.current?.id !== open?.id) {
    readyPreview.current = null;
  }
  const rawScreenUrl = readyPreview.current?.url ?? open?.screenUrl;
  const rawFilter = readyPreview.current && raw.shown && rawPreviewFilter(readyPreview.current.recipe, raw.shown.recipe);
  const rawDirty = editingRaw && !!open?.rawWorkspace?.hasApplied
    && (open.rawWorkspace.dirty === true || !!(raw.raw && raw.shown && !sameRecipe(raw.raw.recipe, raw.shown.recipe)));
  const rawPickAllowed = pickAllowed({ row: editingRaw && rawRowOpen ? "raw" : null, panelHidden, handMode, compare: compare.on });
  const rawPick = useRawPick(open, raw, rawPickAllowed);
  const [curvePhoto, setCurvePhoto] = useState<string | null>(null);
  const [colorPick, setColorPick] = useState<{ photoId: string; mode: NonNullable<ColorTarget["mode"]>; message: string } | null>(null);
  const [colorBand, setColorBand] = useState<ColorBand>("red");
  const [crop, setCrop] = useState<{ photoId: string; key: string; recipe: RawRecipeV2 } | null>(null);
  const cropUrl = open?.cropUrl ?? open?.screenUrl;
  const rawBase = raw.raw?.recipe;
  const cropReady = !!(editingRaw && !rawBusy && cropUrl && raw.raw?.state === "ready" && raw.raw.recipeKey && rawBase && raw.shown &&
    !raw.raw.newer && !raw.framingLocked && sameRecipe(rawBase, raw.shown.recipe));
  const cropActive = crop && cropReady && crop.photoId === open?.id && crop.key === raw.raw?.recipeKey;
  raw.openCrop = cropReady ? () => {
    if (!open || !raw.raw || !rawBase || !raw.raw.recipeKey) return;
    const recipe = rawBase.v === 2 ? rawBase : upgradeRecipe(rawBase, raw.raw.wb, raw.raw.upgradeExposure);
    if (!recipe) return;
    rawPick.end();
    setCurvePhoto(null);
    setColorPick(null);
    setCrop({ photoId: open.id, key: raw.raw.recipeKey, recipe });
  } : undefined;
  useEffect(() => { if (crop && !cropActive) setCrop(null); }, [crop, cropActive]);
  const enterRaw = async (photo: PhotoView) => {
    if (!photo.raw || rawBusy) return;
    setRawTransition(photo.id);
    setHandMode(null);
    setCompare({ on: false });
    setChosenView(RESULT_VIEW);
    setRawRowOpen(true);
    setPanelHidden(false);
    try {
      return (await act(retouch.beginRawWorkspace(photo.id))).ok;
    } finally {
      setRawTransition(null);
    }
  };
  const finishRaw = async (discard: boolean) => {
    if (!open || rawBusy) return;
    setRawTransition(open.id);
    try {
      const flushed = await rawPick.flush();
      if (flushed.ok) return (await act(retouch.finishRawWorkspace(open.id, discard))).ok;
    } finally {
      setRawTransition(null);
    }
  };
  const resolveLeave = async (discard: boolean) => {
    if (await finishRaw(discard)) {
      setLeaveRaw(null);
      leaveRaw?.();
    }
  };
  const selectTool = (row: PanelRow | null) => {
    setOpenRow(row);
    if (row === "skinMask") setCompare({ on: false });
  };
  const navigate = (next: () => void) => {
    if (rawBusy) return;
    if (rawDirty) setLeaveRaw(() => next);
    else next();
  };
  const selectRail = (row: PanelRow) => {
    if (!open || rawBusy) return;
    if (row === "raw") {
      if (!editingRaw) void enterRaw(open);
      return;
    }
    if (!editingRaw) {
      selectTool(openRow === row ? null : row);
      return;
    }
    if (!open.rawWorkspace?.hasApplied || rawDirty) setLeaveRaw(() => () => selectTool(row));
    else void finishRaw(false).then((ok) => { if (ok) selectTool(row); });
  };
  const toggleRawPick = () => {
    setCurvePhoto(null);
    setColorPick(null);
    setHandMode(null);
    setCompare({ on: false });
    rawPick.toggle();
  };
  // In Compare the Before and After buttons are off and keep their choice; Space still shows Before in the After pane.
  // The picture shown: the button's choice, or Original while Space is held. In Compare the button is off and keeps its
  // choice, and Space shows the Before picture in the After pane.
  const showBefore = canCompare && !skinOpen && ((view.original && !compare.on) || spaceHeld);
  // The button's words are those of the choice a click changes, also while Space is held.
  const viewButton = viewWords(view.original);
  const curveAllowed = rawPickAllowed && !cropActive && canSampleRawScreen(open, raw.shown) && !showBefore;
  const curveOn = curvePhoto !== null && curvePhoto === open?.id && curveAllowed;
  useLayoutEffect(() => {
    if (!curveOn && curvePhoto !== null) setCurvePhoto(null);
  }, [curveOn, curvePhoto]);
  const curveTarget = { on: curveOn, can: curveAllowed, onToggle: () => {
    rawPick.end();
    setColorPick(null);
    setCurvePhoto(curveOn ? null : open?.id ?? null);
  } };
  const colorMode = curveAllowed && colorPick?.photoId === open?.id ? colorPick?.mode ?? null : null;
  useLayoutEffect(() => {
    if (!colorMode && colorPick) setColorPick(null);
  }, [colorMode, colorPick]);
  const colorTarget: ColorTarget = {
    mode: colorMode, can: curveAllowed, band: colorBand, onBand: setColorBand, message: colorPick?.message ?? "",
    onToggle: (mode) => {
      rawPick.end();
      setCurvePhoto(null);
      setColorPick(mode === colorMode || !open ? null : { photoId: open.id, mode, message: "" });
    },
  };
  const pickPhotoColor = (x: number, y: number, image: HTMLImageElement) => {
    if (!colorMode || !colorPick || !raw.shown) return;
    const sample = screenColorSample(image, x, y);
    if (!sample) {
      setColorPick({ ...colorPick, message: "Choose an area with visible color." });
      return;
    }
    if (colorMode === "hsl") {
      setColorBand(nearestColorBand(sample.sampleHue));
    } else {
      const saved = raw.shown.recipe;
      const base = saved.v === 2 ? saved : upgradeRecipe(saved, raw.shown.wb, raw.shown.upgradeExposure);
      if (!base) return;
      const next = parseRecipe({ ...base, pointColor: { ...base.pointColor, ...sample, enabled: 1 } });
      if (next && !sameRecipe(base, next)) raw.change(next);
    }
    setColorPick(null);
  };
  const adjustPhotoCurve = (image: HTMLImageElement, x: number, y: number, delta: number) => {
    const tone = screenCurveTone(image, x, y);
    if (tone === null || !raw.shown) return;
    const model = panelModel(raw.shown);
    const recipe = recipeFromModel(model, { curve: adjustCurveAtTone(model.curve ?? DEFAULT_CURVE, tone, delta) });
    if (recipe) raw.change(recipe);
  };
  const focused = photos.find((photo) => photo.id === selection.focus && selection.ids.has(photo.id)) ?? null;
  // The selection, or every photo when nothing is selected; only ready photos can be exported or saved back. A RAW photo
  // needs Open in Retoucher once first: an export leaves it out, and its box says so.
  const chosen = selection.ids.size > 0 ? photos.filter((photo) => selection.ids.has(photo.id)) : photos;
  const ready = chosen.filter((photo) => photo.status === "ready" && !newRaw(photo));
  const rawLeftOut = chosen.filter(newRaw);
  // Adding photos, exporting, saving back and the account are in the app's menus.
  useMenu(sessionMenu({ lightroom, ready: editingRaw ? 0 : ready.length, rawLeftOut: editingRaw ? 0 : rawLeftOut.length, checkingEngine }), {
    "add-photos": () => void act(retouch.addPhotos(session.id)),
    export: () => { refresh(); setExporting(true); },
    "save-back": () => void act(retouch.saveBack(ready.map((photo) => photo.id))),
    "open-account": () => setAccountOpen(true),
  });

  const drop = useFileDrop((paths) => void act(retouch.dropPaths(lightroom ? null : session.id, paths)));
  const find = lightroom ? null : (photoId: string) => void act(retouch.relinkPhoto(photoId));
  /** `then` runs once the photo has opened: not when the box about Camera RAW changes is answered with Cancel. */
  const openPhoto = (id: string, byDoubleClick = false, then?: () => void) => {
    if (id === openId) return;
    navigate(() => {
      setOpenId(id);
      setSelection((now) => opened(now, id, byDoubleClick));
      then?.();
    });
  };
  // Zoom in true screen pixels, never past the screen copy: scale 1 is one photo pixel per device pixel.
  const canZoom = open !== null && zoomable(open) && box !== null;
  const fit = canZoom ? fitScale(open.width!, open.height!, box.width, box.height, window.devicePixelRatio || 1) : 1;
  // Compare magnifies to 100 % (the eye atlases are full size); the ordinary view stops where the screen copy does.
  const largest = canZoom ? (compare.on ? COMPARE_LARGEST : largestScale(open.width!, open.height!)) : 1;
  const scale = canZoom ? scaleOf(zoom, fit, largest) : null;
  const zoomBy = (direction: 1 | -1) => {
    if (scale === null) return;
    const next = direction > 0 ? zoomIn(scale, fit, largest) : zoomOut(scale, fit, largest);
    setZoom(next <= fit + 1e-6 ? { mode: "fit" } : { mode: "set", scale: next });
  };
  const zoomFit = () => setZoom({ mode: "fit" });
  const canStep = (direction: 1 | -1) => scale !== null && Math.abs((direction > 0 ? zoomIn(scale, fit, largest) : zoomOut(scale, fit, largest)) - scale) > 1e-6;
  const keepFocus = (event: { preventDefault(): void }) => event.preventDefault();
  const zoomToggle = () => setZoom(zoom.mode === "fit" && largest > fit + 1e-6 ? { mode: "set", scale: largest } : { mode: "fit" });
  const setBoxIfNew = (next: Box, pane: boolean) =>
    setBox((old) => (old && old.width === next.width && old.height === next.height && old.pane === pane ? old : { ...next, pane }));
  // Compare and Zoom to eyes: the first face's eyes, framed in the After pane, or why Zoom to eyes can't be used.
  const eyes = eyesOf(openTools);
  const eyesState = open && openTools ? zoomToEyesState(openTools, open.id) : { reason: EYE_WORDS.notPrepared };
  const toEyes = () => {
    setHandMode(null);
    setCompare({ on: true });
    setWantEyes(true);
  };
  const leaveCompare = () => {
    setCompare({ on: false });
    setHandMode(null);
  };
  useLayoutEffect(() => {
    if (!wantEyes || !compare.on || !box?.pane) return;
    setWantEyes(false);
    if (!open || open.width === null || open.height === null) return;
    const dpr = window.devicePixelRatio || 1;
    const v = eyesViewport(eyes, { width: box.width * dpr, height: box.height * dpr }, { width: open.width, height: open.height });
    if (!v) return;
    setZoom({ mode: "set", scale: v.scale });
    setHeld({ id: open.id, scale: v.scale, x: v.x / dpr, y: v.y / dpr });
  }, [wantEyes, compare.on, box]);
  const pick = (id: string, how: PickHow) => {
    const opens = openId !== null && !how.toggle && !how.range;
    if (opens) openPhoto(id);
    else setSelection((now) => picked(now, photos, id, how));
  };

  /**
   * The photo view's own keys, also from a slider (only where text is typed, or with a dialog open, they are not
   * these): in a hand mode Escape leaves it and `[` `]` change its size; C switches Show changes. True when used.
   */
  const viewKeys = (event: KeyboardEvent): boolean => {
    if (!open || document.querySelector("dialog[open]") || typesText(event.target)) return false;
    if ((rawPick.on || curveOn || colorMode) && event.key === "Escape" && !event.ctrlKey && !event.metaKey && !event.altKey) {
      setCurvePhoto(null);
      setColorPick(null);
      rawPick.end(); // before Escape closes the photo
      return true;
    }
    if (handMode !== null) {
      if (event.key === "Escape" && !event.ctrlKey && !event.metaKey && !event.altKey) {
        setHandMode(null);
        return true;
      }
      const way = sizeKey(event);
      if (way) {
        const { width, height } = open;
        if (width !== null && height !== null) setHandSizes((sizes) => stepSize(handMode, sizes, width, height, way));
        return true;
      }
    }
    if (canCompare && !skinOpen && !compare.on && isShowChangesKey(event) && !(event.target instanceof Element && event.target.closest("select"))) {
      if (!event.repeat) setShowChanges((on) => !on);
      return true;
    }
    return false;
  };

  // The keys: Ctrl or Cmd + A selects all, Escape closes or clears (after leaving a hand mode); from the photos, the
  // arrows move (Shift extends) and Enter opens.
  const latest = useRef({ photos, selection, openId, zoomable: scale !== null, zoomBy, zoomFit, viewKeys, navigate, openPhoto });
  latest.current = { photos, selection, openId, zoomable: scale !== null, zoomBy, zoomFit, viewKeys, navigate, openPhoto };
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      if (latest.current.viewKeys(event)) {
        event.preventDefault();
        return;
      }
      if (belongsElsewhere(event.target)) return;
      const { photos, selection, openId, zoomable, zoomBy, zoomFit, navigate, openPhoto } = latest.current;
      const command = event.ctrlKey || event.metaKey;
      if (command && !event.altKey && event.key.toLowerCase() === "a") {
        event.preventDefault();
        if (photos.length > 0) setSelection({ ids: new Set(photos.map((photo) => photo.id)), anchor: photos[0]!.id, focus: selection.focus ?? photos[0]!.id });
        return;
      }
      if (command || event.altKey) return;
      // Zoom keys work from any focus outside fields and dialogs (checked above), so + keeps zooming after the Zoom in button.
      if (zoomable) {
        const direction = event.key === "+" || event.key === "=" ? 1 : event.key === "-" ? -1 : 0;
        if (direction !== 0) {
          event.preventDefault();
          zoomBy(direction);
          return;
        }
        if (event.key === "0") {
          event.preventDefault();
          zoomFit();
          return;
        }
      }
      if (event.key === "Escape") {
        event.preventDefault();
        if (openId) navigate(() => setOpenId(null));
        else setSelection(NOTHING);
        return;
      }
      // Enter and the arrows belong to the photos: a tile of the grid or filmstrip has the focus, or nothing has.
      const onTile = event.target === document.body || (event.target instanceof Element && event.target.getAttribute("role") === "option");
      if (!onTile) return;
      if (event.key === "Enter" && !openId && selection.focus) {
        event.preventDefault();
        openPhoto(selection.focus);
        return;
      }
      const step = STEPS[event.key];
      if (!step || photos.length === 0) return;
      event.preventDefault();
      const from = photos.findIndex((photo) => photo.id === (openId ?? selection.focus));
      const columns = openId ? 1 : columnsOf(gridRef.current);
      const delta = { back: -1, on: 1, up: -columns, down: columns }[step];
      const next = photos[from < 0 ? 0 : Math.min(photos.length - 1, Math.max(0, from + delta))]!.id;
      if (event.shiftKey && !openId && selection.anchor) {
        setSelection({ ids: range(photos, selection.anchor, next), anchor: selection.anchor, focus: next });
        return;
      }
      if (openId) openPhoto(next);
      else setSelection(only(next));
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  // ------------------------------------------------------------ retouch

  /** A photo's tools now: the change on its way, else what the main process has. */
  const valuesOf = (photoId: string): ToolValues | null => {
    const photo = photos.find((candidate) => candidate.id === photoId);
    return photo ? kept(photo) : null;
  };
  /**
   * Saves a photo's tools, the side that changed (or both). They show at once; a failure shows its message and the
   * stored tools come back.
   */
  const apply = (photoId: string, values: ToolValues) => {
    setApplied(null);
    const before = valuesOf(photoId);
    if (!before) return;
    const token = {};
    pending.current.set(photoId, { values, token, done: false });
    repaint();
    const saves = [
      ...(sameSettings(before.retouch, values.retouch) ? [] : [act(retouch.setRetouch(photoId, values.retouch))]),
      ...(sameCloud(before.cloud, values.cloud) ? [] : [act(retouch.setCloudTools(photoId, values.cloud))]),
    ];
    void Promise.all(saves).then((results) => {
      const now = pending.current.get(photoId);
      if (now?.token !== token) return;
      if (results.every((result) => result.ok)) {
        now.done = true;
      } else {
        pending.current.delete(photoId);
        repaint();
      }
    });
  };
  // A state pushed after the reply carries the stored settings (or what the main process made of them).
  useEffect(() => {
    let cleared = false;
    for (const [photoId, change] of pending.current) {
      if (!change.done) continue;
      pending.current.delete(photoId);
      cleared = true;
    }
    if (cleared) repaint();
  }, [state]);

  /** A change made in the panel: one Undo step (merged with the last one when `key` says so), then saved. */
  const changeValues = (photoId: string, after: ToolValues, key: string | null) => {
    setLive(null);
    const before = valuesOf(photoId);
    if (!before || sameValues(before, after)) return;
    history.current = push(history.current, { photoId, before, after, key, at: performance.now() });
    apply(photoId, after);
  };
  /** A change of our own engine's settings only. */
  const change = (photoId: string, after: RetouchSettings, key: string | null) => {
    const now = valuesOf(photoId);
    if (now) changeValues(photoId, { ...now, retouch: after }, key);
  };
  /**
   * A click, an Alt+click or a stroke on the photo: made from the photo's newest settings (a change still on its way
   * included, so quick clicks build on each other), and one Undo step of its own.
   */
  const edit = (photoId: string, make: SettingsEdit) => {
    const before = valuesOf(photoId);
    const after = before && make(before.retouch);
    if (after) change(photoId, after, null);
  };
  /** A Volume brush stroke was saved: the settings name its mask. */
  const strokeSaved = (photoId: string, mask: string | null) => {
    if (photoId === open?.id) setStrokeFailedFor(null);
    edit(photoId, (now) => ({ ...now, volume: { ...now.volume, mask } }));
  };
  /** A stroke's mask could not be saved (it is taken back on the photo, the settings stay): the Volume row says so. */
  const strokeNotSaved = (photoId: string) => {
    if (photoId === open?.id && (handMode === "brush" || handMode === "erase")) setStrokeFailedFor(photoId);
  };
  // The Volume brush strokes being saved, one after another, for the whole session view: a stroke goes on saving when
  // its photo is left or closed. The photo view hears each outcome first (its drawer), then the settings name the mask.
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const strokeReport = useRef({ strokeSaved, strokeNotSaved });
  strokeReport.current = { strokeSaved, strokeNotSaved };
  const [strokes] = useState(() => new StrokeQueue(
    (photoId, mask) => settle(retouch.saveMask(photoId, { width: mask.width, height: mask.height, data: maskBytes(mask.data) })),
    (job, outcome) => {
      if (outcome.ok) strokeReport.current.strokeSaved(job.photoId, outcome.name);
      else strokeReport.current.strokeNotSaved(job.photoId);
    },
  ));
  /**
   * Undo or Redo: the step's photo is shown in the photo view first. Never a step of its own, and nothing at all while the
   * open photo is in Camera RAW (`undoOrRedo`). While strokes are still being saved it waits for them (a fraction of a
   * second): each becomes its Undo step first, so Undo takes back the newest one and nothing the user did before it. A
   * stroke that fails meanwhile cancels the wait (it is taken back).
   */
  const goBack = (way: "undo" | "redo") => strokes.whenIdle(() => {
    if (mounted.current) retouchKeys.current.goBackNow(way); // not once the session view has closed
  });
  const goBackNow = (way: "undo" | "redo") => {
    const { open: first, history: next, step } = undoOrRedo(history.current, way, { photos, openId, rawBusy });
    const take = () => {
      history.current = next;
      if (!step) return;
      setLive(null);
      apply(step.photoId, way === "undo" ? step.before : step.after);
    };
    if (first === null) take();
    else openPhoto(first, false, take);
  };

  /**
   * Gives the open photo's tools to the session's other photos, or to the selected ones; the main process asks first.
   * Undo stays with the open photo: the steps of the other photos no longer fit what they have now.
   */
  const applyToOthers = async (photoId: string, which: "all" | "selected") => {
    const { ids, asked } = applyTargets(photos, photoId, which === "all" ? null : selection.ids);
    setApplied(null);
    const result = await act(retouch.applyToPhotos(photoId, ids));
    if (!result.ok || result.value.changed === 0) return; // told by `act`, or the customer said no
    history.current = forget(history.current, ids);
    setApplied({ photoId, line: appliedLine(asked, result.value.changed) });
  };

  // The main process prepares the tools of the photo the photo view shows, and of none once it closes. It is told again
  // when the session's engine changes: with Retouch4me Cloud it prepares none.
  const shownId = open?.id ?? null;
  const toolsFor = useRef<{ id: string; engine: EngineId; editingRaw: boolean } | null>(null);
  useEffect(() => {
    setOpenRow(null);
    setLive(null);
    setHandMode(null);
    setHandSizes((sizes) => (sizes.spot === null && sizes.mark === null ? sizes : { ...sizes, spot: null, mark: null }));
  }, [shownId]);
  useEffect(() => {
    const last = toolsFor.current;
    if (shownId === null ? last === null : last?.id === shownId && last.engine === engine && last.editingRaw === editingRaw) return;
    toolsFor.current = shownId === null ? null : { id: shownId, engine, editingRaw };
    void act(retouch.openTools(shownId));
  }, [shownId, engine, editingRaw]);
  useEffect(() => {
    if (ownEngine) return;
    setHandMode(null);
    setOpenRow((row) => row === "skinMask" ? null : row);
    setCompare({ on: false });
  }, [ownEngine]);
  useEffect(() => () => {
    if (toolsFor.current !== null) void settle(retouch.openTools(null));
  }, []);
  // The hand mode also ends when the photo can't be used any more (it went missing, say) or its tool can't work on it
  // (no face); the panel ends it when the tool closes or is switched off. Leaving the Volume brush clears its message.
  const handTool = handMode === null ? null : HAND_TOOL[handMode];
  const handUnusable = handTool !== null && (open?.status !== "ready" || openTools?.tools[handTool].state === "none");
  useEffect(() => {
    if (handUnusable) setHandMode(null);
  }, [handUnusable]);
  useEffect(() => {
    if (handMode !== "brush" && handMode !== "erase") setStrokeFailedFor(null);
  }, [handMode]);
  // A failure belongs to the photo it came from: another photo, or this one opened again, starts clean.
  useEffect(() => {
    setStrokeFailedFor(null);
  }, [shownId]);
  const strokeFailed = strokeFailedFor !== null && strokeFailedFor === shownId;
  const maskIsMissing = maskMissing !== null && maskMissing.photoId === shownId && maskMissing.name === openSettings?.volume.mask;
  const reportMissing = (photoId: string, name: string | null) =>
    setMaskMissing((was) => (name === null ? (was?.photoId === photoId ? null : was) : { photoId, name }));

  // Ctrl or Cmd + Z undoes, + Y or + Shift + Z redoes, except where text is typed. Space held shows Original in
  // the photo view, except on a control Space presses (in a hand mode, only where text is typed).
  const retouchKeys = useRef({ goBack, goBackNow, viewing: canCompare, inHand: handMode !== null });
  retouchKeys.current = { goBack, goBackNow, viewing: canCompare, inHand: handMode !== null };
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || document.querySelector("dialog[open]")) return;
      const now = retouchKeys.current;
      // The letter as the keyboard layout gives it; on a layout without Latin letters, the key in the Z or Y place.
      const key = /^[a-z]$/i.test(event.key) ? event.key.toLowerCase() : ({ KeyZ: "z", KeyY: "y" } as Record<string, string>)[event.code] ?? "";
      if ((event.ctrlKey || event.metaKey) && !event.altKey && (key === "z" || key === "y")) {
        const way = key === "z" && !event.shiftKey ? "undo" : (key === "z") === event.shiftKey ? "redo" : null;
        if (!way || typesText(event.target)) return;
        event.preventDefault();
        now.goBack(way);
        return;
      }
      if (event.key !== " " || event.ctrlKey || event.metaKey || event.altKey || !now.viewing) return;
      const focus = typesText(event.target) ? "types" : takesSpace(event.target) ? "presses" : "other";
      if (!spaceShowsBefore(focus, now.inHand)) return;
      event.preventDefault();
      if (!event.repeat) setSpaceHeld(true);
    };
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.key === " ") setSpaceHeld(false);
    };
    const onBlur = () => setSpaceHeld(false);
    document.addEventListener("keydown", onKey);
    document.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
    };
  }, []);

  return (
    <div className="screen session-view" {...drop.handlers}>
      <header className="topbar">
        <p className="brand brand-quiet">
          <img className="brand-mark" src="brand/ur-retouch-64.png" alt="" width={24} height={24} /><span className="brand-name">Ultimate Retoucher</span>
        </p>
        <button type="button" className="button button-quiet back" onClick={() => navigate(() => void act(retouch.closeSession()))}>
          <BackIcon />Sessions
        </button>
        <h1 className="session-title">
          {renaming ? (
            <NameField name={session.name} label="Session name" onSave={(name) => void act(retouch.renameSession(session.id, name))}
              onDone={() => setRenaming(false)} />
          ) : (
            <button type="button" className="title-button" title="Rename" onClick={() => setRenaming(true)}>{session.name}</button>
          )}
        </h1>
        <span className="muted count">{photoCount(photos.length)}</span>
        {lightroom && <span className="tag">Lightroom</span>}
        <div className="topbar-actions">
          <AccountStatus account={state.account} />
        </div>
      </header>
      {children}
      <div className={["workspace", open && "has-photo", panelHidden && "no-panel", open && stripHidden && "no-strip"].filter(Boolean).join(" ")}>
        {/* Hiding the panel closes its tools, so it leaves the hand mode too. */}
        <ViewBar panelHidden={panelHidden} onPanel={() => { setPanelHidden((hidden) => !hidden); setHandMode(null); }}
          stripHidden={stripHidden} onStrip={open ? () => setStripHidden((hidden) => !hidden) : undefined}>
          {open && (
            <>
              {raw.shown && usesNeutral(raw.shown) && <span className="tag" data-raw-label="neutral">Neutral</span>}
              {!editingRaw && (skinOpen ? <SkinLooks skin={skin} disabled={!canCompare} /> : (
                <>
                  {/* No Result or Original where there is no result to name: a Retouch4me Cloud session, or a photo that isn't ready. */}
                  {canCompare && (
                    <button type="button" className="button button-quiet button-small button-icon view-choice editor-tooltip" data-view={view.original ? "original" : "result"}
                      aria-label={viewButton.action} disabled={compare.on} onMouseDown={keepFocus}
                      onClick={() => setChosenView({ photoId: open.id, original: !view.original })}><EditorIcon name="eye" /><span aria-hidden="true">{viewButton.action}</span></button>
                  )}
                  {ownEngine && <ShowChangesToggle on={canCompare && showChanges} disabled={!canCompare || compare.on} onToggle={() => setShowChanges((on) => !on)} />}
                </>
              ))}
              {/* Compare opens only from the Retouch panel's Zoom to eyes; here it is left. */}
              {!editingRaw && compare.on && (
                <>
                  <button type="button" className="button button-quiet button-small" aria-label="Leave Compare"
                    onMouseDown={keepFocus} onClick={leaveCompare}>Leave Compare</button>
                  <button type="button" className="button button-quiet button-small" disabled={"reason" in eyesState}
                    title={"reason" in eyesState ? eyesState.reason : undefined} onMouseDown={keepFocus} onClick={toEyes}>Zoom to eyes</button>
                </>
              )}
            </>
          )}
        </ViewBar>
        {photos.length === 0 ? (
          <div className="grid-empty">
            <p className="muted">{lightroom ? "This session has no photos." : "Add photos, or drop them here."}</p>
          </div>
        ) : (!open || !stripHidden) && (
          <PhotoGrid photos={photos} selected={selection.ids} focusId={selection.focus} strip={open !== null} gridRef={gridRef}
            onPick={pick} onOpen={(id) => openPhoto(id, true)} onClear={() => setSelection(NOTHING)} />
        )}
        {open && openSettings && (
          <OpenPhoto photo={premiumUrl && !showBefore && !editingRaw ? { ...open, screenUrl: premiumUrl } : open} onFind={find} scale={scale} onBox={setBoxIfNew} onStep={zoomBy} onToggle={zoomToggle}
            rawPreview={editingRaw || !ownEngine} rawScreenUrl={editingRaw ? rawScreenUrl : undefined} rawFilter={rawFilter || undefined} tools={openTools} settings={editingRaw ? DEFAULT_RETOUCH : openSettings} before={showBefore} act={act} strokes={strokes}
            pan={held} onPan={setHeld} compare={!editingRaw && compare.on}
            showChanges={ownEngine && canCompare && !compare.on ? showModeOf(showChanges, expandedTool, handMode) : null}
            hand={handMode !== null && canCompare && !skinOpen && !compare.on ? { mode: handMode, sizes: handSizes } : null}
            skin={skinOpen ? { answer: skin.answer, view: viewOf(skin.settings, skin.look) } : null}
            pick={rawBusy || rawFilter ? null : curveOn ? { line: "Drag up or down on the photo to adjust that tone.", onCurve: adjustPhotoCurve }
              : colorMode ? { line: "Click a colored area on the photo.", onPoint: pickPhotoColor }
              : rawPick.on ? { line: rawPick.line, onPoint: rawPick.point } : null}
            onEdit={edit} onMaskMissing={reportMissing}>
            <ZoomControls fits={zoom.mode === "fit"} text={scale === null ? "" : zoomText(zoom, scale)}
              canFit={scale !== null} canOut={canStep(-1)} canIn={canStep(1)}
              onFit={zoomFit} onOut={() => zoomBy(-1)} onIn={() => zoomBy(1)} />
          </OpenPhoto>
        )}
        {!panelHidden && (editingRaw && open ? (
          <aside className="info retouch-panel raw-panel" aria-label="Camera RAW workspace">
            {/* The way on stands above the part that scrolls, so it is always in sight and covers nothing. */}
            <div className="raw-workspace-actions raw-panel-head">
              <button type="button" className="button button-primary"
                disabled={rawBusy || open?.status !== "ready" || !raw.shown || raw.shown.newer || raw.shown.state === "failed" || !!cropActive}
                onClick={() => void finishRaw(false)}>
                {rawBusy ? "Developing…" : open?.rawWorkspace?.hasApplied ? "Apply RAW changes" : "Open in Retoucher"}
              </button>
              {open?.rawWorkspace?.hasApplied && <button type="button" className="button" disabled={rawBusy}
                onClick={() => void finishRaw(true)}>Return without applying</button>}
            </div>
            <div className="raw-panel-body">
              <RawHistogram url={rawScreenUrl ?? null} />
              <fieldset className="tool-list" disabled={open.status !== "ready" || rawBusy}>
                <RawSection raw={raw} pick={{ on: rawPick.on, can: rawPick.can, onToggle: toggleRawPick }}
                  curveTarget={curveTarget} colorTarget={colorTarget} open={rawRowOpen} onToggle={() => setRawRowOpen(!rawRowOpen)} />
              </fieldset>
              <details className="panel-section">
                <summary className="section-toggle">Photo info</summary>
                <div className="panel-section-body"><PhotoDetails photo={open} onFind={find} /></div>
              </details>
            </div>
          </aside>
        ) : open && openValues && openSettings ? (
          <RetouchPanel photo={open} engine={engine} processing={<>
            <EngineChoice sessionId={session.id} engine={engine} facts={facts} refresh={refresh}
            checking={checkingEngine} onChecking={setCheckingEngine} act={act} onPremium={() => void processPremium()} />
            {!ownEngine && <div className="premium-process">
              <button type="button" className="button button-primary" onClick={() => void processPremium()}
                disabled={!premiumTools || premiumWorking || !!premiumUrl || open.status !== "ready" || pending.current.has(open.id)}>
                {premiumUrl ? "Premium result ready" : premiumWorking ? "Processing Premium…" : "Process Premium"}
              </button>
              <p className="engine-note" role="status">{!premiumTools ? "Turn on a tool to process this photo." : premium?.message ?? (premiumUrl ? "Use the eye icon to compare with the original." : "")}</p>
            </div>}
          </>}
            settings={openSettings} cloud={openValues.cloud} tools={openTools} locked={toolsLocked(state.account.state)} lockedLine={lockedWords(state.account)} onAccount={() => setAccountOpen(true)} skin={skin} onFind={find}
            mode={handMode} sizes={handSizes} onMode={setHandMode} onSizes={setHandSizes}
            expanded={openRow} onExpanded={selectTool}
            strokeFailed={strokeFailed} maskMissing={maskIsMissing}
            zoomToEyes={{ reason: "reason" in eyesState ? eyesState.reason : null }} onZoomToEyes={toEyes}
            apply={{
              all: applyTargets(photos, open.id, null),
              selected: selection.ids.size < 2 ? null : applyTargets(photos, open.id, selection.ids),
              line: applied?.photoId === open.id ? applied.line : null,
              onApply: (which) => void applyToOthers(open.id, which),
            }}
            onLive={(settings) => setLive({ photoId: open.id, values: { ...kept(open), retouch: settings } })}
            onChange={(settings, key) => change(open.id, settings, key)}
            onCloudLive={(values) => setLive({ photoId: open.id, values })}
            onCloudChange={(values, key) => changeValues(open.id, values, key)}
            onRetry={(tool) => void act(retouch.retryTool(open.id, tool))} />
        ) : (
          <PhotoInfo photo={focused} selected={selection.ids.size} onFind={find}
            onRaw={selection.ids.size === 1 && focused?.raw && focused.status === "ready" ? () => {
              void enterRaw(focused).then((ok) => { if (ok) openPhoto(focused.id); });
            } : undefined} />
        ))}
        {open && !panelHidden && <EditorRail active={editingRaw ? "raw" : openRow} hasRaw={!!open.raw} premium={!ownEngine} onSelect={selectRail} />}
      </div>
      {leaveRaw && <dialog ref={leaveRawDialog} className="dialog raw-leave-dialog" aria-labelledby="leave-raw-title"
        onCancel={(event) => { event.preventDefault(); if (!rawBusy) setLeaveRaw(null); }}>
        <h2 id="leave-raw-title">Apply Camera RAW changes?</h2>
        <div className="raw-workspace-actions">
          <button type="button" className="button" disabled={rawBusy} onClick={() => setLeaveRaw(null)}>Cancel</button>
          {open?.rawWorkspace?.hasApplied && <button type="button" className="button" disabled={rawBusy} onClick={() => void resolveLeave(true)}>Discard</button>}
          <button type="button" className="button button-primary" disabled={rawBusy} onClick={() => void resolveLeave(false)}>Apply</button>
        </div>
      </dialog>}
      <ExportQueue queue={state.exports} act={act} />
      {cropActive && crop && cropUrl && <RawCropDialog url={cropUrl} geometry={crop.recipe.geometry}
        onClose={() => setCrop(null)} onApply={(geometry) => {
          const next = parseRecipe({ ...crop.recipe, geometry });
          setCrop(null);
          if (next && !sameRecipe(crop.recipe, next)) raw.change(next);
        }} />}
      {accountOpen && <AccountPanel account={state.account} onClose={() => setAccountOpen(false)} />}
      {exporting && <ExportDialog photos={ready} leftOut={leftOutLine(rawLeftOut)} engine={engine} facts={facts} refresh={refresh} flush={rawPick.flush} account={state.account} templates={state.templates} onClose={() => setExporting(false)} />}
      {drop.over && (
        <div className="drop-overlay" aria-hidden="true">
          <p>{lightroom ? "Drop to start a new session" : "Drop to add to this session"}</p>
        </div>
      )}
    </div>
  );
}
