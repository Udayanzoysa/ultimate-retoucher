import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, Download, SlidersHorizontal, Sparkles } from "lucide-react";
import { BeforeAfter } from "@/components/before-after";
import { PublicLayout } from "@/components/public-layout";

export const metadata: Metadata = {
  alternates: { canonical: "/" },
  openGraph: {
    title: "Ultimate Retoucher",
    description: "Adjust color and light, retouch portraits, and compare edits before downloading.",
    images: ["/studio-preview.webp"],
  },
};

export default function HomePage() {
  return (
    <PublicLayout>
      <section className="public-frame landing-hero">
        <div className="landing-copy">
          <h1>Edit photos<br /> <em>in your browser.</em></h1>
          <p>Adjust light and color, retouch portraits, and compare each edit with your original before downloading.</p>
          <div className="landing-actions">
            <Link href="/register" className="button button-mint">Create account <ArrowRight size={18} aria-hidden="true" /></Link>
            <Link href="/login" className="button button-public-outline">Sign in</Link>
            <Link href="/portrait-volume" className="button button-public-outline">Windows app</Link>
          </div>
        </div>
        {/* Both images come from public/studio-preview.webp, made with our own engine:
            Skin Retouching (smoothing 80, texture 100, toneEvenness 70, sharpen 0), then Portrait Volume at its defaults. */}
        <BeforeAfter original="/before-after/original.webp" result="/before-after/result.webp" alt="Sample portrait" width={1050} height={1312} caption="Sample portrait, retouched with Ultimate Retoucher’s own tools." />
      </section>
      <section className="public-frame public-features" aria-label="Studio capabilities">
        <article>
          <SlidersHorizontal size={23} aria-hidden="true" />
          <h2>Fine-tune light and color</h2>
          <p>Preview changes as you adjust exposure, shadows, saturation, and more.</p>
        </article>
        <article>
          <Sparkles size={23} aria-hidden="true" />
          <h2>Retouch portraits</h2>
          <p>Edit skin tone and blemishes with Standard processing on our servers. Your photo goes to a third-party processor only if you choose Premium and confirm.</p>
        </article>
        <article>
          <Download size={23} aria-hidden="true" />
          <h2>Compare and download</h2>
          <p>Review the original and edited versions side by side, then download the result.</p>
        </article>
      </section>
    </PublicLayout>
  );
}
