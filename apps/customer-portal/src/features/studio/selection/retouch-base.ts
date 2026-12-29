import type { EditingJob, StudioImage } from "../api.ts";

/**
 * What a photo's Retouch works on. A Camera RAW photo is retouched on its completed development, which the job names;
 * without one nothing can start. Any other photo is retouched as it was uploaded and names no base.
 */
export function retouchBase(photo: StudioImage | null, development: Pick<EditingJob, "id"> | undefined): { baseJobId?: string; blocked?: string } {
  if (!photo?.raw) return {};
  return development ? { baseJobId: development.id } : { blocked: "Develop the Camera RAW photo first." };
}
