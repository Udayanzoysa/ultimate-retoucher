"use client";

import { ArrowRight, CheckCircle2 } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { BeforeAfter } from "@/components/before-after";
import { verifiedPair } from "./catalog-data";
import styles from "./homepage.module.css";

export function RecipePlayground() {
  const [activeStep, setActiveStep] = useState<string>(verifiedPair.steps[0].id);
  const current = verifiedPair.steps.find((item) => item.id === activeStep) ?? verifiedPair.steps[0];

  return (
    <section id="results" className={styles.darkResultsBand} aria-labelledby="results-title">
      <div className={styles.frame}>
        <div className={styles.darkHead}>
          <div>
            <span className={styles.darkKicker}>Verified before / after result</span>
            <h2 id="results-title" className={styles.darkTitle}>
              Inspect the actual pixels before you sign up
            </h2>
          </div>
          <p className={styles.darkLead}>
            Drag the divider, press Left or Right arrow keys, or zoom to 100% detail to compare the untouched source
            photograph against Ultimate Retoucher’s own output.
          </p>
        </div>

        <div className={styles.playgroundGrid}>
          <div>
            <BeforeAfter
              original={verifiedPair.original}
              result={verifiedPair.result}
              alt={verifiedPair.alt}
              width={verifiedPair.width}
              height={verifiedPair.height}
              caption={verifiedPair.caption}
              defaultMode="split"
            />
          </div>

          <aside className={styles.playgroundPanel} aria-label="Recipe breakdown">
            <div className={styles.panelTop}>
              <div>
                <span className={styles.darkKicker}>Applied workflow</span>
                <h3>Skin Retouching + Portrait Volume</h3>
              </div>
              <span className={styles.verifiedTag}>REAL OUTPUT</span>
            </div>

            <ul className={styles.recipeStepList}>
              {verifiedPair.steps.map((step) => {
                const selected = step.id === current.id;
                return (
                  <li key={step.id}>
                    <button
                      type="button"
                      className={styles.recipeStepBtn}
                      aria-pressed={selected}
                      onClick={() => setActiveStep(step.id)}
                    >
                      <strong>
                        {step.label}
                        <CheckCircle2 size={15} aria-hidden="true" />
                      </strong>
                      <span>{step.detail}</span>
                    </button>
                  </li>
                );
              })}
            </ul>

            <div className={styles.darkActions}>
              <Link href="/register" className={styles.darkPrimaryBtn}>
                Get started <ArrowRight size={16} aria-hidden="true" />
              </Link>
              <Link href="/tools" className={styles.darkSecondaryBtn}>
                Browse all tools
              </Link>
            </div>
          </aside>
        </div>
      </div>
    </section>
  );
}
