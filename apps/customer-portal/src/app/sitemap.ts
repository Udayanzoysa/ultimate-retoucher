import type { MetadataRoute } from "next";
import { publicOrigin } from "./public-origin";

export default function sitemap(): MetadataRoute.Sitemap {
  return ["", "/tools", "/ultimate-retoucher", "/downloads", "/help", "/support"].map((path) => ({ url: `${publicOrigin}${path}` }));
}
