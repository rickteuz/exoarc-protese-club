export const LOCAL_OPERATIONS_PATH = '/marco-6d8f2a/';

export function isOperationsPath(pathname) {
  return /^\/[a-z][a-z0-9-]{2,26}-[a-f0-9]{6,24}\/$/.test(pathname);
}

export function operationsPublicUrl(origin, pathname) {
  const host = URL.parse(origin);
  if (!host || origin !== host.origin || host.protocol !== 'https:' ||
      host.hostname.endsWith('.workers.dev') || !isOperationsPath(pathname)) return null;
  return new URL(pathname, host);
}

export function operationsRoute(pathname, basePath) {
  if (!isOperationsPath(basePath) || !pathname.startsWith(basePath)) return null;
  return pathname.slice(basePath.length - 1);
}
