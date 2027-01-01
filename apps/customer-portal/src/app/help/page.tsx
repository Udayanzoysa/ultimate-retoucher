import type { Metadata } from "next";
import { PublicLayout } from "@/components/public-layout";
import { HelpFaqClient, type HelpFaqItem } from "@/features/marketing/HelpFaqClient";

export const metadata: Metadata = {
  title: "Help",
  alternates: { canonical: "/help" },
};

const faqItems: HelpFaqItem[] = [
  {
    id: "uploads",
    number: "01",
    question: "Which files can I upload?",
    answer:
      "Choose a JPEG, PNG, or WebP photograph up to 64 MB and 64 megapixels. The studio keeps the original file beside your editing results.",
    defaultOpen: true,
  },
  {
    id: "processing",
    number: "02",
    question: "Where is my photo processed?",
    answer:
      "Standard processing runs on our own servers. Premium, which is part of the Pro plan, sends your photo to a third-party processor (Retouch4me Cloud) after you confirm. Before you confirm, the Studio shows the credits it will cost.",
    defaultOpen: true,
  },
  {
    id: "payment",
    number: "03",
    question: "When do I pay for an edit?",
    answer:
      "Check editing rates in Credits. A job reserves credits while it runs. Failed jobs release those credits back to your balance.",
  },
  {
    id: "add-credits",
    number: "04",
    question: "How do I add credits?",
    answer:
      "Choose Buy credits on the Credits page or your dashboard, then pick your credit packs. The page shows how you can pay. If you pay by bank slip, the credits are added once the slip is approved.",
  },
  {
    id: "history",
    number: "05",
    question: "Where can I find an earlier result?",
    answer:
      "Go to History after signing in. Open a completed job to compare the original and download the output.",
  },
];

export default function HelpPage() {
  return (
    <PublicLayout variant="homepage">
      <HelpFaqClient items={faqItems} />
    </PublicLayout>
  );
}
