import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  TouchableOpacity,
  View
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useQuery } from "@tanstack/react-query";
import {
  AlertCircle,
  Banknote,
  ChevronRight,
  FileCheck,
  FileText,
  Package,
  Plus,
  Receipt,
  Search,
  ShoppingCart,
  Truck,
  X
} from "lucide-react-native";
import { fetchSales } from "../../src/api/sales";
import { fetchOrders } from "../../src/api/orders";
import { Order, Sale } from "../../src/types";
import { Input } from "../../src/components/common/Input";
import { Card } from "../../src/components/common/Card";
import { Badge } from "../../src/components/common/Badge";
import { InvoiceReceiptModal } from "../../src/components/pos/InvoiceReceiptModal";
import { OrderDeliveryModal } from "../../src/components/pos/OrderDeliveryModal";
import { OrderCancellationModal } from "../../src/components/pos/OrderCancellationModal";
import { useResponsive } from "../../src/hooks/useResponsive";
import { BorderRadius, Colors, Spacing, Typography } from "../../src/theme/colors";
import { useAuthStore } from "../../src/store/authStore";
import { salesRepository } from "../../src/database/repositories/salesRepository";
import { cacheManager } from "../../src/database/cacheManager";
import { syncMetadataRepository } from "../../src/database/repositories/syncMetadataRepository";
import { useNetworkStatus } from "../../src/hooks/useNetworkStatus";
import { LastSyncedLabel } from "../../src/components/common/LastSyncedLabel";
import { assertOnline } from "../../src/utils/networkGuard";
import { offlineOrderService } from "../../src/services/offlineOrderService";

type TabMode = "sales" | "orders";

const formatLKR = (val?: number) =>
  `Rs. ${Number(val || 0).toLocaleString("en-LK", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  })}`;

const formatTime = (iso?: string) => {
  if (!iso) return "-";
  return new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
};

