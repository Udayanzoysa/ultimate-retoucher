import { useCallback, useEffect, useLayoutEffect, useReducer, useRef, useState, type PointerEvent, type ReactNode } from "react";
import type { ChangeInfo, OpenTools, PhotoView } from "../shared/contract.ts";
import {
  EYE_ATLASES, factors, isEyeAtlas, TOOL_ORDER, type ChangeName, type Circle, type EyeAtlasName, type Factors, type RetouchSettings,
  type ToolId,
} from "../shared/retouch.ts";
import type { EyeFact } from "../shared/eyes.ts";
import { settle, type Act } from "./app.tsx";
import { factorsKey, stretchMask, type ShowMode } from "../shared/retouch-formula.ts";
import { beginStroke, cropMask, endStroke, moveStroke, stamp, type Rect, type Stroke } from "./brush.ts";
import {
  brushRadius, claims, circleRadius, cursorSize, isDrag, maskPoint, paintedOn, pixelUnder, planMask, takenBack, withCircle,
  withoutCircle, type ClickMode, type MaskData, type MaskHeld, type Paint, type StrokeJob, type StrokeOutcome, type StrokeQueue,
} from "./hand-input.ts";
import { toFraction, type HandMode, type HandSizes } from "./marks.ts";
import { pickPoint } from "./raw-pick.ts";
import { developing, rawLine } from "./raw-state.ts";
import { RAW_WORDS } from "../shared/raw.ts";
import { compareFactors, eyesOf, NO_PAN, paneWindow, settled, type Held } from "./compare-state.ts";
import { RetouchCanvas, type Pane, type SkinView } from "./retouch-canvas.ts";
import { skinDrawing, type SkinAnswer } from "./skin-state.ts";
import { clampPan } from "./zoom.ts";

const { retouch } = window;

export type Box = { width: number; height: number };
/** One change picture of the open photo, as it was when the tool's changes had this stamp. */
type Cached = { stamp: number; info: ChangeInfo; data: ArrayBuffer };
/** One eye atlas, and the eye tool whose stamp it came with (both eye tools list the same three atlases). */
type CachedAtlas = Cached & { tool: Source };
/**
 * The pictures of one screen copy of one photo: the change pictures by name, the eye atlases apart from them, and the
 * eye tool stamps the atlases were fetched for (`tool name stamp`), so the two eye tools never ask for them in turn.
 */
type Cache = { key: string; changes: Map<ChangeName, Cached>; atlases: Map<EyeAtlasName, CachedAtlas>; seen: Set<string> };
const emptyCache = (key: string): Cache => ({ key, changes: new Map(), atlases: new Map(), seen: new Set() });
/** Compare's window draw: the canvas buffer (the stage in device pixels) and the Before and After panes in it. */
type PaneDraw = { buffer: { width: number; height: number }; panes: [Pane, Pane] };
/** A pane's rectangle in the stage, device pixels, rows from the top. */
type PaneRect = { x: number; y: number; width: number; height: number };
/** The stage in device pixels and the two panes' rectangles, as last measured in Compare. */
type PaneRects = { buffer: { width: number; height: number }; rects: [PaneRect, PaneRect] };
/** The tools that give change pictures: the five tools and Heal's hand spots (`hand`, drawn when Heal is on). */
type Source = ToolId | "hand";
const SOURCES: readonly Source[] = [...TOOL_ORDER, "hand"];
const statusOf = (tools: OpenTools | null | undefined, source: Source) =>
  tools ? (source === "hand" ? tools.hand : tools.tools[source]) : undefined;
/** The settings tool whose switch decides whether a source is drawn. */
const ownerOf = (source: Source): ToolId => (source === "hand" ? "heal" : source);

/** The screen copy the drawer holds: `ok` is false when it could not be read. `round` counts each new base. */
type Base = { url: string; ok: boolean; width: number; height: number; round: number };
/** The stroke being painted: the mask it began from (as the drawer had it) and whether a dab has reached the photo. */
type Painting = { photoId: string; stroke: Stroke; from: MaskData | null; hit: boolean };
/** The open Skin Mask section: where the photo's skin stands, and the view its controls ask for. */
export type SkinInput = { answer: SkinAnswer | null; view: SkinView };
const skinKeyOf = (view: SkinView | null) => (view ? `${view.look} ${view.channel} ${view.sensitivity}` : "");

/**
 * The Result view of the open photo: a canvas over the screen copy that adds the tools' changes (spec §7).
 * - Each tool's change pictures are fetched once its stamp is new, for the photo shown only; a reply for another photo
 *   or an older stamp is dropped. A picture that could not be read is not asked for again: the main process fails
 *   its tool (Try again gives it a new stamp).
 * - The cache belongs to one screen copy of one photo: a new screen copy starts it empty.
 * - The drawer holds the changes of the tools that are ready with all their pictures here, set again from the cache
 *   whenever that set (or the base) changes. A tool that prepares again keeps drawing the changes it still has
 *   (Portrait Volume's new framing); so does one whose new request failed with its last good changes kept (Fabric
 *   and the hand heals, spec §9): those are drawn from the cache, never fetched (only `ready` fetches). One with none
 *   keeps nothing; the others keep drawing. The hand heals are one more source, weighted by Heal's switch.
 * - The Volume mask named in the settings is loaded when the photo opens and whenever the name changes (Undo, Redo, a
 *   change the main process refused), and given to the drawer; a mask that can't be read leaves the drawer without
 *   one (M = 1) and is logged once. When the photo has strokes still being saved (it was left and opened again, or the
 *   drawer is new), the newest of them is shown instead: their saves will name it (`planMask`).
 * - The Volume brush (spec §8.3): `brush.begin`, `move` and `end` paint the drawer's mask at the screen copy's size
 *   (a mask of another size is stretched to it first) and draw within one frame. Finished strokes go to the session's
 *   `strokes` queue. A saved stroke's name is not loaded again only when the drawer shows that stroke or one painted on
 *   it (`claims`); a failed save puts the drawer's mask back as it was before that stroke (`takenBack`). A mask
 *   from elsewhere drops the stroke being painted and the strokes still waiting to be saved.
 * - `showChanges` is given to the drawer as it comes (Show changes).
 * - While the Skin Mask section is open (`skin`), its view is drawn over the unedited photo once the skin is found;
 *   until then the screen copy shows. The drawer drops the maps with each base, so they are given again then, and only
 *   over the screen copy they were made for (`skinDrawing`). The view comes and goes before the window paints; a move of
 *   its controls draws once per frame, as the tools' sliders do.
 * - `visible` is true in Result when at least one tool that is on is drawn, or while the skin view is; otherwise the
 *   screen copy shows. The screen copy is hidden under the skin view (`covered`). While the drawer can't draw (its
 *   graphics context was lost), neither: the screen copy shows until the picture is back on the canvas.
 * - Compare (`paneDraw`): the drawer draws the Before and After panes in window mode, over the whole stage, and is
 *   always visible. The eye atlases are kept apart from the change pictures; once all three are here they are given to
 *   the drawer with the photo's eyes (`eyes`) and full size, after its base. Entering Compare switches the skin view off
 *   before the first window draw; leaving it draws in copy mode at once, before the skin view may come back.
 */
