import { roleLabel } from "../../shared/roles.ts";

/** The role shown for who did it. The server stores it in capitals; a customer (a failed sign-in, say) is named too. */
export function actorRoleLabel(actorRole: string | null | undefined): string {
  const value = (actorRole ?? "").toLowerCase();
  return value === "customer" ? "Customer" : roleLabel(value);
}

export type AuditRow = {
  id: string;
  action: string;
  actor: { id: string; email: string; fullName: string; role: string } | null;
  actorRole: string;
  targetType: string | null;
  targetId: string | null;
  reason: string;
  metadata: Record<string, unknown>;
  ipAddress: string | null;
  createdAt: string;
};

const actionWords: Record<string, string> = {
  TOPUP_APPROVED: "Bank slip approved",
  TOPUP_REJECTED: "Bank slip rejected",
  LOGIN_FAILED: "Sign-in failed",
  USER_SUSPENDED: "Customer suspended",
  PRICE_CHANGED: "Price changed",
  ADMIN_VIEWED_IMAGE: "Staff opened a private image",
  PASSWORD_RESET: "Password reset",
  PASSWORD_CHANGED: "Password changed",
  STAFF_ADDED: "Staff added",
  STAFF_ROLE_CHANGED: "Staff role changed",
  STAFF_SUSPENDED: "Staff suspended",
  STAFF_REACTIVATED: "Staff reactivated",
  STAFF_TWO_STEP_RESET: "Staff two-step reset",
  CUSTOMER_REACTIVATED: "Customer reactivated",
  CREDITS_ADJUSTED: "Credits added or removed",
  ORDER_REFUNDED: "Refund made",
  LICENCE_PLACE_FREED: "Licence place freed",
  LICENCE_GIVEN: "Free licence given",
  COMPUTER_BLOCKED: "Computer blocked",
  COMPUTER_UNBLOCKED: "Computer unblocked",
  APP_SESSION_REVOKED: "App sign-in ended",
  LICENCE_ISSUED: "Licence issued to a device",
  OFFLINE_SETTLED: "Offline credits settled",
  DEVICE_KEY_REPLACED: "Device key replaced",
  RELEASE_PUBLISHED: "Release published",
  RELEASE_WITHDRAWN: "Release withdrawn",
  MINIMUM_VERSION_SET: "Oldest version changed",
  NOTICE_CHANGED: "Notice changed",
  TWO_STEP_FAILED: "Two-step sign-in failed",
};

/** Every action the filter offers. */
export const actionValues: string[] = Object.keys(actionWords);

export function actionLabel(action: string): string {
  if (!action) return "—";
  const known = actionWords[action];
  if (known) return known;
  const spaced = action.replace(/_/g, " ").toLowerCase();
  return spaced[0].toUpperCase() + spaced.slice(1);
}

/** The list address; empty filters are left out. */
export function auditPath({ action, actor, from, to, page }: { action: string; actor: string; from: string; to: string; page: number }): string {
  const parts = [`page=${page}`];
  if (action) parts.push(`action=${encodeURIComponent(action)}`);
  if (actor) parts.push(`actor=${encodeURIComponent(actor)}`);
  if (from) parts.push(`from=${encodeURIComponent(from)}`);
  if (to) parts.push(`to=${encodeURIComponent(to)}`);
  return `/admin/audit/?${parts.join("&")}`;
}
