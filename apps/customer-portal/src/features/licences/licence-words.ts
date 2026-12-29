import { dayLabel, dayTimeLabel } from "../../components/dates.ts";
import type { Product } from "../buy/buy-data.ts";
import type { Licence, LicencePlace } from "./licence-data.ts";

function count(value: number, word: string) {
  return `${value} ${word}${value === 1 ? "" : "s"}`;
}

export function licenceTitle(licence: Licence, index: number): string {
  const places = count(licence.places.length, "computer");
  return licence.kind === "trial" ? `Free trial · ${places}` : `Licence ${index + 1} · ${places}`;
}

export function osLabel(os: string): string {
  return os === "mac" ? "Mac" : os === "windows" ? "Windows" : os;
}

export function placeState(
  place: LicencePlace, licence: Licence, now: Date, timeZone?: string,
): { label: string; canFree: boolean; note: string | null } {
  if (!place.computer) return { label: "Empty", canFree: false, note: null };
  if (licence.status === "ended") return { label: "In use", canFree: false, note: "This licence has ended." };
  if (licence.status === "revoked") return { label: "In use", canFree: false, note: "This licence was stopped by Ultimate Retoucher." };
  if (licence.cooldownUntil && new Date(licence.cooldownUntil).getTime() > now.getTime()) {
    return { label: "In use", canFree: false, note: `You can free a place again after ${dayTimeLabel(licence.cooldownUntil, timeZone)}.` };
  }
  return { label: "In use", canFree: true, note: null };
}

export function cooldownNote(licence: Licence, now: Date, timeZone?: string): string | null {
  if (!licence.cooldownUntil || new Date(licence.cooldownUntil).getTime() <= now.getTime()) return null;
  return `A computer can take a place on this licence again after ${dayTimeLabel(licence.cooldownUntil, timeZone)}.`;
}

export function freeErrorWords(code: string, message: string): string {
  if (code === "cooldown") return "You freed a place recently. You can free another one after the 24-hour wait.";
  return message;
}

/** True when a licence can be bought now: the products list holds a licence that has a price. */
export function licenceOnSale(products: readonly Pick<Product, "kind" | "price">[] | undefined): boolean {
  return Boolean(products?.some((product) => product.kind === "licence" && product.price));
}

/** "Devices used: 1 of 2". Counts the places when the server leaves the numbers out. */
export function devicesUsedLine(licence: Licence): string {
  const used = typeof licence.devicesUsed === "number" ? licence.devicesUsed : licence.places.filter((place) => place.computer).length;
  const total = typeof licence.devicesTotal === "number" ? licence.devicesTotal : licence.places.length;
  return `Devices used: ${used} of ${total}`;
}

export function activatedLine(place: LicencePlace, timeZone?: string): string | null {
  if (!place.computer || !place.activatedAt) return null;
  return `Activated ${dayLabel(place.activatedAt, timeZone)}`;
}

export function licenceUntilLine(place: LicencePlace, timeZone?: string): string | null {
  if (!place.computer || !place.licenceUntil) return null;
  return `Licence on device until ${dayLabel(place.licenceUntil, timeZone)}`;
}

export function offlineReservedLine(place: LicencePlace): string | null {
  if (!place.computer || typeof place.offlineReserved !== "number" || !(place.offlineReserved > 0)) return null;
  return `Offline credits reserved: ${place.offlineReserved}`;
}

export const freeOfflineNote = "If the device is offline, it keeps its current licence until it expires.";
