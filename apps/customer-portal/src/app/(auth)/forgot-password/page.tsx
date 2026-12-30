import { redirect } from "next/navigation";
import { authRedirectPath } from "@/components/auth-modal-state";

export default async function ForgotPasswordPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string | string[] }>;
}) {
  const params = await searchParams;
  const next = Array.isArray(params.next) ? params.next[0] ?? null : params.next ?? null;
  redirect(authRedirectPath("forgot", next));
}
