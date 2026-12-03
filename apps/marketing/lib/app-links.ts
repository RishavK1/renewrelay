/** Public configuration only. Never copy an identity credential into marketing links. */
export function marketingAppHref(path: '/login' | '/signup', configured = 'https://app.renewrelay.getvout.com') {
  if (path !== '/login' && path !== '/signup') throw new Error('Unsupported application destination.');
  const url = new URL(configured);
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (!(url.protocol === 'https:' || local && url.protocol === 'http:') || url.href !== url.origin + '/' || url.username || url.password) {
    throw new Error('Configure an HTTPS application origin or a loopback HTTP origin.');
  }
  return url.origin + path;
}
