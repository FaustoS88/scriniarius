// The API the page calls, fixed when the page is built; an empty VITE_API_URL falls back to the default, and a trailing slash is dropped
export const API_URL = (
  import.meta.env.VITE_API_URL || 'http://localhost:3000'
).replace(/\/+$/, '');

// Every request to the API carries the session cookie that signing in sets
export function apiFetch(path: string, init?: RequestInit): Promise<Response> {
  return fetch(`${API_URL}${path}`, { ...init, credentials: 'include' });
}

// Why a request failed: the API's `message` (a list for validation errors), else the status text, else the status
export async function errorMessage(res: Response): Promise<string> {
  try {
    const { message } = (await res.json()) as { message?: unknown };
    const text = Array.isArray(message) ? message.join('; ') : message;
    if (typeof text === 'string' && text) return text;
  } catch {
    // No JSON body: a proxy's page, or none at all
  }
  return res.statusText || `HTTP ${res.status}`;
}
