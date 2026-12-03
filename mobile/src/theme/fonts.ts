// Inter font family tokens. The actual fonts are loaded in App.tsx via
// useFonts from @expo-google-fonts/inter; these names must match exactly.
export const fontFamily = {
  regular: 'Inter_400Regular',
  medium: 'Inter_500Medium',
  semibold: 'Inter_600SemiBold',
  bold: 'Inter_700Bold',
} as const;

export type FontWeightToken = keyof typeof fontFamily;
