import type { Metadata } from "next";
import { headers } from "next/headers";
import { StyleNonceProvider } from "../../../packages/ui/primitives/style-nonce";
import { LocalOrigin } from "../components/auth/local-origin";
import localFont from "next/font/local";
import "./globals.css";
import "../../../packages/ui/auth/auth.css";

// Each HTML response receives a fresh CSP nonce; never prerender these pages.
export const dynamic = "force-dynamic";

const manrope = localFont({
  src: "../../marketing/public/fonts/manrope-latin-variable.woff2",
  variable: "--font-manrope", display: "swap", weight: "200 800", fallback: ["Arial", "sans-serif"],
});
export const metadata: Metadata = {
  title: { default: "RenewRelay", template: "%s — RenewRelay" },
  robots: { index: false, follow: false },
};
export default async function Layout({ children }: { children: React.ReactNode }) {
  const nonce = (await headers()).get("x-nonce");
  return <html lang="en" className={manrope.variable}><body>{process.env.RENEWRELAY_ENV === "local" && <LocalOrigin origin={process.env.BETTER_AUTH_URL ?? ""} />}<a className="skip-link" href="#main-content">Skip to content</a>{nonce ? <StyleNonceProvider nonce={nonce}>{children}</StyleNonceProvider> : children}</body></html>;
}
