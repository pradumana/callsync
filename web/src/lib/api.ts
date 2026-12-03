import axios from 'axios';
import { supabase } from './supabase';

const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:4000';

const api = axios.create({
  baseURL: API_URL,
  timeout: 30000, // 30s — never leave a request hanging forever
});

// Attach JWT to every request
api.interceptors.request.use(async (config) => {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

// On auth failure, try refreshing the session once, then retry the request
let refreshing: Promise<void> | null = null;

api.interceptors.response.use(
  (res) => res,
  async (error) => {
    const original = error.config;
    if (error.response?.status === 401 && !original._retried) {
      original._retried = true;
      refreshing = refreshing || supabase.auth.refreshSession().then(() => undefined);
      try {
        await refreshing;
        const { data } = await supabase.auth.getSession();
        const token = data.session?.access_token;
        if (token) {
          original.headers.Authorization = `Bearer ${token}`;
          return api(original);
        }
      } finally {
        refreshing = null;
      }
    }
    throw error;
  }
);

export default api;
