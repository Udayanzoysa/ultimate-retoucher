/** A public key that may verify licence tokens. `publicKey` is the raw 32-byte Ed25519 key, base64url without padding. */
export type LicenceKey = { kid: string; publicKey: string };

/**
 * The keys shipped inside the app. Empty until the owner sets the production signing key
 * (the server's `licence_public_key` prints it); an empty list means no licence verifies.
 */
export const SHIPPED_KEYS: readonly LicenceKey[] = [];
