"use client";

import { api, ApiError, newIdempotencyKey } from "@founders/api-client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { creditCount } from "@/components/balance-words";
import { creditKey, type Balance } from "@/components/customer-data";
import { useCustomerSession } from "@/components/customer-shell";
import { Empty, ErrorNotice, Loading, PageIntro, Panel } from "@/components/customer-ui";
import { moneyLabel, toMinor } from "@/components/money";
import { orderKey, paymentMethodsKey, productsKey, type Order, type PaymentMethod, type PaymentMethods, type Product } from "./buy-data";
import Link from "next/link";
import { buyErrorWords, buyIntroWords, checkedBeforeWords, failureWords } from "./buy-words";
import { cartLines, cartProblem, cartSignature, cartTotalMinor, checkoutKey, keyAfterFailure, orderBody, type Cart, type CheckoutKey } from "./cart";
import { forgetOrder, keepOrder, keptOrder, orderStorage } from "./kept-order";
import { verifyPath } from "../verify/verify-words";
import styles from "./buy.module.css";

const quantities = Array.from({ length: 11 }, (_, index) => index);

function priceOf(product: Product) {
  return moneyLabel(toMinor(product.price?.amount ?? "0"));
}

function Item({ product, quantity, onChange, note }: { product: Product; quantity: number; onChange: (quantity: number) => void; note?: string }) {
  const label = `Quantity: ${product.name}`;
  return <li className={styles.item}>
    <h3>{product.name}</h3>
    {product.kind === "credit_pack" && <span className={styles.big}>{creditCount(product.credits)}</span>}
    <span className={styles.big}>{priceOf(product)}</span>
    {note && <p>{note}</p>}
    <label className={styles.quantity}><span>{label}</span>
      <select aria-label={label} value={quantity} onChange={(event) => onChange(Number(event.target.value))}>
        {quantities.map((value) => <option key={value} value={value}>{value}</option>)}
      </select>
    </label>
  </li>;
}

