import { ENGINE_NAMES } from "./catalogue.ts";

/**
 * The other company that gets a photo processed with Premium, in the website's words (`premiumDisclosure` there). It is
 * said wherever the customer chooses Premium or confirms it, but not where processing is simulated: then none gets it.
 */
export const PREMIUM_PROCESSOR = `a third-party processor (${ENGINE_NAMES.retouch4me})`;
