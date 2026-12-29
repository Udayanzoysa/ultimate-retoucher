import { api } from "@founders/api-client";
import {
  Activity, BarChart3, ChevronRight, CircleHelp, CreditCard, Download, Gauge, History, KeyRound, LayoutDashboard, LogOut, Megaphone, Menu,
  Tag, Bug, UserCog, Users, Wallet, X, type LucideIcon,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Link, Navigate, NavLink, Route, Routes, useLocation, useNavigate, useParams } from "react-router-dom";
import { LoginPage } from "../features/auth/LoginPage";
import { CustomersPage, CustomerDetailPage } from "../features/customers/CustomersPage";
import { CreditsPage } from "../features/credits/CreditsPage";
import { AuditPage } from "../features/audit/AuditPage";
import { ReportsPage } from "../features/reports/ReportsPage";
import { StaffPage } from "../features/staff/StaffPage";
import { UsagePage } from "../features/usage/UsagePage";
import { ErrorReportsPage } from "../features/error-reports/ErrorReportsPage";
import { LicencesPage } from "../features/licences/LicencesPage";
import { NoticesPage } from "../features/notices/NoticesPage";
import { OverviewPage } from "../features/overview/OverviewPage";
import { JobsPage, JobDetailPage } from "../features/jobs/JobsPage";
import { BankSlipPage, BankSlipsPage } from "../features/payments/BankSlips";
import { CardPaymentsPage } from "../features/payments/CardPayments";
import { OrderPage, OrdersPage } from "../features/payments/Orders";
import { PaymentsLayout } from "../features/payments/PaymentsLayout";
import { PricesPage } from "../features/prices/PricesPage";
import { ReleasesPage } from "../features/releases/ReleasesPage";
import { isActiveStaff } from "../features/auth/sign-in-steps.ts";
import { AppearanceMenu } from "../shared/appearance";
import { RequireArea } from "../shared/access.tsx";
import { endIfSignedOut, errorWords } from "../shared/api-errors.ts";
import { menuFor, roleLabel, type Area } from "../shared/roles.ts";
import { SessionProvider, useStaff } from "../shared/session.tsx";
import { initials, LoadState, Logo, Notice } from "../shared/ui";
import type { Session, SessionUser } from "../shared/contracts";
import { useEndpoint } from "../shared/useEndpoint";

const icons: Record<Area, LucideIcon> = {
  overview: LayoutDashboard, customers: Users, payments: CreditCard, credits: Wallet, licences: KeyRound, prices: Tag, reports: BarChart3, usage: Gauge,
  releases: Download, notices: Megaphone, errorReports: Bug, staff: UserCog, audit: History, jobs: Activity,
};

export function AdminApp() {
  if (import.meta.env.VITE_STUDIO_API_PENDING) {
    return <main className="session-loading">
      <Logo />
      <h1>Staff sign in</h1>
      <p>Staff sign-in will be available when the server is connected.</p>
    </main>;
  }
  return <ConnectedAdminApp />;
}

type Signed = { user: SessionUser | null; ended: boolean };

function ConnectedAdminApp() {
  const session = useEndpoint<Session>("/auth/session/");
  // Set once this page changes who is signed in (sign-in, sign-out, session ended); until then the first answer counts.
  const [changed, setChanged] = useState<Signed | null>(null);
  const location = useLocation();
  const user = changed ? changed.user : session.data?.user;
  // The address is not touched while the sign-in screen shows, so the same page and filters open after sign-in.
  const expire = useCallback(() => setChanged({ user: null, ended: true }), []);

  if (!changed && (session.loading || session.error)) {
    return <div className="session-loading"><Logo /><AppearanceMenu /><LoadState error={session.error} retry={session.reload} label="Checking staff session…" /></div>;
  }
  if (!user || !isActiveStaff(user)) {
    return <LoginPage onSignedIn={(next) => setChanged({ user: next, ended: false })}
      notice={changed?.ended ? "Your session ended. Sign in again to continue." : undefined}
      customerSession={user?.role === "customer"} />;
  }
  if (location.pathname === "/login") return <Navigate to="/" replace />;

  return <SessionProvider user={user} onExpire={expire}>
    <AdminLayout onSignedOut={() => setChanged({ user: null, ended: false })} />
  </SessionProvider>;
}

/** Old Top-up links open the bank slip pages and keep their filters. */
function ToBankSlips() {
  const { search } = useLocation();
  return <Navigate to={{ pathname: "/payments/bank-slips", search }} replace />;
}

function ToBankSlip() {
  const { id } = useParams();
  return <Navigate to={`/payments/bank-slips/${id}`} replace />;
}

const guard = (area: Area, element: ReactNode) => <RequireArea area={area}>{element}</RequireArea>;

