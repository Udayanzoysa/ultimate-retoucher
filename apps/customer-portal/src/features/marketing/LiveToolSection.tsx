"use client";

import { Eye, GitCompareArrows, Smile, Sparkles, Upload, Wand2 } from "lucide-react";
import { useEffect, useState, type CSSProperties, type ChangeEvent } from "react";
import { liveToolPresets } from "./catalog-data";
import styles from "./homepage.module.css";

export function LiveToolSection() {
  const [activePresetId, setActivePresetId] = useState(liveToolPresets[0].id);
  const [uploadedUrl, setUploadedUrl] = useState<string | null>(null);
  const [showingOriginal, setShowingOriginal] = useState(false);

  const [healOn, setHealOn] = useState(true);
  const [dodgeOn, setDodgeOn] = useState(true);
  const [teethOn, setTeethOn] = useState(true);
  const [eyesOn, setEyesOn] = useState(true);

  const [dodgeVal, setDodgeVal] = useState(50);
  const [teethVal, setTeethVal] = useState(50);
  const [eyesVal, setEyesVal] = useState(50);

  useEffect(() => {
    return () => {
      if (uploadedUrl) URL.revokeObjectURL(uploadedUrl);
    };
  }, [uploadedUrl]);

  const activePreset = liveToolPresets.find((p) => p.id === activePresetId) ?? liveToolPresets[0];
  const previewSrc = uploadedUrl ?? activePreset.src;
  const previewTitle = uploadedUrl ? "Your Uploaded Photo" : activePreset.title;

  function onUploadPhoto(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    const nextUrl = URL.createObjectURL(file);
    setUploadedUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return nextUrl;
    });
    setShowingOriginal(false);
  }

  function selectPreset(id: string) {
    setUploadedUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });
    setActivePresetId(id);
    setShowingOriginal(false);
  }

  const effectiveDodge = dodgeOn ? dodgeVal : 0;
  const effectiveTeeth = teethOn ? teethVal : 0;
  const effectiveEyes = eyesOn ? eyesVal : 0;

  const filterValue = showingOriginal
    ? "contrast(0.92) saturate(0.84) brightness(0.96)"
    : `contrast(${(1 + (effectiveDodge / 100) * 0.08 + (healOn ? 0.02 : 0)).toFixed(2)}) brightness(${(
        1 +
        (effectiveTeeth / 100) * 0.06 +
        (effectiveEyes / 100) * 0.03
      ).toFixed(2)}) saturate(${(1 + (effectiveDodge / 100) * 0.08).toFixed(2)})`;

  return (
    <section id="live-tool" aria-label="Try Ultimate Retoucher studio preview" className={styles.sectionBlock}>
      <div className={styles.sectionContainer}>
        <div className={styles.liveToolHead}>
          <div>
            <h2 className={styles.displaySectionHeading}>
              Try Ultimate Retoucher on your photo
            </h2>
            <p className={styles.liveToolSub}>
              Upload your photo and see what AI retouching can do in seconds, or explore our examples below.
            </p>
          </div>

          <label htmlFor="studio-upload-input" className={styles.uploadPillLabel}>
            <Upload size={18} aria-hidden="true" />
            <span>Upload your photo</span>
            <input
              id="studio-upload-input"
              type="file"
              accept="image/*"
              className={styles.srOnlyInput}
              onChange={onUploadPhoto}
            />
          </label>
        </div>

        <div className={styles.liveToolGrid}>
          <div className={styles.liveControlsCol}>
            <div>
              <p className={styles.eyebrowAccent}>AI Retouching Tools</p>
              <h3 className={styles.livePresetHeading}>{previewTitle}</h3>
            </div>

            <div className={styles.controlRows}>
              <div className={styles.controlRow}>
                <div className={styles.controlRowTop}>
                  <div className={styles.controlMeta}>
                    <span className={styles.controlIcon}>
                      <Sparkles size={18} aria-hidden="true" />
                    </span>
                    <div>
                      <label htmlFor="ctrl-heal" className={styles.controlTitle}>
                        Heal
                      </label>
                      <p className={styles.controlDesc}>Fixes skin defects</p>
                    </div>
                  </div>
                  <input
                    id="ctrl-heal"
                    type="checkbox"
                    checked={healOn}
                    onChange={(event) => setHealOn(event.target.checked)}
                    className={styles.studioSwitch}
                  />
                </div>
              </div>

              <div className={styles.controlRow}>
                <div className={styles.controlRowTop}>
                  <div className={styles.controlMeta}>
                    <span className={styles.controlIcon}>
                      <Wand2 size={18} aria-hidden="true" />
                    </span>
                    <div>
                      <label htmlFor="ctrl-dodge" className={styles.controlTitle}>
                        Dodge &amp; Burn
                      </label>
                      <p className={styles.controlDesc}>Smooth trouble skin</p>
                    </div>
                  </div>
                  <div className={styles.controlSwitchWrap}>
                    <span className={styles.controlVal}>{dodgeVal}</span>
                    <input
                      id="ctrl-dodge"
                      type="checkbox"
                      checked={dodgeOn}
                      onChange={(event) => setDodgeOn(event.target.checked)}
                      className={styles.studioSwitch}
                    />
                  </div>
                </div>
                <div className={styles.sliderIndent}>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={dodgeVal}
                    aria-label="Dodge and Burn intensity"
                    style={{ "--val": `${dodgeVal}%` } as CSSProperties}
                    onChange={(event) => setDodgeVal(Number(event.target.value))}
                    className={styles.studioRange}
                  />
                </div>
              </div>

              <div className={styles.controlRow}>
                <div className={styles.controlRowTop}>
                  <div className={styles.controlMeta}>
                    <span className={styles.controlIcon}>
                      <Smile size={18} aria-hidden="true" />
                    </span>
                    <div>
                      <label htmlFor="ctrl-teeth" className={styles.controlTitle}>
                        White Teeth {/* colour-ok: English label */}
                      </label>
                      <p className={styles.controlDesc}>Creates an ultra-white smile</p>
                    </div>
                  </div>
                  <div className={styles.controlSwitchWrap}>
                    <span className={styles.controlVal}>{teethVal}</span>
                    <input
                      id="ctrl-teeth"
                      type="checkbox"
                      checked={teethOn}
                      onChange={(event) => setTeethOn(event.target.checked)}
                      className={styles.studioSwitch}
                    />
                  </div>
                </div>
                <div className={styles.sliderIndent}>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={teethVal}
                    aria-label="White Teeth intensity" /* colour-ok: English label */
                    style={{ "--val": `${teethVal}%` } as CSSProperties}
                    onChange={(event) => setTeethVal(Number(event.target.value))}
                    className={styles.studioRange}
                  />
                </div>
              </div>

              <div className={styles.controlRow}>
                <div className={styles.controlRowTop}>
                  <div className={styles.controlMeta}>
                    <span className={styles.controlIcon}>
                      <Eye size={18} aria-hidden="true" />
                    </span>
                    <div>
                      <label htmlFor="ctrl-eyes" className={styles.controlTitle}>
                        Eye Vessels
                      </label>
                      <p className={styles.controlDesc}>Removes blood vessels</p>
                    </div>
                  </div>
                  <div className={styles.controlSwitchWrap}>
                    <span className={styles.controlVal}>{eyesVal}</span>
                    <input
                      id="ctrl-eyes"
                      type="checkbox"
                      checked={eyesOn}
                      onChange={(event) => setEyesOn(event.target.checked)}
                      className={styles.studioSwitch}
                    />
                  </div>
                </div>
                <div className={styles.sliderIndent}>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={eyesVal}
                    aria-label="Eye Vessels intensity"
                    style={{ "--val": `${eyesVal}%` } as CSSProperties}
                    onChange={(event) => setEyesVal(Number(event.target.value))}
                    className={styles.studioRange}
                  />
                </div>
              </div>
            </div>
          </div>

          <div className={styles.livePreviewCol}>
            <div className={styles.livePreviewStage}>
              {/* eslint-disable-next-line @next/next/no-img-element -- supports uploaded object URL & presets */}
              <img
                src={previewSrc}
                alt="Live retouching preview"
                className={styles.livePreviewImg}
                style={{ filter: filterValue }}
              />
              <div className={styles.viewOriginalBar}>
                <button
                  type="button"
                  aria-pressed={showingOriginal}
                  className={styles.viewOriginalBtn}
                  onClick={() => setShowingOriginal((prev) => !prev)}
                >
                  <GitCompareArrows size={16} aria-hidden="true" />
                  <span>{showingOriginal ? "View result" : "View original"}</span>
                </button>
              </div>
            </div>
          </div>
        </div>

        <div className={styles.presetRow}>
          {liveToolPresets.map((preset) => {
            const active = !uploadedUrl && preset.id === activePresetId;
            return (
              <button
                key={preset.id}
                type="button"
                aria-pressed={active}
                className={`${styles.presetCard} ${active ? styles.presetCardActive : styles.presetCardIdle}`.trim()}
                onClick={() => selectPreset(preset.id)}
              >
                {/* eslint-disable-next-line @next/next/no-img-element -- static preset thumb */}
                <img src={preset.src} alt={preset.alt} className={styles.presetCardImg} />
                <div className={styles.presetCardOverlay}>
                  <span>{preset.title}</span>
                  <span className={`${styles.presetDot} ${active ? styles.presetDotOn : ""}`.trim()} aria-hidden="true" />
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </section>
  );
}
