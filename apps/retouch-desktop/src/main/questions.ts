import { reasonText, toolEntry } from "../shared/catalogue.ts";
import type { LeftOutCount } from "../shared/selection.ts";

/**
 * The questions the main process asks before it does something the customer can't take back. They are the options
 * for Electron's `dialog.showMessageBox`, kept apart from Electron so their words can be tested. Button 0 goes ahead;
 * the other button, also the default and what closing the box means, does nothing.
 */
export type Question = {
  type: "question" | "warning";
  title?: string;
  message: string;
  detail?: string;
  buttons: string[];
  defaultId: number;
  cancelId: number;
  noLink: true;
};

/** What an account has waiting for Retouch4me Cloud: photos, and cancels the server does not know of. */
export type CloudWaits = { photos: number; cancels: number };

/** "1 photo", "1,200 photos". */
const counted = (n: number, one: string) => `${n.toLocaleString("en-US")} ${n === 1 ? one : `${one}s`}`;

/** Before Save back: Lightroom's copy of each photo is written over (R35). `leftOut`: the ticked tools that will do nothing. */
export function saveBackQuestion(count: number, leftOut: LeftOutCount[]): Question {
  const skipped = leftOut.map(({ id, reason, photos }) => `${toolEntry(id).name}, ${counted(photos, "photo")}. ${reasonText(reason)}`);
  return {
    type: "question",
    title: "Save back to Lightroom",
    message: count === 1 ? "Replace 1 photo in Lightroom with the copy here?" : `Replace ${counted(count, "photo")} in Lightroom with the copies here?`,
    // The engine is named before anything starts. Save back always runs on our own.
    detail: [
      "Processing: Ultimate Retoucher, on this computer. Lightroom’s copy of each photo is overwritten.",
      ...(skipped.length > 0 ? ["", "Ticked, but not applied:", ...skipped] : []),
    ].join("\n"),
    buttons: ["Save back", "Cancel"],
    defaultId: 1,
    cancelId: 1,
    noLink: true,
  };
}

/** Confirms the quoted cost and upload before submitting a Premium preview. */
export function premiumQuestion(unitCredits: number, simulated: boolean): Question {
  const cost = counted(unitCredits, "Premium credit");
  const deduction = unitCredits === 0
    ? "This photo requires 0 Premium credits."
    : `${cost} will be deducted for processing this photo.`;
  return {
    type: "question",
    title: "Process Premium",
    message: "Process this photo with Premium?",
    detail: simulated
      ? `Test quote: ${cost}. Processing is simulated in this preview.`
      : deduction + " Your photo will be uploaded for processing.",
    buttons: ["Process Premium", "Cancel"],
    defaultId: 1,
    cancelId: 1,
    noLink: true,
  };
}

/** Before the open photo's tools are applied to other photos: Undo does not take that back. */
export function applyQuestion(count: number): Question {
  return {
    type: "question",
    title: "Apply to other photos",
    message: count === 1
      ? "Apply these tools to 1 photo? Its own spots, marks and masks are kept."
      : `Apply these tools to ${counted(count, "photo")}? Their own spots, marks and masks are kept.`,
    buttons: ["Apply", "Cancel"],
    defaultId: 1,
    cancelId: 1,
    noLink: true,
  };
}

/** What a sign-out leaves waiting, as a sentence; null when nothing does. */
function waitsForCloud({ photos, cancels }: CloudWaits): string | null {
  const parts = [
    ...(photos > 0 ? [counted(photos, "photo")] : []),
    ...(cancels > 0 ? [counted(cancels, "cancel")] : []),
  ];
  if (parts.length === 0) return null;
  const one = photos + cancels === 1;
  const place = photos > 0 ? " A photo that was not sent yet goes on once this computer has its place on the licence again." : "";
  return `${parts.join(" and ")} ${one ? "is" : "are"} waiting for Retouch4me Cloud. ${one ? "It goes" : "They go"} on when you sign in again with this account.${place}`;
}

/** Before Sign out on this computer: its place on the licence is freed. `waits`: the account's photos and cancels for the cloud that stay behind. */
export function signOutQuestion(waits: CloudWaits): Question {
  return {
    type: "warning",
    title: "Sign out of this computer",
    message: "Sign out of this computer?",
    detail: [
      "This frees the place on your licence. The next free place is possible after 24 hours.",
      ...[waitsForCloud(waits)].filter((line) => line !== null),
    ].join("\n"),
    buttons: ["Sign out", "Cancel"],
    defaultId: 1,
    cancelId: 1,
    noLink: true,
  };
}

/** When the window closes or the app quits while exports are waiting or working (R40). Quitting costs a paused queue nothing. */
export function quitQuestion(count: number, paused: boolean): Question {
  const left = `${counted(count, "export")} ${count === 1 ? "hasn’t" : "haven’t"} finished.`;
  const kept = count === 1 ? "It stays in the queue and continues after you press Resume." : "They stay in the queue and continue after you press Resume.";
  return {
    type: "warning",
    ...(paused ? { message: "The export is paused. Quit anyway?", detail: `${left} ${kept}` } : { message: `${left} Quit anyway?` }),
    buttons: ["Quit", "Keep working"],
    defaultId: 1,
    cancelId: 1,
    noLink: true,
  };
}

export type LeaveGuardOptions = {
  /** How many exports are waiting or working; 0 once nothing should hold the app (it is already quitting). */
  unfinished: () => number;
  /** Whether the export queue is paused. */
  paused: () => boolean;
  /** Shows the question; true for its button 0. */
  ask: (question: Question) => Promise<boolean>;
  log: (...args: unknown[]) => void;
};

/**
 * Guards the window's `close` and the app's `before-quit` (R40). With exports still to do, the event is held and the
 * customer is asked once; Quit runs `leave` (close or quit again), after which nothing is held. Keep working, or a
 * question that could not be shown, keeps the app open.
 */
export function leaveGuard(o: LeaveGuardOptions): (event: { preventDefault(): void }, leave: () => void) => void {
  let leaving = false;
  let asking = false;
  return (event, leave) => {
    if (leaving) return;
    const count = o.unfinished();
    if (count === 0) return;
    event.preventDefault();
    if (asking) return;
    asking = true;
    o.ask(quitQuestion(count, o.paused())).then(
      (yes) => {
        asking = false;
        if (!yes) return;
        leaving = true;
        leave();
      },
      (error: unknown) => {
        asking = false;
        o.log("The quit question could not be shown:", error);
      },
    );
  };
}
