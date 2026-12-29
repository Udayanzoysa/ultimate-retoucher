/** One Idempotency-Key per set of values: the same values reuse the key, a changed value renews it. */
export function actionKey(
  previous: { signature: string; key: string } | null,
  signature: string,
  makeKey: () => string,
): { signature: string; key: string } {
  return previous && previous.signature === signature ? previous : { signature, key: makeKey() };
}
