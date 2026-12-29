import { api } from "@founders/api-client";
import { useCallback, useEffect, useRef, useState } from "react";
import { isNoAccess, isSignedOut } from "./api-errors.ts";
import { useOptionalStaff } from "./session.tsx";

type Result<T> = { path: string; data?: T; error?: Error };

export function useEndpoint<T>(path: string) {
  const [result, setResult] = useState<Result<T> | null>(null);
  const [version, setVersion] = useState(0);
  const staff = useOptionalStaff();
  const expire = useRef<(() => void) | undefined>(undefined);
  expire.current = staff?.expire;
  const reading = useRef<AbortController | null>(null);
  const reload = useCallback(() => {
    // Keep what is on screen while it loads again; only a failed read is cleared so it shows loading.
    setResult((previous) => (previous?.error ? null : previous));
    setVersion((value) => value + 1);
  }, []);
  /** Reads again with nothing on screen meanwhile, for when what is shown may be wrong. */
  const readAgain = useCallback(() => {
    setResult(null);
    setVersion((value) => value + 1);
  }, []);
  /** Shows data another call answered with; a read still running is dropped, as it may be older. */
  const replace = useCallback((data: T) => {
    reading.current?.abort();
    setResult({ path, data });
  }, [path]);

  useEffect(() => {
    const controller = new AbortController();
    reading.current = controller;
    api<T>(path, { signal: controller.signal })
      .then((data) => { if (!controller.signal.aborted) setResult({ path, data }); })
      .catch((error: Error) => {
        if (controller.signal.aborted) return;
        if (isSignedOut(error)) expire.current?.();
        setResult({ path, error });
      });
    return () => controller.abort();
  }, [path, version]);

  const current = result?.path === path ? result : null;
  return { data: current?.data, error: current?.error, loading: !current, noAccess: isNoAccess(current?.error), reload, readAgain, replace };
}
