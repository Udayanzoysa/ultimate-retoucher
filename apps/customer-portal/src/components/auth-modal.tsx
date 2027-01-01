"use client";

import { api } from "@founders/api-client";
import {
  ArrowLeft,
  Check,
  Eye,
  EyeOff,
  Info,
  LoaderCircle,
  Moon,
  Sun,
  X,
} from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  Suspense,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { useAppearance } from "./appearance";
import {
  clearAuthQuery,
  closesOnNavigation,
  parseAuthQuery,
  passwordStrengthHint,
  passwordStrengthScore,
  readApiFieldErrors,
  type AuthModalMode,
} from "./auth-modal-state";
import styles from "./auth-modal.module.css";
import type { Session } from "./customer-data";
import { ErrorNotice } from "./customer-ui";
import { closeHandlers } from "./dialog-close";
import { safeNext } from "./safe-next";
import { verifyPath } from "../features/verify/verify-words";

const apiPending = process.env.NEXT_PUBLIC_STUDIO_API_PENDING === "1";

interface OpenOptions {
  next?: string | null;
  /** A page that stays open under the window takes the new session over itself, and the address stays as it is. */
  onSignedIn?: (session: Session) => void;
}

interface AuthModalContextValue {
  openAuth: (mode: AuthModalMode, options?: OpenOptions) => void;
  closeAuth: () => void;
}

const AuthModalContext = createContext<AuthModalContextValue>({
  openAuth: () => {},
  closeAuth: () => {},
});

export function useAuthModal(): AuthModalContextValue {
  return useContext(AuthModalContext);
}

export function AuthTrigger({
  mode,
  next,
  className,
  onSelect,
  children,
}: {
  mode: AuthModalMode;
  next?: string | null;
  className?: string;
  onSelect?: () => void;
  children: ReactNode;
}) {
  const { openAuth } = useAuthModal();
  return (
    <button
      type="button"
      className={className}
      onClick={() => {
        onSelect?.();
        openAuth(mode, next ? { next } : undefined);
      }}
    >
      {children}
    </button>
  );
}

/** Keeps the modal in step with `?auth=`: it opens with the address and closes when the address drops it (browser Back). */
function AuthQuerySync({
  onQueryOpen,
  onQueryClose,
}: {
  onQueryOpen: (mode: AuthModalMode, next: string | null) => void;
  onQueryClose: () => void;
}) {
  const searchParams = useSearchParams();
  const queryString = searchParams.toString();
  const openedByQuery = useRef(false);

  useEffect(() => {
    const parsed = parseAuthQuery(queryString, window.location.origin);
    if (parsed) onQueryOpen(parsed.mode, parsed.next);
    else if (openedByQuery.current) onQueryClose(); // Never a modal that a button opened.
    openedByQuery.current = parsed !== null;
  }, [onQueryClose, onQueryOpen, queryString]);

  return null;
}

function useResolvedDark(): boolean {
  const [appearance] = useAppearance();
  const [dark, setDark] = useState(false);

  useEffect(() => {
    const sync = () => {
      setDark(document.documentElement.dataset.theme === "dark");
    };
    sync();
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    media.addEventListener("change", sync);
    return () => media.removeEventListener("change", sync);
  }, [appearance]);

  return dark;
}

