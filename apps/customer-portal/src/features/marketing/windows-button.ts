import { primaryWindowsDownload, safeDownloadHref, type Download } from "../resources/release-words.ts";

export interface WindowsButton { state: "ready" | "soon" | "unknown"; label: string; href: string; name?: string }

const toDownloads: WindowsButton = { state: "unknown", label: "Windows app", href: "/downloads" };

/** What the Windows button says and where it leads. `undefined` = the list is not known (still loading, or it could not be read). */
export function windowsButton(downloads: Download[] | undefined): WindowsButton {
  if (!downloads) return toDownloads;
  const installer = primaryWindowsDownload(downloads);
  if (!installer) return { state: "soon", label: "Windows app: coming soon", href: "/downloads" };
  const href = safeDownloadHref(installer.url);
  if (!href || installer.arch !== "x64") return toDownloads; // A file for ARM does not run on most PCs.
  return { state: "ready", label: "Download for Windows", href, name: `Download Ultimate Retoucher ${installer.version} for Windows` };
}