export default function SalesScreen() {
  const router = useRouter();
  const { tab } = useLocalSearchParams<{ tab?: string }>();
  const { isTablet, contentMaxWidth } = useResponsive();
  const user = useAuthStore((state) => state.user);
  const { isOffline, isServerUnavailable } = useNetworkStatus();
  const isOfflineMode = isOffline || isServerUnavailable;

  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);

  const refreshSyncMetadata = useCallback(async () => {
    if (user?.id) {
      const meta = await syncMetadataRepository.getLastSync(user.id, "sales");
      setLastSyncedAt(meta?.lastSyncedAt || null);
    }
  }, [user?.id]);

  useEffect(() => {
    refreshSyncMetadata();
  }, [refreshSyncMetadata]);

  const [tabMode, setTabMode] = useState<TabMode>(
    tab === "invoices" || tab === "sales" ? "sales" : "orders"
  );

  useEffect(() => {
    if (tab === "invoices" || tab === "sales") {
      setTabMode("sales");
    } else if (tab === "orders") {
      setTabMode("orders");
    }
  }, [tab]);
  const [search, setSearch] = useState("");
  const [selectedReceiptSale, setSelectedReceiptSale] = useState<Sale | null>(null);
  const [selectedReceiptOrder, setSelectedReceiptOrder] = useState<Order | null>(null);
  const [orderToDeliver, setOrderToDeliver] = useState<Order | null>(null);
  const [orderToCancel, setOrderToCancel] = useState<Order | null>(null);
  const [unsyncedDraftsCount, setUnsyncedDraftsCount] = useState(0);

  const checkUnsyncedDrafts = useCallback(async () => {
    if (user?.id) {
      try {
        const count = await offlineOrderService.getPendingDraftsCount(user.id);
        setUnsyncedDraftsCount(count);
      } catch {
        setUnsyncedDraftsCount(0);
      }
    }
  }, [user?.id]);

  useEffect(() => {
    checkUnsyncedDrafts();
  }, [checkUnsyncedDrafts, tabMode]);

  // 1. Fetch Sales with SQLite fallback & caching
  const {
    data: sales = [],
    isLoading: isLoadingSales,
    isError: isSalesError,
    error: salesError,
    refetch: refetchSales,
    isRefetching: isRefetchingSales
  } = useQuery<Sale[]>({
    queryKey: ["sales-history"],
    queryFn: async () => {
      try {
        const remote = await fetchSales();
        if (user?.id && remote.length > 0) {
          await cacheManager.cacheSales(user.id, remote);
          await refreshSyncMetadata();
        }
        return remote;
      } catch (err) {
        if (user?.id) {
          const cached = await salesRepository.getSales(user.id);
          if (cached.length > 0) {
            await refreshSyncMetadata();
            return cached;
          }
        }
        throw err;
      }
    },
    staleTime: 2 * 60 * 1000
  });

  // 2. Fetch Orders
  const {
    data: orders = [],
    isLoading: isLoadingOrders,
    isError: isOrdersError,
    error: ordersError,
    refetch: refetchOrders,
    isRefetching: isRefetchingOrders
  } = useQuery<Order[]>({
    queryKey: ["orders"],
    queryFn: fetchOrders,
    staleTime: 2 * 60 * 1000
  });

  const onRefresh = useCallback(async () => {
    await Promise.all([refetchSales(), refetchOrders(), checkUnsyncedDrafts()]);
  }, [refetchSales, refetchOrders, checkUnsyncedDrafts]);

  const isRefetching = isRefetchingSales || isRefetchingOrders;

  // Filter Sales
  const filteredSales = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return sales;
    return sales.filter((s) => {
      const custName = typeof s.customer === "object" ? s.customer?.name : "";
      return (
        s.invoiceNo?.toLowerCase().includes(q) ||
        (custName && custName.toLowerCase().includes(q))
      );
    });
  }, [sales, search]);

  // Filter Orders
  const filteredOrders = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return orders;
    return orders.filter((o) => {
      const custName = o.customer?.name || "";
      return (
        o.orderNo?.toLowerCase().includes(q) ||
        custName.toLowerCase().includes(q)
      );
    });
  }, [orders, search]);

  const pendingOrdersCount = orders.filter((o) => o.orderStatus === "pending_delivery").length;

  // Exclude cancelled sales from active shift totals (both live and cached)
  const activeSalesSummary = useMemo(() => {
    let activeCount = 0;
    let cancelledCount = 0;
    let netSales = 0;
    let collectedTotal = 0;

    sales.forEach((s) => {
      const isCancelled = s.status === "cancelled" || s.paymentStatus === "cancelled";
      if (isCancelled) {
        cancelledCount += 1;
        return;
      }
      activeCount += 1;
      netSales += Number(s.netTotal || 0);
      collectedTotal += Math.max(0, Number(s.paidAmount || 0) - Number(s.balance || 0));
    });

    return { activeCount, cancelledCount, netSales, collectedTotal };
  }, [sales]);

  return (
    <SafeAreaView edges={["left", "right"]} style={styles.safeArea}>
      <View style={[styles.container, isTablet && { maxWidth: contentMaxWidth ?? 1000, alignSelf: "center", width: "100%" }]}>
        {/* Header */}
        <View style={styles.header}>
          <View style={{ flex: 1, minWidth: 160, marginRight: Spacing.sm }}>
            <Text style={styles.title} numberOfLines={1} maxFontSizeMultiplier={1.2}>
              Field Billing & Orders
            </Text>
            <Text style={styles.subtitle} numberOfLines={1} maxFontSizeMultiplier={1.2}>
              Active route shift receipts and order fulfillment
            </Text>
            <LastSyncedLabel timestamp={lastSyncedAt} />
          </View>

          <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexShrink: 0 }}>
            <TouchableOpacity
              onPress={() => {
                if (isOfflineMode) {
                  assertOnline("Payment Collections");
                  return;
                }
                router.push("/payments/index" as any);
              }}
              style={[styles.paymentsHeaderBtn, isOfflineMode && { opacity: 0.6 }]}
              accessibilityRole="button"
              accessibilityLabel="Payment Collections"
            >
              <Banknote size={15} color={Colors.leafDark} style={{ marginRight: 3 }} />
              <Text style={styles.paymentsHeaderBtnText} numberOfLines={1} maxFontSizeMultiplier={1.15}>
                Payments
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              onPress={() => {
                router.push("/pos/cart" as any);
              }}
              style={styles.newSaleBtn}
              accessibilityRole="button"
              accessibilityLabel="New Sale or Order"
            >
              <Plus size={16} color={Colors.textInverse} style={{ marginRight: 4 }} />
              <Text style={styles.newSaleBtnText} numberOfLines={1} maxFontSizeMultiplier={1.15}>
                {isOfflineMode ? "New Draft" : "New POS"}
              </Text>
            </TouchableOpacity>
          </View>
        </View>

        {/* Offline Notice Banner */}
        {isOfflineMode && (
          <View style={styles.offlineNoticeWrap}>
            <AlertCircle size={15} color="#92400e" style={{ marginRight: 6 }} />
            <Text style={styles.offlineNoticeText}>
              Showing saved records. Live sales and deliveries are disabled offline. Van Order drafts can be prepared and saved locally.
            </Text>
          </View>
        )}

        {/* Unsynced Offline Drafts Notification Banner */}
        {unsyncedDraftsCount > 0 && (
          <TouchableOpacity
            onPress={() => router.push("/orders/offline" as any)}
            style={styles.offlineDraftsBanner}
            activeOpacity={0.8}
          >
            <View style={{ flexDirection: "row", alignItems: "center", flex: 1 }}>
              <Package size={16} color={Colors.clay} style={{ marginRight: 8 }} />
              <Text style={styles.offlineDraftsBannerText}>
                {unsyncedDraftsCount} Offline Order Draft{unsyncedDraftsCount === 1 ? "" : "s"} waiting to sync
              </Text>
            </View>
            <View style={styles.offlineDraftsBannerAction}>
              <Text style={styles.offlineDraftsBannerActionText}>Review & Sync</Text>
              <ChevronRight size={14} color={Colors.clay} />
            </View>
          </TouchableOpacity>
        )}

        {/* Tab Switcher */}
        <View style={styles.tabBar}>
          <Pressable
            onPress={() => setTabMode("orders")}
            style={[styles.tab, tabMode === "orders" && styles.tabActive]}
            accessibilityRole="button"
            accessibilityState={{ selected: tabMode === "orders" }}
          >
            <Truck size={16} color={tabMode === "orders" ? Colors.leaf : Colors.textMuted} style={{ marginRight: 6 }} />
            <Text
              style={[styles.tabText, tabMode === "orders" && styles.tabTextActive]}
              numberOfLines={1}
              maxFontSizeMultiplier={1.2}
            >
              Van Orders ({pendingOrdersCount})
            </Text>
          </Pressable>

          <Pressable
            onPress={() => setTabMode("sales")}
            style={[styles.tab, tabMode === "sales" && styles.tabActive]}
            accessibilityRole="button"
            accessibilityState={{ selected: tabMode === "sales" }}
          >
            <Receipt size={16} color={tabMode === "sales" ? Colors.clay : Colors.textMuted} style={{ marginRight: 6 }} />
            <Text
              style={[styles.tabText, tabMode === "sales" && styles.tabTextActiveClay]}
              numberOfLines={1}
              maxFontSizeMultiplier={1.2}
            >
              Sales Invoices ({activeSalesSummary.activeCount})
            </Text>
          </Pressable>
        </View>

        {/* Search Bar */}
        <Input
          placeholder={
            tabMode === "sales"
              ? "Search invoice no or customer name..."
              : "Search order no or customer name..."
          }
          value={search}
          onChangeText={setSearch}
          leftIcon={<Search size={18} color={Colors.textMuted} />}
          style={{ marginBottom: Spacing.sm }}
        />

        {/* Active Sales Totals Strip (excludes cancelled sales) */}
        {tabMode === "sales" && sales.length > 0 && (
          <View style={styles.salesSummaryStrip}>
            <View style={styles.salesSummaryItem}>
              <Text style={styles.salesSummaryLabel} numberOfLines={1} maxFontSizeMultiplier={1.15}>
                ACTIVE NET SALES
              </Text>
              <Text
                style={styles.salesSummaryVal}
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.78}
                maxFontSizeMultiplier={1.25}
              >
                {formatLKR(activeSalesSummary.netSales)}
              </Text>
            </View>
            <View style={styles.salesSummaryDivider} />
            <View style={styles.salesSummaryItem}>
              <Text style={styles.salesSummaryLabel} numberOfLines={1} maxFontSizeMultiplier={1.15}>
                COLLECTED
              </Text>
              <Text
                style={[styles.salesSummaryVal, { color: Colors.leafDark }]}
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.78}
                maxFontSizeMultiplier={1.25}
              >
                {formatLKR(activeSalesSummary.collectedTotal)}
              </Text>
            </View>
            {activeSalesSummary.cancelledCount > 0 && (
              <>
                <View style={styles.salesSummaryDivider} />
                <View style={styles.salesSummaryItem}>
                  <Text style={styles.salesSummaryLabel} numberOfLines={1} maxFontSizeMultiplier={1.15}>
                    CANCELLED
                  </Text>
                  <Text
                    style={[styles.salesSummaryVal, { color: Colors.danger }]}
                    numberOfLines={1}
                    maxFontSizeMultiplier={1.25}
                  >
                    {activeSalesSummary.cancelledCount}
                  </Text>
                </View>
              </>
            )}
          </View>
        )}

        {/* Sales List Tab */}
        {tabMode === "sales" && (
          isLoadingSales ? (
            <View style={styles.centered}>
              <ActivityIndicator size="large" color={Colors.leaf} />
              <Text style={styles.loadingText}>Loading shift sales...</Text>
            </View>
          ) : isSalesError ? (
            <View style={styles.centered}>
              <AlertCircle size={32} color={Colors.danger} style={{ marginBottom: 8 }} />
              <Text style={styles.errorTitle}>Failed to load sales</Text>
              <Text style={styles.errorMsg}>
                {(salesError as any)?.message || "Please check your network connection."}
              </Text>
            </View>
          ) : (
            <FlatList
              key={`sales-list-${isTablet ? "tablet-2" : "phone-1"}`}
              data={filteredSales}
              keyExtractor={(item) => item._id}
              numColumns={isTablet ? 2 : 1}
              columnWrapperStyle={isTablet ? styles.columnWrapper : undefined}
              contentContainerStyle={styles.listContent}
              keyboardShouldPersistTaps="handled"
              refreshControl={<RefreshControl refreshing={isRefetching} onRefresh={onRefresh} />}
              renderItem={({ item }) => {
                const isCancelled =
                  item.status === "cancelled" || item.paymentStatus === "cancelled";
                const isPaid = !isCancelled && item.paymentStatus === "paid";
                const isCredit = !isCancelled && item.paymentStatus === "credit";
                const custName = typeof item.customer === "object" ? item.customer?.name : "Walk-in Customer";

                return (
                  <TouchableOpacity
                    onPress={() => setSelectedReceiptSale(item)}
                    activeOpacity={0.8}
                    style={isTablet ? { flex: 1, marginHorizontal: Spacing.xs } : undefined}
                  >
                    <Card style={[styles.card, isCancelled && styles.cancelledCard]}>
                      <View style={styles.cardHeader}>
                        <View style={[styles.invoiceRow, { flex: 1, marginRight: Spacing.sm, minWidth: 0 }]}>
                          <Receipt
                            size={16}
                            color={isCancelled ? Colors.danger : Colors.leaf}
                            style={{ marginRight: 6 }}
                          />
                          <Text
                            style={[
                              styles.invoiceNo,
                              { flexShrink: 1 },
                              isCancelled && { color: Colors.textMuted, textDecorationLine: "line-through" }
                            ]}
                            numberOfLines={1}
                            maxFontSizeMultiplier={1.2}
                          >
                            {item.invoiceNo}
                          </Text>
                        </View>
                        <Badge
                          label={isCancelled ? "CANCELLED" : item.paymentStatus.toUpperCase()}
                          variant={
                            isCancelled
                              ? "danger"
                              : isPaid
                              ? "success"
                              : isCredit
                              ? "danger"
                              : "warning"
                          }
                          size="sm"
                        />
                      </View>

                      <View style={styles.bodyRow}>
                        <View style={{ flex: 1, marginRight: Spacing.sm }}>
                          <Text style={styles.customerName} numberOfLines={1}>
                            {custName || "Walk-in Customer"}
                          </Text>
                          <Text style={styles.timeText}>
                            {formatTime(item.createdAt)} • Method: {item.paymentMethod.toUpperCase()}
                          </Text>
                          {isCancelled && item.cancellationReason ? (
                            <Text style={styles.cancelledReasonText} numberOfLines={1}>
                              Cancelled: {item.cancellationReason}
                            </Text>
                          ) : null}
                        </View>

                        <View style={{ alignItems: "flex-end", maxWidth: "46%" }}>
                          <Text
                            style={[
                              styles.netTotal,
                              isCancelled && {
                                color: Colors.textMuted,
                                textDecorationLine: "line-through"
                              }
                            ]}
                            numberOfLines={1}
                            adjustsFontSizeToFit
                            minimumFontScale={0.8}
                            maxFontSizeMultiplier={1.25}
                          >
                            {formatLKR(item.netTotal)}
                          </Text>
                          {!isCancelled && item.dueAmount > 0 && (
                            <Text
                              style={styles.dueText}
                              numberOfLines={1}
                              adjustsFontSizeToFit
                              minimumFontScale={0.8}
                              maxFontSizeMultiplier={1.2}
                            >
                              Due: {formatLKR(item.dueAmount)}
                            </Text>
                          )}
                        </View>
                      </View>
                    </Card>
                  </TouchableOpacity>
                );
              }}
              ListEmptyComponent={
                <View style={styles.emptyContainer}>
                  <Receipt size={48} color={Colors.textMuted} style={{ marginBottom: 12 }} />
                  <Text style={styles.emptyTitle}>No sales recorded yet</Text>
                  <Text style={styles.emptySub}>
                    Invoices billed during this shift will appear here. Tap "New POS" to create one.
                  </Text>
                </View>
              }
            />
          )
        )}

        {/* Orders List Tab */}
        {tabMode === "orders" && (
          isLoadingOrders ? (
            <View style={styles.centered}>
              <ActivityIndicator size="large" color={Colors.leaf} />
              <Text style={styles.loadingText}>Loading van orders...</Text>
            </View>
          ) : isOrdersError ? (
            <View style={styles.centered}>
              <AlertCircle size={32} color={Colors.danger} style={{ marginBottom: 8 }} />
              <Text style={styles.errorTitle}>Failed to load orders</Text>
              <Text style={styles.errorMsg}>
                {(ordersError as any)?.message || "Please check your network connection."}
              </Text>
            </View>
          ) : (
            <FlatList
              key={`orders-list-${isTablet ? "tablet-2" : "phone-1"}`}
              data={filteredOrders}
              keyExtractor={(item) => item._id}
              numColumns={isTablet ? 2 : 1}
              columnWrapperStyle={isTablet ? styles.columnWrapper : undefined}
              contentContainerStyle={styles.listContent}
              keyboardShouldPersistTaps="handled"
              refreshControl={<RefreshControl refreshing={isRefetching} onRefresh={onRefresh} />}
              renderItem={({ item }) => {
                const isPending = item.orderStatus === "pending_delivery";
                const isDelivered = item.orderStatus === "delivered";

                const statusLabel = isPending
                  ? "Pending Packing"
                  : isDelivered
                  ? "Delivered"
                  : "Cancelled";

                const statusVariant = isPending
                  ? "warning"
                  : isDelivered
                  ? "success"
                  : "danger";

                const productCount = item.items.length;
                const totalOrderedUnits = (item.items || []).reduce(
                  (sum, it) => sum + (Number(it.quantity) || 0),
                  0
                );
                const summaryLine = `${productCount} ${productCount === 1 ? "product" : "products"} · ${totalOrderedUnits} ${totalOrderedUnits === 1 ? "unit" : "units"} · ${formatLKR(item.netTotal)}`;

                return (
                  <TouchableOpacity
                    onPress={() => setSelectedReceiptOrder(item)}
                    activeOpacity={0.8}
                    style={isTablet ? { flex: 1, marginHorizontal: Spacing.xs } : undefined}
                  >
                    <Card style={styles.card}>
                      <View style={styles.cardHeader}>
                        <View style={styles.invoiceRow}>
                          <Truck size={16} color={Colors.clay} style={{ marginRight: 6 }} />
                          <Text style={styles.invoiceNo}>{item.orderNo}</Text>
                        </View>
                        <Badge
                          label={statusLabel}
                          variant={statusVariant}
                          size="sm"
                        />
                      </View>

                      <View style={styles.bodyRow}>
                        <View style={{ flex: 1, marginRight: Spacing.sm }}>
                          <Text style={styles.customerName} numberOfLines={1}>
                            {item.customer?.name || "Walk-in Order"}
                          </Text>
                          <Text style={styles.timeText}>
                            {summaryLine}
                          </Text>
                        </View>

                        {isPending && (
                          <View style={styles.orderActionsRow}>
                            <TouchableOpacity
                              style={[styles.cancelActionBtn, isOfflineMode && { opacity: 0.6 }]}
                              onPress={(e) => {
                                e.stopPropagation?.();
                                if (isOfflineMode) {
                                  assertOnline("Order Cancellation");
                                  return;
                                }
                                setOrderToCancel(item);
                              }}
                              activeOpacity={0.8}
                              accessibilityRole="button"
                              accessibilityLabel={`Cancel Order ${item.orderNo}`}
                            >
                              <X size={13} color={Colors.danger} style={{ marginRight: 3 }} />
                              <Text style={styles.cancelActionText}>Cancel Order</Text>
                            </TouchableOpacity>

                            <TouchableOpacity
                              style={[styles.deliverActionBtn, isOfflineMode && { opacity: 0.6 }]}
                              onPress={(e) => {
                                e.stopPropagation?.();
                                if (isOfflineMode) {
                                  assertOnline("Order Delivery");
                                  return;
                                }
                                setOrderToDeliver(item);
                              }}
                              activeOpacity={0.8}
                              accessibilityRole="button"
                              accessibilityLabel={`Deliver Order ${item.orderNo}`}
                            >
                              <FileCheck size={13} color={Colors.textInverse} style={{ marginRight: 3 }} />
                              <Text style={styles.deliverActionText}>Deliver</Text>
                            </TouchableOpacity>
                          </View>
                        )}
                      </View>
                    </Card>
                  </TouchableOpacity>
                );
              }}
              ListEmptyComponent={
                <View style={styles.emptyContainer}>
                  <Truck size={48} color={Colors.textMuted} style={{ marginBottom: 12 }} />
                  <Text style={styles.emptyTitle}>No van orders found</Text>
                  <Text style={styles.emptySub}>
                    Orders booked for field reservation will appear here.
                  </Text>
                </View>
              }
            />
          )
        )}

        {/* View Receipt Modal */}
        {selectedReceiptSale ? (
          <InvoiceReceiptModal
            visible={!!selectedReceiptSale}
            sale={selectedReceiptSale}
            onClose={() => setSelectedReceiptSale(null)}
          />
        ) : null}

        {/* View Order Confirmation Modal */}
        {selectedReceiptOrder ? (
          <InvoiceReceiptModal
            visible={!!selectedReceiptOrder}
            order={selectedReceiptOrder}
            onClose={() => setSelectedReceiptOrder(null)}
          />
        ) : null}

        {/* Deliver Order Modal */}
        {orderToDeliver ? (
          <OrderDeliveryModal
            visible={!!orderToDeliver}
            order={orderToDeliver}
            onClose={() => setOrderToDeliver(null)}
          />
        ) : null}

        {/* Cancel Order Confirmation Modal */}
        {orderToCancel ? (
          <OrderCancellationModal
            visible={!!orderToCancel}
            order={orderToCancel}
            onClose={() => setOrderToCancel(null)}
            onSuccess={() => {
              setOrderToCancel(null);
              refetchOrders();
            }}
          />
        ) : null}
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: Colors.background
  },
  container: {
    flex: 1,
    padding: Spacing.base
  },
  header: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    flexWrap: "wrap",
    gap: Spacing.sm,
    marginBottom: Spacing.md
  },
  title: {
    fontSize: Typography.xl,
    fontWeight: "800",
    color: Colors.ink
  },
  subtitle: {
    fontSize: Typography.xs,
    color: Colors.textSecondary,
    marginTop: 2
  },
  paymentsHeaderBtn: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: Colors.leafLight,
    paddingHorizontal: Spacing.sm,
    paddingVertical: Spacing.xs + 3,
    borderRadius: BorderRadius.md
  },
  paymentsHeaderBtnText: {
    fontSize: Typography.xs,
    fontWeight: "700",
    color: Colors.leafDark
  },
  newSaleBtn: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: Colors.leaf,
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.xs + 3,
    borderRadius: BorderRadius.md
  },
  newSaleBtnText: {
    fontSize: Typography.xs,
    fontWeight: "800",
    color: Colors.textInverse
  },
  tabBar: {
    flexDirection: "row",
    backgroundColor: Colors.surface,
    borderRadius: BorderRadius.lg,
    padding: 3,
    marginBottom: Spacing.md,
    borderWidth: 1,
    borderColor: Colors.border
  },
  tab: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: Spacing.sm,
    borderRadius: BorderRadius.md
  },
  tabActive: {
    backgroundColor: Colors.surfaceSubtle,
    borderWidth: 1,
    borderColor: Colors.border
  },
  tabText: {
    fontSize: Typography.xs,
    fontWeight: "700",
    color: Colors.textMuted
  },
  tabTextActive: {
    color: Colors.leaf
  },
  tabTextActiveClay: {
    color: Colors.clay
  },
  listContent: {
    paddingBottom: Spacing.xl
  },
  columnWrapper: {
    justifyContent: "space-between",
    marginHorizontal: -Spacing.xs
  },
  card: {
    marginBottom: Spacing.sm + 2,
    padding: Spacing.md
  },
  cardHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: Spacing.xs + 2
  },
  invoiceRow: {
    flexDirection: "row",
    alignItems: "center"
  },
  invoiceNo: {
    fontSize: Typography.sm,
    fontWeight: "800",
    color: Colors.ink
  },
  bodyRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    borderTopWidth: 1,
    borderTopColor: Colors.slatewash,
    paddingTop: Spacing.xs + 4
  },
  customerName: {
    fontSize: Typography.sm,
    fontWeight: "700",
    color: Colors.textPrimary
  },
  timeText: {
    fontSize: 10,
    color: Colors.textMuted,
    marginTop: 2
  },
  netTotal: {
    fontSize: Typography.base,
    fontWeight: "800",
    color: Colors.ink
  },
  dueText: {
    fontSize: Typography.xs,
    fontWeight: "700",
    color: Colors.danger,
    marginTop: 1
  },
  orderActionsRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6
  },
  cancelActionBtn: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: Colors.surface,
    borderWidth: 1,
    borderColor: Colors.danger,
    paddingHorizontal: Spacing.sm,
    paddingVertical: Spacing.xs + 2,
    borderRadius: BorderRadius.sm
  },
  cancelActionText: {
    fontSize: Typography.xs,
    fontWeight: "700",
    color: Colors.danger
  },
  deliverActionBtn: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: Colors.clay,
    paddingHorizontal: Spacing.md,
    paddingVertical: Spacing.xs + 2,
    borderRadius: BorderRadius.sm
  },
  deliverActionText: {
    fontSize: Typography.xs,
    fontWeight: "800",
    color: Colors.textInverse
  },
  centered: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: Spacing.xl
  },
  loadingText: {
    fontSize: Typography.sm,
    color: Colors.textSecondary,
    marginTop: Spacing.sm
  },
  errorTitle: {
    fontSize: Typography.base,
    fontWeight: "700",
    color: Colors.danger
  },
  errorMsg: {
    fontSize: Typography.xs,
    color: Colors.textSecondary,
    textAlign: "center",
    marginTop: 4
  },
  emptyContainer: {
    alignItems: "center",
    justifyContent: "center",
    padding: Spacing.xxl
  },
  emptyTitle: {
    fontSize: Typography.base,
    fontWeight: "700",
    color: Colors.textPrimary
  },
  emptySub: {
    fontSize: Typography.xs,
    color: Colors.textMuted,
    textAlign: "center",
    marginTop: 4,
    maxWidth: 260
  },
  offlineNoticeWrap: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#fef3c7",
    borderWidth: 1,
    borderColor: "#fde68a",
    borderRadius: BorderRadius.md,
    paddingHorizontal: Spacing.sm + 2,
    paddingVertical: Spacing.xs + 2,
    marginBottom: Spacing.sm
  },
  offlineNoticeText: {
    flex: 1,
    fontSize: Typography.xs,
    color: "#92400e",
    fontWeight: "600",
    lineHeight: 16
  },
  offlineDraftsBanner: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#fff7ed",
    borderWidth: 1,
    borderColor: "#fed7aa",
    borderRadius: BorderRadius.md,
    paddingHorizontal: Spacing.sm + 4,
    paddingVertical: Spacing.sm,
    marginBottom: Spacing.sm
  },
  offlineDraftsBannerText: {
    fontSize: Typography.xs,
    fontWeight: "700",
    color: Colors.ink
  },
  salesSummaryStrip: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: Colors.surface,
    borderWidth: 1,
    borderColor: Colors.border,
    borderRadius: BorderRadius.lg,
    paddingVertical: Spacing.sm,
    paddingHorizontal: Spacing.sm,
    marginBottom: Spacing.sm
  },
  salesSummaryItem: {
    flex: 1,
    alignItems: "center"
  },
  salesSummaryDivider: {
    width: 1,
    height: 26,
    backgroundColor: Colors.slatewash
  },
  salesSummaryLabel: {
    fontSize: 9,
    fontWeight: "800",
    color: Colors.textMuted,
    letterSpacing: 0.4
  },
  salesSummaryVal: {
    fontSize: Typography.xs,
    fontWeight: "800",
    color: Colors.ink,
    marginTop: 2
  },
  cancelledCard: {
    borderColor: "#fca5a5",
    backgroundColor: "#fef2f2"
  },
  cancelledReasonText: {
    fontSize: 10,
    color: Colors.danger,
    fontWeight: "600",
    marginTop: 2
  },
  offlineDraftsBannerAction: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#ffedd5",
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: BorderRadius.sm
  },
  offlineDraftsBannerActionText: {
    fontSize: Typography.xs - 1,
    fontWeight: "700",
    color: Colors.clay,
    marginRight: 2
  }
});
