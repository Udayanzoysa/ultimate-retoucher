"use client";

import { ArrowUpRight, Download, Menu, X } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { AppearanceMenu } from "./appearance";
import { Brand } from "./brand";
import styles from "./public-layout.module.css";

const homepageNavLinks = [
  { href: "/tools", label: "Tools" },
  { href: "/portrait-volume", label: "Desktop App" },
  { href: "/help", label: "Help" },
  { href: "/support", label: "Support" },
];

function EditorialBrand() {
  return (
    <Link href="/" className={styles.brandLink}>
      {/* eslint-disable-next-line @next/next/no-img-element -- fixed 28 px logo from public/ */}
      <img className={styles.brandMark} src="/brand/ur-retouch-64.png" width={28} height={28} alt="" />
      <span className={styles.brandName}>Ultimate Retoucher</span>
    </Link>
  );
}

export function PublicLayout({
  children,
  primary = "get-started",
  variant = "legacy",
}: {
  children: ReactNode;
  primary?: "get-started" | "download";
  variant?: "homepage" | "legacy";
}) {
  const pathname = usePathname();
  const [menuOpen, setMenuOpen] = useState(false);
  const menuButton = useRef<HTMLButtonElement>(null);
  const firstMobileLink = useRef<HTMLAnchorElement>(null);

  useEffect(() => {
    if (menuOpen) firstMobileLink.current?.focus();
  }, [menuOpen]);

  function closeMenu() {
    setMenuOpen(false);
    menuButton.current?.focus();
  }

  if (variant === "legacy") {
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

  return (
    <div className={styles.homepageSurface}>
      <header className={styles.header}>
        <div className={styles.bar}>
          <EditorialBrand />

          <nav className={styles.navDesktop} aria-label="Main navigation">
            {homepageNavLinks.map((item) => (
              <Link
                key={item.href}
                href={item.href}
                aria-current={pathname === item.href ? "page" : undefined}
              >
                {item.label}
              </Link>
            ))}
          </nav>

          <div className={styles.actions}>
            <AppearanceMenu />
            <Link href="/login" className={styles.signIn}>
              Sign in
            </Link>
            {primary === "download" ? (
              <a className={styles.cta} href="#download">
                <Download size={15} aria-hidden="true" /> Download
              </a>
            ) : (
              <Link className={styles.cta} href="/register">
                Get started <ArrowUpRight size={15} aria-hidden="true" />
              </Link>
            )}
            <button
              ref={menuButton}
              type="button"
              className={styles.menuTrigger}
              aria-label={menuOpen ? "Close navigation menu" : "Open navigation menu"}
              aria-expanded={menuOpen}
              onClick={() => (menuOpen ? closeMenu() : setMenuOpen(true))}
            >
              {menuOpen ? <X size={18} /> : <Menu size={18} />}
            </button>
          </div>
        </div>

        {menuOpen && (
          <nav
            className={styles.navMobile}
            aria-label="Mobile navigation"
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.preventDefault();
                closeMenu();
              }
            }}
          >
            {homepageNavLinks.map((item, idx) => (
              <Link
                key={item.href}
                ref={idx === 0 ? firstMobileLink : undefined}
                href={item.href}
                onClick={() => setMenuOpen(false)}
              >
                {item.label}
              </Link>
            ))}
            <Link href="/login" onClick={() => setMenuOpen(false)}>
              Sign in
            </Link>
          </nav>
        )}
      </header>

      <main>{children}</main>

      <footer className={styles.footer}>
        <div className={styles.footerGrid}>
          <div className={styles.footerBrand}>
            <EditorialBrand />
            <p>
              Portrait retouching designed to keep skin pores and texture natural—run offline on Windows or edit and
              compare versions in Browser Studio.
            </p>
            <span className={styles.footerMeta}>Ultimate Retoucher · Desktop &amp; Browser Studio</span>
          </div>

          <div>
            <h3>Product</h3>
            <ul>
              <li><Link href="/tools">Tools</Link></li>
              <li><Link href="/portrait-volume">Desktop App</Link></li>
              <li><Link href="/help">Help</Link></li>
              <li><Link href="/support">Support</Link></li>
            </ul>
          </div>

          <div>
            <h3>Studio</h3>
            <ul>
              <li><Link href="/workspace">Browser Studio</Link></li>
              <li><Link href="/dashboard">Dashboard</Link></li>
              <li><Link href="/history">Edit History</Link></li>
            </ul>
          </div>

          <div>
            <h3>Account</h3>
            <ul>
              <li><Link href="/register">Get started</Link></li>
              <li><Link href="/login">Sign in</Link></li>
              <li><Link href="/credits">Credits</Link></li>
            </ul>
          </div>
        </div>
      </footer>
    </div>
  );
}

