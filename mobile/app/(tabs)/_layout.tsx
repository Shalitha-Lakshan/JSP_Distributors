import React from "react";
import { Tabs } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  FileText,
  LayoutDashboard,
  Package,
  RotateCcw,
  Users
} from "lucide-react-native";
import { Typography, useAppTheme } from "../../src/theme/colors";
import { useResponsive } from "../../src/hooks/useResponsive";

export default function TabLayout() {
  const { theme, isDark } = useAppTheme();
  const insets = useSafeAreaInsets();
  const { isCompact } = useResponsive();

  const bottomPadding = Math.max(insets.bottom, 8);
  const tabBarHeight = 56 + bottomPadding;

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: theme.primary,
        tabBarInactiveTintColor: theme.textMuted,
        tabBarAllowFontScaling: false,
        tabBarStyle: {
          backgroundColor: theme.surface,
          borderTopColor: theme.border,
          borderTopWidth: 1,
          height: tabBarHeight,
          paddingBottom: bottomPadding,
          paddingTop: 6,
          elevation: 8,
          shadowColor: isDark ? "#000000" : "#0f172a",
          shadowOffset: { width: 0, height: -2 },
          shadowOpacity: isDark ? 0.3 : 0.05,
          shadowRadius: 6
        },
        tabBarLabelStyle: {
          fontSize: isCompact ? 10 : Typography.xs,
          fontWeight: "600"
        }
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: "Home",
          tabBarIcon: ({ color, size }) => <LayoutDashboard size={size - 2} color={color} />
        }}
      />
      <Tabs.Screen
        name="products"
        options={{
          title: "Products",
          tabBarIcon: ({ color, size }) => <Package size={size - 2} color={color} />
        }}
      />
      <Tabs.Screen
        name="customers"
        options={{
          title: "Customers",
          tabBarIcon: ({ color, size }) => <Users size={size - 2} color={color} />
        }}
      />
      <Tabs.Screen
        name="sales"
        options={{
          title: "Sales",
          tabBarIcon: ({ color, size }) => <FileText size={size - 2} color={color} />
        }}
      />
      <Tabs.Screen
        name="returns"
        options={{
          title: "Returns",
          tabBarIcon: ({ color, size }) => <RotateCcw size={size - 2} color={color} />
        }}
      />
    </Tabs>
  );
}