export function AuthModalProvider({ children }: { children: ReactNode }) {
  const [activeMode, setActiveMode] = useState<AuthModalMode | null>(null);
  const [requested, setRequested] = useState<OpenOptions>({});
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const pathname = usePathname();
  const prevPathnameRef = useRef(pathname);

  const openAuth = useCallback((mode: AuthModalMode, options?: OpenOptions) => {
    if (document.activeElement instanceof HTMLElement) {
      returnFocusRef.current = document.activeElement;
    }
    setRequested(options ?? {});
    setActiveMode(mode);
  }, []);

  const handleQueryOpen = useCallback((mode: AuthModalMode, next: string | null) => {
    setRequested({ next });
    setActiveMode(mode);
  }, []);

  const handleQueryClose = useCallback(() => {
    setActiveMode(null);
    setRequested({});
  }, []);

  const closeAuth = useCallback(() => {
    setActiveMode(null);
    setRequested({});
    if (typeof window !== "undefined") {
      const cleaned = clearAuthQuery(
        window.location.pathname,
        window.location.search,
        window.location.hash,
      );
      if (cleaned !== `${window.location.pathname}${window.location.search}${window.location.hash}`) {
        window.history.replaceState(null, "", cleaned);
      }
      const focusTarget = returnFocusRef.current;
      returnFocusRef.current = null;
      if (focusTarget && focusTarget.isConnected) {
        queueMicrotask(() => focusTarget.focus());
      }
    }
  }, []);

  // Close cleanly if navigation takes the visitor away (e.g. into Studio or Verify Email).
  // A signed-out visitor on /buy is sent to `/?auth=signin`: AuthQuerySync has just opened the modal for that address, so it stays.
  useEffect(() => {
    if (prevPathnameRef.current !== pathname) {
      prevPathnameRef.current = pathname;
      returnFocusRef.current = null;
      if (closesOnNavigation(window.location.search, window.location.origin)) {
        setActiveMode(null);
        setRequested({});
      }
    }
  }, [pathname]);

  return (
    <AuthModalContext.Provider value={{ openAuth, closeAuth }}>
      {children}
      <Suspense fallback={null}>
        <AuthQuerySync onQueryOpen={handleQueryOpen} onQueryClose={handleQueryClose} />
      </Suspense>
      <AuthModalDialog
        mode={activeMode}
        requestedNext={requested.next ?? null}
        onSignedIn={requested.onSignedIn}
        onModeChange={setActiveMode}
        onClose={closeAuth}
      />
    </AuthModalContext.Provider>
  );
}

