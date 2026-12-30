import { ArrowUpRight, Download } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { AppearanceMenu } from "./appearance";
import { Brand } from "./brand";

export function PublicLayout({ children, primary = "get-started" }: { children: ReactNode; primary?: "get-started" | "download" }) {
  return (
    <div className="public-site">
      <header className="public-header"><div className="public-frame public-bar">
        <Brand />
        <nav aria-label="Main navigation"><Link href="/tools">Tools</Link><Link href="/help">Help</Link><Link href="/support">Support</Link></nav>
        <div className="public-account"><AppearanceMenu /><Link href="/login">Sign in</Link>{primary === "download"
          ? <a className="button button-mint" href="#download"><Download size={16} aria-hidden="true" /> Download</a>
          : <Link className="button button-mint" href="/register">Get started <ArrowUpRight size={16} /></Link>}</div>
      </div></header>
      <main>{children}</main>
      <footer className="public-footer"><div className="public-frame public-bar"><Brand /><nav aria-label="Footer navigation"><Link href="/tools">Tools</Link><Link href="/help">Help</Link><Link href="/support">Support</Link></nav><small>Ultimate Retoucher</small></div></footer>
    </div>
  );
}
