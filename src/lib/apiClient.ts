export const SUPPORT_SESSION_STORAGE_KEY = 'forecastAlchemySupportSessionId';
export const SUPPORT_COMPANY_STORAGE_KEY = 'forecastAlchemySupportCompanyId';

const isApplicationApi = (input: RequestInfo | URL) => {
  const raw = typeof input === 'string'
    ? input
    : input instanceof URL
      ? input.toString()
      : input.url;
  try {
    const url = new URL(raw, window.location.origin);
    return url.origin === window.location.origin && url.pathname.startsWith('/api/');
  } catch {
    return raw.startsWith('/api/');
  }
};

export class ApiError extends Error {
  status: number;
  code?: string;
  details?: unknown;

  constructor(message: string, status: number, code?: string, details?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export const getSupportSessionId = () =>
  sessionStorage.getItem(SUPPORT_SESSION_STORAGE_KEY);

export const setSupportSession = (sessionId: string, companyId: number) => {
  sessionStorage.setItem(SUPPORT_SESSION_STORAGE_KEY, sessionId);
  sessionStorage.setItem(SUPPORT_COMPANY_STORAGE_KEY, String(companyId));
  window.dispatchEvent(new CustomEvent('support-session-changed'));
};

export const clearSupportSession = () => {
  sessionStorage.removeItem(SUPPORT_SESSION_STORAGE_KEY);
  sessionStorage.removeItem(SUPPORT_COMPANY_STORAGE_KEY);
  window.dispatchEvent(new CustomEvent('support-session-changed'));
};

export async function apiFetch(
  input: RequestInfo | URL,
  init: RequestInit = {}
): Promise<Response> {
  if (!isApplicationApi(input)) return globalThis.fetch(input, init);

  const headers = new Headers(init.headers || (input instanceof Request ? input.headers : undefined));
  const token = localStorage.getItem('sessionToken');
  const supportSessionId = getSupportSessionId();
  if (token && !headers.has('Authorization')) headers.set('Authorization', `Bearer ${token}`);
  if (supportSessionId && !headers.has('X-Support-Session')) {
    headers.set('X-Support-Session', supportSessionId);
  }
  const response = await globalThis.fetch(input, { ...init, headers });
  if (response.status === 403 && supportSessionId) {
    const body = await response.clone().json().catch(() => null);
    if (['SUPPORT_SESSION_EXPIRED', 'SUPPORT_SESSION_INVALID'].includes(body?.code)) {
      const companyId = sessionStorage.getItem(SUPPORT_COMPANY_STORAGE_KEY);
      clearSupportSession();
      window.dispatchEvent(new CustomEvent('support-session-expired', {
        detail: { companyId, code: body.code },
      }));
    }
  }
  return response;
}

export async function apiJson<T>(
  input: RequestInfo | URL,
  init: RequestInit = {}
): Promise<T> {
  const response = await apiFetch(input, init);
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new ApiError(
      body?.error || `Request failed with status ${response.status}.`,
      response.status,
      body?.code,
      body
    );
  }
  return body as T;
}
