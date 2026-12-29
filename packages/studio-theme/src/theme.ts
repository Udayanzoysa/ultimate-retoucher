export type Appearance = "system" | "light" | "dark";
export type Theme = "light" | "dark";

export const APPEARANCES: readonly Appearance[] = ["system", "light", "dark"];

/** The two --color-page values, for places that cannot use CSS (window background). */
export const PAGE_COLOR: Record<Theme, string> = { light: "#F6F6FA", dark: "#161618" };

export function isAppearance(value: unknown): value is Appearance {
  return value === "system" || value === "light" || value === "dark";
}

export function resolveTheme(appearance: Appearance, prefersDark: boolean): Theme {
  if (appearance === "system") return prefersDark ? "dark" : "light";
  return appearance;
}

export interface ThemeRoot {
  setAttribute(name: string, value: string): void;
}

export function applyTheme(root: ThemeRoot, theme: Theme): void {
  root.setAttribute("data-theme", theme);
}

export interface AppearanceStore {
  read(): Appearance;
  write(appearance: Appearance): void;
}

type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/** The page's storage, or null when the browser blocks it (reading the property itself can throw). */
export function pageStorage(read: () => StorageLike = () => globalThis.localStorage): StorageLike | null {
  try {
    return read() ?? null;
  } catch {
    return null;
  }
}

/** read: missing, invalid or throwing gives "system". write("system") removes the key. Write errors are swallowed. A null storage reads "system" and ignores writes. */
export function browserStore(storage: StorageLike | null, key: string): AppearanceStore {
  return {
    read() {
      try {
        const value = storage?.getItem(key);
        return isAppearance(value) ? value : "system";
      } catch {
        return "system";
      }
    },
    write(appearance) {
      try {
        if (!storage) return;
        if (appearance === "system") storage.removeItem(key);
        else storage.setItem(key, appearance);
      } catch {
        /* storage blocked or full: the choice lasts for this visit only */
      }
    },
  };
}

export interface ThemeMedia {
  matches: boolean;
  addEventListener(type: "change", listener: () => void): void;
  removeEventListener(type: "change", listener: () => void): void;
}

export interface ThemeController {
  appearance(): Appearance;
  theme(): Theme;
  set(appearance: Appearance): void;
  subscribe(listener: () => void): () => void;
  stop(): void;
}

/** Applies at once. A media change re-applies only while the appearance is "system". set() writes the store, applies and notifies. */
export function startTheme(o: {
  store: AppearanceStore;
  root: ThemeRoot;
  media: ThemeMedia;
}): ThemeController {
  const { store, root, media } = o;
  const listeners = new Set<() => void>();
  let appearance = store.read();
  let theme = resolveTheme(appearance, media.matches);
  applyTheme(root, theme);

  const notify = () => {
    for (const l of [...listeners]) l();
  };
  const onMedia = () => {
    if (appearance !== "system") return;
    const next = resolveTheme(appearance, media.matches);
    if (next === theme) return;
    theme = next;
    applyTheme(root, theme);
    notify();
  };
  media.addEventListener("change", onMedia);

  return {
    appearance: () => appearance,
    theme: () => theme,
    set(next) {
      appearance = next;
      try {
        store.write(next);
      } catch {
        /* the choice still applies for this visit */
      }
      theme = resolveTheme(appearance, media.matches);
      applyTheme(root, theme);
      notify();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    stop() {
      media.removeEventListener("change", onMedia);
      listeners.clear();
    },
  };
}