function AdminLayout({ onSignedOut }: { onSignedOut: () => void }) {
  const { user, role, expire } = useStaff();
  const items = menuFor(role);
  const [menu, setMenu] = useState(false);
  const menuTrigger = useRef<HTMLButtonElement>(null);
  const menuClose = useRef<HTMLButtonElement>(null);
  const [pending, setPending] = useState(false);
  const [logoutError, setLogoutError] = useState("");
  const location = useLocation();
  const navigate = useNavigate();
  const section = items.find(({ to }) => to !== "/" && location.pathname.startsWith(to))?.label || "Overview";

  function closeMenu() {
    setMenu(false);
    menuTrigger.current?.focus();
  }

  useEffect(() => {
    if (!menu) return;
    menuClose.current?.focus();
    const dismissWithEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") closeMenu();
    };
    window.addEventListener("keydown", dismissWithEscape);
    return () => window.removeEventListener("keydown", dismissWithEscape);
  }, [menu]);

  async function logout() {
    setPending(true);
    setLogoutError("");
    try {
      await api("/auth/logout/", { method: "POST" });
      onSignedOut();
      navigate("/login", { replace: true });
    } catch (error) {
      if (endIfSignedOut(error, expire)) return;
      setLogoutError(errorWords(error));
    } finally {
      setPending(false);
    }
  }

  return <div className="console">
    <a className="skip-link" href="#main-content">Skip to content</a>
    {menu && <button type="button" className="menu-scrim" onClick={closeMenu} aria-hidden="true" tabIndex={-1} />}
    <aside id="staff-sidebar" className={`sidebar${menu ? " sidebar--expanded" : ""}`}>
      <Link className="sidebar-logo" to="/" onClick={() => setMenu(false)}><Logo /></Link>
      <button ref={menuClose} className="sidebar-close icon-button" type="button" aria-label="Close navigation" onClick={closeMenu}><X size={19} /></button>
      <nav aria-label="Staff navigation">
        {items.map(({ area, label, to }) => { const Icon = icons[area]; return <NavLink to={to} end={to === "/"} key={to} onClick={() => setMenu(false)}>
          <Icon size={18} strokeWidth={1.9} />{label}
        </NavLink>; })}
      </nav>
      <div className="sidebar-bottom">
        <p className="sidebar-note">Times are Sri Lanka time.</p>
        <AppearanceMenu />
        <button type="button" onClick={logout} disabled={pending}><LogOut size={17} />{pending ? "Signing out…" : "Sign out"}</button>
      </div>
    </aside>
    <div className="console-body">
      <header className="topbar">
        <div className="topbar-path">
          <button ref={menuTrigger} className="icon-button mobile-menu" type="button" aria-label="Open menu" aria-expanded={menu} aria-controls="staff-sidebar" onClick={() => setMenu(true)}><Menu size={20} /></button>
          <span>Admin Console</span><ChevronRight size={14} /><strong>{section}</strong>
        </div>
        <div className="topbar-user">
          <span className="avatar">{initials(user.fullName || user.email)}</span>
          <span className="topbar-name"><strong>{user.fullName || user.email}</strong><small>{roleLabel(user.role)}</small></span>
        </div>
      </header>
      <main className="console-content" id="main-content" tabIndex={-1}>
        {logoutError && <Notice>{logoutError}</Notice>}
        <Routes>
          <Route index element={guard("overview", <OverviewPage />)} />
          <Route path="customers" element={guard("customers", <CustomersPage />)} />
          <Route path="customers/:id" element={guard("customers", <CustomerDetailPage />)} />
          <Route path="payments" element={guard("payments", <PaymentsLayout />)}>
            <Route index element={<Navigate to="bank-slips" replace />} />
            <Route path="bank-slips" element={<BankSlipsPage />} />
            <Route path="bank-slips/:id" element={<BankSlipPage />} />
            <Route path="card-payments" element={<CardPaymentsPage />} />
            <Route path="orders" element={<OrdersPage />} />
            <Route path="orders/:id" element={<OrderPage />} />
          </Route>
          <Route path="top-ups" element={<ToBankSlips />} />
          <Route path="top-ups/:id" element={<ToBankSlip />} />
          <Route path="credits" element={guard("credits", <CreditsPage />)} />
          <Route path="licences" element={guard("licences", <LicencesPage />)} />
          <Route path="prices" element={guard("prices", <PricesPage />)} />
          <Route path="reports" element={guard("reports", <ReportsPage />)} />
          <Route path="usage" element={guard("usage", <UsagePage />)} />
          <Route path="releases" element={guard("releases", <ReleasesPage />)} />
          <Route path="notices" element={guard("notices", <NoticesPage />)} />
          <Route path="error-reports" element={guard("errorReports", <ErrorReportsPage />)} />
          <Route path="staff" element={guard("staff", <StaffPage />)} />
          <Route path="audit" element={guard("audit", <AuditPage />)} />
          <Route path="jobs" element={guard("jobs", <JobsPage />)} />
          <Route path="jobs/:id" element={guard("jobs", <JobDetailPage />)} />
          <Route path="*" element={<div className="empty"><CircleHelp size={28} /><h1>Page not found</h1><Link className="button button--secondary" to="/">Back to overview</Link></div>} />
        </Routes>
      </main>
    </div>
  </div>;
}
