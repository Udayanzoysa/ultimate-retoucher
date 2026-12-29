import { api } from "@founders/api-client";
import { ArrowRight, Eye, EyeOff, LockKeyhole, ShieldCheck } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import type { Session, SessionUser } from "../../shared/contracts";
import { AppearanceMenu } from "../../shared/appearance";
import { Logo, Notice } from "../../shared/ui";
import { cleanCode, cleanRecoveryCode, isActiveStaff, isRecoveryCodeComplete, recoveryCodesText, signInErrorWords, type SignInStep } from "./sign-in-steps.ts";

type Props = {
  /** Called once the staff member is fully signed in (after the recovery codes step, if any). */
  onSignedIn: (user: SessionUser) => void;
  /** A line shown above the form, for example “Your session ended…”. */
  notice?: string;
  /** The browser holds a customer session, not a staff one. */
  customerSession?: boolean;
};

const notStaff = "This console is for Ultimate Retoucher staff. Sign in with a staff account.";

export function LoginPage({ onSignedIn, notice, customerSession }: Props) {
  const [step, setStep] = useState<SignInStep>({ step: "password" });
  const [email, setEmail] = useState("");
  const [error, setError] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);
  const first = useRef(true);
  const stepKey = step.step === "code" ? `code-${step.recovery}` : step.step;

  useEffect(() => {
    if (first.current) { first.current = false; return; }
    heading.current?.focus();
  }, [stepKey]);

  function fail(caught: unknown, recovery = false) {
    const { line, restart } = signInErrorWords(caught, recovery);
    setError(line);
    if (restart) setStep({ step: "password" });
  }

  function finish(user: SessionUser) {
    if (isActiveStaff(user)) onSignedIn(user);
    else { setStep({ step: "password" }); setError(notStaff); }
  }

  const titles: Record<SignInStep["step"], string> = {
    password: "Staff sign in", setup: "Set up two-step sign-in", code: "Enter your code", codes: "Save your recovery codes",
  };

  return <main className="login-page">
    <section className="login-content">
      <div className="login-tools"><Logo /><AppearanceMenu /></div>
      <div className="login-card">
        <span className="auth-icon"><LockKeyhole size={21} /></span>
        <h1 ref={heading} tabIndex={-1}>{titles[step.step]}</h1>
        {step.step === "password" && <p>Sign in with your staff email and password.</p>}
        {step.step === "password" && notice && <Notice>{notice}</Notice>}
        {step.step === "password" && customerSession && <Notice>{notStaff}</Notice>}
        {error && <Notice>{error}</Notice>}
        {step.step === "password" && <PasswordStep email={email} setEmail={setEmail} setError={setError} fail={fail}
          onNext={(next) => { setError(""); setStep(next); }} />}
        {step.step === "setup" && <SetupStep secret={step.secret} otpauthUri={step.otpauthUri} setError={setError} fail={fail}
          onCodes={(codes, user) => { setError(""); setStep({ step: "codes", recoveryCodes: codes, user }); }}
          onRestart={() => { setError(""); setStep({ step: "password" }); }} />}
        {step.step === "code" && <CodeStep recovery={step.recovery} setError={setError} fail={fail} onDone={finish}
          onSwitch={() => { setError(""); setStep({ step: "code", recovery: !step.recovery }); }}
          onRestart={() => { setError(""); setStep({ step: "password" }); }} />}
        {step.step === "codes" && <CodesStep codes={step.recoveryCodes} email={step.user.email} onContinue={() => finish(step.user)} />}
      </div>
      <p className="login-footer"><ShieldCheck size={16} /> For Ultimate Retoucher staff only</p>
    </section>
    <aside className="login-illustration" aria-hidden="true">
      <div className="illustration-grid">
        <div className="illustration-frame">
          <div className="frame-ticks"><i /><i /><i /><i /></div>
          <div className="frame-aperture" />
          <div className="frame-cross frame-cross--first" />
          <div className="frame-cross frame-cross--last" />
        </div>
      </div>
    </aside>
  </main>;
}

