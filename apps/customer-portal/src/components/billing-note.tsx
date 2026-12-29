"use client";

import { useQuery } from "@tanstack/react-query";
import { capabilitiesKey, getCapabilities } from "../features/studio/engine/capabilities";
import { billingNote } from "../features/studio/selection/selection-words";

/** “Simulated billing”, beside a credit number outside the quote, job and batch views; nothing until the server says so. */
export function BillingNote() {
  const capabilities = useQuery({ queryKey: capabilitiesKey, queryFn: ({ signal }) => getCapabilities(signal) });
  const note = billingNote(capabilities.data);
  return note && <small className="billing-note">{note}</small>;
}
