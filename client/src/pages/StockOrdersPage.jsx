import { useEffect, useMemo, useState } from "react";
import api from "../api/client";
import { getLocalDateString } from "../utils/date";
import "./ReturnsPage.css";

const SUPPLIERS = ["Ruhunu Foods", "Gajamuthu Foods"];

const supplierDirectory = {
  "Ruhunu Foods": {
    companyName: "Ruhunu Foods (Pvt) Ltd.",
    streetAddress: "No: 235, Digana Road",
    cityPostal: "Kundasale 20168, Sri Lanka",
    email: ""
  },
  "Gajamuthu Foods": {
    companyName: "Gajamuthu Food Products Pvt Ltd",
    streetAddress: "No 34, Jayathilakawatta Estate",
    cityPostal: "Horana, Western Province, Sri Lanka",
    email: ""
  }
};

const formatDate = (val) =>
  val
    ? new Date(val).toLocaleDateString("en-LK", {
        year: "numeric",
        month: "short",
        day: "numeric"
      })
    : "-";

const formatProductLabel = (name, variant) => {
  const cleanName = String(name || "").trim();
  const cleanVariant = String(variant || "").trim();
  if (!cleanVariant) return cleanName;
  if (cleanName.toLowerCase().includes(cleanVariant.toLowerCase())) {
    return cleanName;
  }
  return `${cleanName} ${cleanVariant}`.trim();
};

const poStatusMeta = {
  draft: {
    label: "Draft (කෙටුම්පත)",
    badge: "bg-slate-200 text-slate-800 dark:bg-slate-700 dark:text-slate-200"
  },
  sent: {
    label: "Sent to Company (යැවූවා)",
    badge: "bg-blue-100 text-blue-800 dark:bg-blue-900/40 dark:text-blue-200"
  },
  received: {
    label: "Stock Received (තොග ලැබුණා)",
    badge: "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200"
  },
  cancelled: {
    label: "Cancelled (අවලංගු කළා)",
    badge: "bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300"
  }
};

const buildPoShareText = (po) => {
  if (!po) return "";
  const lines = [
    `*JSP DISTRIBUTORS — STOCK PURCHASE ORDER*`,
    `PO No: ${po.poNo}`,
    `Supplier: ${supplierDirectory[po.supplier]?.companyName || po.supplier}`,
    `Date: ${formatDate(po.createdAt)}`,
    ``,
    `*Order Items:*`
  ];
  (po.items || []).forEach((it, idx) => {
    const label = formatProductLabel(it.productName, it.variant);
    lines.push(`${idx + 1}. ${label} — ${it.orderQty} units`);
  });
  const totalUnits = (po.items || []).reduce((sum, it) => sum + Number(it.orderQty || 0), 0);
  lines.push(``);
  lines.push(`Total Products: ${(po.items || []).length}`);
  lines.push(`*Total Units: ${totalUnits}*`);
  if (po.notes) {
    lines.push(`Notes: ${po.notes}`);
  }
  lines.push(``);
  lines.push(`Please confirm availability and delivery schedule to JSP Central Warehouse.`);
  return lines.join("\n");
};