type StepProps = { fail: (error: unknown, recovery?: boolean) => void; setError: (line: string) => void };

function PasswordStep({ email, setEmail, onNext, fail, setError }: StepProps & {
  email: string; setEmail: (value: string) => void; onNext: (step: SignInStep) => void;
}) {
  const [showPassword, setShowPassword] = useState(false);
  const [password, setPassword] = useState("");
  const [pending, setPending] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setPending(true);
    setError("");
    try {
      const { twoStep } = await api<{ twoStep: "setup" | "code" }>("/auth/admin/login/", { method: "POST", body: { email, password } });
      if (twoStep === "setup") {
        const key = await api<{ secret: string; otpauthUri: string }>("/auth/admin/two-step/setup/", { method: "POST" });
        onNext({ step: "setup", secret: key.secret, otpauthUri: key.otpauthUri });
      } else {
        onNext({ step: "code", recovery: false });
      }
    } catch (caught) {
      setPassword("");
      fail(caught);
      setPending(false);
    }
  }

  return <form className="login-form" method="post" onSubmit={submit}>
    <label htmlFor="email">Work email</label>
    <input id="email" name="email" type="email" autoComplete="username" placeholder="name@company.com" required maxLength={254}
      value={email} onChange={(event) => setEmail(event.target.value)} />
    <label htmlFor="password">Password</label>
    <div className="password-input">
      <input id="password" name="password" type={showPassword ? "text" : "password"} autoComplete="current-password" required maxLength={128}
        value={password} onChange={(event) => setPassword(event.target.value)} />
      <button type="button" className="password-toggle" aria-label={showPassword ? "Hide password" : "Show password"} onClick={() => setShowPassword((value) => !value)}>
        {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
      </button>
    </div>
    <button className="button button--primary login-submit" type="submit" disabled={pending}>
      {pending ? "Checking…" : "Continue"}<ArrowRight size={17} />
    </button>
  </form>;
}

function SetupStep({ secret, otpauthUri, setError, fail, onCodes, onRestart }: StepProps & {
  secret: string; otpauthUri: string; onCodes: (codes: string[], user: SessionUser) => void; onRestart: () => void;
}) {
  const [code, setCode] = useState("");
  const [pending, setPending] = useState(false);
  const [copied, setCopied] = useState(false);
  const canOpen = otpauthUri.startsWith("otpauth://");

  async function copy() {
    setError("");
    try {
      await navigator.clipboard.writeText(secret.replace(/\s/g, ""));
      setCopied(true);
    } catch {
      setCopied(false);
      setError("Couldn’t copy the key. Select it and copy it by hand.");
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || code.length !== 6) return;
    setPending(true);
    setError("");
    try {
      const done = await api<{ user: SessionUser; recoveryCodes: string[] }>("/auth/admin/two-step/confirm/", { method: "POST", body: { code } });
      onCodes(done.recoveryCodes, done.user);
    } catch (caught) {
      setCode("");
      fail(caught);
      setPending(false);
    }
  }

  return <form className="login-form" onSubmit={submit}>
    <ol className="setup-steps">
      <li>Open an authenticator app on your phone, for example Google Authenticator or Microsoft Authenticator.</li>
      <li>
        Add an account and type this key:
        <span className="key-box mono" aria-label="Two-step key">{secret}</span>
        <button type="button" className="button button--secondary" onClick={copy}>{copied ? "Key copied" : "Copy key"}</button>
        {canOpen && <a className="inline-link setup-link" href={otpauthUri}>On this phone? Open the key in your authenticator app.</a>}
      </li>
      <li><label htmlFor="setup-code">Enter the 6-digit code the app shows.</label></li>
    </ol>
    <input id="setup-code" name="code" className="code-input" type="text" inputMode="numeric" autoComplete="one-time-code" required
      maxLength={7} value={code} onChange={(event) => setCode(cleanCode(event.target.value))} />
    <button className="button button--primary login-submit" type="submit" disabled={pending || code.length !== 6}>
      {pending ? "Checking…" : "Turn on two-step"}<ArrowRight size={17} />
    </button>
    <button type="button" className="button button--secondary" onClick={onRestart} disabled={pending}>Start again</button>
  </form>;
}

