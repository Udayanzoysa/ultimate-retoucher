import Link from "next/link";

export function Brand({ href = "/" }: { href?: string }) {
  return (
    <Link href={href} className="brand">
      {/* eslint-disable-next-line @next/next/no-img-element -- a fixed 28 px logo from public/ */}
      <img className="brand-icon" src="/brand/ur-retouch-64.png" width={28} height={28} alt="" />
      <span className="brand-name">Ultimate Retoucher</span>
    </Link>
  );
}
