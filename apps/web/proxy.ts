import { NextRequest, NextResponse } from "next/server";
import { hostedAuthSettings,hostedAuthRequest,clearHostedAuthCookies } from "../../packages/integrations/supabase-session";
import { DomainError } from "../../packages/domain/errors";
import { limitRequest } from "./server/rate-limits";

/** HTML needs framework scripts; API and decision endpoints retain deny-all CSP. */
export async function proxy(request: NextRequest) {
  const nonce = Buffer.from(crypto.randomUUID()).toString("base64");
  const development = process.env.NODE_ENV === "development";
  const policy = [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${development ? " 'unsafe-eval'" : ""}`,
    // Next's development overlay uses inline styles; deployed pages require a nonce.
    `style-src 'self' ${development ? "'unsafe-inline'" : `'nonce-${nonce}'`}`,
    "font-src 'self'", "img-src 'self' data:",
    `connect-src 'self'${development ? " ws://127.0.0.1:* ws://localhost:*" : ""}`,
    "object-src 'none'", "base-uri 'none'", "form-action 'self'", "frame-ancestors 'none'",
  ].join("; ");
  const headers = new Headers(request.headers);
  headers.set("Content-Security-Policy", policy);
  headers.set("x-nonce", nonce);
  let context:ReturnType<typeof hostedAuthRequest>|undefined;
  const refreshPath=!request.nextUrl.pathname.startsWith('/api/auth/')&&request.nextUrl.pathname!=='/auth/callback';
  if(process.env.RR_TEST_LEGACY_AUTH!=="true"&&refreshPath&&process.env.SUPABASE_PROJECT_REF){
    // HTML requests can refresh expired tokens too. Apply the same shared
    // pre-provider budget whenever hosted storage is supplied, not only to APIs.
    const hasHostedCookie=(request.headers.get('cookie')??'').includes(`sb-${process.env.SUPABASE_PROJECT_REF}-auth-token`);
    if(hasHostedCookie||/^\/api\/v1\/(?:account|workspaces)(?:\/|$)/.test(request.nextUrl.pathname)){
      try{await limitRequest(request,'session');}
      catch(error){
        const limited=error instanceof DomainError&&error.status===429;
        return NextResponse.json({error:{code:limited?'rate_limited':'temporarily_unavailable',message:limited?'Wait before retrying this operation.':'Sign-in is temporarily unavailable.'}},
          {status:limited?429:503,headers:{'Cache-Control':'no-store',...(limited?{'Retry-After':String(error.retryAfter)}:{})}});
      }
    }
    const settings=hostedAuthSettings({SUPABASE_URL:process.env.SUPABASE_URL,SUPABASE_PUBLISHABLE_KEY:process.env.SUPABASE_PUBLISHABLE_KEY,SUPABASE_PROJECT_REF:process.env.SUPABASE_PROJECT_REF,BETTER_AUTH_URL:process.env.BETTER_AUTH_URL??'',SUPABASE_GOOGLE_ENABLED:process.env.SUPABASE_GOOGLE_ENABLED});
    try{
      context=hostedAuthRequest(settings,request.headers);
    }catch(error){
      if(!(error instanceof DomainError))throw error;
      const rejected=request.nextUrl.pathname.startsWith('/api/')
        ?NextResponse.json({error:{code:'invalid_session',message:'Your sign-in could not be read. Sign in again.'}},{status:400})
        :NextResponse.redirect(new URL('/login',settings.origin));
      rejected.headers.set('Content-Security-Policy',"default-src 'none'; frame-ancestors 'none'");
      return clearHostedAuthCookies(settings,request.headers,rejected);
    }
    // Refresh storage only. Verified provider identity + live DB session checks
    // still run inside every protected page/API; cookie user data is never trusted.
    await context.client.auth.getSession();
    headers.set('cookie',context.cookieHeader());
  }
  const response = NextResponse.next({ request: { headers } });
  response.headers.set("Content-Security-Policy",request.nextUrl.pathname.startsWith('/api/')?"default-src 'none'; frame-ancestors 'none'": policy);
  response.headers.set("Cache-Control", "no-store");
  return context?context.apply(response):response;
}
export const config = { matcher: ["/", "/signup", "/check-email", "/verify-email", "/login", "/auth-complete", "/auth/callback", "/forgot-password", "/reset-password", "/workspaces/:path*", "/workspace-setup", "/decision", "/accept-invitation", "/account/:path*", "/api/v1/:path*"] };