function CodeStep({ recovery, setError, fail, onDone, onSwitch, onRestart }: StepProps & {
  recovery: boolean; onDone: (user: SessionUser) => void; onSwitch: () => void; onRestart: () => void;
}) {
  const [value, setValue] = useState("");
  const [pending, setPending] = useState(false);
  const ready = recovery ? isRecoveryCodeComplete(value) : value.length === 6;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending || !ready) return;
    setPending(true);
    setError("");
    try {
      const done = await api<Session>("/auth/admin/two-step/verify/", { method: "POST", body: recovery ? { recoveryCode: value } : { code: value } });
      if (!done.user) throw new Error("No user in the sign-in answer.");
      onDone(done.user);
    } catch (caught) {
      setValue("");
      fail(caught, recovery);
      setPending(false);
    }
  }

  return <>
    <p>{recovery ? "Enter one of your recovery codes. Each code works once." : "Open your authenticator app and enter the 6-digit code for Ultimate Retoucher."}</p>
    <form className="login-form" onSubmit={submit}>
      <label htmlFor="two-step-code">{recovery ? "Recovery code" : "6-digit code"}</label>
      {recovery
        ? <input id="two-step-code" key="recovery" name="recoveryCode" className="code-input" type="text" autoComplete="off" autoCapitalize="none" spellCheck={false} required
          value={value} onChange={(event) => setValue(cleanRecoveryCode(event.target.value))} />
        : <input id="two-step-code" key="code" name="code" className="code-input" type="text" inputMode="numeric" autoComplete="one-time-code" required
          maxLength={7} value={value} onChange={(event) => setValue(cleanCode(event.target.value))} />}
      <button className="button button--primary login-submit" type="submit" disabled={pending || !ready}>
        {pending ? "Checking…" : "Sign in"}<ArrowRight size={17} />
      </button>
      <button type="button" className="button button--secondary" onClick={() => { setValue(""); onSwitch(); }} disabled={pending}>
        {recovery ? "Use the app code instead" : "Use a recovery code instead"}
      </button>
      <button type="button" className="button button--secondary" onClick={onRestart} disabled={pending}>Start again</button>
    </form>
  </>;
}

function CodesStep({ codes, email, onContinue }: { codes: string[]; email: string; onContinue: () => void }) {
  const [saved, setSaved] = useState(false);
  const [copied, setCopied] = useState(false);
  const [problem, setProblem] = useState("");

  async function copy() {
    setProblem("");
    try {
      await navigator.clipboard.writeText(codes.join("\n"));
      setCopied(true);
    } catch {
      setCopied(false);
      setProblem("Couldn’t copy the codes. Select them and copy them by hand.");
    }
  }

  function download() {
    const url = URL.createObjectURL(new Blob([recoveryCodesText(codes, email)], { type: "text/plain" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "ultimate-retoucher-recovery-codes.txt";
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000); // some browsers read the file after click() returns
  }

  return <>
    <p>If you lose your phone, each code lets you sign in once. Keep them somewhere safe. You won’t see them again.</p>
    {problem && <Notice>{problem}</Notice>}
    <ul className="code-list mono" aria-label="Recovery codes">{codes.map((code) => <li key={code}>{code}</li>)}</ul>
    <div className="code-actions">
      <button type="button" className="button button--secondary" onClick={copy}>{copied ? "Codes copied" : "Copy codes"}</button>
      <button type="button" className="button button--secondary" onClick={download}>Download codes</button>
    </div>
    <label className="check-row"><input type="checkbox" checked={saved} onChange={(event) => setSaved(event.target.checked)} /> I saved my recovery codes</label>
    <button className="button button--primary login-submit" type="button" disabled={!saved} onClick={onContinue}>Continue<ArrowRight size={17} /></button>
  </>;
}
