/** What the Studio keeps in the browser: how many photos a batch was given, and the keys of starts not yet answered. */
const prefixes = ["studio-batch-chosen:", "studio-submit:"];

type Entries = Pick<Storage, "length" | "key" | "removeItem">;

export function forgetStudioEntries(...stores: (() => Entries)[]): void {
  for (const open of stores) {
    try {
      const store = open();
      const names = Array.from({ length: store.length }, (_, index) => store.key(index) ?? "");
      for (const name of names) if (prefixes.some((prefix) => name.startsWith(prefix))) store.removeItem(name);
    } catch {
      // A blocked store holds nothing of ours, and signing out goes on.
    }
  }
}
