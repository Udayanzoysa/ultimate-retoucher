export type HomepageTool = {
  index: string;
  id: string;
  name: string;
  summary: string;
  outcome: string;
  surfaces: readonly ("Standard" | "Premium" | "Desktop App" | "Browser Studio")[];
  ctaLabel: string;
  ctaHref: string;
  previewNote: string;
  hasVerifiedSample: boolean;
};

export const heroData = {
  kicker: "PORTRAIT RETOUCHING · DESKTOP & BROWSER STUDIO",
  headlineTop: "Retouch portraits,",
  headlineAccent: "keep every pore.",
  lead: "Shape natural facial depth, refine skin tone and blemishes, and adjust light in your browser—or work completely offline on Windows.",
  primaryCta: { label: "Get started", href: "/register" },
  secondaryCta: { label: "Desktop App", href: "/portrait-volume" },
  metaChips: [
    "JPEG · PNG · WebP",
    "1050 × 1312 VERIFIED SAMPLE",
    "ORIGINALS PRESERVED",
  ],
  heroImage: {
    src: "/studio-preview.webp",
    alt: "Editorial studio portrait sample processed with Ultimate Retoucher",
    width: 1050,
    height: 1312,
  },
} as const;

export const verifiedPair = {
  original: "/before-after/original.webp",
  result: "/before-after/result.webp",
  alt: "Editorial studio portrait before and after Skin Retouching and Portrait Volume",
  width: 1050,
  height: 1312,
  caption:
    "Sample portrait from studio-preview.webp, retouched with Ultimate Retoucher’s own tools: Skin Retouching (smoothing 80, texture 100, tone evenness 70) followed by Portrait Volume at default depth.",
  steps: [
    {
      id: "skin",
      label: "Skin Retouching",
      detail: "Smoothing 80 · Texture 100 · Tone evenness 70 — balances uneven facial tone while retaining real pores.",
    },
    {
      id: "volume",
      label: "Portrait Volume",
      detail: "Default depth — shapes subtle highlight and shadow around eyes, cheeks, and lips without touching background.",
    },
    {
      id: "original-safe",
      label: "Original preserved",
      detail: "Every edit writes a separate processed output alongside your untouched source frame in History.",
    },
  ],
} as const;

export const homepageTools: HomepageTool[] = [
  {
    index: "01",
    id: "skin-retouching",
    name: "Skin Retouching",
    summary: "Refine skin tone and surface transitions while keeping realistic texture and grain.",
    outcome: "Evens patchy warmth and highlights without plastic blur.",
    surfaces: ["Browser Studio", "Standard", "Premium"],
    ctaLabel: "Try in Studio",
    ctaHref: "/tools",
    previewNote: "Verified sample: smoothing 80, texture 100, tone evenness 70.",
    hasVerifiedSample: true,
  },
  {
    index: "02",
    id: "portrait-volume",
    name: "Portrait Volume",
    summary: "Add sculptural studio depth around eyes, cheekbones, and lips.",
    outcome: "Enhances three-dimensional light while leaving backdrop pixels untouched.",
    surfaces: ["Desktop App", "Standard", "Premium"],
    ctaLabel: "Windows App & Studio",
    ctaHref: "/portrait-volume",
    previewNote: "Verified sample: default Portrait Volume depth on studio portrait.",
    hasVerifiedSample: true,
  },
  {
    index: "03",
    id: "pimple-blemish-removal",
    name: "Pimple & Blemish Removal",
    summary: "Clean temporary spots and blemishes with optional Spot Heal brush refinement.",
    outcome: "Targets blemishes locally while protecting moles, hairlines, and skin grain.",
    surfaces: ["Browser Studio", "Standard", "Premium"],
    ctaLabel: "Explore tool",
    ctaHref: "/tools",
    previewNote: "Standalone blemish comparison pair pending an approved source portrait.",
    hasVerifiedSample: false,
  },
  {
    index: "04",
    id: "dodge-burn",
    name: "Dodge & Burn",
    summary: "Soften micro-shadows and under-eye contrast selectively.",
    outcome: "Balances facial contours while preserving full-resolution skin detail.",
    surfaces: ["Browser Studio", "Standard", "Premium"],
    ctaLabel: "Explore tool",
    ctaHref: "/tools",
    previewNote: "Standalone Dodge & Burn comparison pair pending an approved portrait.",
    hasVerifiedSample: false,
  },
  {
    index: "05",
    id: "fabric-retouching",
    name: "Fabric Retouching",
    summary: "Smooth distracting creases in clothing and studio garments.",
    outcome: "Mark specific wrinkles in Browser Studio or run automated fabric smoothing.",
    surfaces: ["Browser Studio", "Standard", "Premium"],
    ctaLabel: "Explore tool",
    ctaHref: "/tools",
    previewNote: "Standalone fabric comparison pair pending an approved wardrobe frame.",
    hasVerifiedSample: false,
  },
  {
    index: "06",
    id: "color-correction",
    name: "Color Correction & Manual Light",
    summary: "Adjust exposure, contrast, highlights, shadows, vibrance, and warmth with live browser preview.",
    outcome: "Manual adjustments preview live and save full-resolution versions at No charge.",
    surfaces: ["Browser Studio"],
    ctaLabel: "Open Tools",
    ctaHref: "/tools",
    previewNote: "Live browser manual adjustment workflow included in Browser Studio.",
    hasVerifiedSample: false,
  },
  {
    index: "07",
    id: "reference-color-matching",
    name: "Reference Color Matching",
    summary: "Guide your photograph’s palette from the dominant tones of another frame.",
    outcome: "Consistent tonal look across editorial sets while protecting natural skin.",
    surfaces: ["Browser Studio"],
    ctaLabel: "Open Tools",
    ctaHref: "/tools",
    previewNote: "Accepts an original and a reference photograph inside Studio.",
    hasVerifiedSample: false,
  },
];

