"use client";

import { api, isSignInEnded } from "@founders/api-client";
import { QueryClient, QueryClientProvider, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowUpRight, BookOpen, MailWarning, Coins, Download, House, ImagePlus, KeyRound, ListOrdered, LogOut, Menu, Receipt, UserRound, X, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AppearanceMenu } from "./appearance";
import { askFailedAgain, askStaleAgain, pageQueries, sessionNews, takeOver, useSignInEnded } from "./auth-ended";
import { AuthEndedNote } from "./auth-ended-note";
import { useAuthModal } from "./auth-modal";
import { barLabel, menuItems, menuPathFor } from "./bar-label";
import { creditCount } from "./balance-words";
import { BillingNote } from "./billing-note";
import { Brand } from "./brand";
import { creditKey, creditTransactionsKey, sessionKey, topupKey, type Balance, type Session, type SessionUser } from "./customer-data";
import { ErrorNotice, Loading } from "./customer-ui";
import { Notices } from "./notices";
import { PlanBadge } from "./plan-badge";
import { leaveWithoutAsking } from "../features/studio/batch/leave-warning";
import { forgetStudioEntries } from "../features/studio/sign-out";
import { verifyPath } from "../features/verify/verify-words";

const icons: Record<string, LucideIcon> = {
  "/dashboard": House,
  "/workspace": ImagePlus,
  "/history": ListOrdered,
  "/credits": Coins,
  "/licences": KeyRound,
  "/billing": Receipt,
  "/downloads": Download,
  "/profile": UserRound,
  "/resources": BookOpen,
};
const nav = menuItems.map((item) => ({ ...item, icon: icons[item.path] }));

const CustomerSessionContext = createContext<{ user: SessionUser; refresh: () => Promise<unknown>; applySession: (session: Session) => void } | null>(null);

export function useCustomerSession() {
  const session = useContext(CustomerSessionContext);
  if (!session) throw new Error("Customer session is unavailable.");
  return session;
}

function VerifyBanner() {
  const { user } = useCustomerSession();
  const pathname = usePathname();
  const [href, setHref] = useState(verifyPath(null));
  useEffect(() => setHref(verifyPath(`${pathname}${window.location.search}`)), [pathname]);
  if (user.emailVerified || pathname === "/verify-email") return null;
  return (
    <div className="notices">
      <div className="notice notice-warning" role="status">
        <MailWarning size={17} aria-hidden="true" />
        <p><strong>Check your email to finish setting up your account.</strong> <Link href={href}>Enter code</Link></p>
      </div>
    </div>
  );
}

function CustomerUsageLink() {
  const queries = useQueryClient();
  const previous = useRef<Balance | undefined>(undefined);
  const balance = useQuery({
    queryKey: creditKey,
    queryFn: ({ signal }) => api<Balance>("/credits/summary/", { signal }),
    refetchOnWindowFocus: "always",
    refetchInterval: 20_000,
    refetchIntervalInBackground: false,
  });
  const current = balance.data;

  useEffect(() => {
    if (!current) return;
    const last = previous.current;
    previous.current = current;
    if (!last) return;

    const purchasedChanged = current.lifetimePurchased !== last.lifetimePurchased;
    if (purchasedChanged) void queries.invalidateQueries({ queryKey: topupKey });
    if (purchasedChanged || current.lifetimeUsed !== last.lifetimeUsed || current.available !== last.available || current.reserved !== last.reserved) {
      void queries.invalidateQueries({ queryKey: creditTransactionsKey });
    }
  }, [current, queries]);

  return current
    ? <Link className="customer-credit" href="/credits" ><Coins size={16} aria-hidden="true" />{creditCount(current.available)}<BillingNote /></Link>
    : <Link className="customer-credit" href="/credits"><Coins size={16} aria-hidden="true" /> Credits</Link>;
}

export function CustomerShell({ children }: { children: ReactNode }) {
  const [queryClient] = useState(() => new QueryClient({ defaultOptions: { queries: { retry: 1, staleTime: 10_000 } } }));
  return <QueryClientProvider client={queryClient}><CustomerNavigation>{children}</CustomerNavigation></QueryClientProvider>;
}

