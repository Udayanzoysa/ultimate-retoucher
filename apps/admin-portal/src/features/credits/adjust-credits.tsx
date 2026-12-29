import { api, newIdempotencyKey } from "@founders/api-client";
import { useRef, useState } from "react";
import { actionKey } from "../../shared/action-key.ts";
import { ReasonDialog } from "../../shared/reason-dialog.tsx";
import { adjustErrorWords, creditSignature, parseCreditChange } from "./credit-words.ts";

type Props = { customerId: string; name: string; available: number; onDone: (words: string) => void };

/** The “Add or remove credits” button and its dialog; the reason is saved in the audit log. */
export function AdjustCredits({ customerId, name, available, onDone }: Props) {
  const [open, setOpen] = useState(false);
  const [direction, setDirection] = useState<"add" | "remove">("add");
  const [text, setText] = useState("");
  const key = useRef<{ signature: string; key: string } | null>(null);

  const close = () => setOpen(false);

  async function confirm(reason: string) {
    const change = parseCreditChange(direction, text);
    if ("problem" in change) return; // check() already showed it
    // The key follows the customer, the change and the reason: kept for retries of the same change, renewed when one differs.
    key.current = actionKey(key.current, creditSignature(customerId, change.delta, reason), newIdempotencyKey);
    await api(`/admin/customers/${customerId}/credits/`, { method: "POST", body: { delta: change.delta, reason }, idempotencyKey: key.current.key });
    const count = Math.abs(change.delta).toLocaleString("en-US");
    key.current = null; // done: the next change gets a new key, even with the same values
    close();
    setText("");
    onDone(change.delta > 0 ? `${count} credits added.` : `${count} credits removed.`);
  }

  // A dialog opened fresh starts with a new key: cancel, then the same change again, is a new deliberate change.
  function openDialog() {
    key.current = null;
    setDirection("add");
    setText("");
    setOpen(true);
  }

  return <>
    <button type="button" className="button button--secondary" onClick={openDialog}>Add or remove credits</button>
    {open && <ReasonDialog
      title={`Add or remove credits for ${name}`}
      description={`Balance now: ${available.toLocaleString("en-US")}.`}
      confirmLabel={direction === "add" ? "Add credits" : "Remove credits"}
      danger={direction === "remove"}
      errorWords={adjustErrorWords}
      check={() => { const change = parseCreditChange(direction, text); return "problem" in change ? change.problem : null; }}
      onConfirm={confirm}
      onClose={close}
    >
      {({ sending }) => <>
        <fieldset className="choice-row" disabled={sending}>
          <legend>Change</legend>
          <label><input type="radio" name="credit-direction" checked={direction === "add"} onChange={() => setDirection("add")} /> Add</label>
          <label><input type="radio" name="credit-direction" checked={direction === "remove"} onChange={() => setDirection("remove")} /> Remove</label>
        </fieldset>
        <label htmlFor="credit-count">Credits</label>
        <input id="credit-count" className="credit-input" inputMode="numeric" autoComplete="off" value={text} readOnly={sending}
          onChange={(event) => setText(event.target.value)} />
      </>}
    </ReasonDialog>}
  </>;
}
