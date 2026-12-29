import { createContext, useCallback, useContext, useMemo, type ReactNode } from "react";
import type { SessionUser } from "./contracts";
import { endIfSignedOut } from "./api-errors.ts";
import { staffRole, type StaffRole } from "./roles.ts";

export type Staff = { user: SessionUser; role: StaffRole; expire(): void };

// No provider means "no staff context": reads then never end a session (the console mounts one later).
export const StaffContext = createContext<Staff | null>(null);

export function SessionProvider({ user, onExpire, children }: { user: SessionUser; onExpire: () => void; children: ReactNode }) {
  const role = staffRole(user.role);
  const value = useMemo(() => role ? { user, role, expire: onExpire } : null, [user, role, onExpire]);
  return <StaffContext.Provider value={value}>{children}</StaffContext.Provider>;
}

export function useOptionalStaff(): Staff | null {
  return useContext(StaffContext);
}

/**
 * For a write that failed: returns a function that, given the caught error, ends the session
 * (the sign-in screen opens) when the error means the session is over, and says whether it did.
 * Call it first in the catch block of every staff write; if it returns true, stop there.
 */
export function useEndSessionIfSignedOut(): (error: unknown) => boolean {
  const staff = useOptionalStaff();
  const expire = staff?.expire;
  return useCallback((error: unknown) => endIfSignedOut(error, expire), [expire]);
}

export function useStaff(): Staff {
  const staff = useContext(StaffContext);
  if (!staff) throw new Error("useStaff needs a signed-in staff member (SessionProvider).");
  return staff;
}
