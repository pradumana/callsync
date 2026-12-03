import React, { useState, useMemo } from 'react';
import {
  View, Text, TextInput, TouchableOpacity, StyleSheet,
  KeyboardAvoidingView, Platform, ScrollView, ActivityIndicator, Alert,
} from 'react-native';
import { useAuth } from '../contexts/AuthContext';
import { supabase } from '../lib/supabase';
import { fontFamily } from '../theme/fonts';
import { useColors, ColorTokens } from '../theme/colors';

export default function LoginScreen() {
  const { signIn, signUp } = useAuth();
  const colors = useColors();
  const styles = useMemo(() => makeStyles(colors), [colors]);
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);

  const handleSubmit = async () => {
    if (!email.trim() || !password.trim()) {
      Alert.alert('Error', 'Please enter email and password');
      return;
    }
    if (password.length < 6) {
      Alert.alert('Error', 'Password must be at least 6 characters');
      return;
    }
    setLoading(true);
    try {
      if (mode === 'login') {
        await signIn(email.trim(), password);
        // Navigation happens automatically when the auth context sees the session
      } else {
        const { data } = await supabase.auth.signUp({ email: email.trim(), password });
        if (data.session) {
          // Email confirmation disabled — user is signed in right away.
          // Navigation happens automatically via the auth context.
        } else if (data.user) {
          // Email confirmation required — tell the user to check their inbox
          Alert.alert(
            'Confirm your email',
            'We sent a verification link to ' + email.trim() + '. Tap it, then sign in here.'
          );
          setMode('login');
        }
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'An error occurred';
      Alert.alert('Error', msg);
    } finally {
      setLoading(false);
    }
  };

  return (
    <KeyboardAvoidingView
      style={styles.flex}
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
    >
      <ScrollView contentContainerStyle={styles.container}>
        {/* Logo */}
        <View style={styles.logo}>
          <View style={styles.logoBox}>
            <Text style={styles.logoIcon}>📞</Text>
          </View>
          <Text style={styles.title}>CallSync</Text>
          <Text style={styles.subtitle}>Calling assistant</Text>
        </View>

        {/* Form */}
        <View style={styles.card}>
          <Text style={styles.heading}>
            {mode === 'login' ? 'Sign in' : 'Create account'}
          </Text>

          <Text style={styles.label}>Email</Text>
          <TextInput
            style={styles.input}
            value={email}
            onChangeText={setEmail}
            placeholder="you@example.com"
            placeholderTextColor={colors.subtext}
            keyboardType="email-address"
            autoCapitalize="none"
            autoCorrect={false}
          />

          <Text style={styles.label}>Password</Text>
          <TextInput
            style={styles.input}
            value={password}
            onChangeText={setPassword}
            placeholder="••••••••"
            placeholderTextColor={colors.subtext}
            secureTextEntry
          />

          <TouchableOpacity
            style={[styles.button, loading && styles.buttonDisabled]}
            onPress={handleSubmit}
            disabled={loading}
          >
            {loading ? (
              <ActivityIndicator color="#fff" />
            ) : (
              <Text style={styles.buttonText}>
                {mode === 'login' ? 'Sign in' : 'Create account'}
              </Text>
            )}
          </TouchableOpacity>

          <TouchableOpacity onPress={() => setMode(mode === 'login' ? 'register' : 'login')}>
            <Text style={styles.switchText}>
              {mode === 'login' ? "Don't have an account? Sign up" : 'Already have an account? Sign in'}
            </Text>
          </TouchableOpacity>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const makeStyles = (colors: ColorTokens) => StyleSheet.create({
  flex: { flex: 1, backgroundColor: colors.background },
  container: { flexGrow: 1, justifyContent: 'center', padding: 24 },
  logo: { alignItems: 'center', marginBottom: 32 },
  logoBox: {
    width: 64, height: 64, borderRadius: 16,
    backgroundColor: colors.primary, justifyContent: 'center', alignItems: 'center', marginBottom: 12,
  },
  logoIcon: { fontSize: 28 },
  title: { fontSize: 28, fontFamily: fontFamily.bold, color: colors.text },
  subtitle: { fontSize: 14, color: colors.subtext, marginTop: 4 },
  card: {
    backgroundColor: colors.card, borderRadius: 16, padding: 24,
    shadowColor: '#000', shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.08, shadowRadius: 8, elevation: 3,
  },
  heading: { fontSize: 18, fontFamily: fontFamily.semibold, color: colors.text, marginBottom: 20 },
  label: { fontSize: 13, fontFamily: fontFamily.medium, color: colors.subtext, marginBottom: 6 },
  input: {
    borderWidth: 1, borderColor: colors.border, borderRadius: 10,
    padding: 12, fontSize: 15, color: colors.text, marginBottom: 16, backgroundColor: colors.background,
  },
  button: {
    backgroundColor: colors.primary, borderRadius: 10, padding: 14,
    alignItems: 'center', marginTop: 4, marginBottom: 16,
  },
  buttonDisabled: { opacity: 0.6 },
  buttonText: { color: '#fff', fontSize: 15, fontFamily: fontFamily.semibold },
  switchText: { textAlign: 'center', color: colors.primary, fontSize: 14 },
});
