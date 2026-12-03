import { createNavigationContainerRef } from '@react-navigation/native';
import type { RootStackParamList } from './index';

export const navigationRef = createNavigationContainerRef<RootStackParamList>();

/** Navigate from outside the component tree (e.g. a notification tap). */
export function navigateFromOutside(
  name: keyof RootStackParamList,
  params?: RootStackParamList[typeof name]
) {
  if (navigationRef.isReady()) {
    navigationRef.navigate(name, params as never);
  }
}
