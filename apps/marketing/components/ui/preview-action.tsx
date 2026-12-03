import type { ReactNode } from "react";
import { cn } from "../../lib/utils";
import { marketingAppHref } from "../../lib/app-links";

type PreviewActionProps = {
  children: ReactNode;
  variant?: "primary" | "secondary" | "quiet";
  compact?: boolean;
  className?: string;
  href?: "/login" | "/signup";
};

/** Shared marketing CTA; the legacy name preserves existing composition imports. */
export function PreviewAction({ children, variant = "primary", compact = false, className, href = "/signup" }: PreviewActionProps) {
  const classes = cn("button", `button--${variant}`, compact && "button--compact", className);
  return <a href={marketingAppHref(href, process.env.NEXT_PUBLIC_APP_ORIGIN)} className={classes}>{children}</a>;
}
