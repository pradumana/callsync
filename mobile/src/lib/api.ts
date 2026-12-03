import axios from 'axios';
import { supabase } from './supabase';

const API_URL = process.env.EXPO_PUBLIC_API_URL || 'http://10.0.2.2:4000'; // 10.0.2.2 = localhost in Android emulator

const api = axios.create({ baseURL: API_URL, timeout: 15000 });

api.interceptors.request.use(async (config) => {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

// When the Supabase session expires, every request 401s. Sign the user out
// here: the auth context picks up the change and returns them to the login
// screen, instead of each screen showing a dead-end error alert.
let signedOutFor401 = false;
api.interceptors.response.use(
  (res) => res,
  async (err: unknown) => {
    const status = (err as { response?: { status?: number } })?.response?.status;
    if (status === 401 && !signedOutFor401) {
      signedOutFor401 = true;
      try {
        await supabase.auth.signOut();
      } finally {
        signedOutFor401 = false;
      }
    }
    return Promise.reject(err);
  }
);

export default api;
