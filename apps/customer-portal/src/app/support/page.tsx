import type { Metadata } from "next";
import Link from "next/link";
import { PublicLayout } from "@/components/public-layout";
import { supportEmail, whatsappLink } from "@/features/support/contact";

export const metadata: Metadata = { title: "Support", alternates: { canonical: "/support" } };

export default function SupportPage() {
  const whatsapp = whatsappLink(process.env.NEXT_PUBLIC_SUPPORT_WHATSAPP);
  const email = supportEmail(process.env.NEXT_PUBLIC_SUPPORT_EMAIL);
  return <PublicLayout><section className="public-frame public-inner public-faq">
    <h1>Support</h1>
    <p>We’re happy to help with your account, credits, licences and the app.</p>
    {whatsapp || email ? <>
      <p>Before you write, have ready: your account email, the computer’s name and the app version.</p>
      <p>
        {whatsapp && <a className="button button-mint" href={whatsapp} target="_blank" rel="noopener noreferrer">Message us on WhatsApp</a>}
      </p>
      {email && <p>Email: <a className="text-link" href={`mailto:${email}`}>{email}</a></p>}
    </> : <p>Contact details are coming soon. See Help for answers.</p>}
    <h2>More help</h2>
    <p><Link className="text-link" href="/help">Help</Link></p>
    <p><Link className="text-link" href="/licences">Licences &amp; computers</Link></p>
    <p><Link className="text-link" href="/billing">Billing</Link></p>
  </section></PublicLayout>;
}
