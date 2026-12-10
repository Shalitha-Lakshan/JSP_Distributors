import React, { useMemo, useState, useCallback, useEffect } from "react";
import {
  ActivityIndicator,
  Alert,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useFocusEffect, useRouter } from "expo-router";
import { useQuery } from "@tanstack/react-query";
import {
  AlertCircle,
  Coins,
  Package,
  Plus,
  RotateCcw,
  Search,
  Truck
} from "lucide-react-native";
import { returnsApi } from "../../src/api/returns";
import { API_BASE_URL } from "../../src/api/client";
import { useTripStore } from "../../src/store/tripStore";
import {
  CustomerReturn,
  CustomerReturnItem,
  ActiveTripReturnsResponse
} from "../../src/types";
import { Card } from "../../src/components/common/Card";
import { Badge } from "../../src/components/common/Badge";
import { Button } from "../../src/components/common/Button";
import { ReturnDetailModal } from "../../src/components/returns/ReturnDetailModal";
import { useResponsive } from "../../src/hooks/useResponsive";
import { BorderRadius, Spacing, Typography, useAppTheme } from "../../src/theme/colors";

const formatCurrency = (val?: number) =>
  `Rs. ${Number(val || 0).toLocaleString("en-LK", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  })}`;

const getErrorMessage = (err: any) => {
  if (!err) return "Failed to retrieve trip returns from the server.";
  const status = err?.status ?? err?.response?.status ?? err?.originalError?.response?.status;
  if (status === 404) {
    return `Returns service endpoint returned HTTP 404 (Route not found) on ${API_BASE_URL}. Please ensure the mobile app is pointing to a server with the updated returns module deployed.`;
  }
  if (status === 403) {
    return "Access denied (HTTP 403). Sales Representatives can only access returns from their currently active trip.";
  }
  if (status === 401) {
    return "Session expired (HTTP 401). Please log in again.";
  }
  return (
    err?.data?.message ||
    err?.response?.data?.message ||
    err?.message ||
    "Network error or server unavailable. Please try again."
  );
};

type SourceFilter = "all" | "direct" | "booking" | "delivery";

