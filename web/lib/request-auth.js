/** Detect a request that carries a signed-in credential. */
export function hasAuthCredential(request) {
  if ((request.headers.get('authorization') || '').startsWith('Bearer ')) return true;
  return /(?:^|;\s*)kite_access=/.test(request.headers.get('cookie') || '');
}
