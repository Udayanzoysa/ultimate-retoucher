export const ULTIMATE_RETOUCHER_SETUP_URL =
  "https://github.com/Udayanzoysa/founder-studio/releases/download/portrait-volume-v1.0.0/Founders-Studio-Portrait-Volume-1.0.0-x64.exe";

export interface UltimateRetoucherZone {
  id: string;
  number: string;
  title: string;
  description: string;
  split: number;
  filter: string;
}

export const ultimateRetoucherZones: UltimateRetoucherZone[] = [
  {
    id: "eyes",
    number: "01",
    title: "Eyes & Catchlights",
    description:
      "Lifts subtle catchlight luminance and cleans upper-lid shadow falloff without synthetic iris sharpening.",
    split: 50,
    filter: "contrast(1.09) brightness(1.04) saturate(1.03)",
  },
  {
    id: "cheekbone",
    number: "02",
    title: "Cheekbone Contour",
    description:
      "Balances highlight-to-midtone transitions along the cheekbones so flat studio fill regains natural dimension.",
    split: 62,
    filter: "contrast(1.13) brightness(1.03) saturate(1.02)",
  },
  {
    id: "lip-chin",
    number: "03",
    title: "Lip & Chin Balance",
    description:
      "Refines specular roll-off across the lips and jawline while keeping natural skin pores intact.",
    split: 40,
    filter: "contrast(1.11) brightness(1.05) saturate(1.05)",
  },
  {
    id: "png-export",
    number: "04",
    title: "Full-Resolution PNG Export",
    description:
      "Writes a full-resolution PNG straight to your chosen folder — no cloud queue, no compression loss.",
    split: 25,
    filter: "contrast(1.08) brightness(1.04) saturate(1.04)",
  },
];

export const ultimateRetoucherWorkflowRows = [
  {
    number: "01",
    title: "Zero Cloud Uploads",
    description:
      "Your portraits never leave your Windows PC or Mac. Process client sessions offline in studio or on location.",
    pills: ["Desktop App", "Offline"],
  },
  {
    number: "02",
    title: "24 MP Image Support",
    description:
      "Drop in JPEG, PNG, or WebP portraits up to 24 megapixels and preview changes instantaneously.",
    pills: ["JPEG / PNG / WebP", "24 MP"],
  },
  {
    number: "03",
    title: "Compare Before Export",
    description:
      "Toggle between original and sculpted output or scrub the split divider at 100% zoom before saving.",
    pills: ["Split View", "100% Detail"],
  },
  {
    number: "04",
    title: "Full-Resolution PNG",
    description:
      "Export clean, uncompressed PNG files ready for Lightroom, Capture One, or final client delivery.",
    pills: ["Lossless PNG", "No charge"],
  },
] as const;

export type ToolFilterTag = "all" | "standard" | "premium" | "desktop";

export interface ToolCatalogEntry {
  id: string;
  number: string;
  name: string;
  description: string;
  icon: "palette" | "swatch" | "skin" | "blemish" | "fabric" | "contrast" | "sparkles";
  tags: readonly ToolFilterTag[];
  pills: readonly string[];
  wide?: boolean;
  kicker?: string;
}

export const toolsCatalog: ToolCatalogEntry[] = [
  {
    id: "color-correction",
    number: "01",
    name: "Color Correction",
    description: "Adjust contrast and brightness in a new version.",
    icon: "palette",
    tags: ["all", "standard"],
    pills: ["Browser Studio", "Standard"],
  },
  {
    id: "reference-color",
    number: "02",
    name: "Reference Color Matching",
    description: "Apply a color adjustment guided by the dominant colors of another photograph.",
    icon: "swatch",
    tags: ["all", "standard"],
    pills: ["Browser Studio", "Standard"],
  },
  {
    id: "skin-retouching",
    number: "03",
    name: "Skin Retouching",
    description: "A workflow for refining skin detail and tone.",
    icon: "skin",
    tags: ["all", "standard", "premium"],
    pills: ["Standard", "Premium"],
  },
  {
    id: "pimple-blemish",
    number: "04",
    name: "Pimple & Blemish Removal",
    description: "A workflow for reducing spots and blemishes.",
    icon: "blemish",
    tags: ["all", "standard", "premium"],
    pills: ["Standard", "Premium"],
  },
  {
    id: "fabric-retouching",
    number: "05",
    name: "Fabric Retouching",
    description: "A workflow for refining fabric in a photograph.",
    icon: "fabric",
    tags: ["all", "premium"],
    pills: ["Browser Studio", "Premium"],
  },
  {
    id: "dodge-burn",
    number: "06",
    name: "Dodge & Burn",
    description: "A workflow for selective lightening and darkening.",
    icon: "contrast",
    tags: ["all", "standard", "premium"],
    pills: ["Standard", "Premium"],
  },
  {
    id: "dimensional-volume",
    number: "07",
    name: "Dimensional Light & Volume",
    description:
      "Add facial depth with subtle light and shadow while keeping the background unchanged. Available offline in the Ultimate Retoucher Desktop App for Windows & Mac or inside Browser Studio.",
    icon: "sparkles",
    tags: ["all", "standard", "desktop"],
    pills: ["Windows & Mac", "Browser Studio", "Standard"],
    wide: true,
    kicker: "Desktop App (Windows & Mac) + Browser Studio",
  },
];

export const helpGuides = [
  {
    id: "wallet",
    kicker: "Accounts",
    title: "Two-balance wallet",
    description:
      "Permanent credit packs never expire, while monthly studio credits renew automatically each billing cycle.",
    href: "/#pricing",
  },
  {
    id: "desktop",
    kicker: "Desktop App",
    title: "Ultimate Retoucher Desktop",
    description:
      "Windows x64 and macOS users can shape light around eyes, cheeks, and lips locally without uploading photos.",
    href: "/ultimate-retoucher",
  },
  {
    id: "support",
    kicker: "Need Support?",
    title: "Licences & Billing",
    description:
      "Visit Support for help with account access, bank slip approvals, or Windows & Mac desktop licences.",
    href: "/support",
  },
] as const;

export const supportHelpCards = [
  {
    number: "01",
    title: "Help",
    description:
      "Answers about supported uploads, Standard vs Premium processing, credits, and edit history.",
    href: "/help",
  },
  {
    number: "02",
    title: "Licences & computers",
    description:
      "Manage Windows x64 and macOS installations, Ultimate Retoucher desktop builds, and active workstation seats.",
    href: "/licences",
  },
  {
    number: "03",
    title: "Billing",
    description:
      "Credit pack purchases, card payments, bank slip approvals, and released credits from failed jobs.",
    href: "/billing",
  },
] as const;
