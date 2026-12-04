/** Keep local auth cookies and callbacks on one origin without relaxing CSRF checks. */
export function canonicalLocalPage(requestUrl: string, method: string, environment?: string, configuredOrigin?: string): URL | null {
  if (environment !== 'local' || !['GET', 'HEAD'].includes(method) || !configuredOrigin) return null;
  try {
    const source = new URL(requestUrl), target = new URL(configuredOrigin);
    const loopback = new Set(['localhost', '127.0.0.1', '[::1]']);
    if (!loopback.has(source.hostname) || !loopback.has(target.hostname)
      || source.protocol !== 'http:' || target.protocol !== 'http:'
      || source.port !== target.port || source.origin === target.origin
      || source.pathname.startsWith('/api/') || source.username || source.password
      || target.username || target.password) return null;
    target.pathname = source.pathname; target.search = source.search;
    return target;
  } catch { return null; }
}
