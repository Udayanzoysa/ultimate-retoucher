import { Lock } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { canSee, roleLabel, type Area } from "./roles.ts";
import { useOptionalStaff, useStaff } from "./session.tsx";

export function NoAccess() {
  const staff = useOptionalStaff();
  return <div className="empty no-access">
    <span className="state-icon"><Lock size={22} /></span>
    <h1>You don’t have access to this page.</h1>
    <p>{staff ? `Your role: ${roleLabel(staff.role)}. ` : ""}Ask the owner if you need it.</p>
    <Link className="button button--secondary" to="/">Back to overview</Link>
  </div>;
}

export function RequireArea({ area, children }: { area: Area; children: ReactNode }) {
  const { role } = useStaff();
  return canSee(role, area) ? <>{children}</> : <NoAccess />;
}
