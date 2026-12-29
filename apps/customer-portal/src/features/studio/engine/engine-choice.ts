import type { EditingJob } from "../api.ts";
import type { EngineId } from "./capabilities.ts";

const rawReason = "Retouch4me Cloud takes JPEG and PNG photos, not Camera RAW.";

/**
 * The engine a tool runs on. Our own is the default; the cloud is used only when the customer chose it and may use it.
 * `provider` is null for a tool our engine can't run: it starts nowhere until the cloud is chosen and allowed.
 */
export function engineChoice({ providers, chosen, rawPhoto, cloud }: {
  providers: EngineId[];
  chosen: EngineId | null;
  rawPhoto: boolean;
  cloud: { allowed: boolean; reason: string | null };
}): { provider: EngineId | null; cloudOffered: boolean; cloudAllowed: boolean; cloudReason: string | null } {
  const cloudOffered = providers.includes("retouch4me");
  const cloudAllowed = cloud.allowed && !rawPhoto;
  const cloudReason = !cloud.allowed ? cloud.reason : rawPhoto ? rawReason : null;
  const provider = chosen === "retouch4me" && cloudOffered && cloudAllowed ? "retouch4me"
    : providers.includes("local") ? "local" : null;
  return { provider, cloudOffered, cloudAllowed, cloudReason };
}

/** A simulated result can be run again for real: with the same tool on the cloud, while the cloud itself is not simulated. */
export function offersRealRun({ job, operationId, provider, cloudSimulated }: {
  job: Pick<EditingJob, "status" | "isSimulated" | "operationId"> | undefined;
  operationId: string | undefined;
  provider: EngineId | null;
  cloudSimulated: boolean;
}): boolean {
  return Boolean(job?.status === "completed" && job.isSimulated && job.operationId === operationId && provider === "retouch4me" && !cloudSimulated);
}
