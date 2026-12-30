import type { Metadata } from "next";
import type { ReactNode } from "react";
import { Brand } from "@/components/brand";

export const metadata: Metadata = { robots: { index: false, follow: false } };

export default function AccountLayout({ children }: { children: ReactNode }) {
  return (
    <main className="auth-layout">
      <section className="auth-section">
        <Brand />
        {children}
      </section>
    </main>
  );
}
