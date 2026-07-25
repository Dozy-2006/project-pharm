/**
 * PharmOptima API client.
 * - Attaches Authorization: Bearer <token> from localStorage on every request.
 * - On 401: clears session and reloads to login screen.
 * - On 429 (rate limit): surfaces a human-readable error.
 * - Consistent error shape: { ok: false, status, error }
 */

const BASE = 'http://localhost:8000';

function getToken() {
  return localStorage.getItem('pharmoptima_token') || '';
}

function getActorHeaders() {
  return {
    'Authorization': `Bearer ${getToken()}`,
    // Legacy fallback headers (for endpoints not yet migrated to JWT)
    'X-ACTOR-NAME': localStorage.getItem('pharmoptima_actor') || '',
    'X-ACTOR-TYPE': (localStorage.getItem('pharmoptima_role') || '').toLowerCase(),
  };
}

async function handleResponse(res) {
  if (res.status === 401) {
    // Token expired or invalid — force re-login
    localStorage.removeItem('pharmoptima_token');
    localStorage.removeItem('pharmoptima_role');
    localStorage.removeItem('pharmoptima_actor');
    window.location.reload();
    return { ok: false, status: 401, error: 'Session expired. Please log in again.' };
  }
  if (res.status === 429) {
    return { ok: false, status: 429, error: 'Too many requests. Please wait a moment and try again.' };
  }
  const contentType = res.headers.get('Content-Type') || '';
  const data = contentType.includes('application/json') ? await res.json() : await res.text();
  if (!res.ok) {
    const message = (data && data.error) || (data && data.detail) || `Error ${res.status}`;
    return { ok: false, status: res.status, error: message };
  }
  return { ok: true, status: res.status, data };
}

export async function apiGet(path, params = {}) {
  const url = new URL(`${BASE}${path}`);
  Object.entries(params).forEach(([k, v]) => v !== undefined && v !== null && url.searchParams.set(k, v));
  const res = await fetch(url.toString(), { headers: getActorHeaders() });
  return handleResponse(res);
}

export async function apiPost(path, body = {}) {
  const res = await fetch(`${BASE}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...getActorHeaders() },
    body: JSON.stringify(body),
  });
  return handleResponse(res);
}

export async function apiPatch(path, body = {}) {
  const res = await fetch(`${BASE}${path}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', ...getActorHeaders() },
    body: JSON.stringify(body),
  });
  return handleResponse(res);
}

export async function apiDelete(path) {
  const res = await fetch(`${BASE}${path}`, {
    method: 'DELETE',
    headers: getActorHeaders(),
  });
  return handleResponse(res);
}

export async function apiUpload(path, formData) {
  const headers = getActorHeaders();
  // Don't set Content-Type for multipart — browser sets it with boundary
  delete headers['Content-Type'];
  const res = await fetch(`${BASE}${path}`, {
    method: 'POST',
    headers,
    body: formData,
  });
  return handleResponse(res);
}

/** Login — stores token in localStorage on success. Returns { ok, data, error }. */
export async function login(org_name, role_type) {
  const res = await fetch(`${BASE}/api/auth/validate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ org_name, role_type }),
  });
  const result = await handleResponse(res);
  if (result.ok && result.data?.token) {
    localStorage.setItem('pharmoptima_token', result.data.token);
    localStorage.setItem('pharmoptima_role', result.data.role_type);
    localStorage.setItem('pharmoptima_actor', result.data.org_name);
  }
  return result;
}

export function logout() {
  localStorage.removeItem('pharmoptima_token');
  localStorage.removeItem('pharmoptima_role');
  localStorage.removeItem('pharmoptima_actor');
}