function useAfterView(
  photo: PhotoView, tools: OpenTools | null, settings: RetouchSettings, before: boolean, act: Act,
  showChanges: ShowMode | null, strokes: StrokeQueue, onMaskMissing: (photoId: string, name: string | null) => void,
  skin: SkinInput | null, paneDraw: PaneDraw | null, eyes: readonly EyeFact[], rawPreview: boolean,
) {
  const maskMissing = useRef(onMaskMissing);
  maskMissing.current = onMaskMissing;
  const drawer = useRef<RetouchCanvas | null>(null);
  const canvasElement = useRef<HTMLCanvasElement | null>(null);
  const [drawerRound, setDrawerRound] = useState(0);
  const drawerRoundNow = useRef(drawerRound);
  drawerRoundNow.current = drawerRound;
  const image = useRef<HTMLImageElement | null>(null);
  const [base, setBase] = useState<Base | null>(null);
  const [canDraw, setCanDraw] = useState(true);
  const baseRound = useRef(0);
  const screenKey = `${photo.id} ${photo.screenUrl ?? ""}`;
  const cache = useRef<Cache>(emptyCache(screenKey));
  const panesNow = useRef(paneDraw);
  panesNow.current = paneDraw;
  const asked = useRef(new Set<string>());
  const [received, noteReceived] = useReducer((n: number) => n + 1, 0);
  const applied = useRef("");
  const [drawn, setDrawn] = useState<{ url: string; tools: readonly Source[] } | null>(null);
  const maskOf = useRef<MaskHeld | null>(null);
  const maskLoad = useRef<object | null>(null);
  const maskFailed = useRef(new Set<string>());
  const maskName = settings.volume.mask;
  const paint = useRef<Paint | null>(null);
  const painting = useRef<Painting | null>(null);
  const skinDrawn = skinDrawing(skin, photo, base);
  const skinView = skinDrawn?.view ?? null;
  // In Compare an eye tool adds its atlas term only while it is ready; the ordinary view uses a change only when ready.
  const drawFactors = paneDraw ? compareFactors(factors(settings), tools) : factors(settings);
  const latest = useRef({ photoId: photo.id, tools, factors: drawFactors, skinView });
  latest.current = { photoId: photo.id, tools, factors: drawFactors, skinView };

  // One draw; its duration in ms (the call, not the graphics card) goes to `data-draw-ms` on the canvas, for the end-to-end run.
  const timed = (draw: () => void) => {
    const started = performance.now();
    draw();
    canvasElement.current?.setAttribute("data-draw-ms", String(performance.now() - started));
  };
  /** The factors the drawer drew with last: it draws with them again when its skin view changes. */
  const drawnFactors = useRef("");
  const drawTimed = (target: RetouchCanvas, values: Factors) => {
    drawnFactors.current = factorsKey(values);
    const panes = panesNow.current;
    timed(() => (panes ? target.drawPanes(values, panes.buffer, panes.panes) : target.draw(values)));
  };
  /** The skin view the drawer has (`skinKeyOf`), also on the canvas as `data-skin`, for the end-to-end run. */
  const givenSkin = useRef("");
  /** Gives the drawer the newest skin view, which draws it. False when the drawer has it already: nothing is drawn. */
  const giveSkinView = (target: RetouchCanvas): boolean => {
    const { skinView: view, factors: values } = latest.current;
    const key = skinKeyOf(view);
    if (key === givenSkin.current) return false;
    givenSkin.current = key;
    canvasElement.current?.setAttribute("data-skin", key);
    timed(() => target.setSkinView(view));
    // The tools may have changed under the view (Undo, a switch): then the photo is drawn with their newest factors.
    if (!view && drawnFactors.current !== factorsKey(values)) drawTimed(target, values);
    return true;
  };
  // One draw at the next frame with the newest values, however many ask for it before then.
  const frame = useRef(0);
  const drawSoon = () => {
    if (frame.current !== 0) return;
    frame.current = requestAnimationFrame(() => {
      frame.current = 0;
      if (drawer.current && !giveSkinView(drawer.current)) drawTimed(drawer.current, latest.current.factors);
    });
  };
  useEffect(() => () => cancelAnimationFrame(frame.current), []);

  /** True while the drawer shows this photo's mask as `paint` has it (not still loading another one). */
  const holds = (photoId: string) => latest.current.photoId === photoId && paint.current?.photoId === photoId && !paint.current.loading;
  // The drawer hears each finished stroke before the session view puts its name in the settings.
  const strokeDone = (job: StrokeJob, outcome: StrokeOutcome) => {
    if (latest.current.photoId !== job.photoId) return;
    if (outcome.ok) {
      // The drawer shows this stroke, or one painted on it: the settings may name its mask without loading it again.
      if (claims(paint.current, job)) maskOf.current = { photoId: job.photoId, name: outcome.name, round: drawerRoundNow.current };
      return;
    }
    // The stroke is taken back, with any painted on top of it; the settings stay as they are.
    const back = takenBack(paint.current, job);
    if (!back) return;
    painting.current = null;
    paint.current = back;
    drawer.current?.setMask(job.from);
    drawSoon();
  };
  const done = useRef(strokeDone);
  done.current = strokeDone;
  useEffect(() => strokes.listen((job, outcome) => done.current(job, outcome)), [strokes]);

  // The screen copy becomes the drawer's base once it has loaded (and again for a new drawer).
  const loadBase = useCallback(() => {
    const img = image.current;
    const now = drawer.current;
    if (!img || (!now && !rawPreview) || !img.complete || img.naturalWidth === 0) return;
    const url = img.getAttribute("src") ?? "";
    const round = ++baseRound.current;
    const size = { width: img.naturalWidth, height: img.naturalHeight };
    try {
      if (now) {
        now.setBase(img);
        setCanDraw(now.canDraw);
      }
      setBase({ url, ok: true, round, ...size });
    } catch (error) {
      console.error("The retouched view could not read the screen copy:", error);
      setBase({ url, ok: false, round, ...size });
    }
  }, [rawPreview]);

  const canvasRef = useCallback((element: HTMLCanvasElement) => {
    let made: RetouchCanvas | null = null;
    try {
      made = new RetouchCanvas(element, setCanDraw);
    } catch (error) {
      console.error("The retouched view could not start:", error);
    }
    drawer.current = made;
    canvasElement.current = element;
    element.dataset.mode = made?.mode ?? "none";
    applied.current = "";
    givenSkin.current = "";
    setDrawerRound((n) => n + 1);
    return () => {
      made?.dispose();
      if (drawer.current === made) drawer.current = null;
      setBase(null);
    };
  }, []);
  useEffect(loadBase, [drawerRound, loadBase]);

  // Fetch the change pictures of every tool that is ready with a stamp the cache doesn't have; the eye atlases a ready
  // eye tool lists, when the cache has not fetched them for that tool's stamp.
  useEffect(() => {
    if (cache.current.key !== screenKey) cache.current = emptyCache(screenKey);
    if (!tools) return;
    const photoId = photo.id;
    const cacheKey = screenKey;
    for (const tool of SOURCES) {
      const { state, changes, stamp } = statusOf(tools, tool)!;
      if (state !== "ready") continue;
      for (const info of changes) {
        const atlas = isEyeAtlas(info.name) ? info.name : null;
        const seen = `${tool} ${info.name} ${stamp}`;
        if (atlas ? cache.current.seen.has(seen) : cache.current.changes.get(info.name)?.stamp === stamp) continue;
        const key = atlas ? `${photoId} ${seen}` : `${photoId} ${info.name} ${stamp}`;
        if (asked.current.has(key)) continue;
        asked.current.add(key);
        void settle(retouch.toolChange(photoId, info.name)).then((result) => {
          if (result.ok) asked.current.delete(key);
          const now = latest.current;
          if (now.photoId !== photoId || statusOf(now.tools, tool)?.stamp !== stamp || cache.current.key !== cacheKey) return;
          if (!result.ok) {
            void act(Promise.resolve(result));
            return;
          }
          const { width, height, channels, data } = result.value;
          if (width !== info.width || height !== info.height || channels !== info.channels) return;
          if (atlas) {
            cache.current.atlases.set(atlas, { stamp, info, data, tool });
            cache.current.seen.add(seen);
          } else {
            cache.current.changes.set(info.name, { stamp, info, data });
          }
          noteReceived();
        });
      }
    }
  }, [photo.id, screenKey, tools]);

  // The photo's eyes and full size, as the drawer is given them with the atlases.
  const eyesKey = JSON.stringify(eyes);
  const photoSize = photo.width !== null && photo.height !== null ? { width: photo.width, height: photo.height } : null;

  // Give the drawer the changes it can use whenever that set changes, then draw at once.
  useEffect(() => {
    const now = drawer.current;
    if (!now || !base || !base.ok || base.url !== photo.screenUrl) {
      applied.current = "";
      setDrawn(null);
      return;
    }
    const own = cache.current.key === screenKey ? cache.current : emptyCache(screenKey);
    const changes = own.changes;
    // A tool's own change pictures, at the screen copy's size; the eye atlases it lists go to the drawer apart.
    const ownChanges = (tool: Source) => statusOf(tools, tool)!.changes.filter((info) => !isEyeAtlas(info.name));
    const usable = SOURCES.filter((tool) => {
      const status = statusOf(tools, tool);
      if (status === undefined || !(status.state === "ready" || status.state === "preparing" || status.state === "failed")) return false;
      const infos = ownChanges(tool);
      return infos.length > 0
        && infos.every((info) => {
          const cached = changes.get(info.name);
          return cached !== undefined && cached.stamp === status.stamp && info.width === base.width && info.height === base.height;
        });
    });
    const atlases = EYE_ATLASES.map((name) => own.atlases.get(name));
    const allAtlases = atlases.every((atlas) => atlas !== undefined) ? (atlases as CachedAtlas[]) : null;
    const atlasKey = allAtlases ? allAtlases.map((atlas) => `${atlas.tool}:${atlas.stamp}`).join(",") : "-";
    const sizeKey = photoSize ? `${photoSize.width}x${photoSize.height}` : "-";
    const signature = [
      drawerRound, base.round, ...usable.map((tool) => `${tool}:${statusOf(tools, tool)!.stamp}`), atlasKey, sizeKey, eyesKey,
    ].join(" ");
    if (signature === applied.current) return;
    applied.current = signature;
    now.clearChanges();
    for (const tool of usable) {
      for (const info of ownChanges(tool)) now.setChange(info.name, info, changes.get(info.name)!.data);
    }
    // After the base (which drops them): the atlases, then the eyes with the photo's full size (rulings R61, R65).
    const asData = ({ info, data }: CachedAtlas) => ({ width: info.width, height: info.height, channels: info.channels, data });
    if (allAtlases) now.setEyeAtlases(asData(allAtlases[0]!), asData(allAtlases[1]!), asData(allAtlases[2]!));
    else now.clearEyes();
    now.setEyes(photoSize ? eyes : [], photoSize ?? { width: base.width, height: base.height });
    drawTimed(now, latest.current.factors);
    setDrawn({ url: base.url, tools: usable });
  }, [base, tools, received, photo.id, photo.screenUrl, screenKey, drawerRound, eyesKey, photoSize?.width, photoSize?.height]);

  // The stored Volume mask: loaded for this photo and name, dropped when there is none or it can't be read; or the
  // newest of the photo's strokes still being saved. The drawer redraws with it at the next frame. Checked after every
  // render, not only when the name changes: a saved stroke and an Undo can arrive in one render (the name the same as
  // before it), while what the drawer stands for (`maskOf`) moved on with the stroke.
  useEffect(() => {
    const now = drawer.current;
    if (!now) return;
    const photoId = photo.id;
    const name = maskName;
    const held = maskOf.current;
    const plan = planMask(held, photoId, name, drawerRound, strokes.queued(photoId));
    if (plan.kind === "keep") return;
    // A mask from elsewhere: the strokes of this photo not saved yet are dropped. What is being painted always is.
    if (plan.drop) strokes.drop(photoId);
    painting.current = null;
    maskOf.current = { photoId, name, round: drawerRound };
    const token = {};
    maskLoad.current = token;
    if (plan.kind === "show") {
      now.setMask(plan.paint.mask);
      paint.current = plan.paint;
      drawSoon();
      return;
    }
    if (name === null) {
      now.setMask(null);
      paint.current = { photoId, mask: null, loading: false, strokes: [] };
      drawSoon();
      return;
    }
    if (!held || held.photoId !== photoId) now.setMask(null); // another photo never inherits a mask
    paint.current = { photoId, mask: null, loading: true, strokes: [] };
    void settle(retouch.loadMask(photoId, name)).then((result) => {
      const live = drawer.current;
      if (maskLoad.current !== token || !live) return;
      let mask: MaskData | null = null;
      if (result.ok) {
        mask = { width: result.value.width, height: result.value.height, data: new Uint8Array(result.value.data) };
        live.setMask(mask);
        maskMissing.current(photoId, null);
      } else {
        live.setMask(null);
        maskMissing.current(photoId, name);
        const key = `${photoId} ${name}`;
        if (!maskFailed.current.has(key)) {
          maskFailed.current.add(key);
          console.error("The Portrait Volume brush for this photo could not be read:", result.message);
        }
      }
      paint.current = { photoId, mask, loading: false, strokes: [] };
      drawSoon();
    });
  });

  // ---------------------------------------------------------------- the Volume brush

  /** Puts the part of the stroke's mask that changed on the drawer and draws it at the next frame. */
  const showDab = (now: Painting, rect: Rect) => {
    const live = drawer.current;
    if (!live || rect.width * rect.height === 0) return; // a dab that missed the photo
    now.hit = true;
    live.updateMask(rect, cropMask(now.stroke.mask, now.stroke.width, rect));
    drawSoon();
  };
  const brush = {
    /** Starts a stroke at (x, y) in mask pixels. False when the photo can't be painted yet (its mask is loading, say). */
    begin(x: number, y: number, o: { radius: number; softness: number; target: 0 | 255 }): boolean {
      const held = paint.current;
      if (!drawer.current || !base || !base.ok || base.url !== photo.screenUrl || !held || !holds(photo.id)) return false;
      const { width, height } = base;
      // A mask of another size (a new screen copy) is stretched to this one, as the drawer shows it, and painted there.
      const start = held.mask ? stretchMask(held.mask, width, height) : new Uint8Array(width * height).fill(255);
      const now: Painting = { photoId: photo.id, stroke: beginStroke(start, width, height, o), from: held.mask, hit: false };
      painting.current = now;
      showDab(now, stamp(now.stroke, x, y));
      return true;
    },
    move(x: number, y: number): void {
      const now = painting.current;
      if (now) showDab(now, moveStroke(now.stroke, x, y));
    },
    /** Ends the stroke: the drawer keeps its mask, which is saved after the strokes before it. */
    end(): void {
      const now = painting.current;
      painting.current = null;
      const held = paint.current;
      if (!now || !now.hit || !held || !holds(now.photoId)) return;
      const { width, height } = now.stroke;
      const job = strokes.add({ photoId: now.photoId, from: now.from, mask: { width, height, data: endStroke(now.stroke) } });
      paint.current = paintedOn(held, job);
    },
    /** Takes back the stroke being painted. */
    cancel(): void {
      const now = painting.current;
      painting.current = null;
      if (!now || !now.hit || !holds(now.photoId)) return;
      drawer.current?.setMask(now.from);
      drawSoon();
    },
  };

  // Show changes: the drawer redraws at once with the new mode.
  const showKey = showChanges ? `${showChanges.tool ?? ""} ${showChanges.brush}` : "";
  useEffect(() => {
    drawer.current?.setShowChanges(showChanges);
    if (drawer.current && canvasElement.current) canvasElement.current.dataset.show = showKey;
  }, [showKey, drawerRound]);

  // Compare coming or going, before the window paints and before the skin view below: entering it switches the skin
  // view off before the first window draw (the window mode ignores it); leaving it draws in copy mode at once.
  const windowOn = paneDraw !== null;
  useLayoutEffect(() => {
    const now = drawer.current;
    if (!now) return;
    if (windowOn && givenSkin.current !== "") {
      givenSkin.current = "";
      canvasElement.current?.setAttribute("data-skin", "");
      now.setSkinView(null);
    }
    drawTimed(now, latest.current.factors);
  }, [windowOn, drawerRound]);
  // The panes moving (the pan, the zoom, a resize, Space for Before) draw once per frame.
  const paneKey = paneDraw ? JSON.stringify(paneDraw) : "";
  useEffect(() => {
    if (paneKey && drawer.current) drawSoon();
  }, [paneKey]);

  // The skin maps and the view coming or going: before the window paints, so neither the retouched photo nor a mask
  // without its maps is seen for a moment. The view goes off before the maps and on after them, one draw each way.
  const skinMaps = skinDrawn?.maps ?? null;
  const skinOn = skinView !== null;
  useLayoutEffect(() => {
    const now = drawer.current;
    if (!now) return;
    if (!skinOn) giveSkinView(now);
    if (skinMaps) now.setSkinMaps(skinMaps.score, skinMaps.cut);
    else now.clearSkinMaps();
    if (skinOn) giveSkinView(now);
  }, [skinOn, skinMaps, base, drawerRound]);
  const skinKey = skinKeyOf(skinView);
  useEffect(() => {
    if (drawer.current && skinKey !== givenSkin.current) drawSoon();
  }, [skinKey]);

  // Slider moves redraw once per frame with the newest values.
  const f = latest.current.factors;
  const factorKey = factorsKey(f);
  useEffect(() => {
    if (drawn) drawSoon();
  }, [factorKey, drawn]);

  const retouched = drawn !== null && drawn.url === photo.screenUrl && drawn.tools.some((tool) => settings[ownerOf(tool)].on);
  const visible = canDraw && (skin ? skinOn : paneDraw ? true : !before && retouched);
  // The screen copy's size once the drawer has it for the photo shown.
  const size = base && base.url === photo.screenUrl ? { width: base.width, height: base.height } : null;
  return { canvasRef, image, loadBase, visible, covered: visible && skinOn, size, brush };
}
type Pan = { x: number; y: number };

