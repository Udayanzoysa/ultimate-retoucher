export type KeyStore = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/** A store that may be full or blocked: it never throws, and what it could not keep is known until the tab closes. */
export function guarded(open: () => KeyStore): KeyStore {
  const kept = new Map<string, string>();
  return {
    getItem(name) {
      try {
        return kept.get(name) ?? open().getItem(name);
      } catch {
        return null;
      }
    },
    setItem(name, value) {
      try {
        open().setItem(name, value);
        kept.delete(name);
      } catch {
        kept.set(name, value);
      }
    },
    removeItem(name) {
      kept.delete(name);
      try {
        open().removeItem(name);
      } catch {
        // Nothing could be stored there either.
      }
    },
  };
}