const StockOrdersPage = () => {
  const [supplier, setSupplier] = useState("Ruhunu Foods");
  const [activeTab, setActiveTab] = useState("out_of_stock"); // "out_of_stock" | "low_stock" | "all_products" | "sent_orders"
  const [search, setSearch] = useState("");

  const [summary, setSummary] = useState(null);
  const [requisitions, setRequisitions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [successMsg, setSuccessMsg] = useState("");

  // Selected items map: { [productId]: { item, orderQty } }
  const [selectedMap, setSelectedMap] = useState({});
  const [orderNotes, setOrderNotes] = useState("");
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [creatingPo, setCreatingPo] = useState(false);

  // PO Document Preview / Share / Print modal
  const [viewingPo, setViewingPo] = useState(null);
  const [updatingPoStatus, setUpdatingPoStatus] = useState(false);

  // Receive Stock (One-Click FIFO Intake) modal
  const [receivingPo, setReceivingPo] = useState(null);
  const [receiveLines, setReceiveLines] = useState([]);
  const [receiveDate, setReceiveDate] = useState(() => getLocalDateString());
  const [receiveNotes, setReceiveNotes] = useState("");
  const [submittingReceive, setSubmittingReceive] = useState(false);

  const authHeader = useMemo(() => {
    const token = localStorage.getItem("token");
    return { Authorization: `Bearer ${token}` };
  }, []);

  const loadData = async () => {
    setLoading(true);
    setError("");
    try {
      const [sumRes, reqRes] = await Promise.all([
        api.get("/api/stock/replenishment-summary", { headers: authHeader }),
        api.get("/api/stock/requisitions", { headers: authHeader })
      ]);
      setSummary(sumRes.data);
      setRequisitions(reqRes.data || []);
    } catch (err) {
      setError(err.response?.data?.message || "Failed to load stock orders data");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const filterProductList = (list) => {
    const scoped = (list || []).filter((i) => i.supplier === supplier);
    const q = search.trim().toLowerCase();
    if (!q) return scoped;
    return scoped.filter(
      (i) =>
        (i.displayName || "").toLowerCase().includes(q) ||
        (i.productName || "").toLowerCase().includes(q) ||
        (i.variant || "").toLowerCase().includes(q) ||
        (i.categoryName || "").toLowerCase().includes(q)
    );
  };

  const supplierOutOfStock = useMemo(
    () => filterProductList(summary?.outOfStock),
    [summary, supplier, search]
  );

  const supplierLowStock = useMemo(
    () => filterProductList(summary?.lowStock),
    [summary, supplier, search]
  );

  const supplierAllProducts = useMemo(
    () => filterProductList(summary?.allProducts),
    [summary, supplier, search]
  );

  const supplierRequisitions = useMemo(() => {
    const list = requisitions.filter((po) => po.supplier === supplier);
    const q = search.trim().toLowerCase();
    if (!q) return list;
    return list.filter(
      (po) =>
        (po.poNo || "").toLowerCase().includes(q) ||
        (po.items || []).some(
          (it) =>
            (it.productName || "").toLowerCase().includes(q) ||
            (it.variant || "").toLowerCase().includes(q)
        )
    );
  }, [requisitions, supplier, search]);

  const currentTabItems =
    activeTab === "out_of_stock"
      ? supplierOutOfStock
      : activeTab === "low_stock"
      ? supplierLowStock
      : supplierAllProducts;

  const selectedEntries = useMemo(
    () =>
      Object.values(selectedMap).filter(
        (entry) => entry.item.supplier === supplier && Number(entry.orderQty) > 0
      ),
    [selectedMap, supplier]
  );

  const selectedTotalUnits = useMemo(
    () => selectedEntries.reduce((sum, entry) => sum + Number(entry.orderQty || 0), 0),
    [selectedEntries]
  );

  const toggleSelectItem = (item) => {
    setSelectedMap((prev) => {
      const next = { ...prev };
      if (next[item.productId]) {
        delete next[item.productId];
      } else {
        const defaultQty = item.suggestedQty > 0 ? item.suggestedQty : 1;
        next[item.productId] = {
          item,
          orderQty: defaultQty
        };
      }
      return next;
    });
  };

  const handleToggleSelectAllVisible = () => {
    const allSelected =
      currentTabItems.length > 0 && currentTabItems.every((it) => Boolean(selectedMap[it.productId]));
    setSelectedMap((prev) => {
      const next = { ...prev };
      if (allSelected) {
        currentTabItems.forEach((it) => delete next[it.productId]);
      } else {
        currentTabItems.forEach((it) => {
          if (!next[it.productId]) {
            next[it.productId] = {
              item: it,
              orderQty: it.suggestedQty > 0 ? it.suggestedQty : 1
            };
          }
        });
      }
      return next;
    });
  };

  const handleOrderQtyChange = (item, rawQty) => {
    const parsed = Math.floor(Number(rawQty) || 0);
    if (parsed <= 0) {
      setSelectedMap((prev) => {
        if (!prev[item.productId]) return prev;
        const next = { ...prev };
        delete next[item.productId];
        return next;
      });
      return;
    }

    setSelectedMap((prev) => ({
      ...prev,
      [item.productId]: {
        item,
        orderQty: parsed
      }
    }));
  };

  const handleCreatePurchaseOrder = async (initialStatus = "sent") => {
    if (selectedEntries.length === 0) return;
    setCreatingPo(true);
    setError("");
    try {
      // Strictly quantity-only payload (no prices or internal codes sent)
      const payload = {
        supplier,
        status: initialStatus,
        notes: orderNotes.trim(),
        items: selectedEntries.map(({ item, orderQty }) => ({
          productId: item.productId,
          orderQty,
          pendingOrderDemand: item.pendingOrderDemand,
          suggestedQty: item.suggestedQty
        }))
      };
      const res = await api.post("/api/stock/requisitions", payload, { headers: authHeader });
      setShowCreateModal(false);
      setSelectedMap({});
      setOrderNotes("");
      setViewingPo(res.data);
      setSuccessMsg(`Stock Order ${res.data.poNo} created for ${res.data.supplier}!`);
      await loadData();
    } catch (err) {
      setError(err.response?.data?.message || "Failed to create stock order");
    } finally {
      setCreatingPo(false);
    }
  };

  const handleUpdatePoStatus = async (po, nextStatus) => {
    if (nextStatus === "cancelled") {
      const confirmed = window.confirm(
        `Cancel Stock Order ${po.poNo} for ${po.supplier}?\n\nමෙම තොග ඇණවුම (${po.poNo}) අවලංගු කිරීමට ඔබට විශ්වාසද? අවලංගු කළ පසු තොග ලබාගැනීම කළ නොහැක.`
      );
      if (!confirmed) return;
    }
    setUpdatingPoStatus(true);
    setError("");
    try {
      const res = await api.patch(
        `/api/stock/requisitions/${po._id}/status`,
        { status: nextStatus },
        { headers: authHeader }
      );
      if (viewingPo?._id === po._id) setViewingPo(res.data);
      setSuccessMsg(`Stock Order ${po.poNo} marked as ${nextStatus}.`);
      await loadData();
    } catch (err) {
      setError(err.response?.data?.message || "Failed to update stock order status");
    } finally {
      setUpdatingPoStatus(false);
    }
  };

  const handleShareWhatsApp = async (po) => {
    const text = buildPoShareText(po);
    window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, "_blank", "noopener,noreferrer");
    if (po.status === "draft") {
      await handleUpdatePoStatus(po, "sent");
    }
  };

  const handleShareEmail = async (po) => {
    const subject = `Stock Purchase Order ${po.poNo} - JSP Distributors (${po.supplier})`;
    const body = buildPoShareText(po).replace(/\*/g, "");
    const to = supplierDirectory[po.supplier]?.email || "";
    window.location.href = `mailto:${encodeURIComponent(to)}?subject=${encodeURIComponent(
      subject
    )}&body=${encodeURIComponent(body)}`;
    if (po.status === "draft") {
      await handleUpdatePoStatus(po, "sent");
    }
  };

  // Open One-Click Stock Intake Modal (supplier invoice prices & expiry entered here on physical arrival)
  const handleOpenReceiveModal = (po) => {
    setReceivingPo(po);
    setReceiveDate(getLocalDateString());
    setReceiveNotes("");
    setReceiveLines(
      (po.items || []).map((it) => {
        const prodObj = typeof it.productId === "object" && it.productId ? it.productId : null;
        const pid = prodObj ? prodObj._id : it.productId;
        const refBilling =
          Number(it.unitBillingPrice || 0) > 0
            ? Number(it.unitBillingPrice)
            : Number(prodObj?.currentBillingPrice || 0);
        const refSelling =
          Number(it.unitSellingPrice || 0) > 0
            ? Number(it.unitSellingPrice)
            : Number(prodObj?.currentSellingPrice || refBilling || 0);
        return {
          productId: pid,
          productName: formatProductLabel(it.productName, it.variant),
          orderQty: it.orderQty,
          receivedQty: it.orderQty,
          billingPrice: refBilling,
          sellingPrice: refSelling,
          expiryDate: ""
        };
      })
    );
  };

  const handleReceiveFieldChange = (idx, field, val) => {
    setReceiveLines((prev) =>
      prev.map((row, i) => (i === idx ? { ...row, [field]: val } : row))
    );
  };

  const handleConfirmReceiveStock = async (e) => {
    e.preventDefault();
    if (!receivingPo) return;
    setSubmittingReceive(true);
    setError("");
    try {
      const payload = {
        receivedDate: receiveDate,
        notes: receiveNotes.trim(),
        items: receiveLines.map((row) => ({
          productId: row.productId,
          receivedQty: Number(row.receivedQty || 0),
          billingPrice: Number(row.billingPrice || 0),
          sellingPrice: Number(row.sellingPrice || 0),
          expiryDate: row.expiryDate || undefined
        }))
      };
      const res = await api.post(
        `/api/stock/requisitions/${receivingPo._id}/receive`,
        payload,
        { headers: authHeader }
      );
      setSuccessMsg(
        res.data.message ||
          `Stock Order ${receivingPo.poNo} received! FIFO batches created and warehouse stock updated.`
      );
      setReceivingPo(null);
      await loadData();
    } catch (err) {
      setError(err.response?.data?.message || "Failed to receive stock into inventory");
    } finally {
      setSubmittingReceive(false);
    }
  };

  const supplierCountsMap = useMemo(() => {
    const map = {};
    (summary?.supplierSummary || []).forEach((s) => {
      map[s.supplier] = s;
    });
    return map;
  }, [summary]);

  return (
    <section className="space-y-6">
      {/* Page Header */}
      <div className="rounded-2xl bg-white/90 dark:bg-slate-800/90 p-6 shadow border border-slatewash/50 dark:border-slate-700">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-ink dark:text-slate-100">
              Stock Orders (තොග ඇණවුම්)
            </h1>
            <p className="text-[13px] font-medium text-slate-700 dark:text-slate-200 mt-1">
              Select any product from Ruhunu Foods or Gajamuthu Foods, enter quantities, send your quantity-only order (PO-*), and receive lorry loads in one click.
            </p>
          </div>
          {activeTab !== "sent_orders" && selectedEntries.length > 0 && (
            <button
              type="button"
              onClick={() => setShowCreateModal(true)}
              className="flex items-center gap-2 rounded-xl bg-ink dark:bg-clay px-5 py-3 text-sm font-bold text-sand dark:text-white shadow-md hover:opacity-90 transition"
            >
              Create Company Order ({selectedEntries.length} products • {selectedTotalUnits} units)
            </button>
          )}
        </div>
      </div>

      {error && (
        <div className="rounded-2xl border border-red-300 bg-red-50 dark:bg-red-900/20 dark:border-red-800 px-4 py-3 text-sm font-medium text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      {successMsg && (
        <div className="flex items-center justify-between rounded-xl border border-emerald-300 bg-emerald-50 dark:bg-emerald-900/20 dark:border-emerald-800 p-4 text-sm text-emerald-900 dark:text-emerald-200 shadow-sm">
          <span className="font-semibold">{successMsg}</span>
          <button
            onClick={() => setSuccessMsg("")}
            className="ml-4 font-bold text-xs uppercase text-emerald-700 dark:text-emerald-300 hover:underline"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Supplier Switcher Cards */}
      <div className="grid gap-3 sm:grid-cols-2">
        {SUPPLIERS.map((sup) => {
          const sInfo = supplierCountsMap[sup] || {
            allProductsCount: 0,
            outOfStockCount: 0,
            lowStockCount: 0
          };
          const active = supplier === sup;
          return (
            <button
              key={sup}
              type="button"
              onClick={() => {
                setSupplier(sup);
                setSelectedMap({});
              }}
              className={`rounded-2xl p-4 text-left border-2 transition ${
                active
                  ? "border-ink dark:border-clay bg-white dark:bg-slate-800 shadow-md"
                  : "border-slatewash dark:border-slate-700 bg-white/60 dark:bg-slate-800/50 hover:bg-white dark:hover:bg-slate-800"
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <div>
                  <div className="text-base font-extrabold text-ink dark:text-slate-100">{sup}</div>
                  <div className="mt-1.5 flex flex-wrap gap-2 text-xs">
                    <span className="rounded-full bg-red-100 dark:bg-red-900/40 px-2.5 py-0.5 font-bold text-red-700 dark:text-red-300">
                      Out of Stock: {sInfo.outOfStockCount}
                    </span>
                    <span className="rounded-full bg-amber-100 dark:bg-amber-900/40 px-2.5 py-0.5 font-bold text-amber-800 dark:text-amber-300">
                      Low Stock: {sInfo.lowStockCount}
                    </span>
                    <span className="rounded-full bg-slate-100 dark:bg-slate-700 px-2.5 py-0.5 font-bold text-slate-700 dark:text-slate-200">
                      Catalog: {sInfo.allProductsCount}
                    </span>
                  </div>
                </div>
                <span
                  className={`rounded-full px-3 py-1 text-xs font-bold ${
                    active
                      ? "bg-ink text-sand dark:bg-clay dark:text-white"
                      : "bg-slatewash dark:bg-slate-700 text-ink/70 dark:text-slate-300"
                  }`}
                >
                  {active ? "Active" : "Switch"}
                </span>
              </div>
            </button>
          );
        })}
      </div>

      {/* 4 Simple Tabs */}
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4 rounded-2xl bg-white/80 dark:bg-slate-800/80 p-2 shadow border border-slatewash/40 dark:border-slate-700">
        {[
          {
            id: "out_of_stock",
            label: "Out of Stock",
            sub: "ඉවර වූ භාණ්ඩ",
            count: supplierOutOfStock.length
          },
          {
            id: "low_stock",
            label: "Low Stock",
            sub: "අඩු වූ භාණ්ඩ",
            count: supplierLowStock.length
          },
          {
            id: "all_products",
            label: "All Products",
            sub: "සියලුම භාණ්ඩ",
            count: supplierAllProducts.length
          },
          {
            id: "sent_orders",
            label: "Sent Orders (PO-*)",
            sub: "යැවූ ඇණවුම්",
            count: supplierRequisitions.length
          }
        ].map((tab) => {
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id)}
              className={`rounded-xl px-4 py-3 text-left transition ${
                isActive
                  ? "bg-ink text-sand dark:bg-clay dark:text-white shadow"
                  : "bg-transparent text-ink/80 dark:text-slate-200 hover:bg-slatewash/40 dark:hover:bg-slate-700/60"
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-bold">{tab.label}</span>
                <span
                  className={`rounded-full px-2 py-0.5 text-xs font-extrabold ${
                    isActive
                      ? "bg-white/20 text-white"
                      : "bg-slatewash dark:bg-slate-700 text-ink dark:text-slate-200"
                  }`}
                >
                  {tab.count}
                </span>
              </div>
              <div
                className={`text-[13px] font-medium mt-0.5 ${
                  isActive ? "text-white/95" : "text-slate-700 dark:text-slate-200"
                }`}
              >
                {tab.sub}
              </div>
            </button>
          );
        })}
      </div>

      {/* Search & Selection Summary Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-white/80 dark:bg-slate-800/80 p-4 shadow border border-slatewash/40 dark:border-slate-700">
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={
            activeTab === "sent_orders"
              ? "Search PO number or product name..."
              : "Search by product name, pack size, or category..."
          }
          className="w-full max-w-sm rounded-xl border border-slatewash dark:border-slate-600 px-3 py-2 text-sm bg-white dark:bg-slate-900 text-ink dark:text-slate-100 focus:outline-none"
        />
        {activeTab !== "sent_orders" && (
          <div className="text-xs font-semibold text-slate-600 dark:text-slate-300">
            {selectedEntries.length > 0 ? (
              <span>
                Selected:{" "}
                <strong className="text-ink dark:text-white">
                  {selectedEntries.length} products ({selectedTotalUnits} units total)
                </strong>
              </span>
            ) : (
              "Tick products or enter an Order Qty to add them to your company order."
            )}
          </div>
        )}
      </div>

      {loading ? (
        <div className="rounded-2xl bg-white/80 dark:bg-slate-800 p-10 text-center text-sm text-slate-600 dark:text-slate-300 shadow">
          Loading stock orders catalog...
        </div>
      ) : activeTab !== "sent_orders" ? (
        /* QUANTITY-ONLY PRODUCT SELECTION TABLE (NO PRICES, NO INTERNAL ITEM CODES) */
        <div className="overflow-x-auto rounded-2xl bg-white dark:bg-slate-800 shadow border border-slatewash/40 dark:border-slate-700">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-slatewash dark:border-slate-700 bg-slatewash/30 dark:bg-slate-700/40 text-xs uppercase tracking-wider text-slate-600 dark:text-slate-300">
                <th className="p-4 w-12">
                  <input
                    type="checkbox"
                    checked={
                      currentTabItems.length > 0 &&
                      currentTabItems.every((it) => Boolean(selectedMap[it.productId]))
                    }
                    onChange={handleToggleSelectAllVisible}
                    className="h-4 w-4 rounded"
                  />
                </th>
                <th className="p-4 font-bold">Product Name &amp; Pack Size</th>
                <th className="p-4 font-bold text-center">Current Stock</th>
                <th className="p-4 font-bold text-center">Reorder Level</th>
                <th className="p-4 font-bold text-center">Pending Van Orders</th>
                <th className="p-4 font-bold text-center">Order Qty</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slatewash dark:divide-slate-700">
              {currentTabItems.map((item) => {
                const entry = selectedMap[item.productId];
                const isSelected = Boolean(entry);
                const displayQty = entry
                  ? entry.orderQty
                  : activeTab === "all_products" && item.stockStatus === "healthy"
                  ? 0
                  : item.suggestedQty;
                const productLabel = formatProductLabel(item.displayName || item.productName, item.variant);

                return (
                  <tr
                    key={item.productId}
                    className={`transition hover:bg-slatewash/20 dark:hover:bg-slate-700/30 ${
                      isSelected ? "bg-emerald-50/70 dark:bg-emerald-900/20" : ""
                    }`}
                  >
                    <td className="p-4">
                      <input
                        type="checkbox"
                        checked={isSelected}
                        onChange={() => toggleSelectItem(item)}
                        className="h-4 w-4 rounded"
                      />
                    </td>
                    <td className="p-4">
                      <div className="font-bold text-ink dark:text-slate-100">{productLabel}</div>
                      {item.categoryName && (
                        <div className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">
                          {item.categoryName}
                        </div>
                      )}
                    </td>
                    <td className="p-4 text-center">
                      <span
                        className={`inline-block rounded-full px-2.5 py-0.5 text-xs font-extrabold ${
                          item.currentStock <= 0
                            ? "bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300"
                            : item.stockStatus === "low_stock"
                            ? "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300"
                            : "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-300"
                        }`}
                      >
                        {item.currentStock}
                      </span>
                    </td>
                    <td className="p-4 text-center font-semibold text-slate-700 dark:text-slate-200">
                      {item.reorderLevel}
                    </td>
                    <td className="p-4 text-center">
                      {item.pendingOrderDemand > 0 ? (
                        <span className="rounded-full bg-blue-100 dark:bg-blue-900/40 px-2.5 py-0.5 text-xs font-bold text-blue-700 dark:text-blue-300">
                          {item.pendingOrderDemand} needed
                        </span>
                      ) : (
                        <span className="text-xs text-slate-500 dark:text-slate-400">0</span>
                      )}
                    </td>
                    <td className="p-4">
                      <div className="flex items-center justify-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleOrderQtyChange(item, Math.max(0, displayQty - 5))}
                          className="h-8 w-8 rounded-lg border border-slatewash dark:border-slate-600 bg-white dark:bg-slate-900 font-bold text-ink dark:text-slate-100"
                          aria-label="Decrease order quantity"
                        >
                          −
                        </button>
                        <input
                          type="number"
                          min="0"
                          value={displayQty}
                          onChange={(e) => handleOrderQtyChange(item, e.target.value)}
                          className="h-8 w-20 rounded-lg border border-slatewash dark:border-slate-600 bg-white dark:bg-slate-900 text-center text-sm font-extrabold text-ink dark:text-slate-100"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            handleOrderQtyChange(
                              item,
                              displayQty === 0 ? 5 : displayQty + 5
                            )
                          }
                          className="h-8 w-8 rounded-lg border border-slatewash dark:border-slate-600 bg-white dark:bg-slate-900 font-bold text-ink dark:text-slate-100"
                          aria-label="Increase order quantity"
                        >
                          +
                        </button>
                      </div>
                      {item.suggestedQty > 0 && (
                        <div className="text-center text-[11px] font-medium text-slate-600 dark:text-slate-300 mt-0.5">
                          Suggested: {item.suggestedQty}
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}

              {currentTabItems.length === 0 && (
                <tr>
                  <td colSpan="6" className="p-10 text-center text-slate-600 dark:text-slate-300">
                    {activeTab === "out_of_stock"
                      ? `Great news! No out-of-stock products for ${supplier}. Switch to "All Products" to order any item.`
                      : activeTab === "low_stock"
                      ? `No low-stock products for ${supplier}. Switch to "All Products" to order any item.`
                      : `No products match your search for ${supplier}.`}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      ) : (
        /* SENT ORDERS (PO-*) TAB — QUANTITY ONLY */
        <div className="overflow-x-auto rounded-2xl bg-white dark:bg-slate-800 shadow border border-slatewash/40 dark:border-slate-700">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-slatewash dark:border-slate-700 bg-slatewash/30 dark:bg-slate-700/40 text-xs uppercase tracking-wider text-slate-600 dark:text-slate-300">
                <th className="p-4 font-bold">Date</th>
                <th className="p-4 font-bold">PO Number</th>
                <th className="p-4 font-bold">Ordered Products &amp; Units</th>
                <th className="p-4 font-bold">Status</th>
                <th className="p-4 font-bold text-center">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slatewash dark:divide-slate-700">
              {supplierRequisitions.map((po) => {
                const totalUnits = (po.items || []).reduce((s, it) => s + Number(it.orderQty || 0), 0);
                const statusInfo = poStatusMeta[po.status] || poStatusMeta.draft;
                const canReceive = po.status === "draft" || po.status === "sent";

                return (
                  <tr key={po._id} className="hover:bg-slatewash/10 dark:hover:bg-slate-700/30 transition">
                    <td className="p-4">
                      <div className="font-semibold text-ink dark:text-slate-100">
                        {formatDate(po.createdAt)}
                      </div>
                      <div className="text-xs text-slate-600 dark:text-slate-300">
                        By {po.createdBy?.name || "Manager"}
                      </div>
                    </td>
                    <td className="p-4 font-mono text-xs font-bold text-ink dark:text-slate-100">
                      <span className="rounded-full bg-slatewash/70 dark:bg-slate-700 px-2.5 py-1">
                        {po.poNo}
                      </span>
                    </td>
                    <td className="p-4 text-ink dark:text-slate-100">
                      <div className="font-bold">
                        {(po.items || []).length} Products • {totalUnits} Units
                      </div>
                      <div className="text-xs text-slate-600 dark:text-slate-300 mt-0.5 line-clamp-1">
                        {(po.items || [])
                          .slice(0, 3)
                          .map((it) => `${formatProductLabel(it.productName, it.variant)} (${it.orderQty})`)
                          .join(", ")}
                        {(po.items || []).length > 3 ? ` +${po.items.length - 3} more` : ""}
                      </div>
                    </td>
                    <td className="p-4">
                      <span className={`inline-block rounded-full px-2.5 py-1 text-xs font-bold ${statusInfo.badge}`}>
                        {statusInfo.label}
                      </span>
                      {po.receivedAt && (
                        <div className="text-xs text-emerald-700 dark:text-emerald-400 mt-0.5">
                          Received {formatDate(po.receivedAt)}
                        </div>
                      )}
                    </td>
                    <td className="p-4">
                      <div className="flex flex-wrap items-center justify-center gap-2">
                        <button
                          onClick={() => setViewingPo(po)}
                          className="rounded-lg border border-ink/20 dark:border-slate-600 px-3 py-1.5 text-xs font-bold text-ink dark:text-slate-100 hover:bg-slatewash/40 dark:hover:bg-slate-700 transition"
                        >
                          View / Send / Print
                        </button>
                        {canReceive && (
                          <button
                            onClick={() => handleOpenReceiveModal(po)}
                            className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-700 transition shadow-sm"
                          >
                            Receive Stock (තොග ලැබුණා)
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}

              {supplierRequisitions.length === 0 && (
                <tr>
                  <td colSpan="5" className="p-10 text-center text-slate-600 dark:text-slate-300">
                    No stock orders created for {supplier} yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* CONFIRM CREATE PO MODAL (QUANTITY ONLY — NO PRICES OR INTERNAL CODES) */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
          <div className="w-full max-w-lg rounded-2xl bg-white dark:bg-slate-800 p-6 shadow-2xl space-y-4 border border-slatewash dark:border-slate-700">
            <div>
              <h3 className="text-lg font-extrabold text-ink dark:text-slate-100">
                Create Company Stock Order ({supplier})
              </h3>
              <p className="text-[13px] font-medium text-slate-700 dark:text-slate-200 mt-1">
                {supplier} වෙත නව තොග ඇණවුමක් සාදන්න (භාණ්ඩ නාමය සහ ප්‍රමාණය පමණයි)
              </p>
            </div>

            <div className="max-h-56 overflow-y-auto rounded-xl border border-slatewash dark:border-slate-700 divide-y divide-slatewash dark:divide-slate-700 text-sm">
              {selectedEntries.map(({ item, orderQty }, idx) => (
                <div key={item.productId} className="flex items-center justify-between p-3 gap-3">
                  <div className="font-bold text-ink dark:text-slate-100">
                    {idx + 1}. {formatProductLabel(item.displayName || item.productName, item.variant)}
                  </div>
                  <div className="shrink-0 rounded-lg bg-slatewash/60 dark:bg-slate-700 px-2.5 py-1 text-xs font-extrabold text-ink dark:text-slate-100">
                    {orderQty} units
                  </div>
                </div>
              ))}
            </div>

            <div className="flex items-center justify-between rounded-xl bg-slatewash/40 dark:bg-slate-900 p-3 text-sm font-extrabold text-ink dark:text-slate-100">
              <span>Total Products: {selectedEntries.length}</span>
              <span>Total Units: {selectedTotalUnits}</span>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 dark:text-slate-200 mb-1">
                Delivery Instructions / Notes (Optional)
              </label>
              <textarea
                rows="2"
                value={orderNotes}
                onChange={(e) => setOrderNotes(e.target.value)}
                placeholder="e.g. Urgent lorry delivery needed before Friday..."
                className="w-full rounded-xl border border-slatewash dark:border-slate-600 bg-white dark:bg-slate-900 p-2.5 text-sm text-ink dark:text-slate-100"
              />
            </div>

            <div className="flex flex-wrap justify-end gap-2 pt-3 border-t border-slatewash dark:border-slate-700">
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                disabled={creatingPo}
                className="rounded-xl border border-slatewash dark:border-slate-600 px-4 py-2 text-xs font-bold text-ink dark:text-slate-200"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => handleCreatePurchaseOrder("draft")}
                disabled={creatingPo}
                className="rounded-xl border border-ink/30 dark:border-slate-500 px-4 py-2 text-xs font-bold text-ink dark:text-slate-100 hover:bg-slatewash/30"
              >
                Save as Draft
              </button>
              <button
                type="button"
                onClick={() => handleCreatePurchaseOrder("sent")}
                disabled={creatingPo}
                className="rounded-xl bg-ink dark:bg-clay px-5 py-2 text-xs font-bold text-sand dark:text-white hover:opacity-90 disabled:opacity-50"
              >
                {creatingPo ? "Creating..." : "Create & Open PO to Send"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* PRINTABLE A4 PURCHASE ORDER MODAL (QUANTITY ONLY — NO PRICES, NO INTERNAL ITEM CODES) */}
      {viewingPo && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm print:absolute print:inset-0 print:bg-white print:p-0 print:backdrop-blur-none overflow-y-auto">
          <div className="w-full max-w-3xl rounded-2xl bg-white p-6 shadow-2xl print:shadow-none print:max-w-none print:rounded-none printable-invoice print-document-sheet text-slate-900">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3 border-b border-slatewash pb-3 print:hidden">
              <div>
                <h3 className="text-lg font-extrabold text-ink">
                  Company Stock Order ({viewingPo.poNo})
                </h3>
                <p className="text-xs text-slate-600">
                  Send to {viewingPo.supplier} via WhatsApp, Email, or Print A4 PDF
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  onClick={() => handleShareWhatsApp(viewingPo)}
                  className="rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-emerald-700 transition"
                >
                  Send via WhatsApp
                </button>
                <button
                  onClick={() => handleShareEmail(viewingPo)}
                  className="rounded-xl bg-blue-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-blue-700 transition"
                >
                  Send via Email
                </button>
                <button
                  onClick={() => window.print()}
                  className="rounded-xl bg-ink px-3.5 py-2 text-xs font-bold text-sand hover:bg-ink/90 transition"
                >
                  Print / Save PDF
                </button>
                {(viewingPo.status === "draft" || viewingPo.status === "sent") && (
                  <button
                    onClick={() => {
                      const target = viewingPo;
                      setViewingPo(null);
                      handleOpenReceiveModal(target);
                    }}
                    className="rounded-xl bg-teal-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-teal-700 transition"
                  >
                    Receive Stock
                  </button>
                )}
                {viewingPo.status !== "received" && viewingPo.status !== "cancelled" && (
                  <button
                    onClick={() => handleUpdatePoStatus(viewingPo, "cancelled")}
                    disabled={updatingPoStatus}
                    className="rounded-xl border border-red-300 px-3 py-2 text-xs font-bold text-red-600 hover:bg-red-50 transition"
                  >
                    Cancel PO
                  </button>
                )}
                <button
                  onClick={() => setViewingPo(null)}
                  className="rounded-xl border border-slatewash px-3.5 py-2 text-xs font-bold text-ink hover:bg-slatewash/30 transition"
                >
                  Close
                </button>
              </div>
            </div>

            <div className="p-2 print:p-0">
              <div className="flex justify-between items-start border-b-2 border-ink pb-5">
                <div className="flex items-center gap-4">
                  <img src="/logo.png" alt="JSP logo" className="h-16 w-16 object-contain" />
                  <div>
                    <h1 className="text-2xl sm:text-3xl font-black tracking-tight text-slate-900">
                      JSP DISTRIBUTORS
                    </h1>
                    <p className="text-xs font-semibold text-slate-700 mt-0.5">
                      130/B, Padavi - Parackramapura
                    </p>
                    <p className="text-xs text-slate-600">
                      Central Warehouse Stock Order • Tel: 0767761382 | Email: dilshanrajitha201@gmail.com
                    </p>
                  </div>
                </div>
                <div className="text-right">
                  <div className="inline-block bg-ink text-sand font-mono text-xs px-3 py-1.5 rounded-md font-bold mb-2">
                    PURCHASE ORDER
                  </div>
                  <div className="text-xs font-semibold text-slate-600">PO Number</div>
                  <div className="font-mono text-sm font-bold text-ink">{viewingPo.poNo}</div>
                  <div className="text-xs font-semibold text-slate-600 mt-1.5">Order Date</div>
                  <div className="text-sm font-bold text-ink">{formatDate(viewingPo.createdAt)}</div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-8 my-5 text-sm">
                <div>
                  <div className="font-bold text-slate-600 uppercase tracking-wide text-xs">
                    Supplier Company:
                  </div>
                  <div className="font-bold text-ink mt-1.5 text-base">
                    {supplierDirectory[viewingPo.supplier]?.companyName || viewingPo.supplier}
                  </div>
                  <div className="text-slate-700 mt-1">
                    {supplierDirectory[viewingPo.supplier]?.streetAddress}
                  </div>
                  <div className="text-slate-700">
                    {supplierDirectory[viewingPo.supplier]?.cityPostal}
                  </div>
                </div>
                <div>
                  <div className="font-bold text-slate-600 uppercase tracking-wide text-xs">
                    Deliver To:
                  </div>
                  <div className="font-bold text-slate-900 mt-1.5 text-base">JSP Central Warehouse</div>
                  <div className="text-slate-700 mt-0.5">130/B, Padavi - Parackramapura</div>
                  <div className="text-slate-700 mt-1">
                    Ordered by: {viewingPo.createdBy?.name || "Manager"}
                  </div>
                  <div className="text-slate-700">
                    Status: <strong className="uppercase">{viewingPo.status}</strong>
                  </div>
                </div>
              </div>

              {/* Clean Quantity-Only PO Table (No Item Codes, No Prices, No Totals) */}
              <table className="w-full border-collapse text-left text-sm my-5">
                <thead>
                  <tr className="border-b-2 border-ink bg-slatewash/40 font-bold text-ink">
                    <th className="p-2.5 w-14 text-center">#</th>
                    <th className="p-2.5">Product Name &amp; Pack Size</th>
                    <th className="p-2.5 w-36 text-center">Order Quantity</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slatewash">
                  {(viewingPo.items || []).map((item, idx) => (
                    <tr key={idx}>
                      <td className="p-2.5 text-center font-mono">{idx + 1}</td>
                      <td className="p-2.5 font-bold text-ink">
                        {formatProductLabel(item.productName, item.variant)}
                      </td>
                      <td className="p-2.5 text-center font-extrabold text-ink">
                        {item.orderQty} units
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>

              <div className="flex justify-between items-start border-t border-slatewash pt-4">
                <div className="max-w-sm text-xs text-slate-600">
                  {viewingPo.notes ? (
                    <>
                      <strong>Notes:</strong> {viewingPo.notes}
                    </>
                  ) : (
                    <em>Please supply fresh batches with valid expiry dates.</em>
                  )}
                </div>
                <div className="w-60">
                  <div className="flex justify-between text-xs py-1">
                    <span className="text-slate-600">Total Products:</span>
                    <span className="font-bold">{(viewingPo.items || []).length}</span>
                  </div>
                  <div className="flex justify-between border-t-2 border-ink pt-2 text-sm font-bold text-ink">
                    <span>Total Order Units:</span>
                    <span>
                      {(viewingPo.items || []).reduce((s, i) => s + Number(i.orderQty || 0), 0)} units
                    </span>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-12 mt-14 text-xs text-center">
                <div className="border-t border-ink/40 pt-3">
                  <div className="font-bold text-ink">Prepared &amp; Authorized By</div>
                  <div className="text-slate-600 mt-0.5">JSP Distributors</div>
                </div>
                <div className="border-t border-ink/40 pt-3">
                  <div className="font-bold text-ink">Supplier Confirmation</div>
                  <div className="text-slate-600 mt-0.5">{viewingPo.supplier}</div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ONE-CLICK STOCK INTAKE (RECEIVE STOCK) MODAL — ENTER SUPPLIER INVOICE PRICES & EXPIRY ON ARRIVAL */}
      {receivingPo && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm overflow-y-auto">
          <form
            onSubmit={handleConfirmReceiveStock}
            className="w-full max-w-4xl rounded-2xl bg-white dark:bg-slate-800 p-6 shadow-2xl space-y-4 border border-slatewash dark:border-slate-700"
          >
            <div className="flex items-start justify-between border-b border-slatewash dark:border-slate-700 pb-3">
              <div>
                <h3 className="text-lg font-extrabold text-ink dark:text-slate-100">
                  Receive Lorry Stock into Warehouse (තොග ලැබුණු බව සටහන් කරන්න)
                </h3>
                <p className="text-[13px] font-medium text-slate-700 dark:text-slate-200 mt-1">
                  PO: <strong className="font-mono">{receivingPo.poNo}</strong> • Supplier:{" "}
                  <strong>{receivingPo.supplier}</strong>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setReceivingPo(null)}
                className="text-xl font-bold text-slate-500 hover:text-ink dark:text-slate-300"
              >
                &times;
              </button>
            </div>

            <div className="rounded-xl border border-emerald-200 bg-emerald-50 dark:bg-emerald-900/20 dark:border-emerald-800 p-3 text-[13px] text-emerald-900 dark:text-emerald-200">
              <strong>One-Click FIFO Intake:</strong> Enter the actual received quantities, supplier invoice billing &amp; selling prices, and expiry dates from the delivery invoice. Confirming will automatically create FIFO Stock Batches and increase warehouse stock.
            </div>

            <div className="grid sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-200 mb-1">
                  Received Date
                </label>
                <input
                  type="date"
                  value={receiveDate}
                  onChange={(e) => setReceiveDate(e.target.value)}
                  className="w-full rounded-xl border border-slatewash dark:border-slate-600 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-ink dark:text-slate-100"
                  required
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 dark:text-slate-200 mb-1">
                  Supplier Invoice / Lorry Note (Optional)
                </label>
                <input
                  type="text"
                  value={receiveNotes}
                  onChange={(e) => setReceiveNotes(e.target.value)}
                  placeholder="e.g. Lorry INV-8821 received in full"
                  className="w-full rounded-xl border border-slatewash dark:border-slate-600 bg-white dark:bg-slate-900 px-3 py-2 text-sm text-ink dark:text-slate-100"
                />
              </div>
            </div>

            <div className="max-h-[45vh] overflow-y-auto rounded-xl border border-slatewash dark:border-slate-700">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="bg-slatewash/40 dark:bg-slate-700/50 text-slate-700 dark:text-slate-200 border-b border-slatewash dark:border-slate-700">
                    <th className="p-3 font-bold">Product Name &amp; Pack Size</th>
                    <th className="p-3 font-bold text-center">Ordered</th>
                    <th className="p-3 font-bold text-center">Received Qty</th>
                    <th className="p-3 font-bold">Billing Price (Rs.)</th>
                    <th className="p-3 font-bold">Selling Price (Rs.)</th>
                    <th className="p-3 font-bold">Expiry Date (Optional)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slatewash dark:divide-slate-700">
                  {receiveLines.map((row, idx) => (
                    <tr key={row.productId || idx}>
                      <td className="p-3 font-bold text-ink dark:text-slate-100">
                        {row.productName}
                      </td>
                      <td className="p-3 text-center font-bold text-slate-700 dark:text-slate-200">
                        {row.orderQty}
                      </td>
                      <td className="p-3 text-center">
                        <input
                          type="number"
                          min="0"
                          value={row.receivedQty}
                          onChange={(e) => handleReceiveFieldChange(idx, "receivedQty", e.target.value)}
                          className="w-20 rounded-lg border border-emerald-300 bg-white dark:bg-slate-900 px-2 py-1.5 text-center font-bold text-ink dark:text-slate-100"
                        />
                      </td>
                      <td className="p-3">
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          value={row.billingPrice}
                          onChange={(e) => handleReceiveFieldChange(idx, "billingPrice", e.target.value)}
                          className="w-24 rounded-lg border border-slatewash dark:border-slate-600 bg-white dark:bg-slate-900 px-2 py-1.5 font-mono text-ink dark:text-slate-100"
                        />
                      </td>
                      <td className="p-3">
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          value={row.sellingPrice}
                          onChange={(e) => handleReceiveFieldChange(idx, "sellingPrice", e.target.value)}
                          className="w-24 rounded-lg border border-slatewash dark:border-slate-600 bg-white dark:bg-slate-900 px-2 py-1.5 font-mono text-ink dark:text-slate-100"
                        />
                      </td>
                      <td className="p-3">
                        <input
                          type="date"
                          value={row.expiryDate}
                          onChange={(e) => handleReceiveFieldChange(idx, "expiryDate", e.target.value)}
                          className="rounded-lg border border-slatewash dark:border-slate-600 bg-white dark:bg-slate-900 px-2 py-1.5 text-ink dark:text-slate-100"
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="flex justify-end gap-3 pt-3 border-t border-slatewash dark:border-slate-700">
              <button
                type="button"
                onClick={() => setReceivingPo(null)}
                disabled={submittingReceive}
                className="rounded-xl border border-slatewash dark:border-slate-600 px-4 py-2.5 text-xs font-bold text-ink dark:text-slate-200"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submittingReceive}
                className="rounded-xl bg-emerald-600 px-6 py-2.5 text-sm font-bold text-white hover:bg-emerald-700 transition shadow disabled:opacity-50"
              >
                {submittingReceive ? "Creating FIFO Batches..." : "Confirm & Add to Warehouse Stock"}
              </button>
            </div>
          </form>
        </div>
      )}
    </section>
  );
};

export default StockOrdersPage;
