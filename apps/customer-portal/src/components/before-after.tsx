"use client";

import { useState } from "react";
import { otherSide, sideLabel, type Side } from "./before-after-state";

type BeforeAfterProps = {
  original: string;
  result: string;
  alt: string;
  width: number;
  height: number;
  caption: string;
};

const sides: Side[] = ["original", "result"];

export function BeforeAfter({ original, result, alt, width, height, caption }: BeforeAfterProps) {
  const [side, setSide] = useState<Side>("result");
  const sources: Record<Side, string> = { original, result };
  return (
    <figure className="before-after">
      <div className="before-after-photo" onClick={() => setSide(otherSide(side))}>
        {sides.map((item) => (
          // eslint-disable-next-line @next/next/no-img-element
          <img key={item} src={sources[item]} alt={item === side ? `${alt}, ${sideLabel(item)}` : ""} width={width} height={height} hidden={item !== side} />
        ))}
      </div>
      <figcaption>
        <div className="before-after-toggle" role="group" aria-label="Compare">
          {sides.map((item) => (
            <button key={item} type="button" className="button button-secondary button-small" aria-pressed={item === side} onClick={() => setSide(item)}>{sideLabel(item)}</button>
          ))}
        </div>
        <span aria-live="polite">Showing {sideLabel(side)}</span>
        <span>{caption}</span>
      </figcaption>
    </figure>
  );
}