/** The hand mode that is on, with the sizes it uses. */
export type HandInput = { mode: Exclude<HandMode, null>; sizes: HandSizes };
/** An edit of one photo's settings made from its newest settings; null when it changes nothing. */
export type SettingsEdit = (settings: RetouchSettings) => RetouchSettings | null;
/**
 * What a press on the photo is: a pan (no hand mode), a click of Heal by hand or Mark clothes (`at`: the screen-copy
 * pixel under the pointer, null off the photo), which pans instead once it is a drag, or a Volume brush stroke.
 */
type Press =
  | { kind: "pan"; x: number; y: number; from: Pan }
  | { kind: "click"; x: number; y: number; from: Pan; photoId: string; mode: ClickMode; alt: boolean;
      at: [number, number] | null; width: number; height: number; drag: boolean }
  /** Camera RAW's pick mode: a press that stays a click gives its point (null off the picture), a drag pans. */
  | { kind: "pick"; x: number; y: number; from: Pan; photoId: string; at: { x: number; y: number } | null; drag: boolean; curve: boolean }
  | { kind: "stroke" };
const NO_EDIT = () => undefined;
const NO_RESERVE = { right: 0, bottom: 0 };
/** About the size of `.zoom-group` in styles.css (CSS px), for a pan computed before the group is on the page. */
const ZOOM_GROUP_SIZE = { right: 170, bottom: 28 };

