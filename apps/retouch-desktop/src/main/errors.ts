import type { Result } from "../shared/contract.ts";

/** An error whose message is written for the customer. Anything else is reported as a generic failure. */
export class RetouchError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "RetouchError";
    this.code = code;
  }
}

export async function toResult<T>(run: () => T | Promise<T>): Promise<Result<T>> {
  try {
    return { ok: true, value: await run() };
  } catch (error) {
    if (error instanceof RetouchError) return { ok: false, code: error.code, message: error.message };
    console.error("Unexpected failure:", error);
    return { ok: false, code: "unexpected", message: "Something went wrong. Please try again." };
  }
}