export function Buy() {
  const router = useRouter();
  const client = useQueryClient();
  const { user } = useCustomerSession();
  const products = useQuery({ queryKey: productsKey, queryFn: ({ signal }) => api<Product[]>("/products/", { signal }) });
  const methods = useQuery({ queryKey: paymentMethodsKey, queryFn: ({ signal }) => api<PaymentMethods>("/payments/methods/", { signal }) });
  const balance = useQuery({ queryKey: creditKey, queryFn: ({ signal }) => api<Balance>("/credits/summary/", { signal }) });
  const [cart, setCart] = useState<Cart>({});
  const [method, setMethod] = useState<PaymentMethod>("bank_slip");
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState("");
  const sending = useRef(false);
  const key = useRef<CheckoutKey<ReturnType<typeof orderBody>> | null>(null);
  const [mayExist, setMayExist] = useState(false);
  const [verify, setVerify] = useState("");
  const [restored, setRestored] = useState(false);

  const priced = (products.data ?? []).filter((product) => product.price);
  const lines = cartLines(cart, priced);
  const total = cartTotalMinor(lines);
  const cartWords = cartProblem(cart, priced, Boolean(balance.data?.activePlan));
  const cardAvailable = methods.data?.card === true;
  const chosen: PaymentMethod = method === "card" && !cardAvailable ? "bank_slip" : method;
  const ready = products.isSuccess && methods.isSuccess && !balance.isPending;

  function change(code: string, quantity: number) {
    setProblem("");
    setCart((current) => ({ ...current, [code]: quantity }));
  }

  // What was chosen before a reload or before the code page comes back once the products are known.
  useLayoutEffect(() => {
    if (restored || !products.data) return;
    const kept = keptOrder(orderStorage, user.id, products.data);
    if (kept) {
      setCart(kept.cart);
      setMethod(kept.method);
    }
    setRestored(true);
  }, [products.data, restored, user.id]);

  // Not kept while it may be an order already: the key is gone after a reload, so it could become a second one.
  useEffect(() => {
    if (!restored) return;
    if (pending || mayExist || key.current?.signature === cartSignature(cart, chosen)) forgetOrder(orderStorage, user.id);
    else keepOrder(orderStorage, user.id, { cart, method });
  }, [cart, chosen, mayExist, method, pending, restored, user.id]);

  async function place() {
    if (sending.current || !ready || cartWords) return;
    sending.current = true;
    setPending(true);
    setProblem("");
    setMayExist(false);
    setVerify("");
    const earlier = key.current;
    const sent = checkoutKey(earlier, cartSignature(cart, chosen), newIdempotencyKey, () => orderBody(cart, priced, chosen));
    key.current = sent;
    try {
      const order = await api<Order>("/orders/", { method: "POST", body: sent.body, idempotencyKey: sent.key });
      client.setQueryData(orderKey(order.id), order);
      router.push(`/orders/${order.id}`);
      // Stay busy while the page changes, so a second click cannot make a second order.
    } catch (failure) {
      sending.current = false;
      setPending(false);
      if (!(failure instanceof ApiError)) {
        setProblem("We could not place the order. Please try again.");
        return;
      }
      const words = buyErrorWords(failure.code, failure.message);
      const shown = failureWords(failure);
      if (words.verify) {
        // No order was made: the next try is a new request.
        key.current = null;
        setVerify(words.line);
        return;
      }
      // Keep the key (and its exact body) only when an order may exist; any other answer means a new request.
      if (!keyAfterFailure(failure.code, sent === earlier)) key.current = null;
      if (failure.code === "idempotency_conflict") setMayExist(true);
      if (failure.code === "price_changed" || shown.reloadProducts) void products.refetch();
      setProblem(failure.code === "validation_error" ? shown.line : words.line);
    }
  }

  const licence = priced.find((product) => product.kind === "licence");
  const plans = priced.filter((product) => product.kind === "credit_pack" && product.planKind === "plan");
  const extras = priced.filter((product) => product.kind === "credit_pack" && product.planKind !== "plan");

  return <>
    <PageIntro title="Buy credits and licences" description={buyIntroWords(methods.data)} />
    <div className={styles.stack}>
      {(products.isPending || methods.isPending) && !products.isError && !methods.isError && <Loading label="Loading what you can buy…" />}
      {products.isError && <ErrorNotice error={products.error} onRetry={products.refetch} />}
      {methods.isError && <ErrorNotice error={methods.error} onRetry={methods.refetch} />}
      {products.isSuccess && priced.length === 0 && <Empty title="Buying isn’t open yet." detail="Please check again soon." />}
      {products.isSuccess && priced.length > 0 && <>
        {licence && <Panel title="Licence">
          <ul className={styles.grid}><Item product={licence} quantity={cart[licence.code] ?? 0} onChange={(value) => change(licence.code, value)} note="Each licence covers 2 computers." /></ul>
        </Panel>}
        {plans.length > 0 && <Panel title="Plans">
          <ul className={styles.grid}>{plans.map((product) => <Item key={product.code} product={product} quantity={cart[product.code] ?? 0} onChange={(value) => change(product.code, value)} />)}</ul>
        </Panel>}
        {extras.length > 0 && <Panel title="Extra credits">
          <ul className={styles.grid}>{extras.map((product) => <Item key={product.code} product={product} quantity={cart[product.code] ?? 0} onChange={(value) => change(product.code, value)} note="Needs a plan." />)}</ul>
        </Panel>}
        <Panel title="Your order">
          {lines.length === 0 ? <p className={styles.hint}>Nothing chosen yet.</p> : <ul className={styles.lines}>
            {lines.map((line) => <li key={line.product.code}>
              <span>{line.product.name} × {line.quantity}</span>
              <span>{moneyLabel(toMinor(line.product.price?.amount ?? "0") * line.quantity)}</span>
            </li>)}
            <li className={styles.total}><span>Total</span><span>{moneyLabel(total)}</span></li>
          </ul>}
          <fieldset className={styles.methods}>
            <legend>Payment</legend>
            {cardAvailable && <label className={styles.method}>
              <input type="radio" name="method" checked={chosen === "card"} onChange={() => { setMethod("card"); setProblem(""); }} />
              <span><strong>Card</strong><small>Pay now on the card company’s page.</small></span>
            </label>}
            <label className={styles.method}>
              <input type="radio" name="method" checked={chosen === "bank_slip"} onChange={() => { setMethod("bank_slip"); setProblem(""); }} />
              <span><strong>Bank slip</strong><small>Transfer the money, then upload your slip. {checkedBeforeWords(lines.map((line) => ({ kind: line.product.kind, credits: line.product.credits * line.quantity })))}</small></span>
            </label>
          </fieldset>
          {lines.length > 0 && cartWords && !balance.isPending && <p className={`field-error ${styles.message}`} role="alert">{cartWords}</p>}
          {problem && <p className={`field-error ${styles.message}`} role="alert">{problem}{mayExist && <>{" "}<Link href="/billing">See your orders</Link></>}</p>}
          <div className={styles.actions}>
            <button type="button" className="button button-mint" disabled={pending || !ready || Boolean(cartWords)} onClick={() => void place()}>
              {pending ? "Placing order…" : "Place order"}
            </button>
            {lines.length === 0 && <span className={styles.hint}>Add something to your order.</span>}
          </div>
          {verify && <p className={`field-error ${styles.verify}`} role="alert">{verify}{" "}<Link className="text-link" href={verifyPath("/buy")}>Enter code</Link></p>}
        </Panel>
      </>}
    </div>
  </>;
}
