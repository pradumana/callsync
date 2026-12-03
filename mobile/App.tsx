import React, { useEffect, useState } from 'react';
import { StatusBar } from 'expo-status-bar';
import { View, ActivityIndicator } from 'react-native';
import {
  useFonts,
  Inter_400Regular,
  Inter_500Medium,
  Inter_600SemiBold,
  Inter_700Bold,
} from '@expo-google-fonts/inter';
import * as Notifications from 'expo-notifications';
import { AuthProvider } from './src/contexts/AuthContext';
import Navigation from './src/navigation';
import { navigationRef } from './src/navigation/navigationRef';
import { registerForPushNotifications } from './src/services/notifications';

export default function App() {
  const [fontsLoaded] = useFonts({
    Inter_400Regular,
    Inter_500Medium,
    Inter_600SemiBold,
    Inter_700Bold,
  });
  const [navReady, setNavReady] = useState(false);

  // Register for push once on mount. The token isn't sent anywhere yet —
  // registration primes permissions so locally-scheduled recall reminders
  // can be shown.
  useEffect(() => {
    registerForPushNotifications();
  }, []);

  // Tapping a notification opens the app on the Dashboard.
  useEffect(() => {
    const sub = Notifications.addNotificationResponseReceivedListener(() => {
      if (navigationRef.isReady()) {
        navigationRef.navigate('Dashboard');
      }
    });
    return () => sub.remove();
  }, []);

  // Hide the splash state until fonts AND the navigator are ready.
  if (!fontsLoaded || !navReady) {
    return (
      <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: '#4f46e5' }}>
        <ActivityIndicator size="large" color="#fff" />
      </View>
    );
  }

  return (
    <AuthProvider>
      <StatusBar style="light" />
      <Navigation onReady={() => setNavReady(true)} />
    </AuthProvider>
  );
}
