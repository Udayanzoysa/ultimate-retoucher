import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import type { RetouchBridge } from "../shared/contract.ts";
import { isAppearance, startTheme, type Appearance, type ThemeController } from "../shared/theme.ts";
import { App, settle } from "./app.tsx";
import "./styles.css";
import "./raw.css";

declare global {
  interface Window { retouch: RetouchBridge }
}

const { retouch } = window;
// The window draws at once. Until the saved Appearance arrives with the first state, the page keeps the theme
// theme-init.js set from the computer's setting, which the main process has already pointed at the saved choice.
createRoot(document.getElementById("root")!).render(<StrictMode><App /></StrictMode>);

// Appearance is chosen in the app's View menu: the main process applies and saves it, and the page follows its states.
let theme: ThemeController | null = null;
let newest: Appearance | null = null;
retouch.onState(({ appearance }) => {
  newest = appearance;
  if (theme && theme.appearance() !== appearance) theme.set(appearance);
});
void settle(retouch.getState()).then((first) => {
  theme = startTheme({
    store: {
      read: () => newest ?? (first.ok && isAppearance(first.value.appearance) ? first.value.appearance : "system"),
      write: () => undefined, // never sent back: it could undo a newer choice
    },
    root: document.documentElement,
    media: matchMedia("(prefers-color-scheme: dark)"),
  });
});
