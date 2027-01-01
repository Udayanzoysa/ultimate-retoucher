import { LogIn } from "lucide-react";

/** Floats over the top of the page, so nothing moves under the customer's hand and it is seen wherever the page is scrolled to. */
export function AuthEndedNote({ onSignIn }: { onSignIn: () => void }) {
  return (
    <div className="auth-ended">
      <div className="notice notice-warning" role="alert">
        <LogIn size={17} aria-hidden="true" />
        <p><strong>Your sign-in has ended.</strong> Sign in again to go on.</p>
        <button type="button" className="button button-mint button-small" onClick={onSignIn}>Sign in</button>
      </div>
    </div>
  );
}
