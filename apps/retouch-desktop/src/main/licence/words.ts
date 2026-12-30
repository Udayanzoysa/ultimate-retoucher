// Every customer-facing licence sentence lives here. Constants only, no logic but a time put in its place.
export const NEEDS_SIGN_IN = "Sign in once online to use the retouch tools and export.";
export const EXPIRED = "Your licence on this device has expired. Reconnect to renew.";
export const REVOKED = "This device was removed from the licence.";
export const NO_FREE_PLACE = "Every place on your licence is in use. Free one under Manage devices. You can sign in here 24 hours later.";
/** `when`: "24 Dec, 09:05". A freed place can be used only after the server's waiting time. */
export const placeFreeFrom = (when: string) => `A place on your licence is free from ${when}. Sign in again then.`;
export const COMPUTER_BLOCKED = "This computer is blocked. Contact Ultimate Retoucher support.";
export const KEY_MISMATCH = "This computer’s sign-in no longer matches the licence. Sign in again.";
export const CLOCK_BACK = "The clock on this computer moved back. Connect once to continue.";
export const NO_KEY_STORE = "This computer cannot keep the licence safely (system protected storage is off).";
export const CREDITS_USED = "Your offline credits are used up. Connect to the internet to continue.";
export const OFFLINE_SIGN_OUT = "Connect to the internet to sign out of this computer.";
export const OFFLINE_SIGN_IN = "Ultimate Retoucher can’t reach the server. Connect to the internet and try again.";
export const SIGN_IN_DENIED = "Sign-in was cancelled in the browser.";
export const SIGN_IN_TIMEOUT = "Sign-in took too long. Try again.";
export const NO_MACHINE_ID = "This computer’s ID can’t be read, so it can’t be signed in.";
export const STORE_UNREADABLE = "The licence file on this computer can’t be read right now. Restart Ultimate Retoucher and try again.";