/**
 * The open photo in the centre: its screen copy at `scale` (photo pixels per device pixel; null while it is not known),
 * or why it can't be shown. The stage reports its size through `onBox`. A photo larger than the stage is panned by a drag
 * or the wheel; Ctrl or Cmd with the wheel steps the zoom and a double-click switches between Fit and the largest scale.
 * Find… is offered when `onFind` is given.
 *
 * In Result the tools' changes are drawn on a canvas that lies exactly over the screen copy (same box, zoom and pan),
 * once a tool that is on is ready. Original (`before`) shows the screen copy alone, with an "Original" label in the
 * corner. While the Skin Mask section is open (`skin`) the canvas draws its view instead, once the skin is found.
 *
 * Hand modes (spec §6), while `hand` is given: a circle cursor of the current size follows the pointer.
 * - Heal by hand and Mark clothes show a ring for each spot or mark (an SVG in the photo's box). A click (a press that
 *   moves less than 4 screen pixels) adds one at the screen-copy pixel under the pointer; Alt+click removes the nearest
 *   one under it. Each goes to `onEdit`. A drag pans as without a mode.
 * - Brush and Erase paint the Volume mask while dragging; a finished stroke goes to the session's `strokes` queue,
 *   which saves it and tells the session view (a failed one is taken back here).
 * - The wheel pans and Ctrl or Cmd with it zooms, as without a mode; a double-click doesn't zoom (quick clicks add spots).
 *
 * The pan is the session's (`pan`, `onPan`): the photo centre's offset from the box centre, CSS px. In Compare
 * (`compare`) the stage holds the Before and After panes side by side (one above the other on a narrow stage) and one
 * canvas over both, drawn in window mode; the box is the first pane's, so both panes show one zoom and pan, and a drag
 * or the wheel in either pane moves it. The screen copy stays hidden there as the drawer's base.
 */
