export type ReleaseOs = "windows" | "mac";
export type ReleaseArch = "x64" | "arm64";
export type ReleaseChannel = "stable" | "beta";
export type ReleaseStatus = "draft" | "published" | "withdrawn";

export type Release = {
  id: string;
  os: ReleaseOs;
  arch: ReleaseArch;
  version: string;
  channel: ReleaseChannel;
  size: number | null;
  sha256: string;
  notes: string;
  url: string;
  name: string;
  signed: boolean;
  status: ReleaseStatus;
  downloadUrl: string | null;
  publishedAt: string | null;
  publishedBy: string | null;
};

export type MinimumVersion = {
  id: string;
  os: ReleaseOs;
  channel: ReleaseChannel;
  version: string;
  setBy: string;
  setAt: string;
  reason: string;
};

export const MAX_INSTALLER_BYTES = 600 * 1024 * 1024;

export const isVersion = (text: string): boolean => /^\d+\.\d+\.\d+$/.test(text);

/** Compares two x.y.z versions number by number (so 0.10.0 is newer than 0.9.0): negative, 0 or positive. */
export function compareVersions(a: string, b: string): number {
  const left = a.split(".").map(Number);
  const right = b.split(".").map(Number);
  for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
    const difference = (left[index] ?? 0) - (right[index] ?? 0);
    if (difference !== 0) return difference;
  }
  return 0;
}

/**
 * The line to ask about before setting an oldest version nobody can download: null when a published installer for that
 * system and channel (any chip) is that version or newer.
 */
export function minimumVersionWarning(
  releases: Pick<Release, "os" | "channel" | "version" | "status">[], os: ReleaseOs, channel: ReleaseChannel, version: string,
): string | null {
  const available = releases.some((release) => release.status === "published" && release.os === os && release.channel === channel
    && isVersion(release.version) && compareVersions(release.version, version) >= 0);
  if (available) return null;
  return `No published installer for ${osLabel(os)} ${channelLabel(channel)} is ${version} or newer. Apps will be told to update to a version they can’t download. Set it anyway?`;
}

export function osLabel(os: ReleaseOs): string {
  return os === "mac" ? "Mac" : "Windows";
}

export function systemLabel(os: ReleaseOs, arch: ReleaseArch): string {
  if (os === "mac") return arch === "arm64" ? "Mac (Apple silicon)" : "Mac (Intel)";
  return arch === "arm64" ? "Windows (Arm)" : "Windows (x64)";
}

export const channelLabel = (channel: ReleaseChannel): string => (channel === "beta" ? "Beta" : "Stable");

/** One installer by its whole name. A Beta and a Stable can have the same version and system, so the channel is always in it. */
export const releaseName = ({ version, channel, os, arch }: Pick<Release, "version" | "channel" | "os" | "arch">): string =>
  `Ultimate Retoucher ${version} ${channelLabel(channel)} for ${systemLabel(os, arch)}`;

export function releaseStatusLabel(status: ReleaseStatus): string {
  return status === "published" ? "Published" : status === "withdrawn" ? "Withdrawn" : "Draft";
}

export function releaseActions(status: ReleaseStatus): ("publish" | "withdraw")[] {
  return status === "published" ? ["withdraw"] : ["publish"];
}

export const publishLabel = (status: ReleaseStatus): string => (status === "withdrawn" ? "Publish again" : "Publish");

/** The four systems and channels that have an oldest version allowed, in the order shown. */
export const MINIMUM_SLOTS: { os: ReleaseOs; channel: ReleaseChannel }[] = [
  { os: "windows", channel: "stable" },
  { os: "windows", channel: "beta" },
  { os: "mac", channel: "stable" },
  { os: "mac", channel: "beta" },
];

/** The newest row for windows/stable, windows/beta, mac/stable, mac/beta; null where none was set. */
export function currentMinimums(rows: MinimumVersion[]): (MinimumVersion | null)[] {
  return MINIMUM_SLOTS.map(({ os, channel }) => {
    let newest: MinimumVersion | null = null;
    for (const item of rows) {
      if (item.os !== os || item.channel !== channel) continue;
      if (!newest || new Date(item.setAt).getTime() > new Date(newest.setAt).getTime()) newest = item;
    }
    return newest;
  });
}

export function uploadProblem({ file, downloadUrl, version }: { file: { size: number } | null; downloadUrl: string; version: string }): string | null {
  if (!file && !downloadUrl.trim()) return "Choose the installer file or give a download link.";
  if (!isVersion(version.trim())) return "A version looks like 1.2.3.";
  if (file && file.size > MAX_INSTALLER_BYTES) return "The installer is larger than 600 MB.";
  return null;
}
