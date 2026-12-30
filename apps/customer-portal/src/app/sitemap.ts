import type { MetadataRoute } from "next";
import { publicOrigin } from "./public-origin";

export default function sitemap(): MetadataRoute.Sitemap {
  return ["", "/tools", "/help", "/downloads"].map((path) => ({ url: `${publicOrigin}${path}` }));
}