const NO_MISSING = () => undefined;

export function OpenPhoto({
  photo, onFind, scale, onBox, onStep, onToggle, tools, settings, before, act, strokes, showChanges = null, hand = null, skin = null, pick = null,
  onEdit = NO_EDIT, onMaskMissing = NO_MISSING, pan: held, onPan, compare = false, rawPreview = false, rawScreenUrl, rawFilter, children,
}: {
  photo: PhotoView;
  /** Camera RAW draws its developed screen copy directly, without a Retoucher compositor. */
  rawPreview?: boolean;
  rawScreenUrl?: string | null;
  rawFilter?: string;
  onFind: ((photoId: string) => void) | null;
  scale: number | null;
  /** The box the photo is placed in (CSS px) and whether it is Compare's first pane (true) or the stage (false). */
  onBox: (box: Box, pane: boolean) => void;
  onStep: (direction: 1 | -1) => void;
  onToggle: () => void;
  /** This photo's tools as the main process has them, or null. */
  tools: OpenTools | null;
  /** The settings to draw: a drag's live values while there is one. */
  settings: RetouchSettings;
  before: boolean;
  act: Act;
  /** The session's Volume brush strokes being saved (they go on when this view closes). */
  strokes: StrokeQueue;
  /** Show changes: the tool to tint (null: all of them) and whether Volume's brush mode darkens; null: off. */
  showChanges?: ShowMode | null;
  /** The hand mode that is on; null: none. */
  hand?: HandInput | null;
  /** Skin Mask, while its section is open; null: it is closed. */
  skin?: SkinInput | null;
  /** Pick mode of Camera RAW, while it is on: the line it shows and what a click gives (parts 0..1 of the picture); null: off. */
  pick?: { line: string; onPoint: (x: number, y: number, image: HTMLImageElement) => void } |
    { line: string; onCurve: (image: HTMLImageElement, x: number, y: number, delta: number) => void } | null;
  /** One click or Alt+click of a hand mode: one Undo step of its own. */
  onEdit?: (photoId: string, edit: SettingsEdit) => void;
  /** The Volume mask the settings name could not be loaded (name), or one loaded (null): the panel says so. */
  onMaskMissing?: (photoId: string, name: string | null) => void;
  /** The pan the session holds for the open photo (the same for both panes in Compare). */
  pan: Held;
  /** A new pan for the open photo. */
  onPan: (held: Held) => void;
  /** Compare: the Before and After panes under one zoom and pan. */
  compare?: boolean;
  /** Controls that lie over the stage (the zoom group); they keep their own presses. */
  children?: ReactNode;
}) {
  const stage = useRef<HTMLElement>(null);
  const cursor = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState<Box | null>(null);
  const [panes, setPanes] = useState<PaneRects | null>(null);
  const [dragging, setDragging] = useState(false);
  const press = useRef<Press | null>(null);
  /** Whether the last press but one, and the last one, were in pick mode: a double-click that began there does not zoom,
   *  also when the answer ended the mode in between. */
  const pickPresses = useRef([false, false]);
  const comparing = compare && photo.status === "ready" && Boolean(photo.screenUrl);

  const dpr = window.devicePixelRatio || 1;
  const sized = photo.status === "ready" && photo.screenUrl && scale !== null && photo.width !== null && photo.height !== null && box !== null;
  const shown: Box | null = sized ? { width: (photo.width! * scale!) / dpr, height: (photo.height! * scale!) / dpr } : null;
  // In the single view the pan goes on by the size of the zoom group (`.zoom-group` in styles.css), which lies over the
  // stage's bottom right corner: the photo's own corner can then come out from under it. Not in Compare or Skin Mask.
  const reserving = Boolean(children) && !compare && skin === null;
  const reserveNow = () => {
    if (!reserving) return NO_RESERVE;
    const group = stage.current?.querySelector(".zoom-group")?.getBoundingClientRect();
    return group ? { right: group.width, bottom: group.height } : ZOOM_GROUP_SIZE;
  };
  const pan = shown && box && scale !== null ? clampPan(settled(held, photo.id, scale), shown, box, reserveNow()) : NO_PAN;
  const pannable = shown !== null && box !== null && (shown.width > box.width + 0.5 || shown.height > box.height + 0.5);
  // Compare's window draw: each pane shows the photo window the shared scale and pan give it (the pan in device px).
  const devicePan = { x: pan.x * dpr, y: pan.y * dpr };
  const paneDraw: PaneDraw | null = comparing && sized && panes ? (() => {
    const photoSize = { width: photo.width!, height: photo.height! };
    const [first, second] = panes.rects;
    return {
      buffer: panes.buffer,
      panes: [
        { ...first, window: paneWindow(first, photoSize, scale!, devicePan), before: true },
        { ...second, window: paneWindow(second, photoSize, scale!, devicePan), before },
      ],
    };
  })() : null;
  const after = useAfterView(photo, tools, settings, before, act, showChanges, strokes, onMaskMissing, skin, paneDraw, eyesOf(tools), rawPreview);

  // The box: the stage's content box, or in Compare the first pane (with both panes' rectangles in device px).
  const compareNow = useRef(comparing);
  compareNow.current = comparing;
  const onBoxNow = useRef(onBox);
  onBoxNow.current = onBox;
  const measure = () => {
    const element = stage.current;
    if (!element) return;
    const ratio = window.devicePixelRatio || 1;
    const area = element.getBoundingClientRect();
    const found = compareNow.current ? element.querySelectorAll<HTMLElement>(":scope > .compare-panes > .pane") : [];
    let next: Box;
    let pane = false;
    if (found.length === 2) {
      const rectOf = (one: HTMLElement): PaneRect => {
        const r = one.getBoundingClientRect();
        return {
          x: Math.round((r.left - area.left) * ratio), y: Math.round((r.top - area.top) * ratio),
          width: Math.round(r.width * ratio), height: Math.round(r.height * ratio),
        };
      };
      const made: PaneRects = {
        buffer: { width: Math.round(area.width * ratio), height: Math.round(area.height * ratio) },
        rects: [rectOf(found[0]!), rectOf(found[1]!)],
      };
      setPanes((old) => (old && JSON.stringify(old) === JSON.stringify(made) ? old : made));
      const first = found[0]!.getBoundingClientRect();
      next = { width: first.width, height: first.height };
      pane = true;
    } else {
      setPanes(null);
      const style = getComputedStyle(element);
      next = {
        width: area.width - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight),
        height: area.height - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom),
      };
    }
    setBox((old) => (old && old.width === next.width && old.height === next.height ? old : next));
    onBoxNow.current(next, pane);
  };
  useEffect(() => {
    const element = stage.current;
    if (!element) return;
    const watcher = new ResizeObserver(() => measure());
    watcher.observe(element);
    return () => watcher.disconnect();
  }, []);
  // Compare coming or going changes the box before the window paints.
  useLayoutEffect(measure, [comparing]);

  // Zooming, resizing or opening Skin Mask can leave the held pan outside the new limits; bring it back so it doesn't return later.
  useEffect(() => {
    if (!shown || !box || scale === null) return;
    const next = clampPan(settled(held, photo.id, scale), shown, box, reserveNow());
    if (held.id === photo.id && held.scale === scale && next.x === held.x && next.y === held.y) return;
    onPan({ id: photo.id, scale, ...next });
  }, [photo.id, scale, shown?.width, shown?.height, box?.width, box?.height, reserving]);

  // The wheel needs preventDefault, which React's own (passive) wheel listener can't do.
  const latest = useRef({ pannable, shown, box, onStep, photoId: photo.id, scale, sized: Boolean(sized), pan, onPan, reserveNow });
  latest.current = { pannable, shown, box, onStep, photoId: photo.id, scale, sized: Boolean(sized), pan, onPan, reserveNow };
  useEffect(() => {
    const element = stage.current;
    if (!element) return;
    const onWheel = (event: WheelEvent) => {
      const now = latest.current;
      if (!now.sized) return;
      if (event.ctrlKey || event.metaKey) {
        event.preventDefault();
        if (event.deltaY !== 0) now.onStep(event.deltaY < 0 ? 1 : -1);
        return;
      }
      if (!now.pannable || !now.shown || !now.box) return;
      event.preventDefault();
      const { shown, box, photoId, scale, pan: from } = now;
      if (scale === null) return;
      const next = clampPan({ x: from.x - event.deltaX, y: from.y - event.deltaY }, shown, box, now.reserveNow());
      now.pan = next; // a wheel event before the next render goes on from here
      now.onPan({ id: photoId, scale, ...next });
    };
    element.addEventListener("wheel", onWheel, { passive: false });
    return () => element.removeEventListener("wheel", onWheel);
  }, []);

  // Leaving Brush and Erase takes back a stroke still being painted.
  const brushing = hand?.mode === "brush" || hand?.mode === "erase";
  useEffect(() => {
    if (!brushing) after.brush.cancel();
  }, [brushing]);

  const picking = pick !== null && Boolean(sized) && !comparing;
  const down = (event: PointerEvent<HTMLElement>) => {
    if (event.button !== 0 || press.current) return;
    pickPresses.current = [pickPresses.current[1]!, picking];
    if (picking) {
      const img = after.image.current;
      if (!img) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      press.current = {
        kind: "pick", x: event.clientX, y: event.clientY, from: pan, photoId: photo.id,
        at: pickPoint(event.clientX, event.clientY, img.getBoundingClientRect()), drag: false, curve: "onCurve" in pick,
      };
      return;
    }
    if (hand) {
      const img = after.image.current;
      const size = after.size;
      if (!sized || !img || !size) return;
      const rect = img.getBoundingClientRect();
      if (hand.mode === "brush" || hand.mode === "erase") {
        const [x, y] = maskPoint(event.clientX, event.clientY, rect, size.width, size.height);
        const radius = brushRadius(hand.sizes.brush, rect.width, size.width);
        if (!after.brush.begin(x, y, { radius, softness: hand.sizes.softness / 100, target: hand.mode === "brush" ? 255 : 0 })) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        press.current = { kind: "stroke" };
        return;
      }
      event.currentTarget.setPointerCapture(event.pointerId);
      press.current = {
        kind: "click", x: event.clientX, y: event.clientY, from: pan, photoId: photo.id, mode: hand.mode, alt: event.altKey,
        at: pixelUnder(event.clientX, event.clientY, rect, size.width, size.height), ...size, drag: false,
      };
      return;
    }
    if (!pannable) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    press.current = { kind: "pan", x: event.clientX, y: event.clientY, from: pan };
    setDragging(true);
  };
  const move = (event: PointerEvent<HTMLElement>) => {
    placeCursor(event);
    const start = press.current;
    if (!start) return;
    if (start.kind === "pick" && start.curve) return;
    if (start.kind === "stroke") {
      const img = after.image.current;
      const size = after.size;
      if (img && size) after.brush.move(...maskPoint(event.clientX, event.clientY, img.getBoundingClientRect(), size.width, size.height));
      return;
    }
    if (start.kind === "click" || start.kind === "pick") {
      // A press stays a click until it has moved 4 screen pixels; then it pans, from where it began.
      if (!start.drag) {
        if (!isDrag(start, { x: event.clientX, y: event.clientY })) return;
        start.drag = true;
        if (pannable) setDragging(true);
      }
      if (!pannable) return;
    }
    if (!shown || !box || scale === null) return;
    onPan({ id: photo.id, scale, ...clampPan({ x: start.from.x + event.clientX - start.x, y: start.from.y + event.clientY - start.y }, shown, box, reserveNow()) });
  };
  const finish = (event: PointerEvent<HTMLElement>) => {
    const start = press.current;
    if (!start) return;
    press.current = null;
    setDragging(false);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
    // Only a release ends a press normally; a cancel, or a capture lost some other way, takes it back.
    const cancelled = event.type !== "pointerup";
    if (start.kind === "stroke") {
      if (cancelled) after.brush.cancel();
      else after.brush.end();
      return;
    }
    if (start.kind === "pick") {
      if (cancelled || !start.at || start.photoId !== photo.id || !pick) return;
      const { x, y } = start.at;
      if (start.curve && "onCurve" in pick && after.image.current) {
        const delta = Math.round((start.y - event.clientY) * 3);
        if (delta) pick.onCurve(after.image.current, x, y, delta);
      } else if (!start.curve && !start.drag && "onPoint" in pick && after.image.current) {
        pick.onPoint(x, y, after.image.current);
      }
      return;
    }
    if (start.kind !== "click" || cancelled || start.drag || !start.at || hand?.mode !== start.mode || start.photoId !== photo.id) return;
    // A click: one spot or mark more, or with Alt the nearest one under the pointer less (nothing off the photo).
    const { mode, width, height } = start;
    const [x, y] = toFraction(start.at[0], start.at[1], width, height);
    if (start.alt) {
      onEdit(photo.id, (now) => withoutCircle(now, mode, x, y, width, height));
    } else if (photo.width !== null && photo.height !== null) {
      const r = circleRadius(mode, hand.sizes, photo.width, photo.height);
      onEdit(photo.id, (now) => withCircle(now, mode, x, y, r));
    }
  };

  // The circle cursor follows the pointer without a render (it moves on every pointer move, also while painting).
  const placeCursor = (event: PointerEvent<HTMLElement>) => {
    const element = cursor.current;
    if (!element) return;
    const area = event.currentTarget.getBoundingClientRect();
    element.style.transform = `translate(${event.clientX - area.left}px, ${event.clientY - area.top}px) translate(-50%, -50%)`;
    element.dataset.at = "";
  };
  const hideCursor = () => {
    if (cursor.current) delete cursor.current.dataset.at;
  };

  const inHand = hand !== null && Boolean(sized);
  const className = ["stage", comparing && "is-compare", pannable && "can-pan", inHand && "in-hand", picking && "in-pick", dragging && "is-panning"]
    .filter(Boolean).join(" ");
  const imageClass = comparing
    ? "stage-image is-hidden"
    : ["stage-image", shown && "is-sized", after.covered && "is-covered"].filter(Boolean).join(" ");
  const afterClass = ["stage-after", shown && "is-sized", !after.visible && "is-hidden"].filter(Boolean).join(" ");
  const place =shown ? { width: shown.width, height: shown.height, transform: `translate(calc(-50% + ${pan.x}px), calc(-50% + ${pan.y}px))` } : undefined;
  // The Original label sits in the photo's top left corner, kept inside the stage (whose padding is 16 px). Developing…
  // takes the same place while a RAW photo is developed, and then Original is not shown.
  const corner = shown && box
    ? { left: Math.max(12, (box.width + 32 - shown.width) / 2 + pan.x + 10), top: Math.max(12, (box.height + 32 - shown.height) / 2 + pan.y + 10) }
    : undefined;
  // Heal by hand and Mark clothes show their spots or marks as rings, in screen-copy pixels over the photo.
  const rings: readonly Circle[] | null = hand?.mode === "heal" ? settings.heal.hand : hand?.mode === "fabric" ? settings.fabric.marks : null;
  const ringBox = after.size;
  const cursorAcross = hand && shown && photo.width !== null && photo.height !== null
    ? cursorSize(hand.mode, hand.sizes, photo.width, photo.height, shown.width, shown.height)
    : null;
  // For the end-to-end run: the scale, the pan (CSS px) and, in Compare, the After pane's photo window.
  const afterWindow = paneDraw?.panes[1].window;
  return (
    <section ref={stage} className={className} aria-label="Photo view" data-hand={inHand ? hand!.mode : undefined}
      data-scale={scale ?? undefined} data-pan={`${pan.x} ${pan.y}`}
      data-window={afterWindow ? `${afterWindow.x} ${afterWindow.y} ${afterWindow.step}` : undefined}
      onPointerDown={down} onPointerMove={move} onPointerUp={finish} onPointerCancel={finish} onLostPointerCapture={finish}
      onPointerLeave={hideCursor}
      onDoubleClick={sized && !hand && !pick ? () => { if (!pickPresses.current[0]) onToggle(); } : undefined}>
      {photo.status === "ready" && photo.screenUrl ? (
        <>
          {/* Loaded with CORS so the Result view may read its pixels; the media protocol allows only this app. */}
          <img ref={after.image} className={imageClass} src={rawScreenUrl ?? photo.screenUrl} alt={photo.name} draggable={false}
            style={comparing ? undefined : rawFilter ? { ...place, filter: rawFilter } : place} crossOrigin="anonymous" onLoad={after.loadBase} />
          {/* One canvas, kept across Compare: over the photo in Result, over the whole stage in Compare. */}
          {!rawPreview && <canvas ref={after.canvasRef} className={comparing ? "stage-compare" : afterClass} style={comparing ? undefined : place}
            aria-hidden="true" />}
          {!comparing && rings && place && ringBox && (
            <svg className="stage-marks" style={place} viewBox={`0 0 ${ringBox.width} ${ringBox.height}`} preserveAspectRatio="none"
              aria-hidden="true" data-rings={rings.length}>
              {rings.map(([x, y, r], index) => {
                const at = { cx: x * (ringBox.width - 1) + 0.5, cy: y * (ringBox.height - 1) + 0.5, r: r * Math.min(ringBox.width, ringBox.height) };
                return (
                  <g key={index}>
                    <circle className="ring-under" {...at} />
                    <circle className="ring" {...at} />
                  </g>
                );
              })}
            </svg>
          )}
          {!comparing && cursorAcross !== null && inHand && (
            <div ref={cursor} className="hand-cursor" style={{ width: cursorAcross, height: cursorAcross }} aria-hidden="true" />
          )}
          {comparing ? (
            <div className="compare-panes">
              <div className="pane" data-pane="before"><p className="stage-label">Before</p></div>
              <div className="pane" data-pane="after">
                {developing(photo.raw)
                  ? <p className="stage-label" role="status">{RAW_WORDS.developing}</p>
                  : before && <p className="stage-label">Before</p>}
              </div>
            </div>
          ) : (
            <>
              {before && !developing(photo.raw) && <p className="stage-label" style={corner}>Original</p>}
              {developing(photo.raw) && <p className="stage-label" role="status" style={corner}>{RAW_WORDS.developing}</p>}
              {pick && <p className="stage-label raw-pick-line" role="status">{pick.line}</p>}
            </>
          )}
        </>
      ) : photo.status === "ready" && photo.raw ? (
        <div className="stage-message">
          {photo.raw.newer ? <p>{RAW_WORDS.newer}</p> : photo.raw.state === "failed" ? <p className="problem">{rawLine(photo.raw)?.text}</p> : <p role="status">{RAW_WORDS.developing}</p>}
        </div>
      ) : photo.status === "reading" ? (
        <div className="stage-message">
          <p role="status">Reading…</p>
          {photo.message && <p className="muted">{photo.message}</p>}
        </div>
      ) : photo.status === "missing" ? (
        <div className="stage-message">
          <p>{photo.message}</p>
          {onFind && <button type="button" className="button" onClick={() => onFind(photo.id)}>Find…</button>}
        </div>
      ) : (
        <div className="stage-message">
          <p className="problem">{photo.message}</p>
        </div>
      )}
      {children}
    </section>
  );
}