export default function TripReturnsScreen() {
  const router = useRouter();
  const { theme, isDark } = useAppTheme();
  const { isSmallPhone, isTablet, contentMaxWidth, horizontalPadding } = useResponsive();
  const {
    activeTrip,
    isLoading: isTripLoading,
    fetchActiveTrip
  } = useTripStore();

  // Filters
  const [searchQuery, setSearchQuery] = useState("");
  const [sourceFilter, setSourceFilter] = useState<SourceFilter>("all");

  // Return Detail Modal state
  const [selectedReturn, setSelectedReturn] = useState<CustomerReturn | null>(null);
  const [selectedItemCode, setSelectedItemCode] = useState<string | undefined>(undefined);
  const [detailModalVisible, setDetailModalVisible] = useState(false);

  // Authoritative Single Source of Truth Query scoped to the rep's active trip
  const {
    data: activeTripData,
    isLoading: isLoadingReturns,
    isRefetching: isRefetchingReturns,
    isError: isErrorReturns,
    error: returnsError,
    refetch: refetchReturns
  } = useQuery<ActiveTripReturnsResponse>({
    queryKey: ["active-trip-returns", activeTrip?._id ?? "none"],
    queryFn: returnsApi.getActiveTripReturns,
    enabled: Boolean(activeTrip?._id),
    staleTime: 10 * 1000
  });

  // Sync local tripStore if backend confirms the trip is no longer active (e.g. force-ended)
  useEffect(() => {
    if (activeTrip?._id && activeTripData && activeTripData.hasActiveTrip === false) {
      fetchActiveTrip();
    }
  }, [activeTrip?._id, activeTripData, fetchActiveTrip]);

  const hasActiveTrip =
    Boolean(activeTrip?._id) && activeTripData?.hasActiveTrip !== false;

  const tripInfo = activeTripData?.trip || (activeTrip
    ? { id: activeTrip._id, tripNo: activeTrip.tripNo, route: activeTrip.route }
    : null);

  const tripReturns = hasActiveTrip ? activeTripData?.returns || [] : [];
  const totalUnits = hasActiveTrip ? activeTripData?.summary?.collectedUnits ?? 0 : 0;
  const totalValue = hasActiveTrip ? activeTripData?.summary?.totalReturnValue ?? 0 : 0;
  const conditionBreakdown = hasActiveTrip
    ? activeTripData?.summary?.conditionBreakdown || { resellable: 0, damaged: 0, expired: 0 }
    : { resellable: 0, damaged: 0, expired: 0 };

  const onRefresh = async () => {
    const trip = await fetchActiveTrip();
    if (trip?._id) {
      await refetchReturns();
    }
  };

  // Proactively sync active trip and refetch returns whenever this tab is focused
  useFocusEffect(
    useCallback(() => {
      let isActive = true;
      (async () => {
        const trip = await fetchActiveTrip();
        if (isActive && trip?._id) {
          refetchReturns();
        }
      })();
      return () => {
        isActive = false;
      };
    }, [fetchActiveTrip, refetchReturns])
  );

  // Filtered returns based on source filter and search query
  const filteredReturns = useMemo(() => {
    if (!tripReturns || tripReturns.length === 0) return [];

    return tripReturns.filter((r) => {
      const effectiveSource =
        r.returnSource ||
        r.source ||
        (r.orderId && !r.saleId ? "booking" : r.orderId || r.orderNo || r.saleId ? "delivery" : "direct");

      if (sourceFilter !== "all" && effectiveSource !== sourceFilter) {
        return false;
      }

      if (!searchQuery.trim()) return true;

      const q = searchQuery.toLowerCase().trim();
      const invMatch = r.invoiceNo?.toLowerCase().includes(q);
      const ordNo = r.orderNo || (r.orderId as any)?.orderNo || "";
      const ordMatch = ordNo.toLowerCase().includes(q);
      const custName = (r.customer as any)?.name?.toLowerCase() || "";
      const custCode = (r.customer as any)?.code?.toLowerCase() || "";
      const custMatch = custName.includes(q) || custCode.includes(q);
      const itemMatch = (r.items || []).some(
        (it) => it.itemCode?.toLowerCase().includes(q) || it.itemName?.toLowerCase().includes(q)
      );
      const sourceMatch =
        effectiveSource === "booking"
          ? "booking return".includes(q)
          : effectiveSource === "delivery"
          ? "delivery return".includes(q)
          : "direct return".includes(q);
      return invMatch || ordMatch || custMatch || itemMatch || sourceMatch;
    });
  }, [tripReturns, searchQuery, sourceFilter]);

  const handleOpenDetail = (ret: CustomerReturn, itemCode?: string) => {
    setSelectedReturn(ret);
    setSelectedItemCode(itemCode);
    setDetailModalVisible(true);
  };

  const handleAddReturn = () => {
    if (!hasActiveTrip) {
      Alert.alert(
        "Active Trip Required",
        "An active route trip session is required to record customer returns. Please start a trip first.",
        [
          { text: "Cancel", style: "cancel" },
          { text: "Start Trip", onPress: () => router.push("/trips/start" as any) }
        ]
      );
      return;
    }
    router.push("/returns" as any);
  };

  // Condition Badge Renderer
  const renderConditionBadge = (condition?: string) => {
    switch (condition) {
      case "resellable":
        return <Badge label="Resellable" variant="leaf" size="sm" />;
      case "damaged":
        return <Badge label="Damaged" variant="warning" size="sm" />;
      case "expired":
        return <Badge label="Expired" variant="danger" size="sm" />;
      default:
        return <Badge label={condition || "Standard"} variant="neutral" size="sm" />;
    }
  };

  // Warehouse Inspection / Dispatch Status Badge Renderer
  const renderItemStatusBadge = (item: CustomerReturnItem, parentReturn: CustomerReturn) => {
    const isDispatched = item.status === "dispatched" || parentReturn.status === "dispatched";
    if (isDispatched) {
      return <Badge label="Dispatched" variant="info" size="sm" />;
    }
    const inspStatus = item.inspectionStatus || parentReturn.inspectionStatus || "pending_inspection";
    switch (inspStatus) {
      case "approved":
        return <Badge label="Approved" variant="success" size="sm" />;
      case "partially_approved":
        return <Badge label="Partially Approved" variant="warning" size="sm" />;
      case "rejected":
        return <Badge label="Rejected" variant="danger" size="sm" />;
      default:
        return <Badge label="Pending Inspection" variant="warning" size="sm" />;
    }
  };

  // Handover Badge Renderer
  const renderHandoverBadge = (status?: string) => {
    switch (status) {
      case "received":
        return <Badge label="Handed Over" variant="success" size="sm" />;
      case "partially_received":
        return <Badge label="Partially Handed Over" variant="warning" size="sm" />;
      default:
        return <Badge label="In Van Storage" variant="neutral" size="sm" />;
    }
  };

  // Return Source Badge Renderer
  const renderSourceBadge = (source?: string, orderNo?: string) => {
    if (source === "booking") {
      return <Badge label="Booking Return" variant="info" size="sm" />;
    }
    if (source === "delivery" || (!source && orderNo)) {
      return <Badge label="Delivery Return" variant="success" size="sm" />;
    }
    return <Badge label="Direct Return" variant="neutral" size="sm" />;
  };

  return (
    <SafeAreaView edges={["left", "right"]} style={[styles.safeArea, { backgroundColor: theme.background }]}>
      {/* 1. Header Section */}
      <View style={[styles.headerContainer, { backgroundColor: theme.surface, borderBottomColor: theme.border }]}>
        <View style={styles.headerTopRow}>
          <View style={{ flex: 1, marginRight: Spacing.sm }}>
            <Text style={[styles.headerTitle, { color: theme.textPrimary }]} numberOfLines={1} maxFontSizeMultiplier={1.2}>
              Trip Returns
            </Text>
            <Text style={[styles.headerSubtitle, { color: theme.textSecondary }]} numberOfLines={1} maxFontSizeMultiplier={1.2}>
              Returns collected during your active trip
            </Text>
          </View>

          {/* Primary Action Button: + Add Return */}
          <TouchableOpacity
            style={[
              styles.addReturnButton,
              { backgroundColor: hasActiveTrip ? theme.primary : theme.textMuted }
            ]}
            onPress={handleAddReturn}
            activeOpacity={0.85}
            accessibilityRole="button"
            accessibilityLabel="Add Return"
          >
            <Plus size={16} color="#ffffff" style={{ marginRight: 4 }} />
            <Text style={styles.addReturnButtonText} numberOfLines={1} maxFontSizeMultiplier={1.2}>
              Add Return
            </Text>
          </TouchableOpacity>
        </View>

        {/* Active Trip Information Pill */}
        <View style={styles.tripInfoRow}>
          <View
            style={[
              styles.tripInfoPill,
              {
                backgroundColor: hasActiveTrip ? (isDark ? "#064e3b" : "#d1fae5") : (isDark ? "#374151" : "#fef2f2"),
                borderColor: hasActiveTrip ? (isDark ? "#059669" : "#a7f3d0") : (isDark ? "#4b5563" : "#fecaca")
              }
            ]}
          >
            <Truck size={14} color={hasActiveTrip ? theme.leaf : theme.danger} style={{ marginRight: 6 }} />
            <Text
              style={[
                styles.tripInfoText,
                { color: hasActiveTrip ? (isDark ? "#6ee7b7" : "#047857") : (isDark ? "#fca5a5" : "#b91c1c") }
              ]}
              numberOfLines={1}
            >
              {hasActiveTrip
                ? `Trip #${tripInfo?.tripNo || activeTripData?.tripId || "Active"} · ${tripInfo?.route || "Active Route"}`
                : "No Active Trip Session"}
            </Text>
          </View>
        </View>
      </View>

      <ScrollView
        contentContainerStyle={[
          styles.scrollContent,
          { paddingHorizontal: horizontalPadding },
          isTablet && { maxWidth: contentMaxWidth ?? 960, alignSelf: "center", width: "100%" }
        ]}
        keyboardShouldPersistTaps="handled"
        refreshControl={
          <RefreshControl
            refreshing={isRefetchingReturns}
            onRefresh={onRefresh}
            colors={[theme.primary]}
          />
        }
      >
        {/* 2. Two KPI Cards (Derived from Authoritative Trip Returns Data) */}
        <View style={[styles.kpiGrid, isSmallPhone && { flexDirection: "column" }]}>
          {/* Card 1: Collected Return Units */}
          <Card style={[styles.kpiCard, { borderLeftColor: theme.leaf }]}>
            <View style={styles.kpiIconRow}>
              <Text style={[styles.kpiLabel, { color: theme.textSecondary }]} numberOfLines={1} maxFontSizeMultiplier={1.2}>
                Collected Units
              </Text>
              <Package size={18} color={theme.leaf} />
            </View>
            <Text
              style={[styles.kpiValue, { color: theme.textPrimary }]}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.8}
              maxFontSizeMultiplier={1.25}
            >
              {totalUnits}
            </Text>
            <Text style={[styles.kpiSub, { color: theme.textMuted }]} numberOfLines={1} maxFontSizeMultiplier={1.2}>
              {hasActiveTrip ? "Physically collected on trip" : "Start a trip to collect"}
            </Text>
          </Card>

          {/* Card 2: Total Return Value */}
          <Card style={[styles.kpiCard, { borderLeftColor: theme.clay }]}>
            <View style={styles.kpiIconRow}>
              <Text style={[styles.kpiLabel, { color: theme.textSecondary }]} numberOfLines={1} maxFontSizeMultiplier={1.2}>
                Total Return Value
              </Text>
              <Coins size={18} color={theme.clay} />
            </View>
            <Text
              style={[styles.kpiValue, { color: theme.clay }]}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={0.78}
              maxFontSizeMultiplier={1.25}
            >
              {formatCurrency(totalValue)}
            </Text>
            <Text style={[styles.kpiSub, { color: theme.textMuted }]} numberOfLines={1} maxFontSizeMultiplier={1.2}>
              {hasActiveTrip ? "At agreed return rates" : "Customer billing rate"}
            </Text>
          </Card>
        </View>

        {/* Condition Breakdown Strip (Active Trip Only) */}
        {hasActiveTrip && totalUnits > 0 && (
          <View style={[styles.breakdownStrip, { backgroundColor: theme.surface, borderColor: theme.border }]}>
            <View style={styles.breakdownItem}>
              <Badge label={`Resellable: ${conditionBreakdown.resellable}`} variant="leaf" size="sm" />
            </View>
            <View style={styles.breakdownItem}>
              <Badge label={`Damaged: ${conditionBreakdown.damaged}`} variant="warning" size="sm" />
            </View>
            <View style={styles.breakdownItem}>
              <Badge label={`Expired: ${conditionBreakdown.expired}`} variant="danger" size="sm" />
            </View>
          </View>
        )}

        {/* 3. Search Bar & Source Filter (Active Trip Only) */}
        {hasActiveTrip && (
          <>
            <View style={[styles.searchBox, { backgroundColor: theme.surface, borderColor: theme.border }]}>
              <Search size={16} color={theme.textMuted} style={{ marginRight: 8 }} />
              <TextInput
                style={[styles.searchInput, { color: theme.textPrimary }]}
                placeholder="Search returns by product, invoice, order, or customer..."
                placeholderTextColor={theme.textMuted}
                value={searchQuery}
                onChangeText={setSearchQuery}
                returnKeyType="search"
              />
              {searchQuery.length > 0 && (
                <TouchableOpacity onPress={() => setSearchQuery("")} style={{ padding: 4 }}>
                  <Text style={{ fontSize: Typography.xs, color: theme.textMuted, fontWeight: "700" }}>Clear</Text>
                </TouchableOpacity>
              )}
            </View>

            <View style={styles.sourceFilterRow}>
              {(
                [
                  { key: "all", label: "All Sources" },
                  { key: "direct", label: "Direct" },
                  { key: "booking", label: "Booking" },
                  { key: "delivery", label: "Delivery" }
                ] as { key: SourceFilter; label: string }[]
              ).map((tab) => {
                const isSelected = sourceFilter === tab.key;
                return (
                  <TouchableOpacity
                    key={tab.key}
                    style={[
                      styles.sourceChip,
                      {
                        backgroundColor: isSelected ? theme.primary : theme.surface,
                        borderColor: isSelected ? theme.primary : theme.border
                      }
                    ]}
                    onPress={() => setSourceFilter(tab.key)}
                    activeOpacity={0.8}
                  >
                    <Text
                      style={[
                        styles.sourceChipText,
                        { color: isSelected ? "#ffffff" : theme.textSecondary }
                      ]}
                    >
                      {tab.label}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>
          </>
        )}

        {/* 4. Active Trip Returns Content */}
        {isTripLoading && !activeTrip ? (
          /* Checking Active Trip State */
          <Card style={styles.emptyCard}>
            <ActivityIndicator size="large" color={theme.primary} style={{ marginBottom: 12 }} />
            <Text style={[styles.emptyTitle, { color: theme.textPrimary }]}>
              Checking Active Trip...
            </Text>
            <Text style={[styles.emptySubtitle, { color: theme.textSecondary }]}>
              Verifying your current route trip session
            </Text>
          </Card>
        ) : !hasActiveTrip ? (
          /* Gated Empty State: NO ACTIVE TRIP */
          <Card style={styles.noTripCard}>
            <View style={[styles.noTripIconCircle, { backgroundColor: isDark ? "#374151" : "#fef2f2" }]}>
              <AlertCircle size={36} color={isDark ? "#f87171" : "#ef4444"} />
            </View>
            <Text style={[styles.noTripTitle, { color: theme.textPrimary }]}>
              Active Trip Required
            </Text>
            <Text style={[styles.noTripDesc, { color: theme.textSecondary }]}>
              An active delivery trip session is required to record or view trip returns. Start your route trip to begin collecting returns.
            </Text>
            <Button
              title="Start Delivery Trip"
              variant="primary"
              size="md"
              icon={<Truck size={16} color="#ffffff" />}
              onPress={() => router.push("/trips/start" as any)}
              style={{ marginTop: Spacing.lg, width: "100%", maxWidth: 260 }}
            />
          </Card>
        ) : isErrorReturns ? (
          /* Explicit Error State: API FAILED */
          <Card style={styles.noTripCard}>
            <View style={[styles.noTripIconCircle, { backgroundColor: isDark ? "#450a0a" : "#fef2f2" }]}>
              <AlertCircle size={36} color={isDark ? "#f87171" : "#ef4444"} />
            </View>
            <Text style={[styles.noTripTitle, { color: theme.textPrimary }]}>
              Unable to Load Trip Returns
            </Text>
            <Text style={[styles.noTripDesc, { color: theme.textSecondary }]}>
              {getErrorMessage(returnsError)}
            </Text>
            <Button
              title="Retry Loading Returns"
              variant="primary"
              size="md"
              icon={<RotateCcw size={16} color="#ffffff" />}
              onPress={() => refetchReturns()}
              style={{ marginTop: Spacing.lg, width: "100%", maxWidth: 260 }}
            />
          </Card>
        ) : isLoadingReturns && (!tripReturns || tripReturns.length === 0) ? (
          /* Loading State: Fetching Returns */
          <Card style={styles.emptyCard}>
            <ActivityIndicator size="large" color={theme.primary} style={{ marginBottom: 12 }} />
            <Text style={[styles.emptyTitle, { color: theme.textPrimary }]}>
              Loading Trip Returns...
            </Text>
            <Text style={[styles.emptySubtitle, { color: theme.textSecondary }]}>
              Fetching returns for Trip #{tripInfo?.tripNo || "Active"}
            </Text>
          </Card>
        ) : filteredReturns.length === 0 ? (
          /* Empty State: ACTIVE TRIP HAS NO RETURNS YET */
          <Card style={styles.emptyCard}>
            <RotateCcw size={38} color={theme.textMuted} style={{ marginBottom: 12 }} />
            <Text style={[styles.emptyTitle, { color: theme.textPrimary }]}>
              {searchQuery.trim() || sourceFilter !== "all"
                ? "No Matching Returns"
                : "No Returns Collected on This Trip"}
            </Text>
            <Text style={[styles.emptySubtitle, { color: theme.textSecondary }]}>
              {searchQuery.trim() || sourceFilter !== "all"
                ? "No return records match your active search or source filter."
                : `No customer returns have been collected for Trip #${tripInfo?.tripNo || "Active"} yet. Tap '+ Add Return' or collect returns during order booking or delivery.`}
            </Text>
            {!searchQuery.trim() && sourceFilter === "all" && (
              <Button
                title="+ Add Return from Customer"
                variant="primary"
                size="md"
                onPress={handleAddReturn}
                style={{ marginTop: Spacing.md }}
              />
            )}
          </Card>
        ) : (
          /* Compact Active Trip Returns List */
          <View style={styles.returnsListContainer}>
            <View style={styles.resultsCountRow}>
              <Text style={[styles.resultsCountText, { color: theme.textSecondary }]}>
                {filteredReturns.length} return slip(s) · {totalUnits} units collected
              </Text>
            </View>

            {filteredReturns.map((ret) => {
              const customerName = (ret.customer as any)?.name || "Walk-in Customer";
              const customerCode = (ret.customer as any)?.code || (ret.customer ? "CUST" : "WALK-IN");
              const effectiveSource =
                ret.returnSource ||
                ret.source ||
                (ret.orderId && !ret.saleId ? "booking" : ret.orderNo || ret.orderId || ret.saleId ? "delivery" : "direct");
              const orderNoDisplay = ret.orderNo || (ret.orderId as any)?.orderNo;

              return (
                <Card key={ret._id || ret.id} style={styles.compactReturnCard}>
                  {/* Card Header: Customer & Source */}
                  <View style={styles.cardHeaderRow}>
                    <View style={{ flex: 1, marginRight: Spacing.sm }}>
                      <Text style={[styles.customerNameText, { color: theme.textPrimary }]} numberOfLines={1}>
                        {customerName}
                      </Text>
                      <View style={styles.metaBadgeRow}>
                        <Text style={[styles.customerCodeText, { color: theme.textMuted }]}>
                          {customerCode}
                        </Text>
                        <Text style={[styles.timestampDot, { color: theme.textMuted }]}>·</Text>
                        <Text style={[styles.invoiceNoText, { color: theme.textSecondary }]}>
                          {ret.invoiceNo}
                        </Text>
                        {orderNoDisplay ? (
                          <>
                            <Text style={[styles.timestampDot, { color: theme.textMuted }]}>·</Text>
                            <View style={[styles.orderPill, { backgroundColor: isDark ? "#1e293b" : "#f1f5f9" }]}>
                              <Text style={[styles.orderPillText, { color: theme.primary }]}>
                                {orderNoDisplay}
                              </Text>
                            </View>
                          </>
                        ) : null}
                      </View>
                    </View>

                    <View style={{ alignItems: "flex-end", maxWidth: "45%" }}>
                      <Text
                        style={[styles.slipTotal, { color: theme.clay }]}
                        numberOfLines={1}
                        adjustsFontSizeToFit
                        minimumFontScale={0.8}
                        maxFontSizeMultiplier={1.25}
                      >
                        {formatCurrency(ret.returnTotal)}
                      </Text>
                      <View style={{ marginTop: 4, flexDirection: "row", flexWrap: "wrap", justifyContent: "flex-end", gap: 4 }}>
                        {renderSourceBadge(effectiveSource, orderNoDisplay)}
                        {renderHandoverBadge(ret.handoverStatus || ret.warehouseStatus)}
                      </View>
                    </View>
                  </View>

                  {/* Product Rows Box */}
                  <View style={styles.productRowsBox}>
                    {(ret.items || []).map((item, idx) => {
                      const itemTotal = item.returnTotal || item.quantity * item.returnPrice;
                      return (
                        <TouchableOpacity
                          key={`${item.itemCode}-${idx}`}
                          style={[
                            styles.compactItemRow,
                            { backgroundColor: isDark ? "#1e293b" : "#f8fafc", borderColor: theme.border }
                          ]}
                          onPress={() => handleOpenDetail(ret, item.itemCode)}
                          activeOpacity={0.8}
                        >
                          <View style={{ flex: 1, marginRight: Spacing.sm }}>
                            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                              <Text style={[styles.itemCodeBadge, { backgroundColor: theme.border, color: theme.textSecondary }]}>
                                {item.itemCode}
                              </Text>
                              <Text style={[styles.itemNameText, { color: theme.textPrimary }]} numberOfLines={1}>
                                {item.itemName}
                              </Text>
                            </View>

                            <View style={[styles.metaBadgeRow, styles.itemFinancialRow]}>
                              <Text style={[styles.itemQuantityText, { color: theme.textPrimary, fontWeight: "700" }]}>
                                Qty: {item.quantity}
                              </Text>
                              <Text style={[styles.timestampDot, { color: theme.textMuted }]}>·</Text>
                              <Text style={[styles.itemDetailText, { color: theme.textSecondary }]}>
                                Rate: {formatCurrency(item.returnPrice)}
                              </Text>
                              <Text style={[styles.timestampDot, { color: theme.textMuted }]}>·</Text>
                              <Text style={[styles.itemDetailText, { color: theme.clay, fontWeight: "600" }]}>
                                Total: {formatCurrency(itemTotal)}
                              </Text>
                            </View>

                            {item.reason ? (
                              <Text style={[styles.itemReasonText, { color: theme.textMuted }]} numberOfLines={1}>
                                Reason: {item.reason}
                              </Text>
                            ) : null}
                          </View>

                          <View style={styles.itemBadgeStack}>
                            {renderConditionBadge(item.condition)}
                            {renderItemStatusBadge(item, ret)}
                          </View>
                        </TouchableOpacity>
                      );
                    })}
                  </View>

                  {/* Card Bottom CTA */}
                  <TouchableOpacity
                    style={[styles.cardFooterBar, { borderTopColor: theme.border }]}
                    onPress={() => handleOpenDetail(ret)}
                    activeOpacity={0.7}
                  >
                    <Text style={[styles.cardFooterText, { color: theme.primary }]}>
                      View Full Details →
                    </Text>
                  </TouchableOpacity>
                </Card>
              );
            })}
          </View>
        )}
      </ScrollView>

      {/* Full 8-Point Audit Detail Modal */}
      <ReturnDetailModal
        visible={detailModalVisible}
        onClose={() => setDetailModalVisible(false)}
        returnRecord={selectedReturn}
        selectedItemCode={selectedItemCode}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1
  },
  headerContainer: {
    paddingHorizontal: Spacing.base,
    paddingTop: Spacing.md,
    paddingBottom: Spacing.sm,
    borderBottomWidth: 1
  },
  headerTopRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between"
  },
  headerTitle: {
    fontSize: Typography.xl,
    fontWeight: "800",
    letterSpacing: -0.3
  },
  headerSubtitle: {
    fontSize: Typography.xs,
    marginTop: 2
  },
  addReturnButton: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.sm,
    borderRadius: BorderRadius.lg,
    elevation: 2
  },
  addReturnButtonText: {
    color: "#ffffff",
    fontWeight: "700",
    fontSize: Typography.xs
  },
  tripInfoRow: {
    marginTop: Spacing.sm
  },
  tripInfoPill: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: Spacing.md,
    paddingVertical: 6,
    borderRadius: BorderRadius.full,
    borderWidth: 1,
    alignSelf: "flex-start"
  },
  tripInfoText: {
    fontSize: Typography.xs,
    fontWeight: "700"
  },
  scrollContent: {
    padding: Spacing.base,
    paddingBottom: Spacing.xxl
  },
  kpiGrid: {
    flexDirection: "row",
    gap: Spacing.sm,
    marginBottom: Spacing.sm
  },
  kpiCard: {
    flex: 1,
    padding: Spacing.md,
    borderLeftWidth: 4
  },
  kpiIconRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 4
  },
  kpiLabel: {
    fontSize: 11,
    fontWeight: "600"
  },
  kpiValue: {
    fontSize: Typography.xl,
    fontWeight: "800",
    marginTop: 2
  },
  kpiSub: {
    fontSize: 10,
    marginTop: 2
  },
  breakdownStrip: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: Spacing.xs,
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.sm,
    borderRadius: BorderRadius.lg,
    borderWidth: 1,
    marginBottom: Spacing.sm
  },
  breakdownItem: {
    marginRight: 2
  },
  searchBox: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: Spacing.md,
    borderRadius: BorderRadius.lg,
    borderWidth: 1,
    height: 42,
    marginBottom: Spacing.sm
  },
  searchInput: {
    flex: 1,
    fontSize: Typography.sm
  },
  sourceFilterRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: Spacing.xs,
    marginBottom: Spacing.base
  },
  sourceChip: {
    paddingHorizontal: Spacing.md,
    paddingVertical: 6,
    borderRadius: BorderRadius.full,
    borderWidth: 1
  },
  sourceChipText: {
    fontSize: Typography.xs,
    fontWeight: "700"
  },
  noTripCard: {
    alignItems: "center",
    padding: Spacing.xl,
    marginVertical: Spacing.lg
  },
  noTripIconCircle: {
    width: 68,
    height: 68,
    borderRadius: 34,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: Spacing.md
  },
  noTripTitle: {
    fontSize: Typography.lg,
    fontWeight: "800",
    marginBottom: 4
  },
  noTripDesc: {
    fontSize: Typography.sm,
    textAlign: "center",
    lineHeight: 20,
    maxWidth: 320
  },
  emptyCard: {
    alignItems: "center",
    padding: Spacing.xl,
    marginVertical: Spacing.md
  },
  emptyTitle: {
    fontSize: Typography.base,
    fontWeight: "700"
  },
  emptySubtitle: {
    fontSize: Typography.xs,
    textAlign: "center",
    marginTop: 4,
    lineHeight: 18,
    maxWidth: 300
  },
  returnsListContainer: {
    gap: Spacing.md
  },
  resultsCountRow: {
    marginBottom: Spacing.xs
  },
  resultsCountText: {
    fontSize: Typography.xs,
    fontWeight: "600"
  },
  compactReturnCard: {
    padding: Spacing.md,
    borderRadius: BorderRadius.lg
  },
  cardHeaderRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-start",
    marginBottom: Spacing.sm
  },
  customerNameText: {
    fontSize: Typography.base,
    fontWeight: "800",
    marginBottom: 2
  },
  customerCodeText: {
    fontSize: 11,
    fontWeight: "700"
  },
  invoiceNoText: {
    fontSize: 11,
    fontWeight: "500"
  },
  metaBadgeRow: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    marginTop: 2
  },
  orderPill: {
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 4
  },
  orderPillText: {
    fontSize: 10,
    fontWeight: "700"
  },
  timestampDot: {
    marginHorizontal: 4,
    fontSize: 10
  },
  slipTotal: {
    fontSize: Typography.base,
    fontWeight: "800"
  },
  productRowsBox: {
    gap: Spacing.xs,
    marginBottom: Spacing.xs
  },
  compactItemRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
    padding: Spacing.sm,
    borderRadius: BorderRadius.md,
    borderWidth: 1
  },
  itemBadgeStack: {
    alignItems: "flex-end",
    gap: 4,
    paddingTop: 2
  },
  itemCodeBadge: {
    fontSize: 10,
    fontWeight: "700",
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 4
  },
  itemNameText: {
    fontSize: Typography.xs,
    fontWeight: "600",
    flex: 1
  },
  itemDetailText: {
    fontSize: 11
  },
  itemFinancialRow: {
    marginTop: 3
  },
  itemQuantityText: {
    fontSize: 11
  },
  itemReasonText: {
    fontSize: 10,
    marginTop: 2,
    fontStyle: "italic"
  },
  cardFooterBar: {
    borderTopWidth: 1,
    paddingTop: Spacing.sm,
    marginTop: Spacing.xs,
    alignItems: "center"
  },
  cardFooterText: {
    fontSize: Typography.xs,
    fontWeight: "700"
  }
});
