import type { Metadata } from "next";
import Link from "next/link";
import { ArrowUpRight, Brush, Contrast, Palette, ScanFace, Shirt, Sparkles, SwatchBook } from "lucide-react";
import { PublicLayout } from "@/components/public-layout";

export const metadata: Metadata = { title: "Tools", alternates: { canonical: "/tools" } };

const tools = [
  { name: "Color Correction", description: "Adjust contrast and brightness in a new version.", icon: Palette },
  { name: "Reference Color Matching", description: "Apply a color adjustment guided by the dominant colors of another photograph.", icon: SwatchBook },
  { name: "Skin Retouching", description: "A workflow for refining skin detail and tone.", icon: ScanFace },
  { name: "Pimple & Blemish Removal", description: "A workflow for reducing spots and blemishes.", icon: Brush },
  { name: "Fabric Retouching", description: "A workflow for refining fabric in a photograph.", icon: Shirt },
  { name: "Dodge & Burn", description: "A workflow for selective lightening and darkening.", icon: Contrast },
  { name: "Portrait Volume", description: "Add facial depth with subtle light and shadow while keeping the background unchanged.", icon: Sparkles },
];

export default function ToolsPage() {
  return <PublicLayout><section className="public-frame public-inner"><h1>Tools</h1><p>Studio shows how each tool processes your photo. Find editing rates in Credits after signing in.</p><div className="public-tool-grid">{tools.map(({ name, description, icon: Icon }) => <article className="public-tool" key={name}><Icon size={23} /><h2>{name}</h2><p>{description}</p></article>)}</div><Link className="button button-mint" href="/register">Open your studio <ArrowUpRight size={17} /></Link></section></PublicLayout>;
}
