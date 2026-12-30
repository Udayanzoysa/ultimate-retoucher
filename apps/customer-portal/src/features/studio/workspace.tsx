"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { newIdempotencyKey } from "@founders/api-client";
import {
  ArrowDownToLine, ArrowLeft, ChevronDown, Coins, ImagePlus, Layers, LoaderCircle, Sparkles, X,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import { useCustomerSession } from "@/components/customer-shell";
import { PlanBadge } from "@/components/plan-badge";
import { BillingNote } from "@/components/billing-note";
import { creditCount } from "@/components/balance-words";
import {
  blemishRemovalCode, cancelJob, cloudRetouchCode, completeUpload, creditSummaryKey, developRawCode, getCreditSummary, getJob, getPhotoJobs,
  getOperations, isJobActive, jobName, manualAdjustmentCode, retouchSelectionCode, sendChunk, spotHealingCode, startUpload, studioJobPath, studioQueries,
  submitStudioJob, uploadStudioImage,
  type EditingJob, type EditingOperation, type HealSpot, type JobSubmission, type ManualAdjustmentKey, type ManualAdjustments as AdjustmentValues,
  type ProcessingProvider, type StudioImage,
} from "./api";
import { CameraRawSection } from "./camera-raw/camera-raw-section";
import { catchUpJob, developFailure, developSequence, rawStage, shownDevelopParams, type RawStage } from "./camera-raw/develop-state";
import { isPhotoMounted, mountPhoto } from "./camera-raw/mounted-photos";
import { acceptList, isRawName, MAX_RAW_BYTES, RAW_WORDS } from "./camera-raw/raw-file";
import { DEFAULT_RECIPE, developParams, recipeOf, SECTION_WORDS, type DevelopParams } from "./camera-raw/recipe";
import { uploadInPieces } from "./camera-raw/upload-pieces";
import { collapseDevelops, currentDevelop, developName, isDevelopJob } from "./camera-raw/versions";
import { CompareCanvas, type CompareMode } from "./compare-canvas";
import { displayError } from "./display-error";
import { editBase, manualEditBase, spotEditBase, toolEditBase } from "./edit-base";
import { capabilitiesKey, cloudGate, engineInfo, getCapabilities, premiumDisclosure } from "./engine/capabilities";
import { engineChoice, offersRealRun } from "./engine/engine-choice";
import { modeOptions } from "./engine/mode-options";
import { ProcessingChoice } from "./engine/processing-choice";
import { jobProblem, releasedWords } from "./failures";
import { FileDrop } from "./file-drop";
import { JobStatusBadge } from "./job-status";
import { ManualAdjustments } from "./manual-adjustments";
import { ManualPreview } from "./manual-preview";
import { isMaskJob, maskSaveError, maskSaveStatus, maskSettings, maskState, maskToFollow, photoVersions, shownMask } from "./masks";
import { clickHead, initialSection, type HeadClick, type Section } from "./panel/open-section";
import { PanelSection } from "./panel/panel-section";
import { brushEditorName, viewBarLabel } from "./panel/view-bar-label";
import { costWords, orderTools } from "./panel/sections";
import { StudioPanel } from "./panel/studio-panel";
import { activeKey, panelView, pickRail, railTools, shownTool, type RailPick } from "./rail/rail-state";
import { ToolRail, type RailEntry } from "./rail/tool-rail";
import { RetouchPanel } from "./retouch/retouch-panel";
import { applyParams, retouchStep } from "./retouch/steps";
import { retouchTools, savesMask } from "./retouch/tools";
import type { ViewState } from "./retouch/view-state";
import { savedAdjustments } from "./saved-adjustments";
import { draftFromJob, emptyDraft, type Draft } from "./selection/draft";
import { QuoteDialog } from "./selection/quote-dialog";
import { retouchBase } from "./selection/retouch-base";
import { SelectionResult } from "./selection/selection-result";
import { SelectionSection, ToolClose } from "./selection/selection-section";
import { jobMode, priceNote } from "./selection/selection-words";
import { usePhotoRetouch } from "./selection/use-photo-retouch";
import { SpotHeal } from "./spot-heal";
import { ViewSwitch } from "./view-switch";
import p from "./panel/panel.module.css";
import styles from "./studio.module.css";

const fabricRetouchingCode = "FABRIC_RETOUCHING";

/** The panel’s views besides Retouch, as the rail and the panel’s title name them. */
const viewNames = { raw: SECTION_WORDS.section, more: "More tools", adjust: "Adjust" } as const;

function adjustmentSignature(values: AdjustmentValues) {
  return JSON.stringify(Object.entries(values).filter(([, value]) => value !== 0).sort(([first], [second]) => first.localeCompare(second)));
}

type EditReview = {
  fingerprint: string;
  name: string;
  creditCost: number;
  cloud: boolean;
  retry: boolean;
  createsVersion: boolean;
};

function refreshJobQueries(client: ReturnType<typeof useQueryClient>) {
  void client.invalidateQueries({ queryKey: creditSummaryKey });
  void client.invalidateQueries({ queryKey: studioQueries.jobs });
}

const pieceTransport = { start: startUpload, send: sendChunk, complete: completeUpload };

/**
 * A Camera RAW photo's develop requests in this browser, kept across job pages (each page is a workspace of its own):
 * the newest request's number and settings, the newest answered and its job, the number of each job asked for here,
 * the newest request's failure words (shown on whichever of the photo's pages is on screen), and the last ready
 * development.
 */
type DevelopSession = {
  latest: number;
  answered: number;
  answeredJob: string | null;
  asked: DevelopParams | null;
  jobs: Record<string, number>;
  failure: { text: string; retry: boolean } | null;
  ready: { jobId: string; output: StudioImage; profile: string } | null;
};
const emptySession: DevelopSession = { latest: 0, answered: 0, answeredJob: null, asked: null, jobs: {}, failure: null, ready: null };
const developSessionKey = (photoId: string) => ["studio-develop-session", photoId] as const;
const developSequences = new Map<string, ReturnType<typeof developSequence>>();

function photoSequence(photoId: string) {
  let sequence = developSequences.get(photoId);
  if (!sequence) {
    sequence = developSequence();
    developSequences.set(photoId, sequence);
  }
  return sequence;
}

/** The develop job a version was built on: its base, that base's base and so on, read from the list where it can be. */
async function findDevelop(baseJobId: string, listed: readonly EditingJob[], signal: AbortSignal) {
  let next: string | null | undefined = baseJobId;
  for (let step = 0; next && step < 100; step += 1) {
    const id: string = next;
    const base: EditingJob = listed.find((entry) => entry.id === id) ?? await getJob(id, signal);
    if (isDevelopJob(base)) return base;
    next = base.baseJobId;
  }
  return null;
}

export function Workspace({ initialJobId }: { initialJobId?: string }) {
  const client = useQueryClient();
  const router = useRouter();
  const { user } = useCustomerSession();
  const [operationId, setOperationId] = useState<string>();
  const [chosenProvider, setChosenProvider] = useState<ProcessingProvider>();
  const [newOriginal, setNewOriginal] = useState<StudioImage | null>(null);
  const [newReference, setNewReference] = useState<StudioImage | null>(null);
  const [compareMode, setCompareMode] = useState<CompareMode>("slider");
  const [chosenSection, setSection] = useState<Section | undefined>();
  // The rail tool whose settings Retouch shows; it is remembered while another view is on screen.
  const [openTool, setOpenTool] = useState<string | null>(null);
  // Whether the single tools are listed while no section is open; undefined until the customer picks in the rail.
  const [moreListed, setMoreListed] = useState<boolean>();
  const [notice, setNotice] = useState("");
  const [uploadError, setUploadError] = useState("");
  const [uploadProgress, setUploadProgress] = useState<{ sent: number; total: number } | null>(null);
  const [editWarning, setEditWarning] = useState("");
  const [review, setReview] = useState<EditReview | null>(null);
  const [manualDraft, setManualDraft] = useState<AdjustmentValues | null>(null);
  const [spotDraft, setSpotDraft] = useState<{ imageId: string; spots: HealSpot[] } | null>(null);
  const [fabricDraft, setFabricDraft] = useState<HealSpot[] | null>(null);
  // null until the customer changes a tick: then the ticks of the job on screen, or none.
  const [selectionDraft, setSelectionDraft] = useState<Draft | null>(null);
  const [spotOpen, setSpotOpen] = useState(false);
  // null until the customer opens or closes the live panel: a mask opened by its link starts with the panel open.
  const [retouchOpen, setRetouchOpen] = useState<boolean | null>(null);
  const [retouchDraft, setRetouchDraft] = useState<{ key: string; params: Record<string, number> } | null>(null);
  // The mask job this page follows: the last one saved here, or one found still running. Told: the customer has moved on
  // from how it ended.
  const [maskWatch, setMaskWatch] = useState<{ id: string; told: boolean } | null>(null);
  // The last mask that finished while this page followed it.
  const [finishedMask, setFinishedMask] = useState<EditingJob>();
  // Where the live preview puts its parts (the open section's head, body and action row, and the view bar).
  const [headSlot, setHeadSlot] = useState<HTMLElement | null>(null);
  const [controlsSlot, setControlsSlot] = useState<HTMLElement | null>(null);
  const [actionsSlot, setActionsSlot] = useState<HTMLElement | null>(null);
  const [viewBarSlot, setViewBarSlot] = useState<HTMLElement | null>(null);
  const [liveComparing, setLiveComparing] = useState(false);
  // The live preview's Compare (Before and After side by side) and its zoom and pan (null: the fit).
  const [compare, setCompare] = useState(false);
  const [view, setView] = useState<ViewState | null>(null);
  // The job the customer chose to start again from the original for; any other job on screen is built on.
  const [originalFor, setOriginalFor] = useState<string | null>(null);
  const attempt = useRef<{ fingerprint: string; key: string } | null>(null);
  const manualAttempt = useRef<{ fingerprint: string; key: string } | null>(null);
  const spotAttempt = useRef<{ fingerprint: string; key: string } | null>(null);
  const maskAttempt = useRef<{ fingerprint: string; key: string } | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  // False once this workspace has gone: an upload it started then neither develops nor opens a page.
  const alive = useRef(true);
  const uploadAbort = useRef<AbortController | null>(null);
  const confirmation = useRef<HTMLDialogElement>(null);
  const panelId = useId();
  const railId = useId();

  const catalog = useQuery({ queryKey: studioQueries.operations, queryFn: ({ signal }) => getOperations(signal) });
  const capabilities = useQuery({ queryKey: capabilitiesKey, queryFn: ({ signal }) => getCapabilities(signal) });
  const balance = useQuery({ queryKey: creditSummaryKey, queryFn: ({ signal }) => getCreditSummary(signal) });
  const active = useQuery({
    queryKey: studioQueries.job(initialJobId ?? ""),
    queryFn: ({ signal }) => getJob(initialJobId ?? "", signal),
    enabled: Boolean(initialJobId),
    refetchInterval: ({ state }) => isJobActive(state.data) ? 1400 : false,
    retry: 1,
  });
  const submission = {
    mutationFn: ({ jobPayload, key }: { jobPayload: JobSubmission; key: string }) => submitStudioJob(jobPayload, key),
    onSuccess: (created: EditingJob) => {
      client.setQueryData(studioQueries.job(created.id), created);
      refreshJobQueries(client);
    },
    onError: () => {
      void client.invalidateQueries({ queryKey: creditSummaryKey });
      void client.invalidateQueries({ queryKey: studioQueries.operations });
      void client.invalidateQueries({ queryKey: capabilitiesKey });
    },
  };
  const submit = useMutation(submission);
  // A mask is saved next to the version on screen, which stays, so its job is followed apart from the edits.
  const maskSave = useMutation(submission);
  // Develop jobs are asked for apart from the edits: a recipe change may ask again while one is on its way.
  const develop = useMutation(submission);
  // Several tools in one job, priced by a quote first.
  const retouch = usePhotoRetouch({
    pageJobId: initialJobId,
    onStarted: (created) => {
      setNotice(created.id === initialJobId ? "This edit is open already" : "Edit submitted");
      if (created.id !== initialJobId) router.replace(studioJobPath(created.id), { scroll: false });
    },
  });

  const opened = submit.data ?? active.data;
  const openedMask = isMaskJob(opened) ? opened : undefined;
  // The version on screen. A mask is not one: its link opens the original photo, with the Skin Mask panel.
  const job = openedMask ? undefined : opened;
  const source = opened?.original ?? newOriginal;
  const liveOpen = retouchOpen ?? Boolean(openedMask);
  // This photo's own jobs, however old: its versions, its developments and its saved mask.
  const history = useQuery({
    queryKey: [...studioQueries.jobs, "photo", source?.id ?? ""],
    queryFn: ({ signal }) => getPhotoJobs(source?.id ?? "", signal),
    enabled: Boolean(source?.id),
  });
  const listedJobs = history.data ?? [];
  const developJob = isDevelopJob(job);
  const rawPhoto = source?.raw ? source : null;
  // A Camera RAW photo's development, the base of every edit on it (never the RAW itself): its newest ready develop job,
  // the one on screen included. An older server’s list holds only the newest jobs, so when none of the photo’s develops is in
  // it, the develop the version on screen was built on is found through its bases.
  const listedDevelop = rawPhoto ? currentDevelop(job && developJob ? [job, ...listedJobs] : listedJobs, rawPhoto.id) : undefined;
  const chainStart = rawPhoto && !listedDevelop && opened && !isDevelopJob(opened) ? opened.baseJobId ?? undefined : undefined;
  const chainedDevelop = useQuery({
    queryKey: ["studio-develop-base", chainStart ?? ""],
    queryFn: ({ signal }) => findDevelop(chainStart ?? "", listedJobs, signal),
    enabled: Boolean(chainStart),
    staleTime: Infinity,
    retry: 1,
  });
  const photoDevelop = listedDevelop ?? (chainStart ? currentDevelop(chainedDevelop.data ? [chainedDevelop.data] : [], rawPhoto?.id) : undefined);
  const developLoading = Boolean(chainStart && chainedDevelop.isPending);
  // The develop a version was built on couldn't be found: the edit can't start until the customer refreshes.
  const chainFailed = Boolean(chainStart && chainedDevelop.isError);
  // A Camera RAW photo's develop page, or its upload before the first develop job is answered.
  const developView = Boolean(rawPhoto && (!job || developJob));
  const developSession = useQuery({
    queryKey: developSessionKey(rawPhoto?.id ?? ""),
    queryFn: () => emptySession,
    enabled: false,
    staleTime: Infinity,
    gcTime: Infinity,
  }).data ?? emptySession;
  const developOutstanding = developSession.latest !== developSession.answered;
  // The page's develop job was asked for here, and a newer one has been asked for since: its result no longer counts.
  const pageSequence = job ? developSession.jobs[job.id] : undefined;
  const stalePage = pageSequence !== undefined && pageSequence !== developSession.latest;
  // The newest request's failure, on whichever of the photo's pages is on screen: "Try again" asks again from there.
  const sessionFailure = developSession.failure;
  // A stale page moves on to the newest development once it is answered.
  const catchUp = job ? catchUpJob({ ...developSession, failed: Boolean(sessionFailure) }, { jobId: job.id, sequence: pageSequence }) : null;
  const lastReadyOutput = developSession.ready;
  const jobStage = developView && rawPhoto ? rawStage({ uploading: false, job: developJob ? job : undefined, photo: rawPhoto }) : null;
  const developStage: RawStage | null = !developView ? null : sessionFailure ? "failed"
    : developOutstanding || stalePage ? "developing" : jobStage;
  // A superseded development's page: its picture is gone, the photo's current development is shown instead.
  const replacedPage = developStage === "replaced";
  const sectionStage: RawStage = developStage ?? (sessionFailure ? "failed" : developOutstanding ? "developing" : "ready");
  const developProblem = sessionFailure ?? (developStage === "failed" && job
    ? job.status === "cancelled" ? { text: jobProblem(job), retry: true } : developFailure(job.status === "failed" ? job.failureCode : null)
    : undefined);
  const askedNewer = developOutstanding || stalePage || Boolean(sessionFailure);
  const pageDevelop = developJob && !replacedPage ? job : undefined;
  const shownParams = shownDevelopParams({ askedNewer, asked: developSession.asked, page: pageDevelop, development: photoDevelop });
  const watchedMask = useQuery({
    queryKey: studioQueries.job(maskWatch?.id ?? ""),
    queryFn: ({ signal }) => getJob(maskWatch?.id ?? "", signal),
    // The page's own job is already polled above, under the same key.
    enabled: Boolean(maskWatch && maskWatch.id !== initialJobId),
    refetchInterval: ({ state }) => isJobActive(state.data) ? 1400 : false,
    retry: 1,
  });
  const followedMask = maskToFollow(watchedMask.data, openedMask, listedJobs, source?.id);
  const followedState = maskState(followedMask, {
    told: Boolean(maskWatch?.told && maskWatch.id === followedMask?.id), unreadable: watchedMask.isError,
  });
  const photoMask = shownMask(listedJobs, source?.id, openedMask, followedMask?.status === "completed" ? followedMask : finishedMask);
  // A superseded development's file is gone: nothing to compare or download.
  const output = developJob && job?.resultDetails.superseded === true ? null : job?.output ?? null;
  // The next edit builds on the version on screen (a completed local edit; a failed or cancelled edit keeps its own
  // base so a retry processes the same input) unless the customer starts from the original. A Camera RAW photo has no
  // original to start from: there the fallback is its development.
  const startFromOriginal = Boolean(job && originalFor === job.id);
  const base = editBase(job, startFromOriginal, photoDevelop);
  const availableBase = editBase(job, false, photoDevelop);
  // A Camera RAW photo is edited in the Studio only, on its development: tools that can't run here are left out.
  const spotAvailable = Boolean(catalog.data?.some((tool) => tool.code === spotHealingCode));
  const operations = orderTools((catalog.data ?? []).filter((tool) => tool.code !== manualAdjustmentCode && tool.code !== spotHealingCode
    && tool.code !== cloudRetouchCode && tool.code !== developRawCode && tool.code !== retouchSelectionCode
    && (!rawPhoto || tool.localAvailable || (tool.code === blemishRemovalCode && spotAvailable))));
  const manualOperation = catalog.data?.find((tool) => tool.code === manualAdjustmentCode);
  const manualJob = job?.operationCode === manualAdjustmentCode;
  const cloudOperation = catalog.data?.find((tool) => tool.code === cloudRetouchCode);
  const selectionOperation = catalog.data?.find((tool) => tool.code === retouchSelectionCode);
  // A job of several tools; an old Cloud Retouch job is one too, shown to read only.
  const retouchJob = job?.operationCode === retouchSelectionCode || job?.operationCode === cloudRetouchCode ? job : undefined;
  const startSection = initialSection({
    jobPage: Boolean(initialJobId), manualJob, retouchJob: Boolean(retouchJob), jobLoaded: Boolean(opened), developJob,
  });
  const pickedSection = chosenSection === undefined ? startSection : chosenSection;
  // A Camera RAW section without a RAW photo counts as no section: Replace photo can put a JPEG where a RAW photo was.
  const section = pickedSection === "raw" && !rawPhoto ? null : pickedSection;
  const jobAdjustments = savedAdjustments(job);
  const adjustments = manualDraft ?? jobAdjustments;
  const currentAdjustmentSignature = adjustmentSignature(adjustments);
  const hasAdjustments = currentAdjustmentSignature !== "[]";
  const previewing = currentAdjustmentSignature !== adjustmentSignature(jobAdjustments);
  const previewingAdjustments = previewing && hasAdjustments;
  const manualBase = manualEditBase(job, startFromOriginal, photoDevelop);
  // A Camera RAW photo is adjusted only from its development.
  const manualImage = manualBase.baseJobId || rawPhoto ? manualBase.image : source ?? undefined;
  const manualBaseUnavailable = Boolean((manualBase.baseJobId || rawPhoto) && !manualBase.image);
  const manualPayload: JobSubmission | null = source && manualOperation && hasAdjustments && !manualBaseUnavailable ? {
    operationId: manualOperation.id, imageId: source.id, processingProvider: "local", params: adjustments,
    ...(manualBase.baseJobId ? { baseJobId: manualBase.baseJobId } : {}),
  } : null;
  const manualFingerprint = manualPayload ? `${manualPayload.operationId}:${manualPayload.imageId}:${manualPayload.baseJobId ?? ""}:${currentAdjustmentSignature}` : "";
  const spotOperation = catalog.data?.find((tool) => tool.code === spotHealingCode);
  const spotJob = job?.operationCode === spotHealingCode;
  // Spot Heal builds on the same base as every tool; on a Spot Heal version it keeps refining that version's own base.
  const spotBase = spotEditBase(job, startFromOriginal, photoDevelop);
  const spotBaseJobId = spotBase.baseJobId;
  const spotBaseMissing = Boolean(spotBaseJobId && !spotBase.image);
  // A Camera RAW photo is healed only on its development.
  const spotBaseUnavailable = spotBaseMissing || Boolean(rawPhoto && !spotBase.image);
  const spotSource = spotBase.image ?? (rawPhoto ? undefined : source);
  const currentSpotDraft = spotDraft && spotDraft.imageId === spotSource?.id ? spotDraft.spots : null;
  const submittedPayload = submit.variables?.jobPayload;
  const submittingSpot = Boolean(submittedPayload && submittedPayload.operationId === spotOperation?.id);
  const submittingManual = Boolean(submittedPayload && submittedPayload.operationId === manualOperation?.id);
  // The tool really chosen or running; `operation` falls back to a tool to show when there is none.
  const toolInUse = operations.find((tool) => operationId ? tool.id === operationId
    : spotJob ? tool.code === blemishRemovalCode : tool.id === opened?.operationId);
  const operation = toolInUse
    ?? operations.find((tool) => tool.code === "COLOR_CORRECTION")
    ?? operations[0];
  const blemishTool = operation?.code === blemishRemovalCode;
  const maskTool = savesMask(operation?.code);
  const localAvailable = Boolean(operation?.localAvailable || (blemishTool && spotOperation));
  // The engine is the customer's choice, never the page's: our own unless they pick the cloud and the server allows it.
  const cloud = cloudGate(capabilities.data, capabilities.isError);
  const providers = operation?.providers ?? [];
  const { provider, cloudOffered, cloudAllowed, cloudReason } = engineChoice({
    providers, chosen: chosenProvider ?? null, rawPhoto: Boolean(rawPhoto), cloud,
  });
  const blemishBrush = Boolean(blemishTool && spotOperation && provider === "local");
  const fabricBrush = operation?.code === fabricRetouchingCode && Boolean(operation.localAvailable) && provider === "local";
  // Live preview tools (local provider only): sliders render in the browser and Apply submits their values.
  // Local Pimple & Blemish is one of them; Retouch4me Blemish keeps the one-click flow below.
  const livePreview = Boolean(operation && retouchTools[operation.code] && operation.localAvailable && provider === "local");
  // Local tools build on the base; Retouch4me (and simulated tools) always edit the original.
  const toolBuildsOnBase = provider === "local" && !(operation?.isSimulated && !localAvailable);
  // Fabric preloads a Fabric version's saved marks, so there it re-edits from that version's own base. The Skin Mask
  // always looks at the original upload: neither its preview nor its job names a base. On a Camera RAW photo every
  // tool, the Skin Mask included, starts from its development and names it as its base.
  const toolBase = toolEditBase(operation?.code, job, startFromOriginal, photoDevelop);
  const toolBaseJobId = toolBuildsOnBase ? toolBase.baseJobId : undefined;
  const toolImage = toolBaseJobId ? toolBase.image : rawPhoto ? undefined : source ?? undefined;
  const toolBaseMissing = Boolean(toolBaseJobId && !toolBase.image);
  const toolBaseUnavailable = toolBaseMissing || Boolean(rawPhoto && !toolImage);
  const retouchKey = livePreview && source && operation ? `${source.id}:${toolBaseJobId ?? "original"}:${operation.id}` : "";
  const retouchParams = retouchKey && retouchDraft?.key === retouchKey ? retouchDraft.params : null;
  // Another photo, base or tool starts unzoomed, without Compare.
  const [viewKey, setViewKey] = useState(retouchKey);
  if (viewKey !== retouchKey) {
    setViewKey(retouchKey);
    setCompare(false);
    setView(null);
  }
  const fabricJob = job?.operationCode === fabricRetouchingCode && job.processingProvider === "local";
  const savedSpots = (fabricBrush ? fabricJob : spotJob) && job?.params && "spots" in job.params ? job.params.spots : [];
  const spots = (fabricBrush ? fabricDraft : currentSpotDraft) ?? savedSpots;
  const spotsChanged = JSON.stringify(spots) !== JSON.stringify(savedSpots);
  const spotPayload: JobSubmission | null = source && spotOperation && blemishBrush && !spotBaseUnavailable && spots.length ? {
    operationId: spotOperation.id, imageId: source.id, processingProvider: "local", expectedCreditCost: 0, params: { spots },
    ...(spotBaseJobId ? { baseJobId: spotBaseJobId } : {}),
  } : null;
  const spotFingerprint = spotPayload ? JSON.stringify([spotPayload.operationId, spotPayload.imageId, spotPayload.baseJobId, spots]) : "";
  const brushSource = fabricBrush ? toolImage : spotSource;
  const reference = newReference ?? (operation?.id === job?.operationId ? job?.reference ?? null : null);
  const available = balance.data?.available;
  const canAfford = Boolean(operation && (operation.creditCost === 0 || (available !== undefined && available >= operation.creditCost)));
  const payload: JobSubmission | null = operation && source && provider && !toolBaseUnavailable && (!operation.requiresReference || reference)
    && (!fabricBrush || spots.length) && (!livePreview || retouchParams) ? {
    operationId: operation.id,
    imageId: source.id,
    processingProvider: provider,
    expectedCreditCost: operation.creditCost,
    ...(toolBaseJobId ? { baseJobId: toolBaseJobId } : {}),
    ...(operation.requiresReference && reference ? { referenceImageId: reference.id } : {}),
    // Fabric (a live tool that needs marks) sends its changed sliders plus the marks.
    ...(livePreview && retouchParams ? { params: applyParams(retouchParams, spots, fabricBrush) } : {}),
  } : null;
  const fingerprint = payload ? JSON.stringify([
    payload.operationId, payload.imageId, payload.processingProvider, payload.baseJobId, payload.referenceImageId, payload.params,
  ]) : "";
  const shownDraft = capabilities.data
    ? selectionDraft ?? (retouchJob && draftFromJob(retouchJob, capabilities.data)) ?? emptyDraft(capabilities.data) : null;
  const pending = isJobActive(job);
  const loadingJob = Boolean(initialJobId && active.isPending);
  const submitted = submit.isSuccess;
  const editingBlocked = Boolean(initialJobId && !active.data) || pending || submit.isPending || submitted || retouch.busy;
  const versions = photoVersions(listedJobs, source?.id);
  const latest = job && !versions.some((entry) => entry.id === job.id) ? [job, ...versions] : versions;

  useEffect(() => {
    if (opened?.status && !isJobActive(opened)) refreshJobQueries(client);
  }, [client, opened]);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      uploadAbort.current?.abort();
    };
  }, []);

  const rawPhotoId = rawPhoto?.id;
  useEffect(() => (rawPhotoId ? mountPhoto(rawPhotoId) : undefined), [rawPhotoId]);

  useEffect(() => {
    if (catchUp) router.replace(studioJobPath(catchUp), { scroll: false });
  }, [catchUp, router]);

  useEffect(() => {
    // The stage keeps the newest ready development to show while a newer one develops.
    if (!rawPhoto || !developJob || !job || job.status !== "completed" || !job.output || job.resultDetails.superseded === true
      || developOutstanding || stalePage) return;
    if (lastReadyOutput?.jobId === job.id) return;
    const ready = { jobId: job.id, output: job.output, profile: recipeOf(job)?.recipe.profile ?? "neutral" };
    client.setQueryData<DevelopSession>(developSessionKey(rawPhoto.id), (known) => ({ ...(known ?? emptySession), ready }));
  }, [client, rawPhoto, developJob, job, developOutstanding, stalePage, lastReadyOutput?.jobId]);

  useEffect(() => {
    if (!followedMask || followedMask.id === maskWatch?.id) return;
    // Known from the job list only: with that copy to go on from, a status check that fails doesn't end the checks.
    client.setQueryData<EditingJob>(studioQueries.job(followedMask.id), (known) => known ?? followedMask);
    setMaskWatch({ id: followedMask.id, told: false });
  }, [client, followedMask, maskWatch]);

  useEffect(() => {
    if (!watchedMask.data || isJobActive(watchedMask.data) || watchedMask.data.id === initialJobId) return;
    if (watchedMask.data.status === "completed") setFinishedMask(watchedMask.data);
    refreshJobQueries(client);
  }, [client, initialJobId, watchedMask.data]);

  /** A RAW goes up in pieces, and stops when this workspace goes. */
  function uploadRaw(file: File) {
    const controller = new AbortController();
    uploadAbort.current = controller;
    return uploadInPieces(file, pieceTransport, (sent, total) => setUploadProgress({ sent, total }), controller.signal);
  }

  const upload = useMutation({
    mutationFn: ({ file, kind }: { file: File; kind: "original" | "reference" }) => kind === "original" && isRawName(file.name)
      ? uploadRaw(file)
      : uploadStudioImage(file, kind),
    onSuccess: (image, { kind }) => {
      if (kind === "reference") {
        setNewReference(image);
      } else {
        setNewOriginal(image);
        setNewReference(null);
        setManualDraft(null);
        setSpotDraft(null);
        setFabricDraft(null);
        setRetouchDraft(null);
        retouch.clearProblem();
        maskSave.reset();
        setMaskWatch(null);
        setFinishedMask(undefined);
        manualAttempt.current = null;
        spotAttempt.current = null;
        maskAttempt.current = null;
        setCompareMode("slider");
        if (image.raw && alive.current) startDevelop(image, developParams(DEFAULT_RECIPE, "srgb"));
      }
      setNotice("");
      attempt.current = null;
    },
    onError: (error) => setUploadError(displayError(error, "The image couldn’t be uploaded. Try again.")),
    onSettled: () => setUploadProgress(null),
  });

  const retrying = Boolean(fingerprint && attempt.current?.fingerprint === fingerprint);
  const maskBusy = maskSave.isPending || followedState === "running";
  const canSubmit = Boolean(payload && (canAfford || retrying) && !upload.isPending && !editingBlocked && !previewingAdjustments
    && !(maskTool && maskBusy));
  const createsVersion = job?.status === "completed";
  const canReplaceSimulation = offersRealRun({
    job, operationId: operation?.id, provider, cloudSimulated: engineInfo(capabilities.data, "retouch4me").simulated,
  });
  const retryingJob = job?.status === "failed" || job?.status === "cancelled";
  const retryingSavedEdit = retryingJob && job.operationId === operation?.id && job.processingProvider === provider;
  const retryingSpot = Boolean(submittingSpot && submit.isError) || Boolean(spotJob && retryingJob);
  const submittingFabric = Boolean(submittedPayload && fabricBrush && submittedPayload.operationId === operation?.id && submittedPayload.params);
  const retryingFabric = retrying || Boolean(fabricJob && retryingJob);
  const spotEditing = Boolean(spotOpen && (fabricBrush || (blemishBrush && !spotBaseUnavailable)) && !previewingAdjustments);
  const advancedSpotEditing = blemishBrush && spotEditing;
  // Fabric shows its marking step first; its live panel (which fetches layers for the marks) opens only once marks exist.
  // Reference Colour Matching's panel (which fetches layers for the reference) opens only once a reference exists.
  const needsReference = Boolean(livePreview && operation?.requiresReference);
  const liveStep = retouchStep({
    needsMarks: fabricBrush, marking: spotOpen, live: liveOpen && livePreview, marks: spots,
    needsReference, hasReference: Boolean(reference),
  });
  // The Skin Mask opens with the settings of the photo's current mask, so it waits for the job list, except on a mask's
  // own page.
  const retouchEditing = Boolean(liveStep === "live" && livePreview && source && !spotEditing && !previewingAdjustments
    && !(maskTool && !openedMask && history.isPending));
  const submittingLive = Boolean(livePreview && submittedPayload && submittedPayload.operationId === operation?.id);
  const liveStatus = submittingLive && submit.isPending ? "Submitting your edit…" : undefined;
  // Balance problems are told once, by the section's own lines (with Retry and Buy credits); Apply stays off by canSubmit.
  const liveError = submittingLive && submit.isError ? displayError(submit.error, "The edit couldn’t be submitted. Try again.")
    : undefined;
  const maskError = maskSaveError(maskSave.isError ? displayError(maskSave.error, "The edit couldn’t be submitted. Try again.")
    : followedMask && followedState === "failed" ? jobProblem(followedMask) : undefined);
  const maskStatus = maskSaveStatus({ busy: maskBusy, saved: followedState === "saved" });
  const maskLost = maskTool && followedState === "lost"
    ? <>Job status couldn’t refresh. <button type="button" onClick={() => void watchedMask.refetch()}>Retry</button></> : undefined;
  const canApplySpot = Boolean(spotPayload && !upload.isPending && !editingBlocked &&
    (retryingSpot || spotsChanged));
  const canPreviewFabric = Boolean(fabricBrush && spots.length && !upload.isPending && !editingBlocked);
  const fabricError = submittingFabric && submit.isError ? displayError(submit.error, "Fabric Retouch couldn’t be submitted. Try again.")
    : fabricJob && retryingJob ? "Fabric Retouch didn’t finish. You can review the marked patches and try again."
      : fabricBrush && balance.isError ? "Your credits couldn’t load. Check Credits before applying."
        : fabricBrush && available !== undefined && !canAfford && !retrying
          ? "Add credits to apply your fabric edit." : undefined;
  const spotError = submittingSpot && submit.isError ? displayError(submit.error, "Spot Heal couldn’t be saved. Try again.")
    : spotJob && retryingJob ? "Spot Heal didn’t finish. You can reopen the spots and try again." : undefined;
  const retryingManual = Boolean(manualFingerprint && manualAttempt.current?.fingerprint === manualFingerprint) || Boolean(manualJob && retryingJob && !previewing);
  const manualBlocked = upload.isPending || editingBlocked;
  const canApplyManual = Boolean(manualPayload && (previewing || retryingManual) && !manualBlocked);
  const manualStatus = submittingManual && submit.isPending ? "Submitting adjustments…"
    : manualJob && pending ? (job.status === "queued" ? "Your adjustments are queued." : "Applying adjustments…") : undefined;
  const manualError = submittingManual && submit.isError ? displayError(submit.error, "The adjustments couldn’t be submitted. Try again.")
    : manualBaseUnavailable ? "The photo these adjustments start from couldn’t be loaded. Refresh the edit and try again."
    : manualJob && retryingJob ? (job.status === "failed" ? "Adjustment processing failed." : "This adjustment was cancelled.")
    : !manualOperation && !catalog.isPending ? "Saving adjustments is unavailable." : undefined;
  const editLabel = retrying || retryingSavedEdit ? (blemishTool ? "Retry blemish removal" : "Retry edit")
    : blemishTool ? (provider === "retouch4me" ? "Remove with Premium" : "Remove pimples & blemishes")
    : canReplaceSimulation ? "Run with Premium" : createsVersion ? "Update edit" : "Process photo";

  function selectPhoto(file: File, kind: "original" | "reference") {
    if (editingBlocked || upload.isPending) return;
    setUploadError("");
    setEditWarning("");
    if (kind === "original" && isRawName(file.name)) {
      if (file.size > MAX_RAW_BYTES || file.size === 0) {
        setUploadError(RAW_WORDS.sizeError);
        return;
      }
      submit.reset();
      setUploadProgress({ sent: 0, total: file.size });
      upload.mutate({ file, kind });
      return;
    }
    if (!/\.(?:jpe?g|png|webp)$/i.test(file.name)) {
      setUploadError(kind === "original" ? RAW_WORDS.chooseError : "Choose a JPEG, PNG or WebP photo.");
      return;
    }
    if (file.size > 64 * 1024 * 1024 || file.size === 0) {
      setUploadError("Choose a non-empty photo up to 64 MB.");
      return;
    }
    submit.reset();
    upload.mutate({ file, kind });
  }

  /**
   * Asks for a development of a Camera RAW photo: a new request number, the previous develop job cancelled while still
   * queued (the page's and the newest answered one: a change sent as a page goes comes from the page before), a new job
   * (a new idempotency key each time), and its page while a workspace of the photo is still on screen. The answer to an
   * older request is cancelled when queued and never shown.
   */
  function startDevelop(photo: StudioImage, params: DevelopParams, previous?: EditingJob) {
    const sequence = photoSequence(photo.id);
    const seq = sequence.next();
    const update = (change: (known: DevelopSession) => DevelopSession) =>
      client.setQueryData<DevelopSession>(developSessionKey(photo.id), (known) => change(known ?? emptySession));
    const answeredJob = client.getQueryData<DevelopSession>(developSessionKey(photo.id))?.answeredJob ?? null;
    update((known) => ({ ...known, latest: seq, asked: params, failure: null }));
    const queued = (id: string) => client.getQueryData<EditingJob>(studioQueries.job(id))?.status === "queued";
    const previousQueued = previous && isDevelopJob(previous) && (previous.status === "queued" || queued(previous.id)) ? previous.id : null;
    const toCancel = new Set([previousQueued, answeredJob && queued(answeredJob) ? answeredJob : null]);
    for (const id of toCancel) if (id) void cancelJob(id).catch(() => undefined);
    const jobPayload: JobSubmission = {
      operationId: developRawCode, imageId: photo.id, processingProvider: "local", expectedCreditCost: 0, params,
    };
    develop.mutateAsync({ jobPayload, key: newIdempotencyKey() }).then((created) => {
      update((known) => ({ ...known, jobs: { ...known.jobs, [created.id]: seq } }));
      if (!sequence.isCurrent(seq)) {
        if (created.status === "queued") void cancelJob(created.id).catch(() => undefined);
        return;
      }
      update((known) => ({ ...known, answered: seq, answeredJob: created.id }));
      if (isPhotoMounted(photo.id)) router.replace(studioJobPath(created.id), { scroll: false });
    }, (error: unknown) => {
      if (!sequence.isCurrent(seq)) return;
      update((known) => ({
        ...known, answered: seq, failure: { text: displayError(error, developFailure(null).text), retry: true },
      }));
    });
  }

  function changeRecipe(next: DevelopParams) {
    if (rawPhoto) startDevelop(rawPhoto, next, developJob ? job : undefined);
  }

  /** Asks again with the settings that failed; a profile the camera has none of is asked again as Neutral. */
  function retryDevelop() {
    if (!rawPhoto) return;
    const failed = shownDevelopParams({
      askedNewer: Boolean(sessionFailure), asked: developSession.asked, page: pageDevelop, development: photoDevelop,
    });
    const neutral = !sessionFailure && job?.failureCode === "raw_profile";
    startDevelop(rawPhoto, neutral ? developParams({ ...failed.recipe, profile: "neutral" }, failed.output.colourSpace) : failed,
      developJob ? job : undefined);
  }

  function startEdit(jobPayload: JobSubmission, requestFingerprint: string) {
    const isSpot = jobPayload.operationId === spotOperation?.id;
    const isManual = jobPayload.operationId === manualOperation?.id;
    const request = isSpot ? spotAttempt : isManual ? manualAttempt : attempt;
    if (!request.current || request.current.fingerprint !== requestFingerprint) {
      request.current = { fingerprint: requestFingerprint, key: newIdempotencyKey() };
    }
    setNotice("");
    submit.mutate({ jobPayload, key: request.current.key }, {
      onSuccess: (created) => {
        setCompareMode("slider");
        setManualDraft(null);
        setSpotOpen(false);
        setSpotDraft(null);
        setFabricDraft(null);
        setRetouchOpen(false);
        setRetouchDraft(null);
        setCompare(false);
        setView(null);
        setNotice(isSpot ? "Spot Heal submitted" : isManual ? "Adjustments submitted" : "Edit submitted");
        request.current = null;
        router.replace(studioJobPath(created.id), { scroll: false });
      },
    });
  }

  /** The customer moves on from the last save: how it ended was said in the open panel, and isn't said again. */
  function moveOnFromMask() {
    if (!maskTool || !retouchEditing) return;
    if (followedMask && !isJobActive(followedMask)) setMaskWatch({ id: followedMask.id, told: true });
    if (maskSave.isError) maskSave.reset();
  }

  /** Saving a mask leaves the version on screen, and the open panel, as they are. */
  function saveMask(jobPayload: JobSubmission, requestFingerprint: string) {
    moveOnFromMask();
    if (maskAttempt.current?.fingerprint !== requestFingerprint) {
      maskAttempt.current = { fingerprint: requestFingerprint, key: newIdempotencyKey() };
    }
    maskSave.mutate({ jobPayload, key: maskAttempt.current.key }, {
      onSuccess: (created) => {
        maskAttempt.current = null;
        setMaskWatch({ id: created.id, told: false });
      },
    });
  }

  function requestEdit() {
    if (!canSubmit || !payload || !operation) return;
    setEditWarning("");
    if (maskTool) {
      saveMask(payload, fingerprint);
      return;
    }
    const cloud = payload.processingProvider === "retouch4me";
    if (cloud || (operation.creditCost > 0 && !retrying)) {
      setReview({ fingerprint, creditCost: operation.creditCost, name: operation.name, cloud, retry: retrying, createsVersion });
      confirmation.current?.showModal();
      return;
    }
    startEdit(payload, fingerprint);
  }

  function confirmEdit() {
    confirmation.current?.close();
    if (!canSubmit || !payload || !review
      || review.fingerprint !== fingerprint || review.creditCost !== operation?.creditCost) {
      setEditWarning("The edit settings or balance changed. Review the current settings and try again.");
      return;
    }
    startEdit(payload, fingerprint);
  }

  function changeAdjustment(key: ManualAdjustmentKey, value: number) {
    const next = { ...adjustments, [key]: value };
    if (value === 0) delete next[key];
    setManualDraft(next);
    if (submit.isError && submittingManual) submit.reset();
  }

  function resetAdjustments() {
    setManualDraft({});
    setCompareMode("original");
    if (submit.isError && submittingManual) submit.reset();
  }

  function showVersion(mode: CompareMode) {
    moveOnFromMask();
    setManualDraft(null);
    setSpotOpen(false);
    setRetouchOpen(false);
    setSection(null);
    setCompareMode(mode);
    if (submit.isError && submittingManual) submit.reset();
  }

  /**
   * "Skin Retouch result" for a base edit (the job on screen, or a failed edit's own base from the version list);
   * "Camera RAW · Neutral" for a Camera RAW photo's development.
   */
  function baseLabel(baseJobId: string | undefined) {
    if (!baseJobId) {
      if (!rawPhoto) return "Original";
      // A version whose development wasn't found says so plainly; a develop page waits for its first development.
      return photoDevelop ? developName(photoDevelop) : chainStart ? "an earlier development" : SECTION_WORDS.developing;
    }
    const based = baseJobId === job?.id ? job : [...latest, photoDevelop].find((version) => version?.id === baseJobId);
    if (based && isDevelopJob(based)) return developName(based);
    return based ? `${jobName(based)} result` : "an earlier edit";
  }

  /** A version's name in the strip: a development's is "Camera RAW · <profile>". */
  function versionName(version: EditingJob) {
    if (isDevelopJob(version)) return developName(version);
    // Edits that could have run either way say which: two versions of the same tools are then told apart.
    const eitherMode = version.operationCode === retouchSelectionCode || version.processingProvider === "retouch4me";
    const name = jobName(version);
    return eitherMode && !name.includes(jobMode(version)) ? `${name} · ${jobMode(version)}` : name;
  }

  function chooseOriginalAsBase() {
    setOriginalFor(job?.id ?? null);
    setCompareMode("original");
  }

  function selectTool(tool: EditingOperation) {
    const localBrush = tool.code === fabricRetouchingCode && tool.localAvailable;
    const openBrush = Boolean(localBrush && !previewingAdjustments && (tool.id !== operation?.id || provider === "local"));
    const liveTool = Boolean(retouchTools[tool.code] && tool.localAvailable);
    const openLive = Boolean(liveTool && !previewingAdjustments && (tool.id !== operation?.id || provider === "local"));
    setSpotOpen(openBrush);
    setRetouchOpen(openLive);
    if (tool.id === operation?.id) return;
    moveOnFromMask();
    setOperationId(tool.id);
    setChosenProvider(undefined);
    setUploadError("");
    setEditWarning("");
    submit.reset();
  }

  function clickSection(click: HeadClick, tool?: EditingOperation) {
    const change = clickHead(section, click, upload.isPending || editingBlocked);
    if (change.closeTool) {
      moveOnFromMask();
      setRetouchOpen(false);
      setSpotOpen(false);
    }
    setSection(change.section);
    if (change.selectTool && tool) selectTool(tool);
  }

  // The open tool's section: today's settings, state for state.
  const toolBody = operation && (
    <>
      <p className={p.description}>{fabricBrush ? "Mark the wrinkles you want to soften, then preview the edit live."
        : maskTool ? operation.description
        : livePreview ? "Preview the edit live, adjust the sliders, then apply it."
        : provider === "retouch4me" && localAvailable ? "Apply this edit automatically with Premium."
          : operation.description}</p>
      {provider === "local" && operation.isSimulated && !localAvailable && <span className={styles.modeTag}>Simulated</span>}
      {source && <div className={styles.editBase}>
        <p>Editing from: {developLoading && !toolBaseJobId
          ? <LoaderCircle size={14} role="status" aria-label="Loading edit…" />
          : <strong>{baseLabel(toolBaseJobId)}</strong>}</p>
        {toolBaseMissing && !chainFailed && <p role="alert" className={styles.warning}>The photo this edit starts from couldn’t be loaded. Refresh the edit{rawPhoto ? "" : " or start from the original"}.</p>}
        {chainFailed && <p role="alert" className={styles.warning}>The photo this edit starts from couldn’t be loaded. Refresh the edit.
          <button type="button" onClick={() => void chainedDevelop.refetch()}>Retry</button></p>}
        {/* A Camera RAW photo has no original to start from: every edit builds on its development. */}
        {!rawPhoto && (toolBaseJobId ? <button type="button" disabled={upload.isPending || editingBlocked} onClick={chooseOriginalAsBase}>Start from original</button>
          : toolBuildsOnBase && !maskTool && startFromOriginal && availableBase.baseJobId && job
            && <button type="button" disabled={upload.isPending || editingBlocked} onClick={() => { setOriginalFor(null); setCompareMode("slider"); }}>
              Build on {baseLabel(availableBase.baseJobId)}
            </button>)}
        {provider === "retouch4me" && base.baseJobId && !rawPhoto && <p>Premium edits the original photo, not the version on screen.</p>}
      </div>}
      {cloudOffered && <ProcessingChoice label={job ? "Processing for the next edit" : "Processing"}
        options={modeOptions({
          capabilities: capabilities.data, cloudAllowed, cloudReason, localAvailable: providers.includes("local"), prices: false,
        })} value={provider}
        disabled={upload.isPending || editingBlocked} onChange={(option) => {
          setChosenProvider(option);
          const openBrush = option === "local" && source && !previewingAdjustments && operation.code === fabricRetouchingCode;
          const openLive = Boolean(option === "local" && !previewingAdjustments && retouchTools[operation.code]);
          setSpotOpen(Boolean(openBrush));
          setRetouchOpen(openLive);
          setEditWarning("");
          submit.reset();
        }} />}
      {cloudOffered && !provider && <p className={styles.toolMessage}>This tool runs with Premium. Choose it above to continue.</p>}
      {provider === "retouch4me" && <p className={styles.disclosure}>{premiumDisclosure}</p>}
      {operation.requiresReference && (
        <div className={styles.reference}>
          <span>Reference image</span>
          {reference && <p>{reference.displayName || "Reference uploaded"}</p>}
          {!editingBlocked && <FileDrop compact label={reference ? "Replace reference" : "Upload reference"} pending={upload.isPending} onSelect={(file) => selectPhoto(file, "reference")} />}
          {job?.operationCode === "REFERENCE_COLOR_MATCHING" && job.resultDetails?.palette?.length ? (
            <div className={styles.palette} aria-label="Dominant colors">
              {job.resultDetails.palette.filter((color) => /^#[0-9a-f]{6}$/i.test(color)).map((color, index) => <span key={`${color}-${index}`} title={color} style={{ backgroundColor: color }} />)}
            </div>
          ) : null}
        </div>
      )}
      {fabricBrush && <button type="button" className={`${styles.secondaryButton} ${styles.smallButton}`}
        disabled={!source || upload.isPending || editingBlocked || previewingAdjustments}
        onClick={() => setSpotOpen(true)}>
        {retouchEditing ? "Edit marks" : fabricJob ? "Review patches" : "Open Fabric Brush"}
      </button>}
      {blemishBrush && <details key={source?.id} className={styles.advancedTools}>
        <summary>Advanced mode <ChevronDown size={16} aria-hidden="true" /></summary>
        <p className={styles.toolMessage}>Spot Heal edits from: {developLoading && !spotBaseJobId
          ? <LoaderCircle size={14} role="status" aria-label="Loading edit…" /> : baseLabel(spotBaseJobId)}</p>
        {spotBaseMissing && <p role="alert" className={styles.warning}>The photo used for this Spot Heal version couldn’t be loaded. Refresh the edit and try again.</p>}
        <button type="button" className={`${styles.secondaryButton} ${styles.smallButton}`}
          disabled={!source || spotBaseUnavailable || upload.isPending || editingBlocked || previewingAdjustments || spotEditing}
          onClick={() => setSpotOpen(true)}>
          {spotJob ? "Review Spot Heal marks" : spotBaseJobId ? "Refine with Spot Heal" : "Open Spot Heal"}
        </button>
      </details>}
      <div ref={setControlsSlot} className={p.slot} />
      {canReplaceSimulation ? <p className={styles.adjustment}>This version was simulated. Run with Premium to save a new version.</p>
        : job?.resultDetails?.adjustment && job.operationId === operation.id && <p className={styles.adjustment}>{job.resultDetails.adjustment}</p>}
      {!advancedSpotEditing && operation.creditCost > 0 && !!balance.isError && <p role="alert" className={styles.toolMessage}>Balance unavailable. <button type="button" onClick={() => void balance.refetch()}>Retry</button></p>}
      {active.isError && opened && !maskLost && <p role="alert" className={styles.toolMessage}>Job status couldn’t refresh. <button type="button" onClick={() => void active.refetch()}>Retry</button></p>}
      {!advancedSpotEditing && available !== undefined && !canAfford && <p className={styles.shortage}>Your balance is too low for this {blemishTool && provider === "retouch4me" ? "automatic " : ""}edit. <Link href="/buy">Buy credits</Link></p>}
      {pending && !manualJob && !retouchJob && <p className={styles.pending} role="status"><LoaderCircle size={16} aria-hidden="true" />{job?.status === "queued" ? "Your edit is queued." : "Processing your photo…"}</p>}
      {retryingJob && !manualJob && !retouchJob && <p className={styles.warning} role="status">
        {jobProblem(job)}
        {releasedWords(job)}
      </p>}
      {maskTool && !retouchEditing && maskStatus && <p className={maskBusy ? styles.pending : styles.toolMessage} role="status">{maskBusy && <LoaderCircle size={16} aria-hidden="true" />}{maskStatus}</p>}
      {maskTool && !retouchEditing && maskError && <p className={styles.warning} role="status">{maskError}</p>}
      {!retouchEditing && maskLost && <p role="alert" className={styles.toolMessage}>{maskLost}</p>}
      {submit.isError && !submittingManual && !submittingSpot && !submittingFabric && !(submittingLive && retouchEditing) && <p role="alert" className={styles.warning}>{displayError(submit.error, "The edit couldn’t be submitted. Try again.")}</p>}
      {editWarning && <p role="alert" className={styles.warning}>{editWarning}</p>}
      {previewingAdjustments && !submit.isPending && <p className={styles.toolMessage}>Apply or reset your adjustments to use an editing tool.</p>}
      {needsReference && !reference && <p className={styles.toolMessage}>Upload a reference image to preview the match.</p>}
      <div className={p.actions}>
        <div ref={setActionsSlot} className={p.slot} />
        {livePreview && !fabricBrush && !retouchEditing && <button type="button" className={styles.primaryButton}
          disabled={!source || upload.isPending || editingBlocked || previewingAdjustments || (needsReference && !reference)}
          onClick={() => { setSpotOpen(false); setRetouchOpen(true); }}>
          <Sparkles size={17} aria-hidden="true" />{createsVersion && job?.operationId === operation.id && !toolBaseJobId ? "Adjust with live preview" : "Open live preview"}
        </button>}
        {!fabricBrush && !spotEditing && !livePreview && <button type="button" className={styles.primaryButton} disabled={!canSubmit} onClick={requestEdit}>
          {submit.isPending && !submittingManual && !submittingSpot ? <LoaderCircle size={17} aria-hidden="true" /> : <Sparkles size={17} aria-hidden="true" />}
          {submit.isPending && !submittingManual && !submittingSpot ? "Submitting…" : submitted && !submittingManual && !submittingSpot ? "Edit submitted"
            : editLabel}
        </button>}
      </div>
      {!advancedSpotEditing && operation.creditCost > 0 && <Link href="/credits#editing-rates" className={styles.rateLink}>
        View editing rates
      </Link>}
    </>
  );

  const viewLabel = viewBarLabel({
    editor: spotEditing && brushSource ? brushEditorName(fabricBrush) : null,
    live: retouchEditing,
    compare: retouchEditing && compare,
    comparing: liveComparing,
    adjusting: previewing,
    version: !source ? null : !job || compareMode === "original" ? (rawPhoto ? SECTION_WORDS.cameraJpeg : "Original") : jobName(job),
  });
  const versionShown = !spotEditing && !retouchEditing && !previewing;
  // Retouch works on the original photo, or a Camera RAW photo's development, whatever version is on screen.
  const retouchNote = !versionShown || !output ? undefined
    : !rawPhoto ? "Retouch edits the original photo, not the version on screen."
    : photoDevelop && job?.id !== photoDevelop.id ? "Retouch edits the developed photo, not the version on screen." : undefined;
  // A Camera RAW photo's development is not known yet, or couldn't be found: the tools wait for it.
  const retouchWaiting = !rawPhoto || photoDevelop ? undefined
    : chainFailed ? "The photo this edit starts from couldn’t be loaded. Refresh the edit."
    : developLoading ? "Loading edit…" : undefined;
  const { baseJobId: retouchBaseJobId, blocked: retouchBlocked } = retouchBase(source, photoDevelop);
  const retouchResult = retouchJob
    && <SelectionResult job={retouchJob} capabilities={capabilities.data} cloudSpecs={cloudOperation?.cloudTools ?? []} problem={jobProblem(retouchJob)} />;
  const developing = developView && developStage === "developing" && !previewing;
  // The last ready development kept in this tab, unless the job list says it was superseded since (its file is gone);
  // else the photo's current development (after a reload, or on a superseded development's page).
  const readyGone = Boolean(lastReadyOutput
    && listedJobs.some((entry) => entry.id === lastReadyOutput.jobId && entry.resultDetails.superseded === true));
  const earlierReady = lastReadyOutput && !readyGone ? lastReadyOutput
    : photoDevelop?.output ? { output: photoDevelop.output, profile: recipeOf(photoDevelop)?.recipe.profile } : null;
  // The development on the stage: the page's own once ready, else an earlier ready one while a newer one develops.
  const developShown = !developView || previewing ? null : developStage === "ready" ? output : earlierReady?.output ?? null;
  const shownProfile = !developView || previewing || compareMode === "original" ? undefined
    : developStage === "ready" ? recipeOf(job)?.recipe.profile : earlierReady?.profile;
  const replacedWords = replacedPage && <>This development was replaced.{photoDevelop && photoDevelop.id !== job?.id
    && <> <Link href={studioJobPath(photoDevelop.id)}>Open the newest one</Link></>}</>;

  // The stage shows a finished edit beside its original: the view above the photo then chooses Original, Result or Compare.
  const comparable = versionShown && !loadingJob && Boolean(source)
    && (developView && rawPhoto ? Boolean(developShown && rawPhoto.raw?.provisional) : Boolean(output));

  /** A Camera RAW photo's stage: its development (with the camera JPEG to compare, when it has one), else the camera JPEG, else the state. */
  function rawCanvas(photo: StudioImage) {
    const provisional = Boolean(photo.raw?.provisional);
    if (developShown) {
      return provisional
        ? <CompareCanvas key={`${photo.id}-${developShown.id}`} original={photo} output={developShown} mode={compareMode}
          originalLabel={SECTION_WORDS.cameraJpeg} />
        : <CompareCanvas key={`${developShown.id}-alone`} original={developShown} output={null} mode="result" />;
    }
    if (provisional) {
      return <CompareCanvas key={`${photo.id}-original`} original={photo} output={null} mode="original"
        originalLabel={SECTION_WORDS.cameraJpeg} />;
    }
    if (replacedPage) return <div role="status" className={styles.centerNotice}>{replacedWords}</div>;
    // The Camera RAW section says the failure with its Try again: here it is only shown, not announced twice.
    return developStage === "failed"
      ? <div role="status" className={styles.centerNotice}>{developProblem?.text}</div>
      : <div role="status" className={styles.centerNotice}><LoaderCircle size={24} aria-hidden="true" />{SECTION_WORDS.developing}</div>;
  }

  // Until a job page’s job is known the rail is empty and the panel shows no view: a pick must not fix the section
  // before the job’s own view is known.
  const jobUnknown = Boolean(initialJobId && !opened);
  const offered = { retouch: Boolean(selectionOperation || retouchJob), more: operations.length > 0 };
  // A single tool’s job page starts in More tools and stays there when its head closes or a version is shown.
  const listed = moreListed ?? startSection === "tool";
  const shown = panelView(section, listed, offered);
  const tools = selectionOperation && capabilities.data && shownDraft ? railTools(capabilities.data, shownDraft) : [];
  const openId = shown === "retouch" && !retouchWaiting ? shownTool(openTool, tools) : null;
  const openName = jobUnknown ? undefined : tools.find((tool) => tool.id === openId)?.name;
  const railBlocked = upload.isPending || editingBlocked;
  const railEntries: RailEntry[] = [];
  if (!jobUnknown) {
    if (rawPhoto) railEntries.push({ pick: { kind: "view", id: "raw" }, name: viewNames.raw, disabled: upload.isPending });
    // While a photo uploads or an edit runs, a tool opens only from Retouch or on a Retouch job’s page. A Camera RAW
    // photo’s tools also wait for its development.
    const toolsBlocked = Boolean(retouchWaiting) || (railBlocked && shown !== "retouch" && !retouchJob);
    for (const tool of tools) railEntries.push({ pick: { kind: "tool", id: tool.id }, name: tool.name, on: tool.on, disabled: toolsBlocked });
    if (operations.length) {
      railEntries.push({ pick: { kind: "view", id: "more" }, name: viewNames.more, gap: true, disabled: railBlocked && shown !== "more" && !toolInUse });
    }
    if (source) {
      railEntries.push({
        pick: { kind: "view", id: "adjust" }, name: viewNames.adjust, gap: !operations.length,
        disabled: railBlocked && section !== "adjust" && !manualJob,
      });
    }
  }

  function pickPanel(pick: RailPick) {
    const change = pickRail({ section, listed, openTool }, pick, offered);
    if (change.closeTool) {
      moveOnFromMask();
      setRetouchOpen(false);
      setSpotOpen(false);
    }
    setSection(change.section);
    setMoreListed(change.listed);
    setOpenTool(change.openTool);
  }

  /** The close button goes away with its tool’s settings, so the focus moves to that tool’s rail button first. */
  function closeOpenTool() {
    document.getElementById(railId)?.querySelector<HTMLElement>('[aria-expanded="true"]')?.focus();
    setOpenTool(null);
  }

  return (
    <section className={styles.studio} aria-labelledby="workspace-title">
      <header className={styles.header}>
        <div className={styles.headerTitle}>
          <Link href="/workspace" className={styles.secondaryButton}><ArrowLeft size={17} aria-hidden="true" />All jobs</Link>
          <div className={styles.titleCopy}><span>Photo studio</span><h1 id="workspace-title">{source?.displayName || (initialJobId ? "Edit" : "New job")}</h1></div>
        </div>
        <div className={styles.headerActions}>
          <PlanBadge plan={user.plan} />
          <Link className={styles.creditChip} href="/credits"><Coins aria-hidden="true" size={15} /> Credits</Link>
          {initialJobId ? (
            <Link href="/workspace/new" className={styles.iconButton} aria-label="New job" title="New job"><ImagePlus size={18} aria-hidden="true" /></Link>
          ) : source && (
            <>
              <input type="file" aria-label="Replace photo" hidden ref={fileInput} accept={acceptList()} onChange={(event) => {
                const file = event.currentTarget.files?.[0];
                event.currentTarget.value = "";
                if (file) selectPhoto(file, "original");
              }} />
              <button type="button" className={styles.iconButton} title="Replace photo" aria-label="Replace photo" disabled={upload.isPending || editingBlocked} onClick={() => fileInput.current?.click()}><ImagePlus size={18} /></button>
            </>
          )}
          {output?.downloadUrl && !previewing && !spotEditing && !retouchEditing ? <a className={styles.primaryButton} href={output.downloadUrl} download><ArrowDownToLine size={16} aria-hidden="true" /><span>Download</span></a>
            : <button type="button" className={styles.secondaryButton} aria-label="Download result" title={previewing ? "Apply adjustments before downloading" : undefined} disabled><ArrowDownToLine size={16} aria-hidden="true" /><span>Download</span></button>}
        </div>
      </header>

      <div className={styles.workspaceGrid}>
        <div className={styles.center}>
          <div className={styles.stageArea} data-sticky={Boolean(source) && !spotEditing}>
          <div className={styles.viewBar}><span className={styles.viewLabel}>{developing ? SECTION_WORDS.developing : viewLabel}</span>{shownProfile === "neutral" && <span className={styles.modeTag}>{SECTION_WORDS.neutral}</span>}<div ref={setViewBarSlot} className={styles.viewTools} />{comparable && <ViewSwitch mode={compareMode} onChange={setCompareMode} {...(rawPhoto ? { originalLabel: SECTION_WORDS.cameraJpeg } : {})} />}{versionShown && job && <span className={styles.viewJob}><span className={styles.modeTag} title="How this edit was processed"><span className={styles.srOnly}>Processed with </span>{jobMode(job)}</span><JobStatusBadge status={job.status} /></span>}</div>
          <div className={styles.canvas}>
            {active.isError && !opened ? (
              <div role="alert" className={styles.centerNotice}>
                <h2>Couldn’t load this edit</h2>
                <button className={styles.secondaryButton} type="button" onClick={() => void active.refetch()}>Retry</button>
                <Link href="/workspace/new" className={styles.secondaryButton}>New job</Link>
              </div>
            ) : loadingJob ? (
              <div role="status" className={styles.centerNotice}><LoaderCircle size={24} />Loading edit…</div>
            ) : source ? (
              spotEditing && brushSource ? <SpotHeal key={`${brushSource.id}-${fabricBrush ? "fabric" : "blemish"}`}
                mode={fabricBrush ? "fabric" : "blemish"} source={brushSource} spots={spots} disabled={upload.isPending || editingBlocked}
                canSave={fabricBrush ? canPreviewFabric : canApplySpot}
                saving={!fabricBrush && submittingSpot && submit.isPending}
                retry={fabricBrush ? retryingFabric : retryingSpot} error={fabricBrush ? fabricError : spotError}
                {...(fabricBrush ? { saveLabel: "Preview Fabric Retouch" } : {})}
                {...(!fabricBrush && rawPhoto && photoDevelop && spotBaseJobId === photoDevelop.id
                  ? { suggestBase: { imageId: rawPhoto.id, baseJobId: photoDevelop.id } } : {})}
                onChange={(next) => {
                  if (fabricBrush) setFabricDraft(next);
                  else setSpotDraft({ imageId: brushSource.id, spots: next });
                  if ((submittingSpot || submittingFabric) && submit.isError) submit.reset();
                }}
                onSave={() => {
                  // Fabric: the marks are done, so open the live panel, which fetches layers for them.
                  if (fabricBrush) { setSpotOpen(false); setRetouchOpen(true); }
                  else if (spotPayload && canApplySpot) startEdit(spotPayload, spotFingerprint);
                }}
                onClose={() => { setSpotOpen(false); if (fabricBrush) setRetouchOpen(false); }} />
                : retouchEditing && operation && toolImage ? <RetouchPanel key={retouchKey}
                  image={toolImage} originalId={source.id} {...(toolBaseJobId ? { baseJobId: toolBaseJobId } : {})} operation={operation} {...(fabricBrush ? { spots } : {})}
                  {...(operation.requiresReference && reference ? { referenceImageId: reference.id } : {})}
                  {...(maskTool ? { savedParams: maskSettings(photoMask), maskUrl: photoMask?.output?.downloadUrl } : {})}
                  disabled={upload.isPending || editingBlocked} canApply={canSubmit} isRetry={retrying}
                  status={maskTool ? maskStatus : liveStatus} error={maskTool ? maskError ?? maskLost : liveError}
                  onParamsChange={(params, moved) => {
                    if (moved) moveOnFromMask();
                    setRetouchDraft(params ? { key: retouchKey, params } : null);
                    if (submittingLive && submit.isError) submit.reset();
                  }}
                  onApply={requestEdit}
                  slots={{ head: headSlot, controls: controlsSlot, actions: actionsSlot, viewBar: viewBarSlot }}
                  onComparingChange={setLiveComparing}
                  compare={compare} view={view} onCompareChange={setCompare} onViewChange={setView} />
                : previewingAdjustments && manualImage ? <ManualPreview key={manualImage.id} source={manualImage} adjustments={adjustments} />
                : developView && !previewing && rawPhoto ? rawCanvas(rawPhoto)
                : <CompareCanvas key={`${(previewing && manualImage) ? manualImage.id : source.id}-${!previewing && output ? output.id : "original"}`}
                  original={previewing && manualImage ? manualImage : source} output={previewing ? null : output} mode={previewing ? "original" : compareMode}
                  {...(rawPhoto ? { originalLabel: SECTION_WORDS.cameraJpeg } : {})} />
            ) : (
              <FileDrop label="Browse photos" pending={upload.isPending} {...(uploadProgress ? { progress: uploadProgress } : {})}
                onSelect={(file) => selectPhoto(file, "original")} />
            )}
          </div>
          </div>
          <div className={styles.versions} aria-label="Edit versions">
            <div className={styles.versionsHeading}><span><Layers size={15} aria-hidden="true" /> Versions</span></div>
            {!source && !initialJobId && <p>Upload a photo to start its edit history.</p>}
            {source && (
              <div className={styles.versionItems}>
                <button type="button" aria-pressed={previewing ? !hasAdjustments : compareMode === "original" || !job} onClick={() => {
                  setOriginalFor(job?.id ?? null);
                  showVersion("original");
                }}>{rawPhoto ? SECTION_WORDS.cameraJpeg : "Original"}</button>
                {collapseDevelops(latest).map((version) => version.id === job?.id ? (
                  <button key={version.id} type="button" aria-pressed={!previewing && compareMode !== "original"} onClick={() => {
                    setOriginalFor(null);
                    showVersion("slider");
                  }}>
                    {versionName(job)}<JobStatusBadge status={job.status} />
                  </button>
                ) : (
                  <Link key={version.id} href={studioJobPath(version.id)}>
                    {versionName(version)}<JobStatusBadge status={version.status} />
                  </Link>
                ))}
              </div>
            )}
          </div>
        </div>
        <ToolRail id={railId} entries={railEntries} active={jobUnknown ? null : activeKey(shown, openId)} controls={panelId} onPick={pickPanel} />
        <StudioPanel id={panelId} title={jobUnknown || shown === "retouch" ? openName ?? "Retouch" : viewNames[shown]}
          titleEnd={openName ? <ToolClose name={openName} onClose={closeOpenTool} /> : undefined}
          loading={catalog.isPending || loadingJob} failure={catalog.isError}
          empty={!catalog.isPending && !catalog.isError && !operations.length && !selectionOperation && !retouchJob}
          onRetry={() => void catalog.refetch()}>
          {!jobUnknown && shown === "retouch" && (selectionOperation || retouchJob) && (
            <div className={p.view}>
              {retouchWaiting || !selectionOperation
                ? <>{retouchResult}{retouchWaiting && <p className={styles.toolMessage} role="status">{retouchWaiting}</p>}</>
                : <SelectionSection capabilities={capabilities.data} failed={capabilities.isError} onRetry={() => void capabilities.refetch()}
                  draft={shownDraft} disabled={upload.isPending || editingBlocked} rawPhoto={Boolean(rawPhoto)}
                  openTool={openTool} onOpenTool={setOpenTool}
                  onChange={(next) => {
                    setSelectionDraft(next);
                    retouch.clearProblem();
                  }}
                  {...(retouchNote ? { note: retouchNote } : {})}
                  {...(!source ? { blocked: "Upload a photo to start." } : retouchBlocked ? { blocked: retouchBlocked }
                    : previewingAdjustments ? { blocked: "Apply or reset your adjustments to use an editing tool." } : {})}
                  pricing={retouch.pricing} {...(retouch.problem && !retouch.quote ? { problem: retouch.problem } : {})}
                  onReview={(selection) => {
                    if (!source) return;
                    retouch.ask({
                      operationId: selectionOperation.id, imageId: source.id, selection,
                      ...(retouchBaseJobId ? { baseJobId: retouchBaseJobId } : {}),
                    });
                  }}>
                  {retouchResult}
                </SelectionSection>}
            </div>
          )}
          {!jobUnknown && shown === "raw" && rawPhoto && (
            <div className={`${p.view} ${p.plain}`}>
              {replacedWords && <p role="status" className={styles.toolMessage}>{replacedWords}</p>}
              <CameraRawSection image={rawPhoto} params={shownParams} disabled={upload.isPending} stage={sectionStage}
                {...(developProblem ? { failure: developProblem } : {})} onChange={changeRecipe} onRetry={retryDevelop} />
            </div>
          )}
          {!jobUnknown && shown === "more" && operations.map((tool) => {
            const open = section === "tool" && tool.id === operation?.id;
            return (
              <PanelSection key={tool.id} name={tool.name} cost={costWords(tool.creditCost)} costNote={priceNote(tool.creditCost, capabilities.data)} open={open}
                disabled={(upload.isPending || editingBlocked) && tool.id !== toolInUse?.id}
                onToggle={() => clickSection({ head: "tool", same: tool.id === operation?.id }, tool)}
                {...(open ? { headEnd: <span ref={setHeadSlot} className={p.slot} /> } : {})}>
                {open && toolBody}
              </PanelSection>
            );
          })}
          {!jobUnknown && shown === "adjust" && source && (
            <div className={`${p.view} ${p.plain}`}>
              <ManualAdjustments
                values={adjustments}
                disabled={manualBlocked}
                canReset={hasAdjustments}
                canApply={canApplyManual}
                isRetry={retryingManual}
                status={manualStatus}
                error={manualError}
                onChange={changeAdjustment}
                onReset={resetAdjustments}
                onApply={() => {
                  if (manualPayload && canApplyManual) startEdit(manualPayload, manualFingerprint);
                }}
              />
            </div>
          )}
        </StudioPanel>
      </div>
      <dialog className={styles.confirmation} ref={confirmation} aria-labelledby="confirm-edit-title" aria-describedby="confirm-edit-detail" onClose={() => setReview(null)}>
        <h2 id="confirm-edit-title">{review?.retry ? "Retry this edit?" : review?.createsVersion ? "Create a new version?" : "Process this photo?"}</h2>
        <div id="confirm-edit-detail">
          {review?.cloud && <p className={styles.disclosure}><strong>Premium</strong><br />{premiumDisclosure}</p>}
          {review && <p className={styles.quoteCost}>{review.retry ? "This retries the same request without a second charge."
            : review.creditCost ? <>Cost: {costWords(review.creditCost)}{available !== undefined && <> · Your balance: {creditCount(available)}</>} <BillingNote /><br /><Link href="/credits#editing-rates" onClick={() => confirmation.current?.close()}>View editing rates</Link></>
              : `${review.name} has no charge.`}</p>}
        </div>
        <form method="dialog">
          <button type="submit" className={styles.secondaryButton}>Cancel</button>
          <button type="button" className={styles.primaryButton} onClick={confirmEdit}>{review?.cloud ? "Send and process" : "Confirm and process"}</button>
        </form>
      </dialog>
      <QuoteDialog quote={retouch.quote} capabilities={capabilities.data} starting={retouch.starting}
        {...(retouch.problem ? { problem: retouch.problem } : {})} onStart={retouch.confirm} onBack={retouch.back} />
      {uploadError && <div role="alert" className={styles.notification} data-type="error">{uploadError}<button type="button" aria-label="Dismiss upload error" onClick={() => setUploadError("")}><X size={16} /></button></div>}
      {notice && <div role="status" className={styles.notification}>{notice}<button type="button" aria-label="Dismiss notice" onClick={() => setNotice("")}><X size={16} /></button></div>}
    </section>
  );
}