export const ecosystemCards = [
  {
    id: "desktop",
    kicker: "OFFLINE DESKTOP",
    title: "Portrait Volume for Windows",
    summary:
      "Process portraits directly on your computer with the standalone Windows x64 app—zero cloud uploads required.",
    bullets: [
      "Version 1.0.0 · Windows x64 standalone installer",
      "JPEG, PNG, and WebP support up to 24 MP",
      "Split comparison, 100% zoom, and full-resolution PNG export",
    ],
    ctaLabel: "Download for Windows",
    ctaHref: "/portrait-volume",
  },
  {
    id: "cloud",
    kicker: "BROWSER STUDIO",
    title: "Ultimate Retoucher Web Studio",
    summary:
      "Upload portraits in your browser, preview live light and color adjustments, and compare versions side by side before downloading.",
    bullets: [
      "Standard processing runs on our own servers by default",
      "Optional Premium cloud mode runs on a third-party processor only after you confirm",
      "Every completed edit and untouched original stays accessible in History",
    ],
    ctaLabel: "Open Browser Studio",
    ctaHref: "/register",
  },
] as const;

export const planHighlights = [
  {
    name: "Manual Adjustments",
    note: "No charge",
    detail: "Adjust exposure, brilliance, highlights, shadows, contrast, vibrance, warmth, and vignette live in Browser Studio.",
  },
  {
    name: "Protected Credit Reservations",
    note: "Auto release on failure",
    detail: "Studio quotes the credits before processing begins, reserves credits while running, and releases them if a job fails.",
  },
  {
    name: "Standard & Premium Modes",
    note: "Clear disclosure",
    detail: "Use Standard processing on our servers, or unlock Premium processing on Pro plans with quoted credits before every run.",
  },
] as const;

export const homepageFaqs = [
  {
    q: "Where is my photo processed?",
    a: "The Windows Portrait Volume desktop app keeps your photos completely on your computer. In Browser Studio, Standard processing runs on our own servers by default; Premium mode sends photos to a third-party processor only after you confirm.",
  },
  {
    q: "Which files can I upload?",
    a: "Browser Studio accepts JPEG, PNG, and WebP photographs up to 64 MB and 64 MP and stores your original untouched beside each result. The Windows Desktop app supports JPEG, PNG, and WebP up to 24 MP.",
  },
  {
    q: "When do I spend credits for an edit?",
    a: "Manual light and color adjustments cost No charge. For portrait retouching tools, check editing rates in Credits after signing in—a job reserves credits while running and automatically releases them if processing fails.",
  },
  {
    q: "Can I compare Original and Result before downloading?",
    a: "Yes. Both Browser Studio and the Windows Desktop app provide synchronized Original/Result comparison and History versions so you can inspect detail before saving.",
  },
] as const;
