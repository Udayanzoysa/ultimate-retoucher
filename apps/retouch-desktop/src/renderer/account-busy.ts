/**
 * Whether an account call (sign in, renew, sign out, devices) is running. It lives outside the panel so closing and
 * reopening the panel does not forget it: a second Sign in click would start a second browser sign-in.
 */
let running = false;
const listeners = new Set<() => void>();

export const accountBusy = {
  get: () => running,
  set(value: boolean) {
    if (running === value) return;
    running = value;
    for (const listener of [...listeners]) listener();
  },
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  },
};
