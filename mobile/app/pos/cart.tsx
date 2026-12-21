import React, { useEffect, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View
} from "react-native";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  CheckCircle,
  Edit3,
  FileText,
  Lock,
  Plus,
  RotateCcw,
  ShoppingBag,
  Store,
  Trash2,
  UserCheck,
  Users
} from "lucide-react-native";
import { useCartStore } from "../../src/store/cartStore";
import { useTripStore } from "../../src/store/tripStore";
import { fetchProducts } from "../../src/api/products";
import { createSale } from "../../src/api/sales";
import { createOrder } from "../../src/api/orders";
import { Order, PaymentMethod, Product, ReturnItem, Sale } from "../../src/types";
import { CartItemRow } from "../../src/components/pos/CartItemRow";
import { CustomerSelectorModal } from "../../src/components/pos/CustomerSelectorModal";
import { PaymentMethodPicker } from "../../src/components/pos/PaymentMethodPicker";
import { InvoiceReceiptModal } from "../../src/components/pos/InvoiceReceiptModal";
import { MarketReturnModal } from "../../src/components/pos/MarketReturnModal";
import { ChequeDetailsForm } from "../../src/components/payments/ChequeDetailsForm";
import { Badge } from "../../src/components/common/Badge";
import { Button } from "../../src/components/common/Button";
import { useResponsive } from "../../src/hooks/useResponsive";
import { BorderRadius, Colors, Spacing, Typography } from "../../src/theme/colors";
import { assertOnline } from "../../src/utils/networkGuard";
import { validateChequeDetails } from "../../src/utils/validation";
import { parseCreditLimitError } from "../../src/utils/creditLimitError";
import { useAuthStore } from "../../src/store/authStore";
import { useNetworkStatus } from "../../src/hooks/useNetworkStatus";
import { offlineOrderService } from "../../src/services/offlineOrderService";
import { getLocalDateString } from "../../src/utils/date";

const getTodayDateString = () => getLocalDateString();

const formatLKR = (val?: number) =>
  `Rs. ${Number(val || 0).toLocaleString("en-LK", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  })}`;

