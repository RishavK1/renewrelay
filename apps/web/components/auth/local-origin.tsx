"use client";
import { useEffect } from "react";
import { canonicalLocalPage } from "../../../../packages/operations/local-origin";

/** Browser location is authoritative: framework URLs normalize loopback aliases. */
export function LocalOrigin({ origin }: { origin: string }) {
  useEffect(() => {
    const destination = canonicalLocalPage(window.location.href, 'GET', 'local', origin);
    if (destination) window.location.replace(destination.href);
  }, [origin]);
  return null;
}
