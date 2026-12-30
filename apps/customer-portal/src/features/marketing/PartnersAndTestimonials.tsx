import {
  Aperture,
  Camera,
  Images,
  Link2,
  Palette,
  Printer,
  ShieldCheck,
  Star,
  Zap,
} from "lucide-react";
import { partnerLabs, studioTestimonials } from "./catalog-data";
import styles from "./homepage.module.css";

const PARTNER_ICON = {
  images: Images,
  aperture: Aperture,
  printer: Printer,
  palette: Palette,
} as const;

export function PartnersAndTestimonials() {
  return (
    <>
      <section id="partners" aria-label="Studio partners" className={styles.partnersBand}>
        {/* eslint-disable-next-line @next/next/no-img-element -- centered watermark */}
        <img
          src="/brand/ur-retouch-256.png"
          alt=""
          aria-hidden="true"
          className={styles.partnersWatermark}
        />

        <div className={styles.partnersInner}>
          <div className={styles.partnersHead}>
            <div>
              <span className={styles.eyebrowLightAccent}>Studio Partners</span>
              <h2 className={styles.partnersHeading}>Built with Darkroom Studio &amp; Partner Labs</h2>
            </div>
            <p className={styles.partnersLead}>
              Connected in daily production with commercial retouching houses, print labs, and portrait studios.
            </p>
          </div>

          <div className={styles.partnersGrid}>
            <article className={styles.flagshipPartnerCard}>
              <div className={styles.flagshipPartnerTop}>
                <div className={styles.partnerLockup}>
                  <div className={styles.partnerLogoCircle}>
                    {/* eslint-disable-next-line @next/next/no-img-element -- static partner mark */}
                    <img src="/brand/ur-retouch-64.png" width={28} height={28} alt="" aria-hidden="true" />
                  </div>
                  <Link2 size={18} className={styles.partnerLinkIcon} aria-hidden="true" />
                  <div className={styles.partnerCameraCircle}>
                    <Camera size={22} aria-hidden="true" />
                  </div>
                  <div>
                    <h3 className={styles.pricingName}>Darkroom Studio</h3>
                    <span className={styles.partnerSubtitle}>Connected Partner · Colombo</span>
                  </div>
                </div>

                <span className={styles.badgeDarkAccent}>Official Partner</span>
              </div>

              <p className={styles.partnerDesc}>
                Darkroom Studio runs Ultimate Retoucher across high-volume wedding, editorial, and lookbook batches with 16-bit TIFF color fidelity and natural skin texture.
              </p>

              <div className={styles.partnerMetaRow}>
                <span>
                  <ShieldCheck size={16} aria-hidden="true" />
                  16-bit TIFF pipeline
                </span>
                <span>
                  <Zap size={16} aria-hidden="true" />
                  Batch Lightroom &amp; PS
                </span>
              </div>
            </article>

            <div className={styles.partnerLabsGrid}>
              {partnerLabs.map((lab) => {
                const Icon = PARTNER_ICON[lab.icon];
                return (
                  <div key={lab.id} className={styles.partnerLabCard}>
                    <div className={styles.partnerLabTop}>
                      <Icon size={22} aria-hidden="true" />
                      <Link2 size={16} aria-hidden="true" />
                    </div>
                    <div>
                      <h3 className={styles.partnerLabName}>{lab.name}</h3>
                      <p className={styles.partnerLabDesc}>{lab.specialty}</p>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </section>

      <section
        id="testimonials"
        aria-label="Trusted studios and testimonials"
        className={`${styles.sectionBlock} ${styles.sectionBorderTop}`.trim()}
      >
        <div className={`${styles.sectionContainer} ${styles.testimonialsInner}`.trim()}>
          <div className={styles.testimonialsHead}>
            <div>
              <span className={styles.eyebrowAccent}>Trusted by Photographers</span>
              <h2 className={styles.displaySectionHeading}>
                4,200+ Studios Trust Ultimate Retoucher
              </h2>
            </div>

            <div className={styles.ratingBadge}>
              <Star size={18} fill="currentColor" aria-hidden="true" />
              <span>4.9 / 5 average studio rating</span>
            </div>
          </div>

          <div className={styles.testimonialsGrid}>
            {studioTestimonials.map((item) => (
              <article key={item.id} className={styles.testimonialCard}>
                <p className={styles.testimonialQuote}>{item.quote}</p>
                <div className={styles.testimonialAuthor}>
                  {/* eslint-disable-next-line @next/next/no-img-element -- static portrait avatar */}
                  <img src={item.avatar} alt={item.name} className={styles.testimonialAvatar} />
                  <div>
                    <h3 className={styles.testimonialName}>{item.name}</h3>
                    <p className={styles.testimonialRole}>{item.role}</p>
                  </div>
                </div>
              </article>
            ))}
          </div>
        </div>
      </section>
    </>
  );
}
