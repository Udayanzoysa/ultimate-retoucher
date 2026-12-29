import { useEffect, useState } from "react";

/** Sample the current screen copy. Reading a tiny canvas keeps this off the full-resolution path. */
export function RawHistogram({ url }: { url: string | null }) {
  const [histogram, setHistogram] = useState<{ url: string; line: string } | null>(null);
  useEffect(() => {
    if (!url) return;
    const image = new Image();
    image.crossOrigin = "anonymous";
    image.onload = () => {
      const canvas = document.createElement("canvas");
      canvas.width = 96;
      canvas.height = 64;
      const context = canvas.getContext("2d");
      if (!context) return;
      try {
        context.drawImage(image, 0, 0, canvas.width, canvas.height);
        const pixels = context.getImageData(0, 0, canvas.width, canvas.height).data;
        const bins = Array<number>(64).fill(0);
        for (let i = 0; i < pixels.length; i += 4) {
          const bucket = Math.floor((pixels[i]! * 0.2126 + pixels[i + 1]! * 0.7152 + pixels[i + 2]! * 0.0722) / 4);
          bins[bucket] = bins[bucket]! + 1;
        }
        const max = Math.max(1, ...bins);
        setHistogram({ url, line: "0,36 " + bins.map((count, i) => `${i * 4},${36 - 34 * Math.sqrt(count / max)}`).join(" ") + " 252,36" });
      } catch {
        // The photo can disappear while the screen copy is being rebuilt.
      }
    };
    image.src = url;
    return () => { image.onload = null; };
  }, [url]);
  if (!histogram || histogram.url !== url) return null;
  return <svg className="raw-histogram" role="img" aria-label="Tone histogram" viewBox="0 0 252 36" preserveAspectRatio="none">
    <polygon points={histogram.line} />
  </svg>;
}
