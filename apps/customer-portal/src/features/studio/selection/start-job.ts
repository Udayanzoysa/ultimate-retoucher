import type { EditingJob } from "../api.ts";
import type { KeyStore } from "../key-store.ts";
import type { submitSelection } from "./selection-api.ts";
import { clearSubmitKey, submitKey } from "./submit-key.ts";

type Submission = Parameters<typeof submitSelection>[0];

/**
 * Sends a confirmed selection as one job. Its key is stored before anything is sent and forgotten only once a job came
 * back: after an error or a lost answer the same request goes out with the same key.
 */
export async function startJob(
  storage: KeyStore, request: Omit<Submission, "key">, submit: (submission: Submission) => Promise<EditingJob>,
): Promise<EditingJob> {
  const { imageId, selection, baseJobId } = request;
  const job = await submit({ ...request, key: submitKey(storage, imageId, selection, baseJobId) });
  clearSubmitKey(storage, imageId, selection, baseJobId);
  return job;
}
