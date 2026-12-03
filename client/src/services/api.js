let csrfToken = '';
export const setCsrfToken = value => { csrfToken = value || ''; };

export async function refreshCsrf() {
  const response = await fetch('/api/v1/auth/csrf', { credentials: 'include' });
  const result = await response.json();
  if (!response.ok || !result.success) throw new Error(result.message || 'Could not initialize secure sign-in.');
  setCsrfToken(result.csrfToken);
  return csrfToken;
}

export async function apiRequest(path, options = {}) {
  const method = (options.method || 'GET').toUpperCase();
  const headers = new Headers(options.headers || {});
  if (!(options.body instanceof FormData)) headers.set('Content-Type', 'application/json');
  if (method !== 'GET' && csrfToken) headers.set('X-CSRF-Token', csrfToken);
  const response = await fetch(path, { ...options, headers, credentials: 'include' });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || !result.success) {
    const error = new Error(result.message || `Request failed (${response.status})`);
    error.status = response.status;
    throw error;
  }
  return result;
}
