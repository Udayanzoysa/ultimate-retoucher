export type DownloadOs = "windows" | "mac";
export type DownloadArch = "x64" | "arm64";

export interface Download {
  id: string;
  os: DownloadOs;
  arch: DownloadArch;
  version: string;
  channel: "stable" | "beta";
  size: number | null;
  sha256: string;
  notes: string;
  url: string;
}

export const downloadsKey = ["app-downloads"] as const;

export function platformLabel(os: DownloadOs): string {
  return os === "mac" ? "Mac" : "Windows";
}

export function archLabel(os: DownloadOs, arch: DownloadArch): string {
  if (os === "mac") return arch === "arm64" ? "Apple silicon" : "Intel";
  return arch === "arm64" ? "ARM" : "64-bit";
}

export function sizeLabel(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined) return "";
  const mb = bytes / 1_048_576;
  if (bytes < 1024) return "Under 1 KB";
  if (mb < 1) return `${Math.round(bytes / 1024)} KB`;
  if (mb < 10) {
    const rounded = Math.round(mb * 10) / 10;
    if (rounded < 10) return `${rounded.toFixed(1)} MB`;
  }
  return `${Math.round(mb)} MB`;
}

/** The platform detail line: the kind of computer, then the size when the server knows it. */
export function downloadMeta(item: Pick<Download, "os" | "arch" | "size">): string {
  return [archLabel(item.os, item.arch), sizeLabel(item.size)].filter(Boolean).join(" · ");
}

function parts(version: string): number[] {
  return version.split(".").map((part) => Number.parseInt(part, 10) || 0);
}

export function compareVersions(a: string, b: string): number {
  const left = parts(a);
  const right = parts(b);
  for (let i = 0; i < Math.max(left.length, right.length); i++) {
    const diff = (left[i] ?? 0) - (right[i] ?? 0);
    if (diff) return diff;
  }
  return 0;
}

const archOrder: Record<DownloadOs, DownloadArch[]> = { windows: ["x64", "arm64"], mac: ["arm64", "x64"] };

function newest(list: Download[]): Download | undefined {
  return list.reduce<Download | undefined>((best, next) => (!best || compareVersions(next.version, best.version) > 0 ? next : best), undefined);
}

export function latestDownloads(downloads: Download[]): { windows: Download[]; mac: Download[] } {
  const pick = (os: DownloadOs): Download[] => archOrder[os].flatMap((arch) => {
    const same = downloads.filter((item) => item.os === os && item.arch === arch);
    const best = newest(same.filter((item) => item.channel === "stable")) ?? newest(same);
    return best ? [best] : [];
  });
  return { windows: pick("windows"), mac: pick("mac") };
}

export function primaryWindowsDownload(downloads: Download[]): Download | null {
  const { windows } = latestDownloads(downloads);
  return windows.find((item) => item.arch === "x64") ?? windows[0] ?? null;
}

export function primaryMacDownload(downloads: Download[]): Download | null {
  const { mac } = latestDownloads(downloads);
  return mac.find((item) => item.arch === "arm64") ?? mac[0] ?? null;
}

export function safeDownloadHref(rawUrl: string | null | undefined): string | null {
  const value = (rawUrl ?? "").trim();
  if (!value) return null;
  if (value.startsWith("/") && !value.startsWith("//")) return value;
  try {
    const parsed = new URL(value);
    return parsed.protocol === "https:" ? value : null;
  } catch {
    return null;
  }
}
