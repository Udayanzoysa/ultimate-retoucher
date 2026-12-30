import type { Metadata } from "next";
import { PublicLayout } from "@/components/public-layout";
import { Downloads } from "@/features/resources/resources";
import styles from "@/features/resources/resources.module.css";

export const metadata: Metadata = {
  title: "Download Ultimate Retoucher",
  alternates: { canonical: "/downloads" },
};

export default function DownloadsPage() {
  return <PublicLayout>
    <div className={`public-frame ${styles.downloadPage}`}>
      <Downloads />
    </div>
  </PublicLayout>;
}
