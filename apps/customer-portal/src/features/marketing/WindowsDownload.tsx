import { Clock, Download as DownloadIcon } from "lucide-react";
import type { Download } from "@/features/resources/release-words";
import { windowsButton } from "./windows-button";

/** The Windows button of the product page: the published installer, or "coming soon" and the way to the Downloads page. */
export function WindowsDownload({ downloads, id, className }: { downloads: Download[] | undefined; id?: string; className: string }) {
  const button = windowsButton(downloads);
  const Icon = button.state === "soon" ? Clock : DownloadIcon;

  // One plain link for every state: the element stays when the list arrives, and with it the keyboard focus.
  return (
    <a id={id} href={button.href} download={button.state === "ready"} aria-label={button.name} className={className}>
      <Icon size={16} aria-hidden="true" />
      <span>{button.label}</span>
    </a>
  );
}