function AuthModalDialog({
  mode,
  requestedNext,
  onSignedIn,
  onModeChange,
  onClose,
}: {
  mode: AuthModalMode | null;
  requestedNext: string | null;
  onSignedIn?: (session: Session) => void;
  onModeChange: (nextMode: AuthModalMode) => void;
  onClose: () => void;
}) {
  const router = useRouter();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const signInTabRef = useRef<HTMLButtonElement>(null);
  const registerTabRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const [, setAppearance] = useAppearance();
  const resolvedDark = useResolvedDark();

  const [pending, setPending] = useState(false);
  const [error, setError] = useState<unknown>();
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [loginEmail, setLoginEmail] = useState("");
  const [loginPassword, setLoginPassword] = useState("");
  const [showLoginPw, setShowLoginPw] = useState(false);

  const [regName, setRegName] = useState("");
  const [regEmail, setRegEmail] = useState("");
  const [regWhatsapp, setRegWhatsapp] = useState("");
  const [regPassword, setRegPassword] = useState("");
  const [regConfirm, setRegConfirm] = useState("");
  const [showRegPw, setShowRegPw] = useState(false);
  const [showRegConfirm, setShowRegConfirm] = useState(false);

  const [forgotEmail, setForgotEmail] = useState("");
  const [forgotSent, setForgotSent] = useState(false);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (mode) {
      if (!dialog.open) dialog.showModal();
    } else if (dialog.open) {
      dialog.close();
    }
  }, [mode]);

  const enter = useCallback((session: Session) => {
    onClose();
    if (onSignedIn) onSignedIn(session);
    else router.replace(safeNext(requestedNext, window.location.origin));
  }, [onClose, onSignedIn, requestedNext, router]);

  // If the visitor already holds an active customer session when the modal opens, take them straight inside.
  useEffect(() => {
    if (!mode || apiPending || mode === "forgot") return;
    const controller = new AbortController();
    void api<Session>("/auth/session/", { signal: controller.signal })
      .then(({ user }) => {
        if (user?.role === "customer" && user.status === "active") enter({ user });
      })
      .catch(() => {});
    return () => controller.abort();
  }, [enter, mode]);

  function resetFeedback() {
    setError(undefined);
    setFieldErrors({});
    setForgotSent(false);
  }

  function switchTab(nextMode: AuthModalMode) {
    if (pending) return;
    resetFeedback();
    if (nextMode === "forgot" && loginEmail.trim() && !forgotEmail.trim()) {
      setForgotEmail(loginEmail.trim());
    }
    onModeChange(nextMode);
  }

  function handleTabKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      event.preventDefault();
      const next = mode === "signin" ? "register" : "signin";
      switchTab(next);
      (next === "signin" ? signInTabRef : registerTabRef).current?.focus();
    }
  }

  async function submitSignIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (apiPending || pending) return;
    resetFeedback();
    const email = loginEmail.trim();
    if (!email || !email.includes("@") || !loginPassword) {
      setFieldErrors({
        ...(!email || !email.includes("@") ? { email: "Enter a valid email address." } : {}),
        ...(!loginPassword ? { password: "Enter your password." } : {}),
      });
      return;
    }
    setPending(true);
    try {
      const session = await api<Session>("/auth/login/", { method: "POST", body: { email, password: loginPassword } });
      setLoginPassword(""); // The window lives on, and it can open again over this customer's pages.
      enter(session);
    } catch (failure) {
      setFieldErrors(readApiFieldErrors(failure));
      setError(failure);
    } finally {
      setPending(false);
    }
  }

  async function submitRegister(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (apiPending || pending) return;
    resetFeedback();
    const fullName = regName.trim();
    const email = regEmail.trim();
    const whatsappNumber = regWhatsapp.trim();
    const nextFieldErrors: Record<string, string> = {};

    if (!fullName) nextFieldErrors.fullName = "Enter your full name.";
    if (!email || !email.includes("@")) nextFieldErrors.email = "Enter a valid email address.";
    if (!whatsappNumber) {
      nextFieldErrors.whatsappNumber = "Enter your WhatsApp number with country code.";
    }
    if (regPassword.length < 8) {
      nextFieldErrors.password = "Use at least 8 characters.";
    }
    if (regPassword !== regConfirm) {
      nextFieldErrors.passwordConfirmation = "The passwords must match.";
    }

    if (Object.keys(nextFieldErrors).length > 0) {
      setFieldErrors(nextFieldErrors);
      return;
    }

    setPending(true);
    try {
      const session = await api<Session>("/auth/register/", {
        method: "POST",
        body: {
          fullName,
          email,
          whatsappNumber,
          password: regPassword,
          passwordConfirmation: regConfirm,
        },
      });
      setRegPassword("");
      setRegConfirm("");
      const destination = verifyPath(safeNext(requestedNext, window.location.origin));
      onClose();
      onSignedIn?.(session);
      router.replace(destination);
    } catch (failure) {
      setFieldErrors(readApiFieldErrors(failure));
      setError(failure);
    } finally {
      setPending(false);
    }
  }

  async function submitForgot(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (apiPending || pending) return;
    resetFeedback();
    const email = forgotEmail.trim();
    if (!email || !email.includes("@")) {
      setFieldErrors({ email: "Enter a valid email address." });
      return;
    }
    setPending(true);
    try {
      await api("/auth/password/reset-request/", { method: "POST", body: { email } });
      setForgotSent(true);
    } catch (failure) {
      setFieldErrors(readApiFieldErrors(failure));
      setError(failure);
    } finally {
      setPending(false);
    }
  }

  const strength = passwordStrengthScore(regPassword);
  const strengthText = passwordStrengthHint(regPassword);
  const closeGuards = closeHandlers(pending && mode !== null, onClose);

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      className={styles.dialog}
      {...closeGuards}
      onClick={(event) => {
        if (!pending && event.target === dialogRef.current) onClose();
      }}
    >
      {mode && (
        <div className={styles.shell}>
          {/* Header */}
          <div className={styles.header}>
            <div className={styles.brandGroup}>
              {/* eslint-disable-next-line @next/next/no-img-element -- fixed brand logo */}
              <img
                src="/brand/ur-retouch-64.png"
                alt="Ultimate Retoucher"
                className={styles.brandLogo}
              />
              <div className={styles.brandTitles}>
                <div className={styles.brandName}>Ultimate Retoucher</div>
                <div className={styles.monoKicker}>Studio Account</div>
              </div>
            </div>

            <div className={styles.headerControls}>
              <button
                type="button"
                className={styles.iconBtn}
                aria-label={resolvedDark ? "Switch to light mode" : "Switch to dark mode"}
                onClick={() => setAppearance(resolvedDark ? "light" : "dark")}
              >
                {resolvedDark ? <Sun size={16} aria-hidden="true" /> : <Moon size={16} aria-hidden="true" />}
              </button>
              <button
                type="button"
                className={`${styles.iconBtn} ${styles.closeBtn}`}
                aria-label="Close modal"
                disabled={pending}
                onClick={onClose}
              >
                <X size={16} aria-hidden="true" />
              </button>
            </div>
          </div>

          {/* Body */}
          <div className={styles.body}>
            {mode !== "forgot" && (
              <div
                role="tablist"
                aria-label="Authentication mode"
                className={styles.tabList}
                onKeyDown={handleTabKeyDown}
              >
                <button
                  ref={signInTabRef}
                  type="button"
                  role="tab"
                  aria-selected={mode === "signin"}
                  tabIndex={mode === "signin" ? 0 : -1}
                  className={`${styles.tabBtn} ${mode === "signin" ? styles.tabActive : ""}`.trim()}
                  onClick={() => switchTab("signin")}
                >
                  Sign in
                </button>
                <button
                  ref={registerTabRef}
                  type="button"
                  role="tab"
                  aria-selected={mode === "register"}
                  tabIndex={mode === "register" ? 0 : -1}
                  className={`${styles.tabBtn} ${mode === "register" ? styles.tabActive : ""}`.trim()}
                  onClick={() => switchTab("register")}
                >
                  Create account
                </button>
              </div>
            )}

            {apiPending && (
              <div className={styles.infoBanner} role="status">
                <Info size={16} aria-hidden="true" />
                <span>Customer accounts will be available when the Studio API is connected.</span>
              </div>
            )}

            {forgotSent && (
              <div className={styles.statusBanner} role="status">
                <Check size={16} aria-hidden="true" />
                <span>
                  If this email belongs to a studio account, a password reset link will arrive shortly.
                </span>
              </div>
            )}

            {Boolean(error) && (
              <div className={styles.formErrorWrap}>
                <ErrorNotice error={error} />
              </div>
            )}

            {mode === "signin" && (
              <div role="tabpanel" aria-label="Sign in">
                <h2 id={titleId} className={styles.title}>
                  Welcome back
                </h2>
                <p className={styles.subtitle}>
                  Sign in to sync your studio credits, edit history, and Windows &amp; Mac licence.
                </p>

                <form className={styles.form} onSubmit={(e) => void submitSignIn(e)} noValidate>
                  <div className={styles.fieldGroup}>
                    <label htmlFor="modalLoginEmail" className={styles.label}>
                      Email address
                    </label>
                    <input
                      id="modalLoginEmail"
                      name="email"
                      type="email"
                      autoComplete="email"
                      required
                      placeholder="you@studio.com"
                      value={loginEmail}
                      onChange={(e) => setLoginEmail(e.target.value)}
                      aria-invalid={Boolean(fieldErrors.email)}
                      className={styles.input}
                    />
                    {fieldErrors.email && <p className={styles.fieldError}>{fieldErrors.email}</p>}
                  </div>

                  <div className={styles.fieldGroup}>
                    <div className={styles.labelRow}>
                      <label htmlFor="modalLoginPassword" className={styles.label}>
                        Password
                      </label>
                      <button
                        type="button"
                        className={styles.forgotBtn}
                        onClick={() => switchTab("forgot")}
                      >
                        Forgot password?
                      </button>
                    </div>
                    <div className={styles.inputWrap}>
                      <input
                        id="modalLoginPassword"
                        name="password"
                        type={showLoginPw ? "text" : "password"}
                        autoComplete="current-password"
                        required
                        placeholder="Enter your password"
                        value={loginPassword}
                        onChange={(e) => setLoginPassword(e.target.value)}
                        aria-invalid={Boolean(fieldErrors.password)}
                        className={`${styles.input} ${styles.inputWithToggle}`}
                      />
                      <button
                        type="button"
                        className={styles.pwToggle}
                        aria-label={showLoginPw ? "Hide password" : "Show password"}
                        onClick={() => setShowLoginPw((v) => !v)}
                      >
                        {showLoginPw ? <EyeOff size={16} aria-hidden="true" /> : <Eye size={16} aria-hidden="true" />}
                      </button>
                    </div>
                    {fieldErrors.password && <p className={styles.fieldError}>{fieldErrors.password}</p>}
                  </div>

                  <button type="submit" className={styles.submitBtn} disabled={pending || apiPending}>
                    {pending && <LoaderCircle size={16} className="spin" aria-hidden="true" />}
                    <span>{pending ? "Signing in…" : "Sign in to Studio"}</span>
                  </button>
                </form>
              </div>
            )}

            {mode === "register" && (
              <div role="tabpanel" aria-label="Create account">
                <h2 id={titleId} className={styles.title}>
                  Create your studio account
                </h2>
                <p className={styles.subtitle}>
                  Start with Browser Studio credits and sync across Windows &amp; Mac.
                </p>

                <form className={styles.form} onSubmit={(e) => void submitRegister(e)} noValidate>
                  <div className={styles.fieldGroup}>
                    <label htmlFor="modalRegName" className={styles.label}>
                      Full name
                    </label>
                    <input
                      id="modalRegName"
                      name="fullName"
                      type="text"
                      autoComplete="name"
                      required
                      placeholder="Your full name"
                      value={regName}
                      onChange={(e) => setRegName(e.target.value)}
                      aria-invalid={Boolean(fieldErrors.fullName)}
                      className={styles.input}
                    />
                    {fieldErrors.fullName && <p className={styles.fieldError}>{fieldErrors.fullName}</p>}
                  </div>

                  <div className={styles.fieldGroup}>
                    <label htmlFor="modalRegEmail" className={styles.label}>
                      Email address
                    </label>
                    <input
                      id="modalRegEmail"
                      name="email"
                      type="email"
                      autoComplete="email"
                      required
                      placeholder="you@studio.com"
                      value={regEmail}
                      onChange={(e) => setRegEmail(e.target.value)}
                      aria-invalid={Boolean(fieldErrors.email)}
                      className={styles.input}
                    />
                    {fieldErrors.email && <p className={styles.fieldError}>{fieldErrors.email}</p>}
                  </div>

                  <div className={styles.fieldGroup}>
                    <label htmlFor="modalRegWhatsapp" className={styles.label}>
                      WhatsApp number
                    </label>
                    <input
                      id="modalRegWhatsapp"
                      name="whatsappNumber"
                      type="tel"
                      autoComplete="tel"
                      required
                      placeholder="+94…"
                      value={regWhatsapp}
                      onChange={(e) => setRegWhatsapp(e.target.value)}
                      aria-invalid={Boolean(fieldErrors.whatsappNumber)}
                      className={styles.input}
                    />
                    {fieldErrors.whatsappNumber ? (
                      <p className={styles.fieldError}>{fieldErrors.whatsappNumber}</p>
                    ) : (
                      <p className={styles.fieldHint}>Include international country code, e.g. +94</p>
                    )}
                  </div>

                  <div className={styles.fieldGroup}>
                    <label htmlFor="modalRegPassword" className={styles.label}>
                      Password
                    </label>
                    <div className={styles.inputWrap}>
                      <input
                        id="modalRegPassword"
                        name="password"
                        type={showRegPw ? "text" : "password"}
                        autoComplete="new-password"
                        required
                        minLength={8}
                        placeholder="Minimum 8 characters"
                        value={regPassword}
                        onChange={(e) => setRegPassword(e.target.value)}
                        aria-invalid={Boolean(fieldErrors.password)}
                        className={`${styles.input} ${styles.inputWithToggle}`}
                      />
                      <button
                        type="button"
                        className={styles.pwToggle}
                        aria-label={showRegPw ? "Hide password" : "Show password"}
                        onClick={() => setShowRegPw((v) => !v)}
                      >
                        {showRegPw ? <EyeOff size={16} aria-hidden="true" /> : <Eye size={16} aria-hidden="true" />}
                      </button>
                    </div>
                    <div className={styles.strengthBar} aria-label={`Password strength ${strength} out of 4`}>
                      {[1, 2, 3, 4].map((step) => (
                        <i key={step} className={step <= strength ? styles.strengthOn : ""} />
                      ))}
                    </div>
                    {fieldErrors.password ? (
                      <p className={styles.fieldError}>{fieldErrors.password}</p>
                    ) : (
                      <p className={styles.fieldHint}>{strengthText}</p>
                    )}
                  </div>

                  <div className={styles.fieldGroup}>
                    <label htmlFor="modalRegConfirm" className={styles.label}>
                      Confirm password
                    </label>
                    <div className={styles.inputWrap}>
                      <input
                        id="modalRegConfirm"
                        name="passwordConfirmation"
                        type={showRegConfirm ? "text" : "password"}
                        autoComplete="new-password"
                        required
                        placeholder="Re-enter your password"
                        value={regConfirm}
                        onChange={(e) => setRegConfirm(e.target.value)}
                        aria-invalid={Boolean(fieldErrors.passwordConfirmation)}
                        className={`${styles.input} ${styles.inputWithToggle}`}
                      />
                      <button
                        type="button"
                        className={styles.pwToggle}
                        aria-label={showRegConfirm ? "Hide password" : "Show password"}
                        onClick={() => setShowRegConfirm((v) => !v)}
                      >
                        {showRegConfirm ? (
                          <EyeOff size={16} aria-hidden="true" />
                        ) : (
                          <Eye size={16} aria-hidden="true" />
                        )}
                      </button>
                    </div>
                    {fieldErrors.passwordConfirmation && (
                      <p className={styles.fieldError}>{fieldErrors.passwordConfirmation}</p>
                    )}
                  </div>

                  <button type="submit" className={styles.submitBtn} disabled={pending || apiPending}>
                    {pending && <LoaderCircle size={16} className="spin" aria-hidden="true" />}
                    <span>{pending ? "Creating account…" : "Create account"}</span>
                  </button>
                </form>
              </div>
            )}

            {mode === "forgot" && (
              <div>
                <button
                  type="button"
                  className={styles.backBtn}
                  onClick={() => switchTab("signin")}
                >
                  <ArrowLeft size={15} aria-hidden="true" />
                  <span>Back to sign in</span>
                </button>

                <h2 id={titleId} className={styles.title}>
                  Reset your password
                </h2>
                <p className={styles.subtitle}>
                  Enter the email address you use for your studio.
                </p>

                {!forgotSent ? (
                  <form className={styles.form} onSubmit={(e) => void submitForgot(e)} noValidate>
                    <div className={styles.fieldGroup}>
                      <label htmlFor="modalForgotEmail" className={styles.label}>
                        Email address
                      </label>
                      <input
                        id="modalForgotEmail"
                        name="email"
                        type="email"
                        autoComplete="email"
                        required
                        placeholder="you@studio.com"
                        value={forgotEmail}
                        onChange={(e) => setForgotEmail(e.target.value)}
                        aria-invalid={Boolean(fieldErrors.email)}
                        className={styles.input}
                      />
                      {fieldErrors.email && <p className={styles.fieldError}>{fieldErrors.email}</p>}
                    </div>

                    <button type="submit" className={styles.submitBtn} disabled={pending || apiPending}>
                      {pending && <LoaderCircle size={16} className="spin" aria-hidden="true" />}
                      <span>{pending ? "Sending link…" : "Send reset link"}</span>
                    </button>
                  </form>
                ) : (
                  <button
                    type="button"
                    className={styles.submitBtn}
                    onClick={() => switchTab("signin")}
                  >
                    Back to sign in
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Footer Meta */}
          <div className={styles.footer}>
            <span>Standard &amp; Premium Credits</span>
            <span>Web · Windows · Mac</span>
          </div>
        </div>
      )}
    </dialog>
  );
}
