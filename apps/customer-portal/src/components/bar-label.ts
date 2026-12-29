/** The customer menu: one list for the side menu and the top bar. */
export const menuItems = [
  { label: "Dashboard", path: "/dashboard" },
  { label: "Studio", path: "/workspace" },
  { label: "History", path: "/history" },
  { label: "Credits", path: "/credits" },
  { label: "Licences & computers", path: "/licences" },
  { label: "Billing", path: "/billing" },
  { label: "Downloads", path: "/downloads" },
  { label: "Profile", path: "/profile" },
  { label: "Resources", path: "/resources" },
] as const;

const below = (pathname: string, path: string) => pathname === path || pathname.startsWith(`${path}/`);

/** The menu item a page belongs to (order pages belong to Billing), or null. */
export function menuPathFor(pathname: string): string | null {
  const item = menuItems.find((entry) => below(pathname, entry.path));
  if (item) return item.path;
  return below(pathname, "/orders") ? "/billing" : null;
}

/** The text in the top bar. "Studio" only for the studio. */
export function barLabel(pathname: string): string {
  const path = menuPathFor(pathname);
  const item = menuItems.find((entry) => entry.path === path);
  if (item) return item.label;
  if (below(pathname, "/buy")) return "Buy";
  if (pathname === "/app/sign-in") return "App sign-in";
  return "Ultimate Retoucher";
}
