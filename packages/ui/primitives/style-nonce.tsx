"use client";
import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { setNonce } from "get-nonce";

const StyleNonce = createContext<{ nonce: string; ready: boolean } | null>(null);
/** App-only CSP context; marketing and standalone previews keep their existing behavior. */
export function StyleNonceProvider({ nonce, children }: { nonce: string; children: ReactNode }) {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    // Radix's scroll-lock styles use the same helper. Set before enabling pickers.
    setNonce(nonce); setReady(true);
  }, [nonce]);
  return <StyleNonce.Provider value={{ nonce, ready }}>{children}</StyleNonce.Provider>;
}
export function useStyleNonce() { return useContext(StyleNonce); }
