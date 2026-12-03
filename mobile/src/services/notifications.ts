import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import Constants from 'expo-constants';

// How notifications behave while the app is open.
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  }),
});

/**
 * Requests notification permission and returns the Expo push token,
 * or null when denied / unavailable (emulator, no projectId, etc.).
 */
export async function registerForPushNotifications(): Promise<string | null> {
  try {
    if (Platform.OS === 'android') {
      await Notifications.setNotificationChannelAsync('recalls', {
        name: 'Recall reminders',
        importance: Notifications.AndroidImportance.HIGH,
        vibrationPattern: [0, 250, 250, 250],
        lightColor: '#4f46e5',
      });
    }

    const { status: existing } = await Notifications.getPermissionsAsync();
    let status = existing;
    if (status !== 'granted') {
      const req = await Notifications.requestPermissionsAsync();
      status = req.status;
    }
    if (status !== 'granted') return null;

    const projectId: string | undefined =
      Constants.expoConfig?.extra?.eas?.projectId ?? undefined;
    const token = await Notifications.getExpoPushTokenAsync({ projectId });
    return token.data ?? null;
  } catch {
    // Emulators / unsupported devices — push simply isn't available.
    return null;
  }
}

/**
 * Schedules a local recall reminder. Returns the notification identifier,
 * or null when scheduling fails.
 */
export async function scheduleRecallNotification(
  contactName: string,
  recallAt: Date
): Promise<string | null> {
  try {
    const id = await Notifications.scheduleNotificationAsync({
      content: {
        title: '📞 Time to call back',
        body: `${contactName} asked for a callback — tap to open CallSync.`,
        sound: true,
      },
      trigger: {
        channelId: 'recalls',
        date: recallAt,
      },
    });
    return id ?? null;
  } catch {
    return null;
  }
}

/** Cancels a previously scheduled notification (no-op on invalid ids). */
export async function cancelNotification(id: string): Promise<void> {
  try {
    await Notifications.cancelScheduledNotificationAsync(id);
  } catch {
    // Already fired or already cancelled.
  }
}
