"use client";

import { ArrowRight, Mail, MessageCircle } from "lucide-react";
import Link from "next/link";
import { useState, type FormEvent } from "react";
import { AuthTrigger } from "@/components/auth-modal";
import { supportHelpCards } from "./subpages-data";
import styles from "./subpages.module.css";

const TOPICS = [
  "Account & Sign in",
  "Credits & Bank Slip Approval",
  "Licences & Computers",
  "Ultimate Retoucher Desktop (Win & Mac)",
] as const;

export function SupportViewClient({
  whatsapp,
  email,
}: {
  whatsapp: string | null;
  email: string | null;
}) {
  const [topic, setTopic] = useState<string>(TOPICS[0]);
  const [senderEmail, setSenderEmail] = useState("");
  const [details, setDetails] = useState("");
  const [notice, setNotice] = useState<string | null>(null);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (email) {
      const subject = encodeURIComponent(`[Ultimate Retoucher] ${topic}`);
      const body = encodeURIComponent(`From: ${senderEmail}\nTopic: ${topic}\n\n${details}`);
      setNotice(`Opening email draft to ${email}. Include your computer’s name and app version if relevant.`);
      window.location.href = `mailto:${email}?subject=${subject}&body=${body}`;
      return;
    }
    setNotice(
      whatsapp
        ? "Direct support inbox is not configured yet — copy your note above and message us on WhatsApp."
        : "Direct contact channels are coming soon — see Help for instant answers about credits, licences, and uploads.",
    );
  }

  return (
    <div className={styles.subpageSurface}>
      {/* Hero */}
      <section aria-label="Customer support" className={styles.heroBordered}>
        <div className={styles.frame}>
          <div className={styles.heroNarrow}>
            <span className={styles.monoKicker}>Account · Credits · Licences · App</span>
            <h1 className={styles.heroDisplay}>
              Support
              <br />
              <em>when you need it.</em>
            </h1>
            <p className={styles.heroLead}>
              We’re happy to help with your account, credits, licences and the app.{" "}
              {whatsapp || email
                ? "Before you write, have ready: your account email, the computer’s name and the app version."
                : "Contact details are coming soon — see Help for answers or browse the guides below."}
            </p>

            {(whatsapp || email) && (
              <div className={styles.directActionsRow}>
                {whatsapp && (
                  <a href={whatsapp} target="_blank" rel="noopener noreferrer" className={styles.btnPrimary}>
                    <MessageCircle size={16} aria-hidden="true" />
                    <span>Message us on WhatsApp</span>
                  </a>
                )}
                {email && (
                  <a href={`mailto:${email}`} className={styles.btnSecondary}>
                    <Mail size={16} aria-hidden="true" />
                    <span>Email {email}</span>
                  </a>
                )}
              </div>
            )}
          </div>
        </div>
      </section>

      {/* 2-Column Support Form + More Help Cards */}
      <section id="support-main" aria-label="Support form and guides" className={styles.sectionPad}>
        <div className={`${styles.frame} ${styles.supportGrid}`}>
          <div className={styles.supportCard}>
            <div className={styles.supportCardTop}>
              <span className={styles.monoKickerAccent}>Send a Note</span>
              <span className={styles.surfacePill}>
                {email ? `Drafts to ${email}` : "Direct email coming soon"}
              </span>
            </div>
            <h2 className={styles.cardTitle}>Tell us what you need help with</h2>
            <p className={styles.cardSub}>
              Include your account email, the computer’s name, or your order reference so we can look into credits,
              bank slips, or Windows &amp; Mac licences faster.
            </p>

            <form className={styles.supportForm} onSubmit={handleSubmit}>
              <div>
                <label htmlFor="supportTopic" className={styles.fieldLabel}>
                  Topic
                </label>
                <select
                  id="supportTopic"
                  value={topic}
                  onChange={(event) => setTopic(event.target.value)}
                  className={styles.formControl}
                >
                  {TOPICS.map((entry) => (
                    <option key={entry} value={entry}>
                      {entry}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="supportEmail" className={styles.fieldLabel}>
                  Your email
                </label>
                <input
                  id="supportEmail"
                  type="email"
                  required
                  value={senderEmail}
                  onChange={(event) => setSenderEmail(event.target.value)}
                  placeholder="photographer@studio.com"
                  className={styles.formControl}
                />
              </div>

              <div>
                <label htmlFor="supportMsg" className={styles.fieldLabel}>
                  Details
                </label>
                <textarea
                  id="supportMsg"
                  rows={4}
                  required
                  value={details}
                  onChange={(event) => setDetails(event.target.value)}
                  placeholder="Describe your question about credits, licences, or an edit job…"
                  className={styles.formTextarea}
                />
              </div>

              {notice && (
                <div role="status" className={styles.supportStatusBanner}>
                  {notice}
                </div>
              )}

              <div className={styles.supportSubmitRow}>
                <button type="submit" className={styles.btnPrimary}>
                  {email ? "Prepare email draft" : "Review draft details"}
                </button>
                <span className={styles.specLine}>See Help for instant answers</span>
              </div>
            </form>
          </div>

          <div id="more-help" className={styles.moreHelpCol}>
            <span className={styles.monoKicker}>More Help</span>
            {supportHelpCards.map((card) => (
              <Link key={card.number} href={card.href} className={styles.helpLinkCard}>
                <div className={styles.helpLinkLeft}>
                  <span className={styles.rowNum}>{card.number}</span>
                  <div>
                    <h3 className={styles.helpLinkTitle}>{card.title}</h3>
                    <p className={styles.helpLinkDesc}>{card.description}</p>
                  </div>
                </div>
                <ArrowRight size={16} aria-hidden="true" />
              </Link>
            ))}
          </div>
        </div>
      </section>

      {/* Closing Dark CTA Banner */}
      <section id="cta-banner" aria-label="Quick help links" className={styles.ctaBannerSection}>
        <div className={styles.frame}>
          <div className={styles.ctaBannerDark}>
            <div className={styles.ctaCopyMax}>
              <span className={styles.darkKickerAccent}>Self-Service</span>
              <h2 className={styles.darkHeading}>Looking for quick answers first?</h2>
              <p className={styles.ctaBannerLeadDark}>
                Browse the Help page for file limits, credit reservations, and how Standard and Premium processing work.
              </p>
            </div>
            <div className={styles.heroActionsClean}>
              <Link href="/help" className={styles.btnBannerPrimary}>
                See Help answers
              </Link>
              <AuthTrigger mode="signin" className={styles.btnBannerSecondary}>
                Sign in
              </AuthTrigger>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
