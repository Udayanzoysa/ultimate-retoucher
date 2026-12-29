export function whatsappLink(raw: string | undefined): string | null {
  const text = raw?.trim() ?? "";
  if (!text || /[^\d\s+()-]/.test(text)) return null;
  const digits = text.replace(/[\s+()-]/g, "");
  return digits.length >= 8 && digits.length <= 15 ? `https://wa.me/${digits}` : null;
}

export function supportEmail(raw: string | undefined): string | null {
  const text = raw?.trim() ?? "";
  if (!text || /\s/.test(text)) return null;
  const at = text.split("@");
  if (at.length !== 2 || !at[0] || !at[1]) return null;
  const domain = at[1];
  const dot = domain.indexOf(".");
  return dot > 0 && !domain.endsWith(".") ? text : null;
}