export default function CartScreen() {
  const router = useRouter();
  const { mode } = useLocalSearchParams<{ mode?: string }>();
  const queryClient = useQueryClient();
  const { activeTrip } = useTripStore();
  const insets = useSafeAreaInsets();
  const { isTablet, isLargeTablet, isLandscape, contentMaxWidth } = useResponsive();
  const isSplitLayout = isTablet && (isLandscape || isLargeTablet);
  const user = useAuthStore((state) => state.user);
  const { isOffline, isServerUnavailable } = useNetworkStatus();
  const isOfflineMode = isOffline || isServerUnavailable;

  // Cart Store State
  const {
    items,
    returns,
    selectedCustomer,
    transactionMode,
    paymentMethod,
    paidAmount,
    discount,
    discountPercent,
    editingDraftId,
    editingDraftIdempotencyKey,
    editingDraftCheque,
    incrementQuantity,
    decrementQuantity,
    updateQuantity,
    removeItem,
    addReturnItem,
    updateReturnItem,
    removeReturnItem,
    clearReturns,
    clearCart,
    setSelectedCustomer,
    setTransactionMode,
    setPaymentMethod,
    setPaidAmount,
    setDiscount,
    setDiscountPercent,
    getTotalQuantity,
    getSubtotal,
    getReturnTotal,
    getBaseTotal,
    getDiscountAmount,
    getNetTotal,
    getDueAmount,
    getBalance,
    hasStockWarning,
    hasPricingWarning,
    validateCheckout,
    syncProductStock
  } = useCartStore();

  // Always default to Book Van Order when cart opens (unless explicitly passed ?mode=sale)
  useEffect(() => {
    if (mode === "sale") {
      setTransactionMode("sale");
    } else {
      setTransactionMode("order");
    }
  }, [mode, setTransactionMode]);

  // If offline, lock to Van Order mode
  useEffect(() => {
    if (isOfflineMode && transactionMode === "sale") {
      setTransactionMode("order");
    }
  }, [isOfflineMode, transactionMode, setTransactionMode]);

  // Sync latest product stock from backend to catch real-time stock changes
  const { data: latestProducts = [] } = useQuery<Product[]>({
    queryKey: ["products"],
    queryFn: fetchProducts,
    staleTime: 30 * 1000
  });

  useEffect(() => {
    if (latestProducts.length > 0) {
      syncProductStock(latestProducts);
    }
  }, [latestProducts, syncProductStock]);

  // Local UI State
  const [customerModalVisible, setCustomerModalVisible] = useState(false);
  const [paidInputStr, setPaidInputStr] = useState(String(paidAmount || ""));
  const [discountPercentStr, setDiscountPercentStr] = useState(
    discountPercent > 0 ? String(discountPercent) : ""
  );
  const [confirmedSale, setConfirmedSale] = useState<Sale | null>(null);
  const [confirmedOrder, setConfirmedOrder] = useState<Order | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Market Returns Modal State
  const [marketReturnModalVisible, setMarketReturnModalVisible] = useState(false);
  const [editingReturnIndex, setEditingReturnIndex] = useState<number | null>(null);
  const [editingReturnItem, setEditingReturnItem] = useState<ReturnItem | null>(null);

  // Cheque Details State
  const [chequeNo, setChequeNo] = useState("");
  const [bankName, setBankName] = useState("");
  const [chequeDate, setChequeDate] = useState(getTodayDateString());
  const [chequeNoError, setChequeNoError] = useState<string | null>(null);
  const [bankNameError, setBankNameError] = useState<string | null>(null);
  const [chequeDateError, setChequeDateError] = useState<string | null>(null);

  useEffect(() => {
    if (editingDraftCheque) {
      setChequeNo(editingDraftCheque.chequeNo || "");
      setBankName(editingDraftCheque.chequeBank || "");
      setChequeDate(editingDraftCheque.chequeDate || getTodayDateString());
    }
  }, [editingDraftCheque]);

  const resetChequeDetails = () => {
    setChequeNo("");
    setBankName("");
    setChequeDate(getTodayDateString());
    setChequeNoError(null);
    setBankNameError(null);
    setChequeDateError(null);
  };

  const renderChequeDetailsSection = () => {
    if (paymentMethod !== "cheque") return null;
    return (
      <ChequeDetailsForm
        chequeNo={chequeNo}
        onChangeChequeNo={(val) => {
          setChequeNo(val);
          if (chequeNoError) setChequeNoError(null);
        }}
        bankName={bankName}
        onChangeBankName={(val) => {
          setBankName(val);
          if (bankNameError) setBankNameError(null);
        }}
        chequeDate={chequeDate}
        onChangeChequeDate={(val) => {
          setChequeDate(val);
          if (chequeDateError) setChequeDateError(null);
        }}
        chequeNoError={chequeNoError}
        bankNameError={bankNameError}
        chequeDateError={chequeDateError}
        disabled={isSubmitting}
      />
    );
  };

  const handleAddProducts = () => {
    router.push({ pathname: "/(tabs)/products", params: { from: "cart" } } as any);
  };

  const handleOpenAddReturn = () => {
    setEditingReturnIndex(null);
    setEditingReturnItem(null);
    setMarketReturnModalVisible(true);
  };

  const handleOpenEditReturn = (index: number, returnItem: ReturnItem) => {
    setEditingReturnIndex(index);
    setEditingReturnItem(returnItem);
    setMarketReturnModalVisible(true);
  };

  const handleSaveReturn = (returnItem: ReturnItem) => {
    if (editingReturnIndex !== null && editingReturnIndex >= 0) {
      updateReturnItem(editingReturnIndex, returnItem);
    } else {
      addReturnItem(returnItem);
    }
    setMarketReturnModalVisible(false);
    setEditingReturnIndex(null);
    setEditingReturnItem(null);
  };

  const totalQty = getTotalQuantity();
  const subtotal = getSubtotal();
  const returnTotal = getReturnTotal();
  const baseTotal = getBaseTotal();
  const discountAmount = getDiscountAmount();
  const netTotal = getNetTotal();
  const dueAmount = getDueAmount();
  const balance = getBalance();

  const handleDiscountPercentChange = (val: string) => {
    const cleaned = val.replace(/[^0-9.]/g, "");
    const parts = cleaned.split(".");
    const normalized = parts.length > 2 ? `${parts[0]}.${parts.slice(1).join("")}` : cleaned;

    setDiscountPercentStr(normalized);
    if (normalized === "" || normalized === ".") {
      setDiscountPercent(0);
      return;
    }
    const num = parseFloat(normalized);
    if (!isNaN(num)) {
      if (num > 100) {
        setDiscountPercent(100);
        setDiscountPercentStr("100");
      } else if (num < 0) {
        setDiscountPercent(0);
        setDiscountPercentStr("0");
      } else {
        setDiscountPercent(num);
      }
    }
  };

  const renderMarketReturnsSection = () => (
    <View style={styles.returnsSectionCard}>
      <View style={styles.returnsHeaderRow}>
        <View style={{ flexDirection: "row", alignItems: "center" }}>
          <RotateCcw size={15} color={Colors.clay} style={{ marginRight: 6 }} />
          <Text style={styles.returnsSectionTitle}>
            PROPOSED MARKET RETURNS ({returns.length})
          </Text>
        </View>
        <TouchableOpacity
          style={styles.addReturnHeaderBtn}
          onPress={handleOpenAddReturn}
          hitSlop={6}
        >
          <Plus size={13} color={Colors.clay} style={{ marginRight: 2 }} />
          <Text style={styles.addReturnHeaderBtnText}>Add Return</Text>
        </TouchableOpacity>
      </View>

      {returns.length === 0 ? (
        <View style={styles.emptyReturnsBox}>
          <Text style={styles.emptyReturnsText}>
            No market returns added for this visit. Tap "+ Add Return" to record returned stock.
          </Text>
        </View>
      ) : (
        <View style={styles.returnsList}>
          {returns.map((ret, idx) => (
            <View key={`return-${idx}`} style={styles.returnItemRow}>
              <View style={{ flex: 1, marginRight: Spacing.sm }}>
                <View style={styles.returnMetaRow}>
                  <View style={styles.returnCodeBadge}>
                    <Text style={styles.returnCodeText}>{ret.itemCode}</Text>
                  </View>
                  <Badge
                    label={(ret.condition || "expired").toUpperCase()}
                    variant={
                      ret.condition === "resellable"
                        ? "leaf"
                        : ret.condition === "damaged"
                        ? "warning"
                        : "danger"
                    }
                    size="sm"
                  />
                </View>
                <Text style={styles.returnItemName} numberOfLines={1}>
                  {ret.itemName}
                </Text>
                <Text style={styles.returnQtyText}>
                  {ret.quantity} units @ {formatLKR(ret.returnPrice)}
                </Text>
                {ret.reason ? (
                  <Text style={styles.returnReasonText} numberOfLines={1}>
                    Note: {ret.reason}
                  </Text>
                ) : null}
              </View>

              <View style={styles.returnRightCol}>
                <Text style={styles.returnLineTotal}>-{formatLKR(ret.returnTotal)}</Text>
                <View style={styles.returnActionsRow}>
                  <TouchableOpacity
                    onPress={() => handleOpenEditReturn(idx, ret)}
                    hitSlop={6}
                    style={styles.returnActionBtn}
                    accessibilityLabel="Edit return item"
                  >
                    <Edit3 size={14} color={Colors.textSecondary} />
                  </TouchableOpacity>
                  <TouchableOpacity
                    onPress={() => removeReturnItem(idx)}
                    hitSlop={6}
                    style={[styles.returnActionBtn, { backgroundColor: Colors.dangerLight }]}
                    accessibilityLabel="Remove return item"
                  >
                    <Trash2 size={14} color={Colors.danger} />
                  </TouchableOpacity>
                </View>
              </View>
            </View>
          ))}

          <View style={styles.returnsTotalRow}>
            <Text style={styles.returnsTotalLabel}>Proposed Returns Total</Text>
            <Text style={styles.returnsTotalVal}>-{formatLKR(returnTotal)}</Text>
          </View>
        </View>
      )}
    </View>
  );

  const isSaleMode = transactionMode === "sale";
  const hasCustomer = !!selectedCustomer;
  const customerCreditLimit = hasCustomer ? Number(selectedCustomer.creditLimit || 0) : 0;
  const availableCredit = hasCustomer
    ? Math.max(0, customerCreditLimit - (selectedCustomer.outstandingBalance || 0))
    : 0;
  const projectedCreditDue = isSaleMode ? dueAmount : netTotal;
  const isCreditOverLimit =
    hasCustomer && customerCreditLimit > 0 && projectedCreditDue > availableCredit;

  const hasBlockingPricingWarning = isOfflineMode
    ? items.some((i) => Number(i.billingPrice || 0) <= 0)
    : hasPricingWarning();

  const checkoutButtonTitle = isSubmitting
    ? "Processing..."
    : isOfflineMode
    ? editingDraftId
      ? `Update Offline Van Order (${formatLKR(netTotal)})`
      : `Save Offline Van Order (${formatLKR(netTotal)})`
    : hasStockWarning()
    ? "Stock Unavailable - Adjust Cart"
    : hasBlockingPricingWarning
    ? "FIFO Pricing Unavailable"
    : isSaleMode
    ? `Confirm Direct Sale (${formatLKR(netTotal)})`
    : `Book Van Order (${formatLKR(netTotal)})`;

  // Sale Mutation
  const saleMutation = useMutation({
    mutationFn: async () => {
      const isCheque = paymentMethod === "cheque";
      return await createSale({
        items: items.map((i) => ({
          productId: i.productId,
          quantity: i.quantity,
          itemCode: i.itemCode,
          itemName: i.displayName
        })),
        returns: returns.map((r) => ({
          productId: r.productId,
          itemCode: r.itemCode,
          itemName: r.itemName,
          quantity: r.quantity,
          returnPrice: r.returnPrice,
          returnTotal: r.returnTotal,
          condition: r.condition,
          reason: r.reason
        })),
        discount: discountAmount,
        discountPercent: Number(discountPercentStr || 0),
        paidAmount: Number(paidInputStr || 0),
        paymentMethod: paymentMethod,
        ...(isCheque
          ? {
              chequeNo: chequeNo.trim(),
              chequeBank: bankName.trim(),
              bankName: bankName.trim(),
              chequeDate: chequeDate.trim()
            }
          : {}),
        customer: selectedCustomer?._id,
        saleType: selectedCustomer && dueAmount > 0 ? "credit" : "walk-in"
      });
    },
    onSuccess: (sale) => {
      setIsSubmitting(false);
      setConfirmedSale(sale);
      clearCart();
      resetChequeDetails();
      queryClient.invalidateQueries({ queryKey: ["sales-history"] });
      queryClient.invalidateQueries({ queryKey: ["daily-closing"] });
      queryClient.invalidateQueries({ queryKey: ["products"] });
      queryClient.invalidateQueries({ queryKey: ["customers"] });
      if (selectedCustomer?._id) {
        queryClient.invalidateQueries({ queryKey: ["customer", selectedCustomer._id] });
        queryClient.invalidateQueries({ queryKey: ["customer-ledger", selectedCustomer._id] });
        queryClient.invalidateQueries({ queryKey: ["customer-unpaid-invoices", selectedCustomer._id] });
      }
      queryClient.invalidateQueries({ queryKey: ["sales"] });
      queryClient.invalidateQueries({ queryKey: ["active-trip"] });
      queryClient.invalidateQueries({ queryKey: ["active-trip-returns"] });
      queryClient.invalidateQueries({ queryKey: ["returns"] });
      queryClient.invalidateQueries({ queryKey: ["returns-summary"] });
    },
    onError: (err: any) => {
      setIsSubmitting(false);
      queryClient.invalidateQueries({ queryKey: ["products"] });
      const creditErr = parseCreditLimitError(err);
      const isTimeout = err?.message?.includes("timed out") || err?.message?.includes("timeout");
      if (creditErr.isCreditLimitError) {
        queryClient.invalidateQueries({ queryKey: ["customers"] });
        if (selectedCustomer?._id) {
          queryClient.invalidateQueries({ queryKey: ["customer", selectedCustomer._id] });
        }
        Alert.alert("Credit Limit Exceeded", creditErr.alertMessage, [{ text: "OK" }]);
      } else if (isTimeout) {
        Alert.alert(
          "Request Timed Out",
          "The server took too long to respond. The sale may or may not have been created. Check Sales History before retrying to prevent duplicate invoices.",
          [
            {
              text: "Check Sales History",
              onPress: () =>
                router.push({ pathname: "/(tabs)/sales", params: { tab: "invoices" } } as any)
            },
            { text: "Stay Here", style: "cancel" }
          ]
        );
      } else if (err?.status === 409 || err?.message?.includes("Insufficient stock") || err?.message?.includes("Stock conflict")) {
        Alert.alert(
          "Stock Conflict (409)",
          err?.message || "Available warehouse stock has changed. Catalogue updated.",
          [{ text: "OK" }]
        );
      } else {
        Alert.alert("Transaction Error", err?.message || "Failed to complete transaction.");
      }
    }
  });

  // Order Booking Mutation
  const orderMutation = useMutation({
    mutationFn: async () => {
      const includeCheque = paymentMethod === "cheque" && Boolean(chequeNo.trim() || bankName.trim());
      return await createOrder({
        customer: selectedCustomer?._id || null,
        items: items.map((i) => ({
          productId: i.productId,
          quantity: i.quantity
        })),
        returns: returns.map((r) => ({
          productId: r.productId,
          itemCode: r.itemCode,
          itemName: r.itemName,
          quantity: r.quantity,
          returnPrice: r.returnPrice,
          returnTotal: r.returnTotal,
          condition: r.condition,
          reason: r.reason
        })),
        discount: discountAmount,
        discountPercent: Number(discountPercentStr || 0),
        ...(includeCheque
          ? {
              paymentMethod: "cheque",
              chequeNo: chequeNo.trim(),
              chequeBank: bankName.trim(),
              bankName: bankName.trim(),
              chequeDate: chequeDate.trim()
            }
          : {})
      });
    },
    onSuccess: (order) => {
      // Enrich confirmed order items with batch selling price snapshots
      const enrichedItems = (order.items || []).map((ordItem) => {
        const pId = typeof ordItem.productId === "object" ? ordItem.productId?._id : ordItem.productId;
        const cartItem = items.find((ci) => ci.productId === pId);
        if (!cartItem) return ordItem;
        return {
          ...ordItem,
          sellingPrice: ordItem.sellingPrice || cartItem.sellingPrice,
          batches: cartItem.batches,
          usedBatches: (ordItem.usedBatches && ordItem.usedBatches.length > 0)
            ? ordItem.usedBatches.map((ub) => {
                const alloc = cartItem.allocations?.find(
                  (a) => a.batchNo === ub.batchNo || a.batchId === String(ub.batchId)
                );
                return {
                  ...ub,
                  quantity: (ub as any).quantity ?? ub.qty ?? 0,
                  sellingPrice: ub.sellingPrice || alloc?.sellingPrice
                };
              })
            : (cartItem.allocations || []).map((a) => ({
                batchId: a.batchId,
                batchNo: a.batchNo,
                label: a.label,
                quantity: a.quantity ?? a.qty ?? 0,
                qty: a.qty ?? a.quantity ?? 0,
                billingPrice: a.billingPrice,
                sellingPrice: a.sellingPrice,
                lineTotal: a.lineTotal
              }))
        };
      });

      setIsSubmitting(false);
      setConfirmedOrder({ ...order, items: enrichedItems });
      clearCart();
      resetChequeDetails();
      queryClient.invalidateQueries({ queryKey: ["orders"] });
      queryClient.invalidateQueries({ queryKey: ["products"] });
      queryClient.invalidateQueries({ queryKey: ["sales"] });
      queryClient.invalidateQueries({ queryKey: ["active-trip"] });
      queryClient.invalidateQueries({ queryKey: ["active-trip-returns"] });
      queryClient.invalidateQueries({ queryKey: ["returns"] });
      queryClient.invalidateQueries({ queryKey: ["returns-summary"] });
    },
    onError: (err: any) => {
      setIsSubmitting(false);
      queryClient.invalidateQueries({ queryKey: ["products"] });
      const creditErr = parseCreditLimitError(err);
      if (creditErr.isCreditLimitError) {
        queryClient.invalidateQueries({ queryKey: ["customers"] });
        if (selectedCustomer?._id) {
          queryClient.invalidateQueries({ queryKey: ["customer", selectedCustomer._id] });
        }
        Alert.alert("Credit Limit Exceeded", creditErr.alertMessage, [{ text: "OK" }]);
      } else if (err?.status === 409 || err?.message?.includes("Insufficient stock") || err?.message?.includes("Stock conflict")) {
        Alert.alert(
          "Stock Conflict (409)",
          err?.message || "Available warehouse stock has changed. Catalogue updated.",
          [{ text: "OK" }]
        );
      } else {
        Alert.alert("Order Booking Error", err?.message || "Failed to book van order.");
      }
    }
  });

  const handleClearCart = () => {
    Alert.alert("Clear Cart", "Are you sure you want to remove all items from your cart?", [
      { text: "Cancel", style: "cancel" },
      { text: "Clear All", style: "destructive", onPress: clearCart }
    ]);
  };

  const handleCheckout = async () => {
    // Milestone 9.1: If offline, handle Save Offline Van Order Draft!
    if (isOfflineMode) {
      if (isSaleMode) {
        Alert.alert(
          "Online Only",
          "Direct POS sales require a live server connection for stock reservation and tax invoice issuance. Please switch to Van Order Draft mode to save offline."
        );
        return;
      }

      if (!activeTrip) {
        Alert.alert(
          "Active Trip Required",
          "An active route trip session is required to save a Van Order draft."
        );
        return;
      }

      if (items.length === 0) {
        Alert.alert("Empty Cart", "Please add at least one item to save an order draft.");
        return;
      }

      if (!selectedCustomer) {
        Alert.alert(
          "Customer Required",
          "Van Order drafts require an authorized customer to be selected."
        );
        return;
      }

      try {
        setIsSubmitting(true);
        const includeCheque =
          paymentMethod === "cheque" && Boolean(chequeNo.trim() || bankName.trim());
        const draft = await offlineOrderService.saveDraftFromCart({
          items,
          returns,
          customer: selectedCustomer,
          activeTrip,
          discountPercent,
          ...(includeCheque
            ? {
                paymentMethod: "cheque",
                chequeBank: bankName.trim() || undefined,
                chequeNo: chequeNo.trim() || undefined,
                chequeDate: chequeDate.trim() || undefined
              }
            : {}),
          user: user!,
          existingDraftId: editingDraftId || undefined,
          existingIdempotencyKey: editingDraftIdempotencyKey || undefined
        });

        clearCart();
        resetChequeDetails();
        setIsSubmitting(false);

        Alert.alert(
          "Van Order Draft Saved",
          `Order draft ${draft.draftNo} for "${selectedCustomer.name}" has been saved locally on this device (${items.length} lines, estimated ${formatLKR(draft.estimatedTotal)}).\n\nWhen internet connectivity returns, you can review and sync this order with the central server.`,
          [
            { text: "Continue Browsing", style: "cancel", onPress: () => router.push("/products") },
            {
              text: "View Offline Orders",
              style: "default",
              onPress: () => router.replace("/orders/offline" as any)
            }
          ]
        );
      } catch (err: any) {
        setIsSubmitting(false);
        Alert.alert("Save Draft Failed", err.message || "Failed to save offline order draft.");
      }
      return;
    }

    // 0. Verify Live Network Connection (Milestone 9)
    if (!assertOnline(isSaleMode ? "POS Checkout" : "Order Booking")) {
      return;
    }

    // 1. Verify Active Trip
    if (!activeTrip) {
      Alert.alert(
        "Active Trip Required",
        "You must start an active route trip before booking orders or processing sales transactions.",
        [
          { text: "Cancel", style: "cancel" },
          { text: "Start Trip", onPress: () => router.push("/trips/start" as any) }
        ]
      );
      return;
    }

    // 2. Validate Items
    if (items.length === 0) {
      Alert.alert("Empty Cart", "Please add at least one product to proceed.");
      return;
    }

    // 3. Strict Pre-checkout Stock Validation
    const stockCheck = validateCheckout();
    if (!stockCheck.valid) {
      const details = stockCheck.invalidItems
        .map((i) =>
          i.totalStock <= 0
            ? `• ${i.itemCode} (${i.name}): OUT OF STOCK (0 available)`
            : `• ${i.itemCode} (${i.name}): requested ${i.quantity}, but only ${i.totalStock} available in warehouse`
        )
        .join("\n");

      Alert.alert(
        "Stock Validation Failed",
        `Cannot proceed with ${isSaleMode ? "sale" : "order booking"}. One or more items exceed current warehouse stock:\n\n${details}\n\nPlease adjust item quantities or remove unavailable items.`,
        [{ text: "OK" }]
      );
      return;
    }

    // 4. Mode-specific Validations
    if (isSaleMode) {
      if (!hasCustomer && paymentMethod === "credit") {
        Alert.alert(
          "Credit Prohibited",
          "Credit sales are not allowed for Walk-in customers. Please select a registered customer."
        );
        return;
      }

      if (!hasCustomer && dueAmount > 0) {
        Alert.alert(
          "Full Payment Required",
          "Walk-in sales must be paid in full. Please enter the full net amount."
        );
        return;
      }

      if (paymentMethod === "cheque") {
        const chequeValidation = validateChequeDetails(chequeNo, bankName, chequeDate);
        setChequeNoError(chequeValidation.chequeNoError);
        setBankNameError(chequeValidation.bankNameError);
        setChequeDateError(chequeValidation.chequeDateError);
        if (!chequeValidation.isValid) {
          Alert.alert(
            "Cheque Details Required",
            chequeValidation.chequeNoError ||
              chequeValidation.bankNameError ||
              chequeValidation.chequeDateError ||
              "Please complete all required cheque fields."
          );
          return;
        }
      }

      if (isCreditOverLimit) {
        Alert.alert(
          "Credit Limit Exceeded",
          `Customer credit limit is ${formatLKR(customerCreditLimit)} with available credit of ${formatLKR(
            availableCredit
          )}, but this sale has a due balance of ${formatLKR(
            dueAmount
          )}.\n\nThe server will enforce this limit unless more payment is collected upfront.`,
          [
            { text: "Cancel", style: "cancel" },
            {
              text: "Try Anyway",
              style: "destructive",
              onPress: () => {
                setIsSubmitting(true);
                saleMutation.mutate();
              }
            }
          ]
        );
        return;
      }

      // Confirmation Prompt
      Alert.alert(
        "Confirm Direct Sale",
        `Issue instant POS invoice for ${formatLKR(netTotal)} via ${paymentMethod.toUpperCase()}? This will deduct stock immediately and generate an invoice.`,
        [
          { text: "Review", style: "cancel" },
          {
            text: "Confirm Direct Sale",
            style: "default",
            onPress: () => {
              setIsSubmitting(true);
              saleMutation.mutate();
            }
          }
        ]
      );
    } else {
      if (paymentMethod === "cheque") {
        const chequeValidation = validateChequeDetails(chequeNo, bankName, chequeDate);
        setChequeNoError(chequeValidation.chequeNoError);
        setBankNameError(chequeValidation.bankNameError);
        setChequeDateError(chequeValidation.chequeDateError);
        if (!chequeValidation.isValid) {
          Alert.alert(
            "Cheque Details Required",
            chequeValidation.chequeNoError ||
              chequeValidation.bankNameError ||
              chequeValidation.chequeDateError ||
              "Please complete all required cheque fields."
          );
          return;
        }
      }

      if (isCreditOverLimit) {
        Alert.alert(
          "Credit Limit Warning",
          `Customer credit limit is ${formatLKR(customerCreditLimit)} with available credit of ${formatLKR(
            availableCredit
          )}, but this order totals ${formatLKR(
            netTotal
          )}.\n\nThe server will reject orders exceeding the customer's credit limit.`,
          [
            { text: "Cancel", style: "cancel" },
            {
              text: "Try Anyway",
              style: "destructive",
              onPress: () => {
                setIsSubmitting(true);
                orderMutation.mutate();
              }
            }
          ]
        );
        return;
      }

      // Order Booking Confirmation
      Alert.alert(
        "Confirm Order Booking",
        `Book van order for ${selectedCustomer?.name || "Walk-in Customer"} (${items.length} items)? This will reserve warehouse stock without issuing an invoice.`,
        [
          { text: "Cancel", style: "cancel" },
          {
            text: "Book Order",
            style: "default",
            onPress: () => {
              setIsSubmitting(true);
              orderMutation.mutate();
            }
          }
        ]
      );
    }
  };

  return (
    <SafeAreaView edges={["left", "right"]} style={styles.safeArea}>
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === "ios" ? "padding" : "height"}
      >
        {/* Header */}
        <View style={styles.header}>
          <View style={styles.headerLeft}>
            <TouchableOpacity
              onPress={() => router.back()}
              hitSlop={8}
              style={styles.backBtn}
              accessibilityLabel="Back to products"
            >
              <ArrowLeft size={20} color={Colors.ink} />
            </TouchableOpacity>
            <View>
              <Text style={styles.headerTitle}>POS & Cart</Text>
              <Text style={styles.headerSubtitle}>
                {items.length} lines • {totalQty} units
              </Text>
            </View>
          </View>

          {items.length > 0 && (
            <TouchableOpacity
              onPress={handleClearCart}
              hitSlop={8}
              style={styles.clearBtn}
            >
              <Trash2 size={16} color={Colors.danger} />
              <Text style={styles.clearText}>Clear</Text>
            </TouchableOpacity>
          )}
        </View>

        {/* Mode Selector (Book Van Order default vs optional Direct POS Sale) */}
        <View style={styles.modeSection}>
          <Pressable
            onPress={() => setTransactionMode("order")}
            style={[styles.modeTab, !isSaleMode && styles.modeTabActive]}
            accessibilityRole="button"
            accessibilityState={{ selected: !isSaleMode }}
          >
            <FileText size={16} color={!isSaleMode ? Colors.leaf : Colors.textMuted} style={{ marginRight: 6 }} />
            <Text
              style={[styles.modeTabText, !isSaleMode && styles.modeTabTextActive]}
              numberOfLines={1}
              maxFontSizeMultiplier={1.2}
            >
              {isOfflineMode ? "Van Order Draft" : "Book Van Order"}
            </Text>
          </Pressable>

          <Pressable
            onPress={() => {
              if (isOfflineMode) {
                Alert.alert(
                  "Online Only",
                  "Direct POS sales require a live server connection for stock reservation and tax invoice issuance. Van Order Drafts are supported offline."
                );
                return;
              }
              setTransactionMode("sale");
              if (paymentMethod === "cash") {
                setPaidInputStr(String(netTotal));
                setPaidAmount(netTotal);
              }
            }}
            style={[
              styles.modeTab,
              isSaleMode && styles.modeTabActiveSale,
              isOfflineMode && { opacity: 0.5 }
            ]}
            accessibilityRole="button"
            accessibilityState={{ selected: isSaleMode, disabled: isOfflineMode }}
          >
            <Store size={16} color={isSaleMode ? Colors.clay : Colors.textMuted} style={{ marginRight: 6 }} />
            <Text
              style={[styles.modeTabText, isSaleMode && styles.modeTabTextActiveClay]}
              numberOfLines={1}
              maxFontSizeMultiplier={1.2}
            >
              Direct POS Sale
            </Text>
          </Pressable>
        </View>

        {/* Direct POS Sale Safety Warning Banner */}
        {isSaleMode && (
          <View style={styles.directSaleWarning}>
            <AlertTriangle size={15} color="#b45309" style={{ marginRight: 8, flexShrink: 0 }} />
            <Text style={styles.directSaleWarningText}>
              Direct POS Sale deducts van stock immediately and generates an instant invoice.
            </Text>
          </View>
        )}

        {/* Active Trip Notice */}
        {!activeTrip && (
          <View style={styles.tripAlert}>
            <Lock size={16} color={Colors.clay} style={{ marginRight: 8 }} />
            <Text style={styles.tripAlertText}>
              No active shift trip found. You can prepare items, but an active trip is required to complete transactions.
            </Text>
          </View>
        )}

        {/* Editing Draft Notice */}
        {editingDraftId && (
          <View style={[styles.tripAlert, { backgroundColor: "#fef3c7", borderColor: Colors.clay }]}>
            <FileText size={16} color={Colors.clay} style={{ marginRight: 8 }} />
            <Text style={[styles.tripAlertText, { color: Colors.ink, flex: 1 }]}>
              Editing Saved Offline Draft. Changes will update the local draft upon saving.
            </Text>
          </View>
        )}

        {items.length === 0 ? (
          <View style={styles.emptyContainer}>
            <View style={styles.emptyIconBox}>
              <ShoppingBag size={48} color={Colors.textMuted} />
            </View>
            <Text style={styles.emptyTitle}>Your cart is empty</Text>
            <Text style={styles.emptySub}>
              Browse the product catalogue and add items using their item code or name.
            </Text>
            <Button
              title="+ Add Products"
              variant="primary"
              size="md"
              onPress={handleAddProducts}
              style={{ marginTop: Spacing.lg }}
            />
          </View>
        ) : isSplitLayout ? (
          <View style={styles.splitContainer}>
            {/* Left Column: Customer & Cart Items */}
            <ScrollView
              style={styles.splitLeft}
              contentContainerStyle={styles.splitLeftContent}
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
            >
              {/* Customer Section */}
              <Text style={styles.sectionHeading}>CUSTOMER SELECTION</Text>
              <Pressable
                onPress={() => setCustomerModalVisible(true)}
                style={({ pressed }) => [
                  styles.customerCard,
                  pressed && styles.customerCardPressed
                ]}
              >
                <View style={styles.customerCardContent}>
                  <View style={styles.customerIconWrap}>
                    {hasCustomer ? (
                      <UserCheck size={20} color={Colors.leaf} />
                    ) : (
                      <Users size={20} color={Colors.textMuted} />
                    )}
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.customerCardName}>
                      {selectedCustomer?.name || "Walk-in Customer (General Cash)"}
                    </Text>
                    <Text style={styles.customerCardSub}>
                      {hasCustomer
                        ? `Outstanding: ${formatLKR(selectedCustomer.outstandingBalance)} • Credit Limit: ${formatLKR(selectedCustomer.creditLimit)}`
                        : "Tap to select a registered customer for credit / wholesale"}
                    </Text>
                  </View>
                </View>
                <Text style={styles.changeCustomerText}>Change</Text>
              </Pressable>

              {/* Cart Items List */}
              <View style={styles.itemsHeaderRow}>
                <Text style={styles.sectionHeading}>CART ITEMS ({items.length})</Text>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                  {hasStockWarning() && (
                    <View style={styles.stockNotice}>
                      <AlertTriangle size={12} color={Colors.danger} style={{ marginRight: 4 }} />
                      <Text style={[styles.stockNoticeText, { color: Colors.danger }]}>Stock Warning</Text>
                    </View>
                  )}
                  <TouchableOpacity
                    style={styles.addProductsHeaderBtn}
                    onPress={handleAddProducts}
                    hitSlop={6}
                    accessibilityLabel="Add more products to cart"
                  >
                    <Plus size={13} color={Colors.leaf} style={{ marginRight: 2 }} />
                    <Text style={styles.addProductsHeaderBtnText}>Add Products</Text>
                  </TouchableOpacity>
                </View>
              </View>

              {hasStockWarning() && (
                <View style={styles.stockWarningBanner}>
                  <AlertCircle size={16} color={Colors.danger} style={{ marginRight: 6 }} />
                  <Text style={styles.stockWarningBannerText}>
                    One or more products exceed warehouse stock or are out of stock. Please adjust quantities or remove unavailable items to enable checkout.
                  </Text>
                </View>
              )}

              {items.map((item) => (
                <CartItemRow
                  key={item.productId}
                  item={item}
                  onIncrement={incrementQuantity}
                  onDecrement={decrementQuantity}
                  onUpdateQuantity={updateQuantity}
                  onRemove={removeItem}
                />
              ))}

              {/* Add More Products Button */}
              <TouchableOpacity
                style={styles.addMoreProductsBtn}
                onPress={handleAddProducts}
                activeOpacity={0.7}
              >
                <Plus size={15} color={Colors.leaf} style={{ marginRight: 6 }} />
                <Text style={styles.addMoreProductsBtnText}>+ Add More Products</Text>
              </TouchableOpacity>

              {/* Market Returns Section */}
              {renderMarketReturnsSection()}
            </ScrollView>

            {/* Right Column: Payment, Calculation & Checkout */}
            <View style={styles.splitRight}>
              <ScrollView
                style={styles.splitRightScroll}
                contentContainerStyle={styles.splitRightContent}
                keyboardShouldPersistTaps="handled"
                showsVerticalScrollIndicator={false}
              >
                {/* Payment & Calculations Section (Sale Mode) */}
                {isSaleMode && (
                  <>
                    <Text style={styles.sectionHeading}>PAYMENT METHOD</Text>
                    <PaymentMethodPicker
                      selected={paymentMethod}
                      onSelect={(m) => {
                        setPaymentMethod(m);
                        if (m === "credit") {
                          setPaidInputStr("0");
                          setPaidAmount(0);
                        } else if (m === "cash" || m === "cheque") {
                          setPaidInputStr(String(netTotal));
                          setPaidAmount(netTotal);
                        }
                      }}
                      allowCredit={hasCustomer}
                      style={{ marginBottom: Spacing.md }}
                    />

                    {/* Cheque Details Form when Cheque selected */}
                    {renderChequeDetailsSection()}

                    {/* Amount Paid Input */}
                    <View style={styles.calculationCard}>
                      <View style={styles.calcRow}>
                        <Text style={styles.calcLabel}>Subtotal</Text>
                        <Text style={styles.calcVal}>{formatLKR(subtotal)}</Text>
                      </View>

                      {returnTotal > 0 && (
                        <>
                          <View style={styles.calcRow}>
                            <Text style={[styles.calcLabel, { color: Colors.clay, fontWeight: "600" }]}>
                              Market Returns Deduction
                            </Text>
                            <Text style={[styles.calcVal, { color: Colors.clay, fontWeight: "700" }]}>
                              -{formatLKR(returnTotal)}
                            </Text>
                          </View>
                          <View style={styles.calcRow}>
                            <Text style={[styles.calcLabel, { fontWeight: "600", color: Colors.ink }]}>
                              Adjusted Base Total
                            </Text>
                            <Text style={[styles.calcVal, { fontWeight: "700", color: Colors.ink }]}>
                              {formatLKR(baseTotal)}
                            </Text>
                          </View>
                        </>
                      )}

                      {/* Percentage Discount Input */}
                      <View style={[styles.calcRow, { alignItems: "center" }]}>
                        <View style={{ flex: 1, marginRight: Spacing.xs }}>
                          <Text style={styles.calcLabel}>Discount (%)</Text>
                          <Text style={styles.calcSubText}>
                            {discountAmount > 0 ? `Amount: -${formatLKR(discountAmount)}` : "0% - 100%"}
                          </Text>
                        </View>
                        <View style={styles.discountPercentInputWrap}>
                          <TextInput
                            style={styles.discountInput}
                            keyboardType="decimal-pad"
                            value={discountPercentStr}
                            placeholder="0"
                            placeholderTextColor={Colors.textMuted}
                            onChangeText={handleDiscountPercentChange}
                          />
                          <Text style={styles.percentSymbol}>%</Text>
                        </View>
                      </View>

                      {discountAmount > 0 && (
                        <View style={styles.calcRow}>
                          <Text style={[styles.calcLabel, { color: Colors.danger }]}>Calculated Discount</Text>
                          <Text style={[styles.calcVal, { color: Colors.danger, fontWeight: "700" }]}>
                            -{formatLKR(discountAmount)}
                          </Text>
                        </View>
                      )}

                      <View style={[styles.calcRow, styles.netRow]}>
                        <Text style={styles.netLabel}>NET BILLING TOTAL</Text>
                        <Text style={styles.netVal}>{formatLKR(netTotal)}</Text>
                      </View>

                      {/* Cash Handed / Paid Amount */}
                      <View style={[styles.calcRow, { marginTop: Spacing.sm }]}>
                        <Text style={[styles.calcLabel, { fontWeight: "700" }]}>
                          Amount Collected (LKR)
                        </Text>
                        <TextInput
                          style={styles.paidInput}
                          keyboardType="numeric"
                          value={paidInputStr}
                          placeholder="0.00"
                          onChangeText={(val) => {
                            setPaidInputStr(val);
                            setPaidAmount(Number(val || 0));
                          }}
                        />
                      </View>

                      {/* Due amount or change balance */}
                      {dueAmount > 0 && (
                        <View style={styles.dueRow}>
                          <Text style={styles.dueLabel}>Due (Added to Credit)</Text>
                          <Text style={styles.dueVal}>{formatLKR(dueAmount)}</Text>
                        </View>
                      )}

                      {balance > 0 && (
                        <View style={styles.balanceRow}>
                          <Text style={styles.balanceLabel}>Change to Return</Text>
                          <Text style={styles.balanceVal}>{formatLKR(balance)}</Text>
                        </View>
                      )}
                    </View>

                    {/* Credit Limit Exceeded Warning */}
                    {isCreditOverLimit && (
                      <View style={styles.limitAlert}>
                        <AlertCircle size={16} color={Colors.danger} style={{ marginRight: 6 }} />
                        <Text style={styles.limitAlertText}>
                          Warning: Due balance ({formatLKR(dueAmount)}) exceeds customer's available credit limit ({formatLKR(availableCredit)}).
                        </Text>
                      </View>
                    )}
                  </>
                )}

                {/* Order Mode Calculation Card */}
                {!isSaleMode && (
                  <View style={styles.calculationCard}>
                    <View style={styles.calcRow}>
                      <Text style={styles.calcLabel}>Order Subtotal</Text>
                      <Text style={styles.calcVal}>{formatLKR(subtotal)}</Text>
                    </View>

                    {returnTotal > 0 && (
                      <>
                        <View style={styles.calcRow}>
                          <Text style={[styles.calcLabel, { color: Colors.clay, fontWeight: "600" }]}>
                            Proposed Market Returns
                          </Text>
                          <Text style={[styles.calcVal, { color: Colors.clay, fontWeight: "700" }]}>
                            -{formatLKR(returnTotal)}
                          </Text>
                        </View>
                        <View style={styles.calcRow}>
                          <Text style={[styles.calcLabel, { fontWeight: "600", color: Colors.ink }]}>
                            Adjusted Base Total
                          </Text>
                          <Text style={[styles.calcVal, { fontWeight: "700", color: Colors.ink }]}>
                            {formatLKR(baseTotal)}
                          </Text>
                        </View>
                      </>
                    )}

                    {/* Percentage Discount Input */}
                    <View style={[styles.calcRow, { alignItems: "center" }]}>
                      <View style={{ flex: 1, marginRight: Spacing.xs }}>
                        <Text style={styles.calcLabel}>Order Discount (%)</Text>
                        <Text style={styles.calcSubText}>
                          {discountAmount > 0 ? `Amount: -${formatLKR(discountAmount)}` : "0% - 100%"}
                        </Text>
                      </View>
                      <View style={styles.discountPercentInputWrap}>
                        <TextInput
                          style={styles.discountInput}
                          keyboardType="decimal-pad"
                          value={discountPercentStr}
                          placeholder="0"
                          placeholderTextColor={Colors.textMuted}
                          onChangeText={handleDiscountPercentChange}
                        />
                        <Text style={styles.percentSymbol}>%</Text>
                      </View>
                    </View>

                    {discountAmount > 0 && (
                      <View style={styles.calcRow}>
                        <Text style={[styles.calcLabel, { color: Colors.danger }]}>Calculated Discount</Text>
                        <Text style={[styles.calcVal, { color: Colors.danger, fontWeight: "700" }]}>
                          -{formatLKR(discountAmount)}
                        </Text>
                      </View>
                    )}

                    <View style={[styles.calcRow, styles.netRow]}>
                      <Text style={styles.netLabel}>ESTIMATED NET TOTAL</Text>
                      <Text style={styles.netVal}>{formatLKR(netTotal)}</Text>
                    </View>

                    <Text style={styles.orderNoticeText}>
                      Booking this order will reserve warehouse inventory under trip shift without issuing an invoice. Delivery & payment collection will be finalized when delivered.
                    </Text>

                    {!isOfflineMode && renderChequeDetailsSection()}

                    {isCreditOverLimit && (
                      <View style={[styles.limitAlert, { marginTop: Spacing.sm, marginBottom: 0 }]}>
                        <AlertCircle size={16} color={Colors.danger} style={{ marginRight: 6 }} />
                        <Text style={styles.limitAlertText}>
                          Warning: Order value ({formatLKR(netTotal)}) exceeds customer&apos;s available credit ({formatLKR(availableCredit)} of {formatLKR(customerCreditLimit)} limit).
                        </Text>
                      </View>
                    )}
                  </View>
                )}

                {/* Tablet Split Checkout Action Button */}
                <View style={styles.splitCheckoutBox}>
                  <View style={styles.footerSummary}>
                    <Text style={styles.footerTotalLabel}>
                      {isOfflineMode
                        ? "ESTIMATED TOTAL"
                        : isSaleMode
                        ? "NET TO PAY"
                        : "ORDER VALUE"}
                    </Text>
                    <Text style={styles.footerTotalAmount}>{formatLKR(netTotal)}</Text>
                  </View>
                  <Button
                    title={checkoutButtonTitle}
                    variant="primary"
                    size="lg"
                    disabled={
                      isSubmitting ||
                      !activeTrip ||
                      (!isOfflineMode && hasStockWarning()) ||
                      hasBlockingPricingWarning
                    }
                    onPress={handleCheckout}
                    style={[
                      styles.checkoutBtn,
                      ((!isOfflineMode && hasStockWarning()) || hasBlockingPricingWarning) && { opacity: 0.6 }
                    ]}
                  />
                </View>
              </ScrollView>
            </View>
          </View>
        ) : (
          <ScrollView
            style={styles.scrollArea}
            contentContainerStyle={[
              styles.scrollContent,
              isTablet && { maxWidth: 680, alignSelf: "center", width: "100%" }
            ]}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
          >
            {/* Customer Section */}
            <Text style={styles.sectionHeading}>CUSTOMER SELECTION</Text>
            <Pressable
              onPress={() => setCustomerModalVisible(true)}
              style={({ pressed }) => [
                styles.customerCard,
                pressed && styles.customerCardPressed
              ]}
            >
              <View style={styles.customerCardContent}>
                <View style={styles.customerIconWrap}>
                  {hasCustomer ? (
                    <UserCheck size={20} color={Colors.leaf} />
                  ) : (
                    <Users size={20} color={Colors.textMuted} />
                  )}
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.customerCardName}>
                    {selectedCustomer?.name || "Walk-in Customer (General Cash)"}
                  </Text>
                  <Text style={styles.customerCardSub}>
                    {hasCustomer
                      ? `Outstanding: ${formatLKR(selectedCustomer.outstandingBalance)} • Credit Limit: ${formatLKR(selectedCustomer.creditLimit)}`
                      : "Tap to select a registered customer for credit / wholesale"}
                  </Text>
                </View>
              </View>
              <Text style={styles.changeCustomerText}>Change</Text>
            </Pressable>

            {/* Cart Items List */}
            <View style={styles.itemsHeaderRow}>
              <Text style={styles.sectionHeading}>CART ITEMS ({items.length})</Text>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
                {hasStockWarning() && (
                  <View style={styles.stockNotice}>
                    <AlertTriangle size={12} color={Colors.danger} style={{ marginRight: 4 }} />
                    <Text style={[styles.stockNoticeText, { color: Colors.danger }]}>Stock Warning</Text>
                  </View>
                )}
                <TouchableOpacity
                  style={styles.addProductsHeaderBtn}
                  onPress={handleAddProducts}
                  hitSlop={6}
                  accessibilityLabel="Add more products to cart"
                >
                  <Plus size={13} color={Colors.leaf} style={{ marginRight: 2 }} />
                  <Text style={styles.addProductsHeaderBtnText}>Add Products</Text>
                </TouchableOpacity>
              </View>
            </View>

            {hasStockWarning() && (
              <View style={styles.stockWarningBanner}>
                <AlertCircle size={16} color={Colors.danger} style={{ marginRight: 6 }} />
                <Text style={styles.stockWarningBannerText}>
                  One or more products exceed warehouse stock or are out of stock. Please adjust quantities or remove unavailable items to enable checkout.
                </Text>
              </View>
            )}

            {items.map((item) => (
              <CartItemRow
                key={item.productId}
                item={item}
                onIncrement={incrementQuantity}
                onDecrement={decrementQuantity}
                onUpdateQuantity={updateQuantity}
                onRemove={removeItem}
              />
            ))}

            {/* Add More Products Button */}
            <TouchableOpacity
              style={styles.addMoreProductsBtn}
              onPress={handleAddProducts}
              activeOpacity={0.7}
            >
              <Plus size={15} color={Colors.leaf} style={{ marginRight: 6 }} />
              <Text style={styles.addMoreProductsBtnText}>+ Add More Products</Text>
            </TouchableOpacity>

            {/* Market Returns Section */}
            {renderMarketReturnsSection()}

            {/* Payment & Calculations Section (Sale Mode) */}
            {isSaleMode && (
              <>
                <Text style={styles.sectionHeading}>PAYMENT METHOD</Text>
                <PaymentMethodPicker
                  selected={paymentMethod}
                  onSelect={(m) => {
                    setPaymentMethod(m);
                    if (m === "credit") {
                      setPaidInputStr("0");
                      setPaidAmount(0);
                    } else if (m === "cash" || m === "cheque") {
                      setPaidInputStr(String(netTotal));
                      setPaidAmount(netTotal);
                    }
                  }}
                  allowCredit={hasCustomer}
                  style={{ marginBottom: Spacing.md }}
                />

                {/* Cheque Details Form when Cheque selected */}
                {renderChequeDetailsSection()}

                {/* Amount Paid Input */}
                <View style={styles.calculationCard}>
                  <View style={styles.calcRow}>
                    <Text style={styles.calcLabel}>Subtotal</Text>
                    <Text style={styles.calcVal}>{formatLKR(subtotal)}</Text>
                  </View>

                  {returnTotal > 0 && (
                    <>
                      <View style={styles.calcRow}>
                        <Text style={[styles.calcLabel, { color: Colors.clay, fontWeight: "600" }]}>
                          Market Returns Deduction
                        </Text>
                        <Text style={[styles.calcVal, { color: Colors.clay, fontWeight: "700" }]}>
                          -{formatLKR(returnTotal)}
                        </Text>
                      </View>
                      <View style={styles.calcRow}>
                        <Text style={[styles.calcLabel, { fontWeight: "600", color: Colors.ink }]}>
                          Adjusted Base Total
                        </Text>
                        <Text style={[styles.calcVal, { fontWeight: "700", color: Colors.ink }]}>
                          {formatLKR(baseTotal)}
                        </Text>
                      </View>
                    </>
                  )}

                  {/* Percentage Discount Input */}
                  <View style={[styles.calcRow, { alignItems: "center" }]}>
                    <View style={{ flex: 1, marginRight: Spacing.xs }}>
                      <Text style={styles.calcLabel}>Discount (%)</Text>
                      <Text style={styles.calcSubText}>
                        {discountAmount > 0 ? `Amount: -${formatLKR(discountAmount)}` : "0% - 100%"}
                      </Text>
                    </View>
                    <View style={styles.discountPercentInputWrap}>
                      <TextInput
                        style={styles.discountInput}
                        keyboardType="decimal-pad"
                        value={discountPercentStr}
                        placeholder="0"
                        placeholderTextColor={Colors.textMuted}
                        onChangeText={handleDiscountPercentChange}
                      />
                      <Text style={styles.percentSymbol}>%</Text>
                    </View>
                  </View>

                  {discountAmount > 0 && (
                    <View style={styles.calcRow}>
                      <Text style={[styles.calcLabel, { color: Colors.danger }]}>Calculated Discount</Text>
                      <Text style={[styles.calcVal, { color: Colors.danger, fontWeight: "700" }]}>
                        -{formatLKR(discountAmount)}
                      </Text>
                    </View>
                  )}

                  <View style={[styles.calcRow, styles.netRow]}>
                    <Text style={styles.netLabel}>NET BILLING TOTAL</Text>
                    <Text style={styles.netVal}>{formatLKR(netTotal)}</Text>
                  </View>

                  {/* Cash Handed / Paid Amount */}
                  <View style={[styles.calcRow, { marginTop: Spacing.sm }]}>
                    <Text style={[styles.calcLabel, { fontWeight: "700" }]}>
                      Amount Collected (LKR)
                    </Text>
                    <TextInput
                      style={styles.paidInput}
                      keyboardType="numeric"
                      value={paidInputStr}
                      placeholder="0.00"
                      onChangeText={(val) => {
                        setPaidInputStr(val);
                        setPaidAmount(Number(val || 0));
                      }}
                    />
                  </View>

                  {/* Due amount or change balance */}
                  {dueAmount > 0 && (
                    <View style={styles.dueRow}>
                      <Text style={styles.dueLabel}>Due (Added to Credit)</Text>
                      <Text style={styles.dueVal}>{formatLKR(dueAmount)}</Text>
                    </View>
                  )}

                  {balance > 0 && (
                    <View style={styles.balanceRow}>
                      <Text style={styles.balanceLabel}>Change to Return</Text>
                      <Text style={styles.balanceVal}>{formatLKR(balance)}</Text>
                    </View>
                  )}
                </View>

                {/* Credit Limit Exceeded Warning */}
                {isCreditOverLimit && (
                  <View style={styles.limitAlert}>
                    <AlertCircle size={16} color={Colors.danger} style={{ marginRight: 6 }} />
                    <Text style={styles.limitAlertText}>
                      Warning: Due balance ({formatLKR(dueAmount)}) exceeds customer's available credit limit ({formatLKR(availableCredit)}).
                    </Text>
                  </View>
                )}
              </>
            )}

            {/* Order Mode Calculation Card */}
            {!isSaleMode && (
              <View style={styles.calculationCard}>
                <View style={styles.calcRow}>
                  <Text style={styles.calcLabel}>Order Subtotal</Text>
                  <Text style={styles.calcVal}>{formatLKR(subtotal)}</Text>
                </View>

                {returnTotal > 0 && (
                  <>
                    <View style={styles.calcRow}>
                      <Text style={[styles.calcLabel, { color: Colors.clay, fontWeight: "600" }]}>
                        Proposed Market Returns
                      </Text>
                      <Text style={[styles.calcVal, { color: Colors.clay, fontWeight: "700" }]}>
                        -{formatLKR(returnTotal)}
                      </Text>
                    </View>
                    <View style={styles.calcRow}>
                      <Text style={[styles.calcLabel, { fontWeight: "600", color: Colors.ink }]}>
                        Adjusted Base Total
                      </Text>
                      <Text style={[styles.calcVal, { fontWeight: "700", color: Colors.ink }]}>
                        {formatLKR(baseTotal)}
                      </Text>
                    </View>
                  </>
                )}

                {/* Percentage Discount Input */}
                <View style={[styles.calcRow, { alignItems: "center" }]}>
                  <View style={{ flex: 1, marginRight: Spacing.xs }}>
                    <Text style={styles.calcLabel}>Order Discount (%)</Text>
                    <Text style={styles.calcSubText}>
                      {discountAmount > 0 ? `Amount: -${formatLKR(discountAmount)}` : "0% - 100%"}
                    </Text>
                  </View>
                  <View style={styles.discountPercentInputWrap}>
                    <TextInput
                      style={styles.discountInput}
                      keyboardType="decimal-pad"
                      value={discountPercentStr}
                      placeholder="0"
                      placeholderTextColor={Colors.textMuted}
                      onChangeText={handleDiscountPercentChange}
                    />
                    <Text style={styles.percentSymbol}>%</Text>
                  </View>
                </View>

                {discountAmount > 0 && (
                  <View style={styles.calcRow}>
                    <Text style={[styles.calcLabel, { color: Colors.danger }]}>Calculated Discount</Text>
                    <Text style={[styles.calcVal, { color: Colors.danger, fontWeight: "700" }]}>
                      -{formatLKR(discountAmount)}
                    </Text>
                  </View>
                )}

                <View style={[styles.calcRow, styles.netRow]}>
                  <Text style={styles.netLabel}>ESTIMATED NET TOTAL</Text>
                  <Text style={styles.netVal}>{formatLKR(netTotal)}</Text>
                </View>

                <Text style={styles.orderNoticeText}>
                  Booking this order will reserve warehouse inventory under trip shift without issuing an invoice. Delivery & payment collection will be finalized when delivered.
                </Text>

                {!isOfflineMode && renderChequeDetailsSection()}

                {isCreditOverLimit && (
                  <View style={[styles.limitAlert, { marginTop: Spacing.sm, marginBottom: 0 }]}>
                    <AlertCircle size={16} color={Colors.danger} style={{ marginRight: 6 }} />
                    <Text style={styles.limitAlertText}>
                      Warning: Order value ({formatLKR(netTotal)}) exceeds customer&apos;s available credit ({formatLKR(availableCredit)} of {formatLKR(customerCreditLimit)} limit).
                    </Text>
                  </View>
                )}
              </View>
            )}
          </ScrollView>
        )}

        {/* Bottom Checkout Action (Phones and Stacked Tablet Mode) */}
        {items.length > 0 && !isSplitLayout && (
          <View style={[styles.footer, { paddingBottom: Math.max(insets.bottom, Spacing.md) }]}>
            <View style={styles.footerSummary}>
              <Text style={styles.footerTotalLabel} numberOfLines={1} maxFontSizeMultiplier={1.15}>
                {isOfflineMode
                  ? "ESTIMATED TOTAL"
                  : isSaleMode
                  ? "NET TO PAY"
                  : "ORDER VALUE"}
              </Text>
              <Text
                style={styles.footerTotalAmount}
                numberOfLines={1}
                adjustsFontSizeToFit
                minimumFontScale={0.78}
                maxFontSizeMultiplier={1.25}
              >
                {formatLKR(netTotal)}
              </Text>
            </View>

            <Button
              title={checkoutButtonTitle}
              variant="primary"
              size="lg"
              disabled={
                isSubmitting ||
                !activeTrip ||
                (!isOfflineMode && hasStockWarning()) ||
                hasBlockingPricingWarning
              }
              onPress={handleCheckout}
              style={[
                styles.checkoutBtn,
                ((!isOfflineMode && hasStockWarning()) || hasBlockingPricingWarning) && { opacity: 0.6 }
              ]}
            />
          </View>
        )}

        {/* Customer Selector Modal */}
        <CustomerSelectorModal
          visible={customerModalVisible}
          selectedCustomer={selectedCustomer}
          onSelect={(c) => {
            setSelectedCustomer(c);
            if (!c && paymentMethod === "credit") {
              setPaymentMethod("cash");
              setPaidInputStr(String(netTotal));
              setPaidAmount(netTotal);
            }
          }}
          onClose={() => setCustomerModalVisible(false)}
          allowWalkIn={true}
        />

        {/* Market Return Modal */}
        <MarketReturnModal
          visible={marketReturnModalVisible}
          initialReturn={editingReturnItem}
          onClose={() => {
            setMarketReturnModalVisible(false);
            setEditingReturnIndex(null);
            setEditingReturnItem(null);
          }}
          onSave={handleSaveReturn}
        />

        {/* Sale Confirmation / Invoice Receipt Modal */}
        <InvoiceReceiptModal
          visible={!!confirmedSale || !!confirmedOrder}
          sale={confirmedSale}
          order={confirmedOrder}
          onClose={() => {
            const targetTab = confirmedSale ? "invoices" : "orders";
            setConfirmedSale(null);
            setConfirmedOrder(null);
            router.replace({ pathname: "/(tabs)/sales", params: { tab: targetTab } } as any);
          }}
        />
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: Colors.background
  },
  header: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingHorizontal: Spacing.base,
    paddingTop: Spacing.base,
    paddingBottom: Spacing.sm,
    backgroundColor: Colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: Colors.slatewash
  },
  headerLeft: {
    flexDirection: "row",
    alignItems: "center"
  },
  backBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: Colors.surfaceSubtle,
    justifyContent: "center",
    alignItems: "center",
    marginRight: Spacing.sm
  },
  headerTitle: {
    fontSize: Typography.lg,
    fontWeight: "800",
    color: Colors.ink
  },
  headerSubtitle: {
    fontSize: Typography.xs,
    color: Colors.textSecondary,
    marginTop: 1
  },
  clearBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingVertical: 4,
    paddingHorizontal: 8,
    borderRadius: BorderRadius.sm,
    backgroundColor: Colors.dangerLight
  },
  clearText: {
    fontSize: Typography.xs,
    fontWeight: "700",
    color: Colors.danger
  },
  modeSection: {
    flexDirection: "row",
    backgroundColor: Colors.surface,
    paddingHorizontal: Spacing.base,
    paddingBottom: Spacing.sm,
    borderBottomWidth: 1,
    borderBottomColor: Colors.slatewash,
    gap: Spacing.sm
  },
  modeTab: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: Spacing.sm,
    borderRadius: BorderRadius.md,
    backgroundColor: Colors.surfaceSubtle,
    borderWidth: 1.5,
    borderColor: Colors.border
  },
  modeTabActive: {
    backgroundColor: "#f0fdf4",
    borderColor: Colors.leaf
  },
  modeTabActiveSale: {
    backgroundColor: "#fffbeb",
    borderColor: Colors.clay
  },
  modeTabText: {
    fontSize: Typography.xs,
    fontWeight: "700",
    color: Colors.textMuted
  },
  modeTabTextActive: {
    color: Colors.leaf
  },
  modeTabTextActiveClay: {
    color: Colors.clay
  },
  directSaleWarning: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#fffbeb",
    paddingHorizontal: Spacing.base,
    paddingVertical: Spacing.xs + 2,
    borderBottomWidth: 1,
    borderBottomColor: "#fde68a"
  },
  directSaleWarningText: {
    flex: 1,
    fontSize: Typography.xs,
    color: "#92400e",
    fontWeight: "600",
    lineHeight: 16
  },
  tripAlert: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: Colors.warningLight,
    paddingHorizontal: Spacing.base,
    paddingVertical: Spacing.sm,
    borderBottomWidth: 1,
    borderBottomColor: "#fde68a"
  },
  tripAlertText: {
    flex: 1,
    fontSize: Typography.xs,
    color: "#92400e",
    fontWeight: "500"
  },
  scrollArea: {
    flex: 1
  },
  scrollContent: {
    padding: Spacing.base,
    paddingBottom: Spacing.xxl
  },
  sectionHeading: {
    fontSize: 9,
    fontWeight: "800",
    color: Colors.textMuted,
    letterSpacing: 0.5,
    marginBottom: Spacing.xs + 2
  },
  customerCard: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    backgroundColor: Colors.surface,
    borderRadius: BorderRadius.md,
    padding: Spacing.md,
    borderWidth: 1,
    borderColor: Colors.border,
    marginBottom: Spacing.md
  },
  customerCardPressed: {
    backgroundColor: Colors.surfaceSubtle
  },
  customerCardContent: {
    flexDirection: "row",
    alignItems: "center",
    flex: 1,
    marginRight: Spacing.sm
  },
  customerIconWrap: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: Colors.surfaceSubtle,
    justifyContent: "center",
    alignItems: "center",
    marginRight: Spacing.sm
  },
  customerCardName: {
    fontSize: Typography.sm,
    fontWeight: "700",
    color: Colors.ink
  },
  customerCardSub: {
    fontSize: 10,
    color: Colors.textSecondary,
    marginTop: 2
  },
  changeCustomerText: {
    fontSize: Typography.xs,
    fontWeight: "700",
    color: Colors.leaf
  },
  itemsHeaderRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: Spacing.xs + 2
  },
  stockNotice: {
    flexDirection: "row",
    alignItems: "center"
  },
  stockNoticeText: {
    fontSize: 10,
    color: "#b45309",
    fontWeight: "700"
  },
  stockWarningBanner: {
    flexDirection: "row",
    alignItems: "flex-start",
    backgroundColor: Colors.dangerLight,
    borderWidth: 1,
    borderColor: "#fca5a5",
    padding: Spacing.sm + 2,
    borderRadius: BorderRadius.md,
    marginBottom: Spacing.md
  },
  stockWarningBannerText: {
    flex: 1,
    fontSize: Typography.xs,
    color: Colors.danger,
    fontWeight: "600",
    lineHeight: 16
  },
  calculationCard: {
    backgroundColor: Colors.surface,
    borderRadius: BorderRadius.md,
    padding: Spacing.md,
    borderWidth: 1,
    borderColor: Colors.border,
    marginBottom: Spacing.md
  },
  calcRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingVertical: 3
  },
  calcLabel: {
    fontSize: Typography.xs,
    color: Colors.textSecondary
  },
  calcVal: {
    fontSize: Typography.sm,
    fontWeight: "700",
    color: Colors.ink
  },
  discountPercentInputWrap: {
    flexDirection: "row",
    alignItems: "center",
    borderWidth: 1,
    borderColor: Colors.border,
    borderRadius: BorderRadius.sm,
    backgroundColor: Colors.surface,
    paddingHorizontal: Spacing.xs,
    width: 90,
    height: 34
  },
  discountInput: {
    flex: 1,
    height: "100%",
    textAlign: "right",
    fontSize: Typography.xs,
    color: Colors.ink,
    paddingVertical: 0,
    paddingHorizontal: 2
  },
  percentSymbol: {
    fontSize: Typography.xs,
    fontWeight: "700",
    color: Colors.textMuted,
    marginLeft: 4
  },
  calcSubText: {
    fontSize: 10,
    color: Colors.textMuted,
    marginTop: 1
  },
  netRow: {
    borderTopWidth: 1,
    borderTopColor: Colors.slatewash,
    paddingTop: Spacing.xs + 2,
    marginTop: Spacing.xs
  },
  netLabel: {
    fontSize: Typography.xs,
    fontWeight: "800",
    color: Colors.ink
  },
  netVal: {
    fontSize: Typography.base,
    fontWeight: "900",
    color: Colors.leaf
  },
  paidInput: {
    minWidth: 96,
    maxWidth: 130,
    flexShrink: 1,
    height: 38,
    borderWidth: 1.5,
    borderColor: Colors.leaf,
    borderRadius: BorderRadius.sm,
    paddingHorizontal: Spacing.sm,
    textAlign: "right",
    fontSize: Typography.sm,
    fontWeight: "800",
    color: Colors.ink,
    backgroundColor: "#f0fdf4"
  },
  dueRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginTop: Spacing.xs + 2,
    paddingTop: Spacing.xs,
    borderTopWidth: 1,
    borderTopColor: Colors.slatewash
  },
  dueLabel: {
    fontSize: Typography.xs,
    fontWeight: "700",
    color: Colors.danger
  },
  dueVal: {
    fontSize: Typography.sm,
    fontWeight: "800",
    color: Colors.danger
  },
  balanceRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginTop: Spacing.xs,
    paddingTop: Spacing.xs
  },
  balanceLabel: {
    fontSize: Typography.xs,
    fontWeight: "600",
    color: Colors.textSecondary
  },
  balanceVal: {
    fontSize: Typography.sm,
    fontWeight: "800",
    color: Colors.success
  },
  limitAlert: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: Colors.dangerLight,
    padding: Spacing.md,
    borderRadius: BorderRadius.md,
    marginBottom: Spacing.md
  },
  limitAlertText: {
    flex: 1,
    fontSize: Typography.xs,
    color: Colors.danger,
    fontWeight: "600",
    lineHeight: 16
  },
  orderInfoCard: {
    backgroundColor: Colors.surfaceSubtle,
    borderRadius: BorderRadius.md,
    padding: Spacing.md,
    borderWidth: 1,
    borderColor: Colors.border,
    marginBottom: Spacing.md
  },
  orderNoticeText: {
    fontSize: 11,
    color: Colors.textSecondary,
    marginTop: Spacing.xs + 2,
    lineHeight: 16
  },
  emptyContainer: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    padding: Spacing.xxl
  },
  emptyIconBox: {
    width: 80,
    height: 80,
    borderRadius: 40,
    backgroundColor: Colors.surfaceSubtle,
    justifyContent: "center",
    alignItems: "center",
    marginBottom: Spacing.md
  },
  emptyTitle: {
    fontSize: Typography.lg,
    fontWeight: "800",
    color: Colors.ink
  },
  emptySub: {
    fontSize: Typography.xs,
    color: Colors.textMuted,
    textAlign: "center",
    marginTop: 6,
    lineHeight: 18,
    maxWidth: 280
  },
  footer: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: Colors.surface,
    paddingHorizontal: Spacing.base,
    paddingVertical: Spacing.sm + 2,
    borderTopWidth: 1,
    borderTopColor: Colors.slatewash,
    gap: Spacing.md
  },
  footerSummary: {
    flexShrink: 1,
    maxWidth: "42%"
  },
  footerTotalLabel: {
    fontSize: 8,
    fontWeight: "800",
    color: Colors.textMuted,
    letterSpacing: 0.5
  },
  footerTotalAmount: {
    fontSize: Typography.base,
    fontWeight: "900",
    color: Colors.ink
  },
  checkoutBtn: {
    flex: 1
  },
  splitContainer: {
    flex: 1,
    flexDirection: "row",
    backgroundColor: Colors.background
  },
  splitLeft: {
    flex: 1.1,
    borderRightWidth: 1,
    borderRightColor: Colors.border
  },
  splitLeftContent: {
    padding: Spacing.base,
    paddingBottom: Spacing.xxl
  },
  splitRight: {
    flex: 0.9,
    backgroundColor: Colors.surface
  },
  splitRightScroll: {
    flex: 1
  },
  splitRightContent: {
    padding: Spacing.base,
    paddingBottom: Spacing.xl
  },
  splitCheckoutBox: {
    marginTop: Spacing.base,
    padding: Spacing.md,
    backgroundColor: Colors.surfaceSubtle,
    borderRadius: BorderRadius.lg,
    borderWidth: 1,
    borderColor: Colors.border,
    gap: Spacing.md
  },
  addProductsHeaderBtn: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 3,
    paddingHorizontal: 8,
    borderRadius: BorderRadius.sm,
    backgroundColor: "#f0fdf4",
    borderWidth: 1,
    borderColor: Colors.leaf
  },
  addProductsHeaderBtnText: {
    fontSize: 10,
    fontWeight: "700",
    color: Colors.leaf
  },
  addMoreProductsBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: Spacing.md,
    marginTop: Spacing.sm,
    marginBottom: Spacing.md,
    borderRadius: BorderRadius.md,
    backgroundColor: "#f0fdf4",
    borderWidth: 1.5,
    borderColor: Colors.leaf,
    borderStyle: "dashed"
  },
  addMoreProductsBtnText: {
    fontSize: Typography.xs + 1,
    fontWeight: "700",
    color: Colors.leaf
  },
  returnsSectionCard: {
    backgroundColor: Colors.surface,
    borderRadius: BorderRadius.md,
    padding: Spacing.md,
    borderWidth: 1,
    borderColor: Colors.border,
    marginBottom: Spacing.md
  },
  returnsHeaderRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: Spacing.sm
  },
  returnsSectionTitle: {
    fontSize: 10,
    fontWeight: "800",
    color: Colors.clay,
    letterSpacing: 0.5
  },
  addReturnHeaderBtn: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 3,
    paddingHorizontal: 8,
    borderRadius: BorderRadius.sm,
    backgroundColor: "#fff7ed",
    borderWidth: 1,
    borderColor: Colors.clay
  },
  addReturnHeaderBtnText: {
    fontSize: 10,
    fontWeight: "700",
    color: Colors.clay
  },
  emptyReturnsBox: {
    paddingVertical: Spacing.sm,
    paddingHorizontal: Spacing.xs
  },
  emptyReturnsText: {
    fontSize: Typography.xs,
    color: Colors.textMuted,
    fontStyle: "italic",
    lineHeight: 18
  },
  returnsList: {
    gap: Spacing.sm
  },
  returnItemRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    justifyContent: "space-between",
    paddingVertical: Spacing.xs + 2,
    borderBottomWidth: 1,
    borderBottomColor: Colors.slatewash
  },
  returnMetaRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    marginBottom: 2
  },
  returnCodeBadge: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: BorderRadius.sm,
    backgroundColor: Colors.surfaceSubtle,
    borderWidth: 1,
    borderColor: Colors.border
  },
  returnCodeText: {
    fontSize: 9,
    fontWeight: "700",
    color: Colors.ink
  },
  returnItemName: {
    fontSize: Typography.xs + 1,
    fontWeight: "600",
    color: Colors.ink
  },
  returnQtyText: {
    fontSize: 11,
    color: Colors.textSecondary,
    marginTop: 1
  },
  returnReasonText: {
    fontSize: 10,
    color: Colors.textMuted,
    fontStyle: "italic",
    marginTop: 1
  },
  returnRightCol: {
    alignItems: "flex-end"
  },
  returnLineTotal: {
    fontSize: Typography.xs + 1,
    fontWeight: "700",
    color: Colors.danger
  },
  returnActionsRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    marginTop: 4
  },
  returnActionBtn: {
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: Colors.surfaceSubtle,
    justifyContent: "center",
    alignItems: "center"
  },
  returnsTotalRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingTop: Spacing.sm,
    borderTopWidth: 1,
    borderTopColor: Colors.border
  },
  returnsTotalLabel: {
    fontSize: Typography.xs,
    fontWeight: "700",
    color: Colors.clay
  },
  returnsTotalVal: {
    fontSize: Typography.sm,
    fontWeight: "800",
    color: Colors.danger
  }
});

