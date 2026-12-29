/**
 * Which photos have a workspace on screen. A job page is a workspace of its own, remounted for every job, so a develop
 * answer asks this, not the workspace that asked, whether the customer is still with the photo before opening its page.
 */
const mounted = new Map<string, number>();

/** Marks the photo as on screen; the returned function unmarks it (once). */
export function mountPhoto(photoId: string): () => void {
  mounted.set(photoId, (mounted.get(photoId) ?? 0) + 1);
  let done = false;
  return () => {
    if (done) return;
    done = true;
    const left = (mounted.get(photoId) ?? 1) - 1;
    if (left > 0) mounted.set(photoId, left);
    else mounted.delete(photoId);
  };
}

export function isPhotoMounted(photoId: string): boolean {
  return mounted.has(photoId);
}
