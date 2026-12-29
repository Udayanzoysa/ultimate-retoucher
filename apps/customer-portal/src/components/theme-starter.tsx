"use client";

import { useEffect } from "react";
import { theController } from "./appearance";

// Starts the one theme controller on every page, including pages with no Appearance menu.
export function ThemeStarter() {
  useEffect(() => { theController(); }, []);
  return null;
}
