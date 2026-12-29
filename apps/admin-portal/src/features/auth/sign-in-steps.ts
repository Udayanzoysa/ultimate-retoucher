import { ApiError } from "@founders/api-client";
import type { SessionUser } from "../../shared/contracts.ts";
import { errorWords } from "../../shared/api-errors.ts";
import { staffRole } from "../../shared/roles.ts";

export type SignInStep =
  | { step: "password" }
  | { step: "setup"; secret: string; otpauthUri: string }
  | { step: "code"; recovery: boolean }
  | { step: "codes"; recoveryCodes: string[]; user: SessionUser };

/** Digits only, at most 6. */
export const cleanCode = (raw: string): string => raw.replace(/\D/g, "").slice(0, 6);

/**
 * The server stores a recovery code as 8 lowercase characters with a dash after the fourth (`abcd-efgh`) and compares it
 * exactly, so the input is cleaned the same way: lowercase letters and digits only (spaces, dashes and other characters
 * from a paste are dropped), at most 8, with the dash put back. A code typed without its dash still works.
 */
export function cleanRecoveryCode(raw: string): string {
  const characters = raw.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 8);
  return characters.length > 4 ? `${characters.slice(0, 4)}-${characters.slice(4)}` : characters;
}

/** A whole recovery code (`abcd-efgh`) has been entered. */
export const isRecoveryCodeComplete = (value: string): boolean => /^[a-z0-9]{4}-[a-z0-9]{4}$/.test(value);

const lines: Record<string, string> = {
  invalid_credentials: "The email or password is not right.",
  sign_in_expired: "This sign-in has expired. Start again with your password.",
  invalid_code: "That code is not right. Check your authenticator app and try again.",
  two_step_unavailable: "Two-step sign-in isn’t working on the server. Contact the owner.",
};

/** The line to show, and whether the staff member must go back to the password step. `recovery` is true for a recovery code. */
export function signInErrorWords(error: unknown, recovery = false): { line: string; restart: boolean } {
  if (error instanceof ApiError) {
    if (error.code === "sign_in_expired") return { line: lines.sign_in_expired, restart: true };
    if (error.code === "two_step_state") return { line: "Your sign-in step ran out. Sign in again.", restart: true };
    if (recovery && error.code === "invalid_code") return { line: "That recovery code is not right, or it was already used. Check it and try again.", restart: false };
  }
  return { line: errorWords(error, lines), restart: false };
}

export const recoveryCodesText = (codes: string[], email: string): string =>
  `Ultimate Retoucher Admin Console recovery codes for ${email}\nEach code works once.\n\n${codes.join("\n")}\n`;

export const isActiveStaff = (user: SessionUser | null | undefined): boolean =>
  !!user && user.status === "active" && staffRole(user.role) !== null;
