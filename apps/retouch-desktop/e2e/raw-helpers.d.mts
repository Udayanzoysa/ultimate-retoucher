export const LICENCE_FILES: readonly string[];
export const UNREACHABLE: string;
export function missingSettings(names: readonly string[], env: Record<string, string | undefined>): string[];
export function appEnv(env: Record<string, string | undefined>, over: Record<string, string>): Record<string, string | undefined>;
export function developedWith(raw: unknown, want: { light?: Record<string, number>; wb?: Record<string, string | number> }): boolean;
export function channelMeans(picture: { width: number; height: number; data: Uint8Array }): { r: number; g: number; b: number; luma: number };
export const GREY_POINT: { x: number; y: number };
export const BLOWN_POINT: { x: number; y: number };
export const GREY_ANSWER: { temp: number; tint: number };
