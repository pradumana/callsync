import axios from 'axios';
import { supabase } from './supabase';

const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:4000';

const api = axios.create({
  baseURL: API_URL,
  timeout: 30000, // 30s — never leave a request hanging forever
});

// Attach JWT to every request. If the token is about to expire,
// refresh the session first so we never send a stale token.
api.interceptors.request.use(async (config) => {
  const { data } = await supabase.auth.getSession();
  const session = data.session;
  const token = session?.access_token;
  const expiresAt = session?.expires_at; // epoch seconds
  if (token) {
    if (expiresAt && expiresAt * 1000 - Date.now() < 60_000) {
      // < 60s left — refresh, then use the new token
      await supabase.auth.refreshSession();
      const { data: refreshed } = await supabase.auth.getSession();
      const newToken = refreshed.session?.access_token;
      if (newToken) {
        config.headers.Authorization = `Bearer ${newToken}`;
        return config;
      }
    }
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

// On auth failure, try refreshing the session once. Retry only if we
// actually got a new token; otherwise the session is unrecoverable
// (refresh token expired/revoked) — sign the user out with a clear message.
let refreshing: Promise<string | null> | null = null;

api.interceptors.response.use(
  (res) => res,
  async (error) => {
    const original = error.config;
    if (error.response?.status === 401 && !original._retried) {
      original._retried = true;
      const failedToken = original.headers?.Authorization?.split(' ')[1];
      refreshing = refreshing || supabase.auth.refreshSession().then(({ data }) => data.session?.access_token ?? null);
      try {
        const newToken = await refreshing;
        if (newToken && newToken !== failedToken) {
          original.headers.Authorization = `Bearer ${newToken}`;
          return api(original);
        }
        // No usable new token — force re-login
        await supabase.auth.signOut();
        error.response.data = {
          error: 'Your session has expired. Please log in again.',
        };
      } finally {
        refreshing = null;
      }
    }
    throw error;
  }
);

export default api;
