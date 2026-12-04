import { useColorScheme } from 'react-native';

export interface ColorTokens {
  background: string;
  card: string;
  text: string;
  subtext: string;
  border: string;
  primary: string;
}

const light: ColorTokens = {
  background: '#f8fafc',
  card: '#ffffff',
  text: '#111827',
  subtext: '#6b7280',
  border: '#e5e7eb',
  primary: '#16a34a',   // was #4f46e5
};

const dark: ColorTokens = {
  background: '#0f172a',
  card: '#1e293b',
  text: '#f1f5f9',
  subtext: '#94a3b8',
  border: '#334155',
  primary: '#22c55e',   // was #6366f1
};

/** Returns the active color palette, following the OS appearance setting. */
export function useColors(): ColorTokens {
  const scheme = useColorScheme();
  return scheme === 'dark' ? dark : light;
}
