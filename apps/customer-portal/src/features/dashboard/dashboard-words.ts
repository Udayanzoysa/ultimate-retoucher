import type { Licence } from "../licences/licence-data.ts";

export type LicenceSummary = { kind: "none" | "trial" | "full"; text: string };

export function licenceSummary(licences: Licence[]): LicenceSummary {
  const active = licences.filter((licence) => licence.status === "active");
  const full = active.filter((licence) => licence.kind === "full");
  if (full.length) {
    const places = full.flatMap((licence) => licence.places);
    const used = places.filter((place) => place.computer).length;
    return { kind: "full", text: `${used} of ${places.length} computer places in use` };
  }
  if (active.length) return { kind: "trial", text: "Free trial on 1 computer" };
  return { kind: "none", text: "You don’t have a licence yet." };
}
