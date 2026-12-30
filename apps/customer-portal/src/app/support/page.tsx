import type { Metadata } from "next";
import { PublicLayout } from "@/components/public-layout";
import { SupportViewClient } from "@/features/marketing/SupportViewClient";
import { supportEmail, whatsappLink } from "@/features/support/contact";

export const metadata: Metadata = {
  title: "Support",
  alternates: { canonical: "/support" },
};

export default function SupportPage() {
  const whatsapp = whatsappLink(process.env.NEXT_PUBLIC_SUPPORT_WHATSAPP);
  const email = supportEmail(process.env.NEXT_PUBLIC_SUPPORT_EMAIL);

  return (
    <PublicLayout variant="homepage">
      <SupportViewClient whatsapp={whatsapp} email={email} />
    </PublicLayout>
  );
}