function CustomerNavigation({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { openAuth, closeAuth } = useAuthModal();
  const signingIn = useRef(false); // "Sign in" in the message is pressed, and no answer has named somebody since.
  const [menu, setMenu] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [logoutError, setLogoutError] = useState<unknown>(null);
  const session = useQuery({ queryKey: sessionKey, queryFn: ({ signal }) => api<Session>("/auth/session/", { signal }).then((answer) => sessionNews(answer, signingIn.current, queryClient.getQueryData(sessionKey))), staleTime: 0, refetchOnWindowFocus: "always" });
  const user = session.data?.user;
  const activeCustomer = user?.role === "customer" && user.status === "active";
  const customerQueries = useMemo(() => pageQueries(queryClient.getDefaultOptions(), signingIn), [queryClient, user?.id]);
  const workspace = pathname === "/workspace" || pathname.startsWith("/workspace/");

  useEffect(() => {
    if (session.isSuccess && !user) {
      const target = `${pathname}${window.location.search}`;
      router.replace(`/login?next=${encodeURIComponent(target)}`);
    }
  }, [pathname, router, session.isSuccess, user]);

  const ended = useSignInEnded(session.dataUpdatedAt, session.data?.waiting);
  useEffect(() => { if (!ended) void askFailedAgain(customerQueries); }, [customerQueries, ended]);

  // Signed in again, here or in another tab: the window that the message opened closes, and the next sign-out counts again.
  useEffect(() => {
    if (ended || !signingIn.current) return;
    signingIn.current = false;
    closeAuth();
    void askStaleAgain(customerQueries);
  }, [closeAuth, customerQueries, ended]);

  /** The window opens over the page, so what is not saved stays. Another customer gets pages of their own, as at every sign-in. */
  function signInAgain() {
    const next = `${pathname}${window.location.search}`;
    signingIn.current = true;
    openAuth("signin", { next, onSignedIn: (signedIn) => void takeOver(queryClient, customerQueries, sessionKey, signedIn) });
  }

  async function logout() {
    setLoggingOut(true);
    setLogoutError(null);
    try {
      // A sign-in that has ended is what the customer wants.
      await api("/auth/logout/", { method: "POST" }).catch((error) => { if (!isSignInEnded(error)) throw error; });
      forgetStudioEntries(() => window.localStorage, () => window.sessionStorage);
      await Promise.all([queryClient.cancelQueries(), customerQueries.cancelQueries()]);
      queryClient.clear();
      customerQueries.clear();
      // Uploads may still run; the customer chose to leave.
      leaveWithoutAsking();
      window.location.replace("/login");
    } catch (error) {
      setLogoutError(error);
      setLoggingOut(false);
    }
  }

  if (session.isPending || (session.isSuccess && !user)) return <main className="center-screen"><Brand /><Loading label="Checking your session…" /></main>;
  if (session.isError) return <main className="center-screen"><Brand /><ErrorNotice error={session.error} onRetry={session.refetch} /></main>;
  if (!activeCustomer) return (
    <main className="center-screen"><Brand /><h1>Customer access required</h1><p>Sign in with a customer account to open the studio.</p>
      <button className="button button-mint" onClick={() => void logout()} disabled={loggingOut}>Sign out</button>
      {Boolean(logoutError) && <ErrorNotice error={logoutError} />}
    </main>
  );

  const selectedPath = menuPathFor(pathname);
  const initials = user.fullName.trim().split(/\s+/).slice(0, 2).map((name) => name[0]).join("").toUpperCase() || "F";
  return (
    <CustomerSessionContext.Provider value={{ user, refresh: session.refetch, applySession: (next) => queryClient.setQueryData(sessionKey, next) }}>
      <QueryClientProvider client={customerQueries} key={user.id}>
        <div className={`customer-shell ${workspace ? "shell-workspace" : ""}`}>
          <aside id="customer-nav" className={`customer-rail ${menu ? "rail-open" : ""}`}>
            <div className="rail-brand"><Brand href="/dashboard" /><button className="icon-button mobile-close" aria-label="Close navigation" onClick={() => setMenu(false)}><X size={20} /></button></div>
            <Link className="button button-mint rail-create" href="/workspace/new" onClick={() => setMenu(false)}><ImagePlus size={17} /> New job</Link>
            <nav aria-label="Customer navigation">{nav.map(({ path, label, icon: Icon }) => <Link key={path} href={path} aria-current={selectedPath === path ? "page" : undefined} onClick={() => setMenu(false)}><Icon size={17} />{label}</Link>)}</nav>
            <div className="rail-bottom"><AppearanceMenu /><Link href="/support">Help &amp; support <ArrowUpRight size={15} /></Link><button type="button" disabled={loggingOut} onClick={() => void logout()}><LogOut size={17} />{loggingOut ? "Signing out…" : "Sign out"}</button>{Boolean(logoutError) && <ErrorNotice error={logoutError} />}</div>
          </aside>
          {menu && <button type="button" className="rail-overlay" aria-label="Close navigation" onClick={() => setMenu(false)} />}
          <div className="customer-main">
            {ended && !loggingOut && <AuthEndedNote onSignIn={signInAgain} />}
            <header className={`customer-bar ${workspace ? "workspace-mobile-bar" : ""}`}>
              <div><button className="icon-button menu-trigger" aria-label="Open navigation" aria-controls="customer-nav" aria-expanded={menu} onClick={() => setMenu(true)}><Menu size={21} /></button><span>{barLabel(pathname)}</span></div>
              <div><PlanBadge plan={user.plan} /><CustomerUsageLink /><Link href="/profile" className="customer-avatar" aria-label="Profile">{initials}</Link></div>
            </header>
            <VerifyBanner />
            <Notices />
            <main className={workspace ? "workspace-main" : "customer-content"}>{children}</main>
          </div>
        </div>
      </QueryClientProvider>
    </CustomerSessionContext.Provider>
  );
}
