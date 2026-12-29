/** A public key that may verify licence tokens. `publicKey` is the raw 32-byte Ed25519 key, base64url without padding. */
export type LicenceKey = { kid: string; publicKey: string };

/**
 * The keys shipped inside the app: public verification keys only, as the server's `licence_public_key` prints them.
 * The private signing key stays on the server. An installed release build verifies licences with these alone.
 */
export const SHIPPED_KEYS: readonly LicenceKey[] = [
  // Production, active since the 1.0.0 release (printed by `python manage.py licence_public_key` on the production server).
  { kid: "prod-k1", publicKey: "pnNanww-f7gtovBXYlOZPsjsyxmLdjso2d9VaZ4FV7M" },
];
