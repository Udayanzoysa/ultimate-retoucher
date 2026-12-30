"use client";

import { ArrowUpRight, CheckCircle2, Download, Menu, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { AppearanceMenu } from "./appearance";
import { AuthTrigger } from "./auth-modal";
import { Brand } from "./brand";
import styles from "./public-layout.module.css";

const homepageNavLinks = [
  { href: "/#results", label: "Use for" },
  { href: "/tools", label: "Products" },
  { href: "/#free-access", label: "Free Products" },
  { href: "/ultimate-retoucher", label: "Ultimate Retoucher" },
  { href: "/support", label: "Support" },
];

function LandingBrand() {
  return (
    <Link href="/" className={styles.brandLink}>
      {/* eslint-disable-next-line @next/next/no-img-element -- fixed brand logo from public/ */}
      <img className={styles.brandMark} src="/brand/ur-retouch-64.png" width={36} height={36} alt="" />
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
          <div className="public-account"><AppearanceMenu /><AuthTrigger mode="signin" className="public-account-link">Sign in</AuthTrigger>{primary === "download"
            ? <a className="button button-mint" href="#download"><Download size={16} aria-hidden="true" /> Download</a>
            : <AuthTrigger mode="register" className="button button-mint">Get started <ArrowUpRight size={16} /></AuthTrigger>}</div>
        </div></header>
        <main>{children}</main>
        <footer className="public-footer"><div className="public-frame public-bar"><Brand /><nav aria-label="Footer navigation"><Link href="/tools">Tools</Link><Link href="/help">Help</Link><Link href="/support">Support</Link></nav><small>Ultimate Retoucher</small></div></footer>
      </div>
    );
  }

  return (
    <div id="top" className={styles.homepageSurface}>
      <header className={styles.header}>
        <div className={styles.bar}>
          <LandingBrand />

          <nav className={styles.navDesktop} aria-label="Primary navigation">
            {homepageNavLinks.map((item) => (
              <Link key={item.href} href={item.href}>
                {item.label}
              </Link>
            ))}
          </nav>

          <div className={styles.actions}>
            {primary === "download" ? (
              <>
                <AuthTrigger mode="signin" className={styles.signupLink}>
                  Sign in
                </AuthTrigger>
                <a className={styles.loginPill} href="#download">
                  <Download size={16} aria-hidden="true" /> Download
                </a>
              </>
            ) : (
              <>
                <AuthTrigger mode="register" className={styles.signupLink}>
                  Get started
                </AuthTrigger>
                <AuthTrigger mode="signin" className={styles.loginPill}>
                  Log in
                </AuthTrigger>
              </>
            )}
            <AppearanceMenu />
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
            <AuthTrigger mode="register" onSelect={() => setMenuOpen(false)}>
              Get started
            </AuthTrigger>
            <AuthTrigger mode="signin" onSelect={() => setMenuOpen(false)}>
              Log in
            </AuthTrigger>
            <Link href="/help" onClick={() => setMenuOpen(false)}>
              Help
            </Link>
          </nav>
        )}
      </header>

      <main>{children}</main>

      <footer className={styles.footer}>
        <div className={styles.footerInner}>
          <div className={styles.footerTop}>
            <div className={styles.footerBrand}>
              <LandingBrand />
              <p className={styles.footerTagline}>
                Studio-grade AI portrait retouching with natural skin texture, Lightroom &amp; Photoshop workflows, and offline 16-bit TIFF export.
              </p>
            </div>

            <div className={styles.footerCols}>
              <div className={styles.footerCol}>
                <h3>Product</h3>
                <ul>
                  <li><Link href="/#results">Before &amp; After</Link></li>
                  <li><Link href="/#live-tool">Online Live Tool</Link></li>
                  <li><Link href="/#pricing">Pricing &amp; Credits</Link></li>
                  <li><Link href="/#free-access">Free Access</Link></li>
                </ul>
              </div>

              <div className={styles.footerCol}>
                <h3>Partners</h3>
                <ul>
                  <li><Link href="/#partners">Darkroom Studio</Link></li>
                  <li><Link href="/#partners">Partner Labs</Link></li>
                  <li><Link href="/#testimonials">Testimonials</Link></li>
                  <li><Link href="/#faq">FAQ</Link></li>
                </ul>
              </div>

              <div className={styles.footerCol}>
                <h3>Support</h3>
                <ul>
                  <li><Link href="/tools">Tools</Link></li>
                  <li><Link href="/ultimate-retoucher">Ultimate Retoucher</Link></li>
                  <li><Link href="/help">Help</Link></li>
                  <li><Link href="/support">Support</Link></li>
                </ul>
              </div>
            </div>
          </div>

          <div className={styles.footerBottom}>
            <span>&copy; 2026 Ultimate Retoucher. All rights reserved.</span>
            <div className={styles.footerLegal}>
              <Link href="/help">Privacy</Link>
              <Link href="/help">Terms</Link>
              <span className={styles.statusOk}>
                <CheckCircle2 size={14} aria-hidden="true" />
                All systems operational
              </span>
            </div>
          </div>
        </div>
      </footer>
    </div>
  );
}
