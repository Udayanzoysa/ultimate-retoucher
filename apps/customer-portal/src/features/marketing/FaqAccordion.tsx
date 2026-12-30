"use client";

import { ArrowUpRight, Minus, Plus } from "lucide-react";
import { useState } from "react";
import { faqEntries } from "./catalog-data";
import styles from "./homepage.module.css";

export function FaqAccordion() {
  const [openId, setOpenId] = useState<string | null>("faq-4");

  return (
    <section id="faq" aria-label="Frequently asked questions" className={styles.faqSection}>
      <div className={styles.faqContainer}>
        <div className={styles.faqHead}>
          <div className={styles.faqEyebrow}>
            <span>FAQ</span>
            <ArrowUpRight size={16} aria-hidden="true" />
          </div>
          <h2 className={styles.faqHeading}>
            Answered questions. Everything you might want to know—up front.
          </h2>
        </div>

        <div className={styles.faqList}>
          {faqEntries.map((item) => {
            const isOpen = openId === item.id;
            return (
              <div key={item.id} className={styles.faqCard}>
                <button
                  type="button"
                  aria-expanded={isOpen}
                  aria-controls={`panel-${item.id}`}
                  className={styles.faqTrigger}
                  onClick={() => setOpenId((prev) => (prev === item.id ? null : item.id))}
                >
                  <span className={styles.faqTitleGroup}>
                    <span className={styles.faqNumber}>{item.number}</span>
                    <span className={styles.faqQuestion}>{item.question}</span>
                  </span>
                  {isOpen ? (
                    <Minus size={20} className={styles.faqChevron} aria-hidden="true" />
                  ) : (
                    <Plus size={20} className={styles.faqChevron} aria-hidden="true" />
                  )}
                </button>

                {isOpen && (
                  <div id={`panel-${item.id}`} className={styles.faqPanel}>
                    <p>{item.answer}</p>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
