import { NavLink, Outlet } from "react-router-dom";

/** The three Payments tabs; each page below has its own heading. */
export function PaymentsLayout() {
  return <>
    <nav className="tabs" aria-label="Payments">
      <NavLink to="/payments/bank-slips">Bank slips</NavLink>
      <NavLink to="/payments/card-payments">Card payments</NavLink>
      <NavLink to="/payments/orders">Orders and refunds</NavLink>
    </nav>
    <Outlet />
  </>;
}
