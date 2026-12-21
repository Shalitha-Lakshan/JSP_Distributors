import React, { useState } from "react";
import {
  Alert,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useRouter } from "expo-router";
import { AlertCircle, CheckCircle2, MapPin, Navigation, Truck } from "lucide-react-native";
import { useTripStore } from "../../src/store/tripStore";
import { Button } from "../../src/components/common/Button";
import { Input } from "../../src/components/common/Input";
import { Card } from "../../src/components/common/Card";
import { useResponsive } from "../../src/hooks/useResponsive";
import { BorderRadius, Colors, Spacing, Typography } from "../../src/theme/colors";
import {
  CUSTOM_ROUTE_OPTION,
  CUSTOM_ROUTE_VALUE,
  OFFICIAL_DELIVERY_ROUTES
} from "../../src/constants/routes";

const ALL_ROUTE_OPTIONS = [...OFFICIAL_DELIVERY_ROUTES, CUSTOM_ROUTE_OPTION];

export default function StartTripScreen() {
  const router = useRouter();
  const { isTablet } = useResponsive();
  const { startTrip, isLoading, error, clearError } = useTripStore();

  const [selectedRoute, setSelectedRoute] = useState<string>(OFFICIAL_DELIVERY_ROUTES[0].value);
  const [customRoute, setCustomRoute] = useState("");
  const [clientError, setClientError] = useState("");

  const isCustomSelected = selectedRoute === CUSTOM_ROUTE_VALUE;
  const finalRouteValue = isCustomSelected ? customRoute.trim() : selectedRoute;
  const isStartDisabled = isLoading || (isCustomSelected && !customRoute.trim());

  const handleStartTrip = async () => {
    setClientError("");
    clearError();

    if (!finalRouteValue) {
      setClientError("Please enter a custom route name to start your trip.");
      return;
    }

    const success = await startTrip(finalRouteValue);
    if (success) {
      Alert.alert(
        "Trip Started",
        `Your trip session for "${finalRouteValue}" is now active. You may now book orders, issue sales, and collect payments.`,
        [
          {
            text: "Go to Dashboard",
            onPress: () => router.replace("/(tabs)")
          }
        ]
      );
    }
  };

  const displayError = clientError || error;

  return (
    <SafeAreaView edges={["bottom", "left", "right"]} style={styles.safeArea}>
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === "ios" ? "padding" : "height"}
      >
        <ScrollView
          contentContainerStyle={[
            styles.scrollContent,
            isTablet && { maxWidth: 580, alignSelf: "center", width: "100%" }
          ]}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
        >
          {/* Header Card */}
          <Card style={styles.headerCard}>
            <View style={styles.iconCircle}>
              <Truck size={32} color={Colors.leaf} />
            </View>
            <Text style={styles.title}>Start Route Delivery</Text>
            <Text style={styles.subtitle}>
              Select your assigned delivery route to begin your sales representative shift.
            </Text>
          </Card>

          {/* Error Banner */}
          {displayError ? (
            <View style={styles.errorBanner}>
              <AlertCircle size={18} color={Colors.danger} style={{ marginRight: 8, marginTop: 1 }} />
              <Text style={styles.errorText}>{displayError}</Text>
            </View>
          ) : null}

          {/* Route Selection Card */}
          <Card style={styles.routeCard}>
            <Text style={styles.sectionTitle}>Select Delivery Route</Text>
            <Text style={styles.sectionSubtitle}>බෙදාහැරීමේ මාර්ගය තෝරන්න</Text>

            <View style={styles.presetList}>
              {ALL_ROUTE_OPTIONS.map((option) => {
                const isSelected = selectedRoute === option.value;
                const isCustomOption = option.value === CUSTOM_ROUTE_VALUE;

                return (
                  <TouchableOpacity
                    key={option.id}
                    style={[
                      styles.presetItem,
                      isCustomOption && styles.customOptionItem,
                      isSelected && styles.presetItemSelected
                    ]}
                    onPress={() => {
                      setSelectedRoute(option.value);
                      setClientError("");
                      clearError();
                    }}
                    activeOpacity={0.75}
                    accessibilityRole="radio"
                    accessibilityState={{ selected: isSelected }}
                  >
                    <View style={styles.presetTextCol}>
                      {isCustomOption ? (
                        <Navigation
                          size={18}
                          color={isSelected ? Colors.leaf : Colors.textMuted}
                          style={{ marginRight: 10 }}
                        />
                      ) : (
                        <MapPin
                          size={18}
                          color={isSelected ? Colors.leaf : Colors.textMuted}
                          style={{ marginRight: 10 }}
                        />
                      )}
                      <View style={styles.presetLabelStack}>
                        <Text
                          style={[
                            styles.presetLabel,
                            isSelected && styles.presetLabelSelected
                          ]}
                          numberOfLines={1}
                        >
                          {option.english}
                        </Text>
                        <Text
                          style={[
                            styles.presetSinhala,
                            isSelected && styles.presetSinhalaSelected
                          ]}
                          numberOfLines={1}
                        >
                          {option.sinhala}
                        </Text>
                      </View>
                    </View>
                    {isSelected && <CheckCircle2 size={20} color={Colors.leaf} />}
                  </TouchableOpacity>
                );
              })}
            </View>

            {isCustomSelected && (
              <View style={styles.customInputWrapper}>
                <Input
                  label="Custom Route Name (වෙනත් මාර්ගයේ නම)"
                  required
                  placeholder="Enter custom route name..."
                  value={customRoute}
                  onChangeText={(text) => {
                    setCustomRoute(text);
                    if (displayError) {
                      setClientError("");
                      clearError();
                    }
                  }}
                  leftIcon={<Navigation size={18} color={Colors.textMuted} />}
                />
              </View>
            )}

            <Button
              title="Start Trip Session (ගමන් වාරය අරඹන්න)"
              variant="primary"
              size="lg"
              loading={isLoading}
              disabled={isStartDisabled}
              onPress={handleStartTrip}
              style={styles.startButton}
            />
          </Card>

          {/* Info Card */}
          <View style={styles.infoCard}>
            <Text style={styles.infoTitle}>Business Rule Reminder (වැදගත් උපදෙස්)</Text>
            <Text style={styles.infoBody}>
              • Every order, POS invoice, and payment received during your shift will automatically link to this trip.
              {"\n"}• At end of day, you must record road expenses and submit your collections for manager audit.
            </Text>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: Colors.background
  },
  scrollContent: {
    padding: Spacing.base,
    paddingBottom: Spacing.xxl
  },
  headerCard: {
    alignItems: "center",
    textAlign: "center",
    padding: Spacing.xl,
    marginBottom: Spacing.base
  },
  iconCircle: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: Colors.leafLight,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: Spacing.md
  },
  title: {
    fontSize: Typography.xl,
    fontWeight: "700",
    color: Colors.ink
  },
  subtitle: {
    fontSize: Typography.sm,
    color: Colors.textSecondary,
    textAlign: "center",
    marginTop: Spacing.xs,
    lineHeight: 18
  },
  errorBanner: {
    flexDirection: "row",
    alignItems: "flex-start",
    backgroundColor: Colors.dangerLight,
    borderWidth: 1,
    borderColor: "#fecaca",
    borderRadius: BorderRadius.lg,
    padding: Spacing.md,
    marginBottom: Spacing.base
  },
  errorText: {
    flex: 1,
    color: "#991b1b",
    fontSize: Typography.sm,
    lineHeight: 18,
    fontWeight: "500"
  },
  routeCard: {
    padding: Spacing.base,
    marginBottom: Spacing.base
  },
  sectionTitle: {
    fontSize: Typography.base,
    fontWeight: "700",
    color: Colors.textPrimary
  },
  sectionSubtitle: {
    fontSize: Typography.xs,
    color: Colors.textSecondary,
    marginTop: 2,
    marginBottom: Spacing.md
  },
  presetList: {
    marginBottom: Spacing.sm
  },
  presetItem: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingVertical: Spacing.md,
    paddingHorizontal: Spacing.md,
    borderRadius: BorderRadius.lg,
    borderWidth: 1.2,
    borderColor: Colors.border,
    backgroundColor: Colors.surface,
    marginBottom: Spacing.sm
  },
  customOptionItem: {
    borderStyle: "dashed"
  },
  presetItemSelected: {
    borderColor: Colors.leaf,
    borderStyle: "solid",
    backgroundColor: "#f0fdfa"
  },
  presetTextCol: {
    flexDirection: "row",
    alignItems: "center",
    flex: 1,
    paddingRight: Spacing.sm
  },
  presetLabelStack: {
    flex: 1
  },
  presetLabel: {
    fontSize: Typography.sm,
    color: Colors.textPrimary,
    fontWeight: "600"
  },
  presetLabelSelected: {
    color: Colors.leaf,
    fontWeight: "700"
  },
  presetSinhala: {
    fontSize: Typography.xs,
    color: Colors.textSecondary,
    marginTop: 2
  },
  presetSinhalaSelected: {
    color: "#0f766e",
    fontWeight: "600"
  },
  customInputWrapper: {
    marginTop: Spacing.xs
  },
  startButton: {
    marginTop: Spacing.sm
  },
  infoCard: {
    backgroundColor: Colors.surfaceSubtle,
    borderRadius: BorderRadius.lg,
    padding: Spacing.base,
    borderWidth: 1,
    borderColor: Colors.border
  },
  infoTitle: {
    fontSize: Typography.sm,
    fontWeight: "700",
    color: Colors.textSecondary,
    marginBottom: Spacing.xs
  },
  infoBody: {
    fontSize: Typography.xs,
    color: Colors.textSecondary,
    lineHeight: 18
  }
});
