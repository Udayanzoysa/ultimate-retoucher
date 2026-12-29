export type ComputerOs = "windows" | "mac";

export interface PlaceComputer { id: string; name: string; os: ComputerOs; lastSeenAt: string | null }
export interface LicencePlace {
  place: number;
  computer: PlaceComputer | null;
  startedAt: string | null;
  activatedAt: string | null;
  licenceUntil: string | null;
  offlineReserved: number;
}
export interface Licence {
  id: string;
  kind: "full" | "trial";
  status: "active" | "ended" | "revoked";
  places: LicencePlace[];
  cooldownUntil: string | null;
  devicesUsed: number;
  devicesTotal: number;
}
export interface AppSession {
  id: string;
  computer: { id: string; name: string; os: ComputerOs; blocked: boolean };
  appVersion: string;
  createdAt: string;
  lastUsedAt: string | null;
}

export const licencesKey = ["licences"] as const;
export const appSessionsKey = ["app-sessions"] as const;
