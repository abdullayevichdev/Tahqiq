// Small fetch wrapper for calls to our own /api.
// Sends the session cookie and, as a fallback (e.g. when cookies are blocked),
// the token saved in localStorage after login.
export const getAuthToken = (): string | null => {
  try {
    return localStorage.getItem('auth_token');
  } catch {
    return null;
  }
};

export const setAuthToken = (token: string | null) => {
  try {
    if (token) localStorage.setItem('auth_token', token);
    else localStorage.removeItem('auth_token');
    localStorage.removeItem('admin_token');
  } catch {
    // storage unavailable (private mode etc.) – the cookie still works
  }
};

export const apiFetch = (input: string, init: RequestInit = {}) => {
  const headers = new Headers(init.headers || {});
  const token = getAuthToken();
  if (token && !headers.has('Authorization')) headers.set('Authorization', `Bearer ${token}`);
  if (init.body && typeof init.body === 'string' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  return fetch(input, { ...init, headers, credentials: 'include' });
};

/** Avatar text: the first letter of a name, or the last two digits of a phone number. */
export const avatarText = (name?: string | null): string => {
  const value = (name || '').trim();
  const letter = value.match(/\p{L}/u);
  if (letter) return letter[0].toUpperCase();
  const digits = value.replace(/\D/g, '');
  return digits ? digits.slice(-2) : 'U';
};
