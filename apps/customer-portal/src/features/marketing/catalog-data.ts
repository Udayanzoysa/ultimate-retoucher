export type FreeAccessItem = {
  id: string;
  title: string;
  description: string;
  image: string;
  alt: string;
  objectPosition?: string;
};

export type CompareResultCard = {
  id: string;
  title: string;
  description: string;
  resultImage: string;
  originalImage: string;
  alt: string;
  useFilterFallback?: boolean;
};

export type LivePreset = {
  id: string;
  title: string;
  src: string;
  alt: string;
};

export type CreditPackage = {
  id: string;
  name: string;
  badge: string;
  price: string;
  unitNote: string;
  features: readonly string[];
  ctaLabel: string;
  ctaHref: string;
  theme: "cyan" | "indigo" | "emerald";
  featured?: boolean;
};

export const CUSTOM_CREDIT_PRESETS = [50, 150, 850, 1000] as const;

export function calculateCustomPack(credits: number): {
  credits: number;
  tierLabel: "Custom Pro" | "Custom Lite";
  rateLkr: number;
  totalLkr: number;
} {
  const safeCredits = Number.isFinite(credits) && credits > 0 ? Math.round(credits) : 1000;
  const isPro = safeCredits >= 850;
  const rateLkr = isPro ? 26 : 35;
  return {
    credits: safeCredits,
    tierLabel: isPro ? "Custom Pro" : "Custom Lite",
    rateLkr,
    totalLkr: safeCredits * rateLkr,
  };
}

export const heroContent = {
  headline: "Try AI Retouching Instantly — 20 Images For Free",
  lead: "Created by photographers for photographers to deliver natural results and an effortless workflow.",
  primaryCta: { label: "Try 20 images free", authMode: "register" as const },
  secondaryCta: { label: "Ultimate Retoucher", href: "/ultimate-retoucher" },
  heroImage: {
    src: "/landing/hero-banner.jpg",
    alt: "Natural portrait photograph retouched with Ultimate Retoucher",
  },
  capabilities: [
    "RAW & 16-bit TIFF",
    "Lightroom & Photoshop",
    "Offline desktop",
  ],
} as const;

export const freeAccessItems: FreeAccessItem[] = [
  {
    id: "retouch-skin",
    title: "Retouch Skin",
    description: "Preserve natural skin texture while smoothing imperfections.",
    image: "/landing/portrait-thumb-2.jpg",
    alt: "Natural skin retouching example",
  },
  {
    id: "remove-distractions",
    title: "Remove Distractions",
    description: "Clean up stray hairs and other unwanted details.",
    image: "/landing/portrait-thumb-3.jpg",
    alt: "Distraction and stray hair removal example",
  },
  {
    id: "enhance-portraits",
    title: "Enhance Portraits",
    description: "Refine facial features and improve portrait details.",
    image: "/landing/portrait-thumb-4.jpg",
    alt: "Portrait enhancement example",
  },
  {
    id: "more-tools",
    title: "Explore More Tools",
    description: "Discover a range of tools for different retouching tasks.",
    image: "/landing/hero-banner.jpg",
    alt: "Additional retouching tools example",
    objectPosition: "right center",
  },
];

export const compareResultCards: CompareResultCard[] = [
  {
    id: "portraits-beauty",
    title: "Portraits and beauty",
    description: "Natural skin texture preserved with clean tone balance.",
    resultImage: "/before-after/result.webp",
    originalImage: "/before-after/original.webp",
    alt: "Retouched studio portrait showing natural skin tone and texture",
    useFilterFallback: false,
  },
  {
    id: "studio-editorial",
    title: "Studio & editorial",
    description: "Fast, delicate retouching for high-resolution studio shoots.",
    resultImage: "/landing/portrait-main.jpg",
    originalImage: "/landing/portrait-main.jpg",
    alt: "Retouched close-up portrait with balanced highlights",
    useFilterFallback: true,
  },
  {
    id: "natural-daylight",
    title: "Natural daylight",
    description: "Clean stray hairs and soften harsh shadows effortlessly.",
    resultImage: "/landing/portrait-thumb-3.jpg",
    originalImage: "/landing/portrait-thumb-3.jpg",
    alt: "Retouched outdoor portrait with stray hairs cleaned",
    useFilterFallback: true,
  },
  {
    id: "fashion-detail",
    title: "Fashion & detail",
    description: "Crisp eyes, hair, and garment detail without plastic smoothing.",
    resultImage: "/landing/portrait-thumb-4.jpg",
    originalImage: "/landing/portrait-thumb-4.jpg",
    alt: "Retouched fashion portrait with crisp fabric and skin detail",
    useFilterFallback: true,
  },
];

