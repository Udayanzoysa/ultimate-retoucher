import { safeNext } from "./safe-next.ts";

export type AuthModalMode = "signin" | "register" | "forgot";

export interface AuthQueryState {
  mode: AuthModalMode;
  next: string | null;
}

const MODE_ALIASES: Record<string, AuthModalMode> = {
  signin: "signin",
  login: "signin",
  register: "register",
  signup: "register",
  forgot: "forgot",
};

/** Parses `?auth=` and optional `?next=` into a safe initial modal state. */
export function parseAuthQuery(search: string, origin: string): AuthQueryState | null {
  const params = new URLSearchParams(search);
  const rawMode = (params.get("auth") ?? "").trim().toLowerCase();
  const mode = MODE_ALIASES[rawMode];
  if (!mode) return null;
  const rawNext = params.get("next");
  return {
    mode,
    next: rawNext ? safeNext(rawNext, origin) : null,
  };
}

/** Builds a `/` modal deep-link URL while validating any requested `next` destination. */
export function authRedirectPath(mode: AuthModalMode, next: string | null): string {
  const origin = "https://example.invalid";
  const safe = safeNext(next, origin);
  const base = `/?auth=${mode}`;
  return next && safe !== "/dashboard" ? `${base}&next=${encodeURIComponent(safe)}` : base;
}

/** Strips `auth` and `next` parameters from a path + query string after the modal closes. Without `auth`, `next` is the page's own. */
export function clearAuthQuery(pathname: string, search: string, hash = ""): string {
  const params = new URLSearchParams(search);
  if (!params.has("auth")) return `${pathname}${search}${hash}`;
  params.delete("auth");
  params.delete("next");
  const query = params.toString();
  return `${pathname}${query ? `?${query}` : ""}${hash}`;
}

/** Whether the open modal closes when the page changes: always, unless the new address itself asks for it. */
export function closesOnNavigation(search: string, origin: string): boolean {
  return parseAuthQuery(search, origin) === null;
}

export function passwordStrengthScore(value: string): number {
  return (
    Number(value.length >= 8) +
    Number(value.length >= 12) +
    Number(/[A-Za-z]/.test(value) && /\d/.test(value)) +
    Number(/[^a-zA-Z0-9]/.test(value))
  );
}

export function passwordStrengthHint(value: string): string {
  if (!value) return "Use 8+ characters with a number or symbol";
  if (value.length < 8) {
    const remaining = 8 - value.length;
    return `${remaining} more character${remaining === 1 ? "" : "s"} needed`;
  }
  return passwordStrengthScore(value) >= 3
    ? "Strong password"
    : "Password length looks good. Add a number or symbol for strength.";
}

export function readApiFieldErrors(error: unknown): Record<string, string> {
  if (
    typeof error !== "object" ||
    !error ||
    !("fieldErrors" in error) ||
    typeof error.fieldErrors !== "object" ||
    !error.fieldErrors
  ) {
    return {};
  }
  return Object.fromEntries(
    Object.entries(error.fieldErrors).map(([field, detail]) => [
      field,
      Array.isArray(detail) ? detail.join(" ") : String(detail),
    ]),
  );
}
