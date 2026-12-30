import { AuthTrigger } from "@/components/auth-modal";
import { freeAccessItems } from "./catalog-data";
import styles from "./homepage.module.css";

export function FreeAccessShowcase() {
  return (
    <section id="free-access" aria-label="Limited-time free access" className={styles.sectionBlock}>
      <div className={styles.sectionContainer}>
        <div className={styles.freeAccessHead}>
          <h2 className={styles.displaySectionHeading}>
            Get Free Access to Ultimate Retoucher for a Limited Time
          </h2>
          <p className={styles.sectionSublead}>
            Reserve your slot today and try studio-grade AI retouching on your own photos.
          </p>
        </div>

        <div className={styles.freeAccessBackdrop}>
          <div className={styles.freeAccessGrid}>
            <div className={styles.freeAccessMediaCol}>
              <div className={styles.freeAccessPortraitBox}>
                {/* eslint-disable-next-line @next/next/no-img-element -- static showcase portrait */}
                <img
                  src="/landing/portrait-main.jpg"
                  alt="Studio portrait retouched with Ultimate Retoucher"
                  className={styles.freeAccessPortraitImg}
                />
              </div>

              <div className={styles.floatingReserveCard}>
                <div className={styles.floatingReserveInfo}>
                  {/* eslint-disable-next-line @next/next/no-img-element -- static brand mark */}
                  <img
                    src="/brand/ur-retouch-64.png"
                    width={40}
                    height={40}
                    alt=""
                    aria-hidden="true"
                    className={styles.floatingReserveLogo}
                  />
                  <div>
                    <p className={styles.floatingReserveTitle}>Limited-Time Free Access</p>
                    <p className={styles.floatingReserveText}>Claim your slot before this batch closes.</p>
                  </div>
                </div>
                <AuthTrigger mode="register" className={styles.reservePillBtn}>
                  Reserve Your Slot
                </AuthTrigger>
              </div>
            </div>

            <div className={styles.freeAccessFeaturesCol}>
              <div>
                <h3 className={styles.freeAccessRightHeading}>
                  Express Your Craft Without the Busywork
                </h3>
                <p className={styles.freeAccessRightSub}>
                  Built for natural skin texture, clean frames, and effortless portrait polish.
                </p>
              </div>

              <ul className={styles.featureThumbList}>
                {freeAccessItems.map((item) => (
                  <li key={item.id} className={styles.featureThumbItem}>
                    {/* eslint-disable-next-line @next/next/no-img-element -- static 64px showcase thumb */}
                    <img
                      src={item.image}
                      alt={item.alt}
                      className={styles.featureThumbImg}
                      style={item.objectPosition ? { objectPosition: item.objectPosition } : undefined}
                    />
                    <div>
                      <p className={styles.featureThumbTitle}>{item.title}</p>
                      <p className={styles.featureThumbDesc}>{item.description}</p>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
