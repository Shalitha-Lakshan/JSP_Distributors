import React, { useEffect } from "react";
import { View, StyleSheet } from "react-native";
import { StatusBar } from "expo-status-bar";
import { Stack, useRouter, useSegments } from "expo-router";
import { QueryClientProvider } from "@tanstack/react-query";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import { registerSessionCleanup, useAuthStore } from "../src/store/authStore";
import { useTripStore } from "../src/store/tripStore";
import { useCartStore } from "../src/store/cartStore";
import { queryClient } from "../src/services/queryClient";
import { Colors, ThemeProvider, useAppTheme } from "../src/theme/colors";
import { NetworkStatusBanner } from "../src/components/common/NetworkStatusBanner";
import { networkService } from "../src/services/networkService";

function ThemedAppContent() {
  const { theme, isDark } = useAppTheme();
  const router = useRouter();
  const segments = useSegments();
  const restoreSession = useAuthStore((state) => state.restoreSession);
  const token = useAuthStore((state) => state.token);
  const isInitializing = useAuthStore((state) => state.isInitializing);

  useEffect(() => {
    restoreSession();
  }, [restoreSession]);

  // Register in-memory store resets (tripStore & cartStore) for logout and 401 token expiry
  useEffect(() => {
    const unregister = registerSessionCleanup(() => {
      useTripStore.getState().resetTrip();
      useCartStore.getState().clearCart();
    });
    return unregister;
  }, []);

  // Reactive auth guard: redirect to Login immediately whenever token becomes null (e.g. 401 expiry or logout)
  useEffect(() => {
    if (isInitializing) return;
    const firstSegment = segments[0];
    const inAuthGroup = firstSegment === "(auth)";
    const isRootBoot = !firstSegment;
    if (!token && !inAuthGroup && !isRootBoot) {
      router.replace("/(auth)/login");
    }
  }, [token, isInitializing, segments, router]);

  // Hook into network reconnection to refresh active shift queries safely
  useEffect(() => {
    const unsubscribe = networkService.onReconnect(() => {
      queryClient.invalidateQueries({ queryKey: ["products"] });
      queryClient.invalidateQueries({ queryKey: ["customers"] });
      queryClient.invalidateQueries({ queryKey: ["sales-history"] });
      queryClient.invalidateQueries({ queryKey: ["orders"] });
      queryClient.invalidateQueries({ queryKey: ["active-trip"] });
      queryClient.invalidateQueries({ queryKey: ["daily-closing"] });
      queryClient.invalidateQueries({ queryKey: ["active-trip-returns"] });
      queryClient.invalidateQueries({ queryKey: ["payments"] });
    });

    return unsubscribe;
  }, []);

  return (
    <>
      <StatusBar style={isDark ? "light" : "dark"} />
      <View style={[styles.container, { backgroundColor: theme.background }]}>
        <SafeAreaView edges={["top"]} style={[styles.bannerContainer, { backgroundColor: theme.surface }]}>
          <NetworkStatusBanner />
        </SafeAreaView>
        <Stack
          screenOptions={{
            headerStyle: {
              backgroundColor: theme.surface
            },
            headerTintColor: theme.textPrimary,
            headerTitleStyle: {
              fontWeight: "700",
              color: theme.textPrimary
            },
            headerShadowVisible: false,
            contentStyle: {
              backgroundColor: theme.background
            }
          }}
        >
            {/* Gatekeeper Route */}
            <Stack.Screen name="index" options={{ headerShown: false }} />

            {/* Authentication Group */}
            <Stack.Screen name="(auth)/login" options={{ headerShown: false }} />

            {/* Bottom Tabs Group */}
            <Stack.Screen name="(tabs)" options={{ headerShown: false }} />

            {/* Modal / Push Routes */}
            <Stack.Screen
              name="trips/start"
              options={{
                title: "Start Route Trip",
                presentation: "modal",
                headerBackTitle: "Cancel"
              }}
            />

            {/* POS Cart & Checkout */}
            <Stack.Screen
              name="pos/cart"
              options={{
                headerShown: false,
                presentation: "card"
              }}
            />

            {/* Profile & Settings (Relocated from bottom tabs) */}
            <Stack.Screen
              name="profile/index"
              options={{
                headerShown: false,
                presentation: "card"
              }}
            />

            {/* Offline Van Orders (Milestone 9.1) */}
            <Stack.Screen
              name="orders/offline"
              options={{
                headerShown: false,
                presentation: "card"
              }}
            />

            {/* Customer Management Screens (Milestone 5) */}
            <Stack.Screen
              name="customers/[id]"
              options={{
                headerShown: false,
                presentation: "card"
              }}
            />
            <Stack.Screen
              name="customers/new"
              options={{
                headerShown: false,
                presentation: "card"
              }}
            />
            <Stack.Screen
              name="customers/[id]/edit"
              options={{
                headerShown: false,
                presentation: "card"
              }}
            />
            <Stack.Screen
              name="customers/[id]/ledger"
              options={{
                headerShown: false,
                presentation: "card"
              }}
            />
            <Stack.Screen
              name="customers/[id]/unpaid"
              options={{
                headerShown: false,
                presentation: "card"
              }}
            />
            {/* Payment Collections & Settlement Screens (Milestone 6) */}
            <Stack.Screen
              name="payments/collect"
              options={{
                headerShown: false,
                presentation: "card"
              }}
            />
            <Stack.Screen
              name="payments/index"
              options={{
                headerShown: false,
                presentation: "card"
              }}
            />
            {/* Customer Returns & Trip Expenses (Milestone 7) */}
            <Stack.Screen
              name="returns/index"
              options={{
                headerShown: false,
                presentation: "card"
              }}
            />
            <Stack.Screen
              name="expenses/index"
              options={{
                headerShown: false,
                presentation: "card"
              }}
            />
            {/* Daily Shift Closing & Trip History (Milestone 8) */}
            <Stack.Screen
              name="daily-closing/index"
              options={{
                headerShown: false,
                presentation: "card"
              }}
            />
            <Stack.Screen
              name="trips/history"
              options={{
                headerShown: false,
                presentation: "card"
              }}
            />
          </Stack>
      </View>
    </>
  );
}

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <QueryClientProvider client={queryClient}>
        <ThemeProvider>
          <ThemedAppContent />
        </ThemeProvider>
      </QueryClientProvider>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: Colors.background
  },
  bannerContainer: {
    backgroundColor: Colors.surface,
    zIndex: 999
  }
});
