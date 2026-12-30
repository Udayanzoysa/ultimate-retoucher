import type { Metadata } from "next";
import type { ReactNode } from "react";
import { AuthModalProvider } from "../components/auth-modal";
import { ThemeStarter } from "../components/theme-starter";
import { publicOrigin } from "./public-origin";
import "../../../../packages/studio-theme/tokens.css";
import "../../../../packages/studio-theme/fonts.css";
import "./globals.css";

export const metadata: Metadata = {
  metadataBase: new URL(publicOrigin),
  title: { default: "Ultimate Retoucher", template: "%s | Ultimate Retoucher" },
  description: "A browser photo studio for color correction, reference matching, and retouching. Keep your originals, compare the result, and download the edit.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head><script src="/theme-init.js" data-key="ur-appearance:customer" /></head>
      <body>
        <ThemeStarter />
        <AuthModalProvider>{children}</AuthModalProvider>
      </body>
    </html>
  );
}