export const liveToolPresets: LivePreset[] = [
  {
    id: "portraits-beauty",
    title: "Portraits & Beauty",
    src: "/landing/portrait-main.jpg",
    alt: "Portraits and Beauty preset",
  },
  {
    id: "weddings-events",
    title: "Weddings & Events",
    src: "/landing/portrait-thumb-3.jpg",
    alt: "Weddings and Events preset",
  },
  {
    id: "studio-fashion",
    title: "Studio & Fashion",
    src: "/landing/portrait-thumb-4.jpg",
    alt: "Studio and Fashion preset",
  },
];

export const creditPackages: CreditPackage[] = [
  {
    id: "starter",
    name: "Starter",
    badge: "300 Credits",
    price: "LKR 9,600",
    unitNote: "LKR 32 / credit · Never expires",
    features: ["300 permanent credits", "All 4 portrait tools"],
    ctaLabel: "Buy Starter",
    ctaHref: "/credits",
    theme: "cyan",
  },
  {
    id: "pro",
    name: "Pro",
    badge: "Best Value · 500 Credits",
    price: "LKR 15,000",
    unitNote: "LKR 30 / credit · Never expires",
    features: ["500 permanent credits", "Priority batch & 16-bit TIFF"],
    ctaLabel: "Buy Pro",
    ctaHref: "/credits",
    theme: "indigo",
    featured: true,
  },
  {
    id: "business",
    name: "Business",
    badge: "800 Credits",
    price: "LKR 22,400",
    unitNote: "LKR 28 / credit · Never expires",
    features: ["800 permanent credits", "Multi-editor studio ready"],
    ctaLabel: "Buy Business",
    ctaHref: "/credits",
    theme: "emerald",
  },
];

export const partnerLabs = [
  {
    id: "colombo-frame",
    name: "Colombo Frame Lab",
    specialty: "Fine-art print & gallery retouching",
    icon: "images" as const,
  },
  {
    id: "aperture-house",
    name: "Aperture House",
    specialty: "Commercial & fashion lookbooks",
    icon: "aperture" as const,
  },
  {
    id: "lanka-press",
    name: "Lanka Press & Print",
    specialty: "Wedding album & portrait finishing",
    icon: "printer" as const,
  },
  {
    id: "studio-kandy",
    name: "Studio Kandy",
    specialty: "Bridal & natural daylight portraits",
    icon: "palette" as const,
  },
];

export const studioTestimonials = [
  {
    id: "kasun",
    quote: "“We cut our wedding portrait turnaround from three days to two hours. Pores and freckles stay completely intact.”",
    name: "Kasun Perera",
    role: "Lead Photographer, Darkroom Studio",
    avatar: "/landing/portrait-main.jpg",
  },
  {
    id: "nethmi",
    quote: "“Dodge & Burn alone saved our editorial team hours per shoot. Permanent LKR credit packs mean zero wasted budget.”",
    name: "Nethmi Silva",
    role: "Beauty & Fashion Retoucher",
    avatar: "/landing/portrait-thumb-2.jpg",
  },
  {
    id: "dilshan",
    quote: "“Offline 16-bit TIFF export inside Photoshop keeps our client files private while delivering consistent studio polish.”",
    name: "Dilshan Jayawardena",
    role: "Commercial Director, Aperture House",
    avatar: "/landing/portrait-thumb-3.jpg",
  },
] as const;

export const faqEntries = [
  {
    id: "faq-1",
    number: "1",
    question: "How do permanent credits and monthly credits work together?",
    answer:
      "Your expiring monthly subscription credits (100/month) are always used first. Once those are used, jobs draw from your permanent purchased credit balance.",
  },
  {
    id: "faq-2",
    number: "2",
    question: "Does Ultimate Retoucher preserve natural skin texture?",
    answer:
      "Yes — Heal and Dodge & Burn isolate blemishes and uneven lighting while keeping pores, fine hairs, and natural skin texture untouched.",
  },
  {
    id: "faq-3",
    number: "3",
    question: "Which file formats and desktop apps are supported?",
    answer:
      "Ultimate Retoucher supports RAW, 16-bit TIFF, PNG, and JPEG, and integrates directly with Adobe Lightroom Classic, Photoshop, or runs standalone offline.",
  },
  {
    id: "faq-4",
    number: "4",
    question: "Can I pause my subscription without losing purchased credits?",
    answer:
      "Yes — purchased credit packs never expire and stay in your permanent balance across subscription pauses. You only need an active subscription to run new retouch jobs.",
  },
] as const;
