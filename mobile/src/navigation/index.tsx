import React from 'react';
import { NavigationContainer } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { useAuth } from '../contexts/AuthContext';
import { ActivityIndicator, View } from 'react-native';
import { navigationRef } from './navigationRef';

import LoginScreen from '../screens/LoginScreen';
import DashboardScreen from '../screens/DashboardScreen';
import CampaignScreen from '../screens/CampaignScreen';
import CallingScreen from '../screens/CallingScreen';

export type RootStackParamList = {
  Login: undefined;
  Dashboard: undefined;
  Campaign: { campaignId: string; campaignName: string };
  Calling: { campaignId: string; campaignName: string };
};

const Stack = createNativeStackNavigator<RootStackParamList>();

export default function Navigation({ onReady }: { onReady?: () => void }) {
  const { user, loading } = useAuth();

  if (loading) {
    return (
      <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center' }}>
        <ActivityIndicator size="large" color="#4f46e5" />
      </View>
    );
  }

  return (
    <NavigationContainer
      ref={navigationRef}
      onReady={() => onReady?.()}
    >
      <Stack.Navigator
        screenOptions={{
          headerStyle: { backgroundColor: '#4f46e5' },
          headerTintColor: '#fff',
          headerTitleStyle: { fontWeight: '600' },
        }}
      >
        {!user ? (
          <Stack.Screen name="Login" component={LoginScreen} options={{ headerShown: false }} />
        ) : (
          <>
            <Stack.Screen name="Dashboard" component={DashboardScreen} options={{ title: 'CallSync' }} />
            <Stack.Screen
              name="Campaign"
              component={CampaignScreen}
              options={({ route }) => ({ title: route.params.campaignName })}
            />
            <Stack.Screen
              name="Calling"
              component={CallingScreen}
              options={{ title: 'Calling Session', gestureEnabled: false }}
            />
          </>
        )}
      </Stack.Navigator>
    </NavigationContainer>
  );
}
