import type { Metadata } from "next";
import Link from "next/link";
import { PublicLayout } from "@/components/public-layout";

export const metadata: Metadata = { title: "Help", alternates: { canonical: "/help" } };

export default function HelpPage() {
  return <PublicLayout><section className="public-frame public-inner public-faq"><h1>Help</h1><p>Answers about uploads, credits and editing results.</p>
    <details open><summary>Which files can I upload?</summary><p>Choose a JPEG, PNG, or WebP photograph up to 64 MB and 64 megapixels. The studio keeps the original file beside your editing results.</p></details>
    <details><summary>Where is my photo processed?</summary><p>Ultimate Retoucher processes your photo on our own server unless you choose another engine. If you choose Retouch4me Cloud, which is part of the Pro plan, the Studio sends your photo to Retouch4me after you confirm.</p></details>
    <details><summary>When do I pay for an edit?</summary><p>Check editing rates in Credits. A job reserves credits while it runs. Failed jobs release those credits back to your balance.</p></details>
    <details><summary>How do I add credits?</summary><p>Choose Buy credits on the Credits page or your dashboard, pick your credit packs, then pay by card or bank slip. If you pay by bank slip, the credits are added once the slip is approved.</p></details>
    <details><summary>Where can I find an earlier result?</summary><p>Go to History after signing in. Open a completed job to compare the original and download the output.</p></details>
    <Link href="/login" className="button button-mint">Sign in</Link>
  </section></PublicLayout>;
}
