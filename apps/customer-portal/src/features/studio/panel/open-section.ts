export type Section = "tool" | "adjust" | "retouch" | "raw" | null;

export type HeadClick = { head: "tool"; same: boolean } | { head: "adjust" } | { head: "retouch" } | { head: "raw" };

export type SectionChange = { section: Section; selectTool: boolean; closeTool: boolean };

export function clickHead(section: Section, click: HeadClick, blocked = false): SectionChange {
  if (click.head === "tool") {
    // While a photo uploads or a job runs, the in-use tool's collapsed head only opens its section.
    if (blocked && click.same && section !== "tool") return { section: "tool", selectTool: false, closeTool: false };
    // Another tool's head is disabled while blocked; the rule does not rely on that.
    if (blocked && !click.same) return { section, selectTool: false, closeTool: false };
    if (click.same && section === "tool") return { section: null, selectTool: false, closeTool: true };
    return { section: "tool", selectTool: true, closeTool: false };
  }
  return {
    section: section === click.head ? null : click.head,
    selectTool: false,
    closeTool: section === "tool",
  };
}

export function initialSection(page: {
  jobPage: boolean; manualJob: boolean; retouchJob: boolean; jobLoaded: boolean; developJob: boolean;
}): Section {
  // Until a job page's job is loaded its tool is not known, so no section opens.
  if (!page.jobPage || !page.jobLoaded) return null;
  if (page.developJob) return "raw";
  // Several tools in one job (an old Cloud Retouch job included) are no single tool’s section.
  if (page.retouchJob) return "retouch";
  return page.manualJob ? "adjust" : "tool";
}
