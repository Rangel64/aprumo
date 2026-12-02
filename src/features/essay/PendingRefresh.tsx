"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { PENDING_REFRESH_MS, PENDING_STALE_MS } from "./essay-model";

/** Relê a página enquanto a correção está pendente, com fim (B-047). */
export function PendingRefresh() {
  const router = useRouter();

  useEffect(() => {
    let left = Math.ceil(PENDING_STALE_MS / PENDING_REFRESH_MS) + 1;
    const timer = setInterval(() => {
      router.refresh();
      if (--left <= 0) clearInterval(timer);
    }, PENDING_REFRESH_MS);
    return () => clearInterval(timer);
  }, [router]);

  return null;
}
