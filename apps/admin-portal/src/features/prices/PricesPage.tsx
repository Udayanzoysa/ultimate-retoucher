import { api } from "@founders/api-client";
import { useEffect, useId, useRef, useState } from "react";
import { errorWords } from "../../shared/api-errors.ts";
import { closeHandlers } from "../../shared/dialog-close.ts";
import { formatMoney } from "../../shared/format.ts";
import { parseAmount } from "../../shared/money.ts";
import { ReasonDialog } from "../../shared/reason-dialog.tsx";
import { canChange } from "../../shared/roles.ts";
import { returnFocus } from "../../shared/return-focus.ts";
import { useEndSessionIfSignedOut, useStaff } from "../../shared/session.tsx";
import { DataPanel, EmptyState, Header, LoadState, Notice, StatusBadge } from "../../shared/ui";
import { useEndpoint } from "../../shared/useEndpoint";
import { priceErrorWords, priceRows, productKindLabel, samePrice, type Product } from "./price-words.ts";

export function PricesPage() {
  const { role } = useStaff();
  const products = useEndpoint<Product[]>("/admin/products/");
  const canEdit = canChange(role, "prices");
  const [notice, setNotice] = useState("");

  return <>
    <Header title="Prices" description="What each product costs on the website, and what it cost before." />
    {notice && <p role="status" className="confirmation">{notice}</p>}
    {!canEdit && <p className="filter-note">Only the owner can change prices.</p>}
    <DataPanel title="Products">
      {!products.data ? <LoadState error={products.error} retry={products.reload} label="Loading prices…" />
        : products.data.length === 0 ? <EmptyState title="No products yet." />
        : <div className="licence-list">
          {products.data.map((product) => <ProductCard key={product.code} product={product} canEdit={canEdit}
            onDone={(words) => { setNotice(words); products.reload(); }} />)}
        </div>}
    </DataPanel>
  </>;
}

function ProductCard({ product, canEdit, onDone }: { product: Product; canEdit: boolean; onDone: (words: string) => void }) {
  const [dialog, setDialog] = useState<"price" | "visibility" | null>(null);
  const rows = priceRows(product);

  return <article className="licence-card product-card">
    <div className="product-head">
      <div>
        <h3>{product.name}</h3>
        <span className="table-note">{product.code}</span>
      </div>
      <StatusBadge status={product.isActive ? "active" : "hidden"} label={product.isActive ? "Shown on the website" : "Hidden"} />
    </div>
    <dl className="detail-list">
      <div><dt>Kind</dt><dd>{productKindLabel(product.kind, product.planKind)}</dd></div>
      <div><dt>Credits</dt><dd>{product.credits.toLocaleString("en-US")}</dd></div>
      <div><dt>Price now</dt><dd>{product.price ? formatMoney(product.price.amount, product.price.currency) : "No price yet"}</dd></div>
    </dl>
    <details className="price-history">
      <summary>Price history</summary>
      {rows.length === 0 ? <p className="table-note">No prices yet.</p> : <div className="table-scroll">
        <table>
          <thead><tr><th scope="col">Price</th><th scope="col">From</th><th scope="col">To</th><th scope="col">Set by</th><th scope="col">Reason</th></tr></thead>
          <tbody>{rows.map((row, index) => <tr key={product.prices[index].id}>
            <td>{row.amount}</td><td>{row.from}</td><td>{row.to}</td><td>{row.by}</td><td>{row.reason}</td>
          </tr>)}</tbody>
        </table>
      </div>}
    </details>
    {canEdit && <div className="action-row">
      <button type="button" className="button button--secondary" aria-label={`Change price: ${product.name}`} onClick={() => setDialog("price")}>Change price</button>
      <button type="button" className="button button--secondary" aria-label={`${product.isActive ? "Hide from website" : "Show on website"}: ${product.name}`} onClick={() => setDialog("visibility")}>
        {product.isActive ? "Hide from website" : "Show on website"}
      </button>
    </div>}
    {dialog === "price" && <ChangePrice product={product} onClose={() => setDialog(null)}
      onDone={(words) => { setDialog(null); onDone(words); }} />}
    {dialog === "visibility" && <ConfirmVisibility product={product} onClose={() => setDialog(null)}
      onDone={(words) => { setDialog(null); onDone(words); }} />}
  </article>;
}

function ChangePrice({ product, onClose, onDone }: { product: Product; onClose: () => void; onDone: (words: string) => void }) {
  const [text, setText] = useState("");
  const id = useId();

  const check = () => {
    const typed = parseAmount(text);
    if ("problem" in typed) return typed.problem;
    if (product.price && samePrice(typed.amount, product.price.amount)) return "That’s already the price.";
    return null;
  };

  async function confirm(reason: string) {
    const typed = parseAmount(text);
    if ("problem" in typed) return; // check() already showed it
    await api(`/admin/products/${product.code}/prices/`, { method: "POST", body: { amount: typed.amount, currency: "LKR", reason } });
    onDone(`Price of ${product.name} changed to ${formatMoney(typed.amount, "LKR")}.`);
  }

  return <ReasonDialog
    title={`New price for ${product.name}`}
    description="The new price applies to new orders only. Orders already placed keep their price."
    confirmLabel="Change price"
    maxLength={500}
    errorWords={priceErrorWords}
    check={check}
    onConfirm={confirm}
    onClose={onClose}
  >
    {({ sending }) => <>
      <label htmlFor={`${id}-amount`}>Amount in LKR</label>
      <input id={`${id}-amount`} className="credit-input" inputMode="decimal" autoComplete="off" value={text} readOnly={sending}
        onChange={(event) => setText(event.target.value)} />
    </>}
  </ReasonDialog>;
}

function ConfirmVisibility({ product, onClose, onDone }: { product: Product; onClose: () => void; onDone: (words: string) => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const opener = useRef<Element | null>(document.activeElement);
  const id = useId();
  const [problem, setProblem] = useState("");
  const [sending, setSending] = useState(false);
  const endSessionIfSignedOut = useEndSessionIfSignedOut();
  const hiding = product.isActive;

  useEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal();
    const from = opener.current;
    return () => returnFocus(from);
  }, []);

  async function confirm() {
    if (sending) return;
    setProblem("");
    setSending(true);
    try {
      await api(`/admin/products/${product.code}/`, { method: "PATCH", body: { isActive: !hiding } });
      onDone(hiding ? `${product.name} is hidden from the website.` : `${product.name} is shown on the website.`);
    } catch (error) {
      if (endSessionIfSignedOut(error)) return;
      setProblem(errorWords(error, priceErrorWords));
      setSending(false);
    }
  }

  return <dialog ref={dialog} className="decision-dialog" aria-labelledby={`${id}-title`} {...closeHandlers(sending, onClose)}>
    <h2 id={`${id}-title`}>{hiding ? `Hide ${product.name} from the website?` : `Show ${product.name} on the website?`}</h2>
    <p>{hiding ? "Customers can’t buy it until you show it again." : "Customers can buy it at the price shown now."}</p>
    {problem && <Notice>{problem}</Notice>}
    <div className="dialog-actions">
      <button className="button button--secondary" type="button" disabled={sending} onClick={onClose}>Cancel</button>
      <button className={`button ${hiding ? "button--danger" : "button--primary"}`} type="button" disabled={sending} onClick={confirm}>
        {sending ? "Saving…" : hiding ? "Hide from website" : "Show on website"}
      </button>
    </div>
  </dialog>;
}
