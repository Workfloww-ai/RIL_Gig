import { Stack, useRouter, useSegments } from 'expo-router';
import "../global.css"; // Note: For NativeWind v4
import OfflineBanner from '../src/components/OfflineBanner';
import { View, ActivityIndicator } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import '../src/services/LocationTrackingService'; // Initialize global TaskManager
import { useAuthStore } from '../src/store/authStore';
import { useEffect } from 'react';

import { NotificationProvider } from '../src/context/NotificationContext';
import { NotificationDrawer } from '../src/components/NotificationDrawer';
import { apiClient } from '../src/api/client';

export default function RootLayout() {
  // Wait for SecureStore hydration before making routing decisions
  const { _hasHydrated, token, role } = useAuthStore();
  const segments = useSegments();
  const router = useRouter();

  useEffect(() => {
    if (!_hasHydrated) return; // Don't redirect until tokens are loaded from SecureStore

    // We consider these paths as part of the "auth" flow
    const seg = segments[0] as string | undefined;
    const inAuthGroup = !seg || seg === 'index' || seg === 'otp' || seg === 'signup';

    if (token && role && inAuthGroup) {
      // Redirect authenticated users away from login screens
      const normalizedRole = (role || '').toLowerCase().replace(/[\s_-]+/g, '');
      if (normalizedRole === 'superadmin' || normalizedRole === 'admin') {
        router.replace('/superadmin');
      } else if (normalizedRole === 'storemanager' || normalizedRole === 'supervisor') {
        router.replace('/store_manager');
      } else {
        // Default to gig worker flow: check if they have chosen preferences
        apiClient.get('/preferences/my', {
          headers: { Authorization: `Bearer ${token}` }
        }).then(res => {
          if (!res.data?.selected_category_ids || res.data.selected_category_ids.length === 0) {
            router.replace({ pathname: '/preferences', params: { onboarding: 'true' } });
          } else {
            router.replace('/library');
          }
        }).catch(() => {
          router.replace('/library');
        });
      }
    } else if (!token && !inAuthGroup) {
      // Redirect unauthenticated users to the login screen
      router.replace('/');
    }
  }, [_hasHydrated, token, role, segments]);

  const seg = segments[0] as string | undefined;
  const inAuthGroup = !seg || seg === 'index' || seg === 'otp' || seg === 'signup';
  const isRedirecting = !_hasHydrated || (!!token && !!role && inAuthGroup);

  return (
    <SafeAreaProvider>
      <NotificationProvider>
        <View style={{ flex: 1 }}>
          <OfflineBanner />
          <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: '#ffffff' } }}>
            <Stack.Screen name="index" />
            <Stack.Screen name="otp" />
            <Stack.Screen name="signup" />
            <Stack.Screen name="store_manager" />
            <Stack.Screen name="superadmin" />
            <Stack.Screen name="library" />
          </Stack>
          <NotificationDrawer />
        </View>
      </NotificationProvider>
      <View style={{ flex: 1 }}>
        <OfflineBanner />
        <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: '#ffffff' } }}>
          <Stack.Screen name="index" />
          <Stack.Screen name="otp" />
          <Stack.Screen name="signup" />
          <Stack.Screen name="store_manager" />
          <Stack.Screen name="superadmin" />
          <Stack.Screen name="library" />
          <Stack.Screen name="preferences" />
        </Stack>
        {isRedirecting && (
          <View style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: '#ffffff', alignItems: 'center', justifyContent: 'center', zIndex: 999 }}>
            <ActivityIndicator size="large" color="#0B5B31" />
          </View>
        )}
      </View>
    </SafeAreaProvider>
  );
}
