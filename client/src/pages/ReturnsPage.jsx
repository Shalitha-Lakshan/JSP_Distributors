import { useEffect, useMemo, useState } from "react";
import api from "../api/client";
import "./ReturnsPage.css";

const formatCurrency = (value) =>
  `Rs. ${Number(value || 0).toLocaleString("en-LK", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  })}`;

const formatDate = (value) =>
  value
    ? new Date(value).toLocaleDateString("en-LK", {
        year: "numeric",
        month: "short",
        day: "numeric"
      })
    : "-";

const SUPPLIERS = ["Ruhunu Foods", "Gajamuthu Foods"];

const supplierAddresses = {
  "Ruhunu Foods": {
    companyName: "Ruhunu Foods (Pvt) Ltd.",
    streetAddress: "No: 235, Digana Road",
    cityPostal: "Kundasale 20168",
    country: "Sri Lanka",
    email: ""
  },
  "Gajamuthu Foods": {
    companyName: "Gajamuthu Food Products Pvt Ltd",
    streetAddress: "No 34, Jayathilakawatta Estate",
    cityPostal: "Horana, Western Province",
    country: "Sri Lanka",
    email: ""
  }
};

const statementStatusMeta = {
  dispatched: {
    label: "Dispatched (යැවූවා)",
    badge: "bg-blue-100 text-blue-800 dark:bg-blue-900/40 dark:text-blue-200"
  },
  partially_acknowledged: {
    label: "Partially Acknowledged",
    badge: "bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-200"
  },
  acknowledged: {
    label: "Acknowledged (සමාගම භාරගත්තා)",
    badge: "bg-indigo-100 text-indigo-800 dark:bg-indigo-900/40 dark:text-indigo-200"
  },
  settled: {
    label: "Settled / Credit Received (ණය ලැබුණා)",
    badge: "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/40 dark:text-emerald-200"
  }
};

const buildStatementShareText = (invoice) => {
  if (!invoice) return "";
  const lines = [
    `*JSP DISTRIBUTORS — COMPANY RETURN STATEMENT*`,
    `Statement No: ${invoice.supplierInvoiceNo}`,
    `Company: ${supplierAddresses[invoice.supplierName]?.companyName || invoice.supplierName}`,
    `Date: ${formatDate(invoice.dispatchedAt)}`,
    invoice.transportRef ? `Transport / Lorry Ref: ${invoice.transportRef}` : null,
    ``,
    `*Returned Items:*`
  ].filter((line) => line !== null);

  (invoice.items || []).forEach((it, idx) => {
    const refPart = it.originalInvoiceNo ? ` (Ref: ${it.originalInvoiceNo})` : "";
    lines.push(
      `${idx + 1}. ${it.itemCode} - ${it.itemName} [${(it.condition || "expired").toUpperCase()}] x ${
        it.quantity
      } @ ${formatCurrency(it.returnPrice)} = ${formatCurrency(it.returnTotal)}${refPart}`
    );
  });

  const totalUnits = (invoice.items || []).reduce((sum, it) => sum + Number(it.quantity || 0), 0);
  lines.push(``);
  lines.push(`Total Units: ${totalUnits}`);
  lines.push(`*Total Claim Value: ${formatCurrency(invoice.totalAmount)}*`);
  lines.push(``);
  lines.push(`Please acknowledge receipt and issue a credit note to JSP Distributors.`);
  return lines.join("\n");
};

const ReturnsPage = () => {
  const [pendingReturns, setPendingReturns] = useState([]);
  const [dispatchHistory, setDispatchHistory] = useState([]);
  const [pendingInspections, setPendingInspections] = useState([]);
  const [inspectionHistory, setInspectionHistory] = useState([]);

  // Inspection modal state
  const [inspectingReturn, setInspectingReturn] = useState(null);
  const [inspectionForm, setInspectionForm] = useState({});
  const [inspectionNotes, setInspectionNotes] = useState("");
  const [submittingInspection, setSubmittingInspection] = useState(false);

  // Banner / feedback state
  const [successMsg, setSuccessMsg] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  // Filters & tabs
  const [search, setSearch] = useState("");
  const [conditionFilter, setConditionFilter] = useState("all");
  const [supplierFilter, setSupplierFilter] = useState("Ruhunu Foods");
  const [activeTab, setActiveTab] = useState("inspection"); // "inspection" | "pending" | "history" | "inspection_history"

  // Dispatch selections
  const [selectedItemKeys, setSelectedItemKeys] = useState([]);
  const [activeInvoice, setActiveInvoice] = useState(null);
  const [showInvoiceModal, setShowInvoiceModal] = useState(false);
  const [showConfirmModal, setShowConfirmModal] = useState(false);
  const [supplierName, setSupplierName] = useState("Ruhunu Foods");
  const [transportRef, setTransportRef] = useState("");
  const [dispatching, setDispatching] = useState(false);

  // Settlement modal state
  const [settlingStatement, setSettlingStatement] = useState(null);
  const [settlementTargetStatus, setSettlementTargetStatus] = useState("settled");
  const [creditNoteRef, setCreditNoteRef] = useState("");
  const [settlementNotes, setSettlementNotes] = useState("");
  const [updatingStatus, setUpdatingStatus] = useState(false);

  const authHeader = useMemo(() => {
    const token = localStorage.getItem("token");
    return { Authorization: `Bearer ${token}` };
  }, []);

  const loadData = async () => {
    setLoading(true);
    setError("");
    try {
      const [pendingRes, historyRes, pendingInspRes, inspHistRes] = await Promise.all([
        api.get("/api/returns/pending", { headers: authHeader }),
        api.get("/api/returns/dispatched", { headers: authHeader }),
        api.get("/api/returns/pending-inspection", { headers: authHeader }),
        api.get("/api/returns/inspections", { headers: authHeader })
      ]);
      setPendingReturns(pendingRes.data || []);
      setDispatchHistory(historyRes.data || []);
      setPendingInspections(pendingInspRes.data || []);
      setInspectionHistory(inspHistRes.data || []);
    } catch (err) {
      setError(err.response?.data?.message || "Failed to load returns data");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  // Per-supplier quick summary for switcher cards
  const supplierPendingTotals = useMemo(() => {
    const map = {};
    SUPPLIERS.forEach((sup) => {
      const list = pendingReturns.filter((item) => item.supplier === sup);
      map[sup] = {
        lines: list.length,
        units: list.reduce((sum, i) => sum + Number(i.quantity || 0), 0),
        value: list.reduce((sum, i) => sum + Number(i.returnTotal || 0), 0)
      };
    });
    return map;
  }, [pendingReturns]);

  // Filtered pending dispatch items
  const filteredPending = useMemo(() => {
    return pendingReturns.filter((item) => {
      const q = search.trim().toLowerCase();
      const matchesSearch =
        !q ||
        (item.invoiceNo || "").toLowerCase().includes(q) ||
        (item.customer?.name || "Walk-in").toLowerCase().includes(q) ||
        (item.itemName || "").toLowerCase().includes(q) ||
        (item.itemCode || "").toLowerCase().includes(q);

      const matchesCondition = conditionFilter === "all" || item.condition === conditionFilter;
      const matchesSupplier = supplierFilter === "all" || item.supplier === supplierFilter;

      return matchesSearch && matchesCondition && matchesSupplier;
    });
  }, [pendingReturns, search, conditionFilter, supplierFilter]);

  // KPI calculations (scoped to selected supplier)
  const stats = useMemo(() => {
    let totalValue = 0;
    let totalItemsCount = 0;
    let damagedCount = 0;
    let expiredCount = 0;
    let resellableCount = 0;
    let oldestDate = null;

    const supplierItems = pendingReturns.filter(
      (item) => supplierFilter === "all" || item.supplier === supplierFilter
    );

    supplierItems.forEach((item) => {
      totalValue += Number(item.returnTotal || 0);
      if (!oldestDate || new Date(item.createdAt) < new Date(oldestDate)) {
        oldestDate = item.createdAt;
      }
      const qty = Number(item.quantity || 0);
      totalItemsCount += qty;
      if (item.condition === "damaged") damagedCount += qty;
      else if (item.condition === "expired") expiredCount += qty;
      else resellableCount += qty;
    });

    const oldestAgeDays = oldestDate
      ? Math.max(0, Math.floor((new Date() - new Date(oldestDate)) / (1000 * 60 * 60 * 24)))
      : 0;

    return {
      totalValue,
      totalItemsCount,
      oldestAgeDays,
      damagedCount,
      expiredCount,
      resellableCount
    };
  }, [pendingReturns, supplierFilter]);

  const handleSelectToggle = (key) => {
    setSelectedItemKeys((prev) =>
      prev.includes(key) ? prev.filter((item) => item !== key) : [...prev, key]
    );
  };

  const handleSelectAllToggle = () => {
    const visibleKeys = filteredPending.map((r) => r.key);
    const allVisibleSelected =
      visibleKeys.length > 0 && visibleKeys.every((key) => selectedItemKeys.includes(key));

    if (allVisibleSelected) {
      setSelectedItemKeys((prev) => prev.filter((key) => !visibleKeys.includes(key)));
    } else {
      setSelectedItemKeys((prev) => {
        const next = new Set(prev);
        visibleKeys.forEach((k) => next.add(k));
        return Array.from(next);
      });
    }
  };

  // One-click generate statement for selected items (or all visible items for current supplier if none checked)
  const handleOpenStatementConfirm = () => {
    if (selectedItemKeys.length === 0 && filteredPending.length > 0) {
      setSelectedItemKeys(filteredPending.map((r) => r.key));
    }
    setSupplierName(supplierFilter);
    setTransportRef("");
    setShowConfirmModal(true);
  };

  const handleConfirmDispatch = async () => {
    if (selectedItemKeys.length === 0) return;

    const dispatchItems = pendingReturns
      .filter((item) => selectedItemKeys.includes(item.key))
      .map((item) => ({
        returnId: item.returnId,
        itemCode: item.itemCode,
        condition: item.condition
      }));

    setDispatching(true);
    setError("");
    try {
      const res = await api.post(
        "/api/returns/dispatch",
        {
          supplierName: supplierName.trim(),
          transportRef: transportRef.trim() || undefined,
          dispatchItems
        },
        { headers: authHeader }
      );

      await loadData();
      setSelectedItemKeys([]);
      setShowConfirmModal(false);
      setActiveInvoice(res.data);
      setShowInvoiceModal(true);
      setSuccessMsg(
        `Company Return Statement ${res.data.supplierInvoiceNo} created for ${res.data.supplierName}!`
      );
    } catch (err) {
      setError(err.response?.data?.message || "Failed to generate company return statement");
    } finally {
      setDispatching(false);
    }
  };

  const handleViewInvoice = (invoice) => {
    setActiveInvoice(invoice);
    setShowInvoiceModal(true);
  };

  const handlePrint = () => {
    window.print();
  };

  const handleShareWhatsApp = (invoice) => {
    const text = buildStatementShareText(invoice);
    window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, "_blank", "noopener,noreferrer");
  };

  const handleShareEmail = (invoice) => {
    const subject = `Company Return Statement ${invoice.supplierInvoiceNo} - JSP Distributors (${invoice.supplierName})`;
    const body = buildStatementShareText(invoice).replace(/\*/g, "");
    const to = supplierAddresses[invoice.supplierName]?.email || "";
    window.location.href = `mailto:${encodeURIComponent(to)}?subject=${encodeURIComponent(
      subject
    )}&body=${encodeURIComponent(body)}`;
  };

  // Status update (Dispatched -> Acknowledged -> Settled)
  const handleQuickAcknowledge = async (statement) => {
    setUpdatingStatus(true);
    setError("");
    try {
      const res = await api.patch(
        `/api/returns/supplier-returns/${statement._id}/status`,
        { status: "acknowledged" },
        { headers: authHeader }
      );
      setSuccessMsg(res.data.message || `Marked ${statement.supplierInvoiceNo} as Acknowledged.`);
      if (activeInvoice?._id === statement._id) {
        setActiveInvoice(res.data.supplierReturn);
      }
      await loadData();
    } catch (err) {
      setError(err.response?.data?.message || "Failed to update statement status");
    } finally {
      setUpdatingStatus(false);
    }
  };

  const handleOpenSettleModal = (statement, nextStatus = "settled") => {
    setSettlingStatement(statement);
    setSettlementTargetStatus(nextStatus);
    setCreditNoteRef(statement.creditNoteRef || "");
    setSettlementNotes(statement.settlementNotes || "");
  };

  const handleConfirmStatusUpdate = async (e) => {
    e.preventDefault();
    if (!settlingStatement) return;
    setUpdatingStatus(true);
    setError("");
    try {
      const res = await api.patch(
        `/api/returns/supplier-returns/${settlingStatement._id}/status`,
        {
          status: settlementTargetStatus,
          creditNoteRef: creditNoteRef.trim(),
          settlementNotes: settlementNotes.trim()
        },
        { headers: authHeader }
      );
      setSuccessMsg(
        res.data.message || `Updated ${settlingStatement.supplierInvoiceNo} to ${settlementTargetStatus}.`
      );
      if (activeInvoice?._id === settlingStatement._id) {
        setActiveInvoice(res.data.supplierReturn);
      }
      setSettlingStatement(null);
      await loadData();
    } catch (err) {
      setError(err.response?.data?.message || "Failed to update statement status");
    } finally {
      setUpdatingStatus(false);
    }
  };

  // Simple Guided Inspection Modal helpers (keyed by itemCode::condition to support multi-condition slips)
  const itemFormKey = (item) => `${item.itemCode}::${item.condition || "expired"}`;

  const handleOpenInspect = (ret) => {
    setInspectingReturn(ret);
    setInspectionNotes(ret.inspectionNotes || "");
    const initial = {};
    (ret.items || []).forEach((it) => {
      const isResellable = it.condition === "resellable";
      initial[itemFormKey(it)] = {
        approvedResellableQty: isResellable ? it.quantity : 0,
        rejectedQty: isResellable ? 0 : it.quantity,
        rejectionReason: isResellable ? "" : `Returned as ${it.condition}`
      };
    });
    setInspectionForm(initial);
  };

  const handleGoodQtyChange = (item, rawVal) => {
    const maxQty = Number(item.quantity || 0);
    const parsed = Math.max(0, Math.min(maxQty, Math.floor(Number(rawVal) || 0)));
    const key = itemFormKey(item);
    setInspectionForm((prev) => {
      const cur = prev[key] || { approvedResellableQty: 0, rejectedQty: maxQty, rejectionReason: "" };
      return {
        ...prev,
        [key]: {
          ...cur,
          approvedResellableQty: parsed,
          rejectedQty: Math.max(0, maxQty - parsed)
        }
      };
    });
  };

  const handleReasonChange = (item, val) => {
    const key = itemFormKey(item);
    setInspectionForm((prev) => {
      const cur = prev[key] || { approvedResellableQty: 0, rejectedQty: item.quantity, rejectionReason: "" };
      return {
        ...prev,
        [key]: { ...cur, rejectionReason: val }
      };
    });
  };

  const handleConfirmInspection = async () => {
    if (!inspectingReturn) return;
    setSubmittingInspection(true);
    setError("");
    try {
      const payloadInspections = (inspectingReturn.items || []).map((it) => {
        const key = itemFormKey(it);
        const itemForm = inspectionForm[key] || {
          approvedResellableQty: 0,
          rejectedQty: it.quantity,
          rejectionReason: ""
        };
        return {
          itemCode: it.itemCode,
          condition: it.condition,
          approvedResellableQty: Number(itemForm.approvedResellableQty || 0),
          rejectedQty: Number(itemForm.rejectedQty || 0),
          rejectionReason: itemForm.rejectionReason
        };
      });

      const res = await api.post(
        `/api/returns/${inspectingReturn._id}/inspect`,
        {
          inspections: payloadInspections,
          inspectionNotes
        },
        { headers: authHeader }
      );

      setSuccessMsg(
        `Inspection completed! Restored ${res.data.newlyApprovedTotalQty} good unit(s) into warehouse stock (R-INSP batch). Remaining expired/rejected units are ready for the Company Return Statement.`
      );
      setInspectingReturn(null);
      await loadData();
    } catch (err) {
      setError(err.response?.data?.message || "Failed to record return inspection");
    } finally {
      setSubmittingInspection(false);
    }
  };

  const selectedDispatchTotal = useMemo(() => {
    return pendingReturns
      .filter((item) => selectedItemKeys.includes(item.key))
      .reduce((sum, item) => sum + Number(item.returnTotal || 0), 0);
  }, [pendingReturns, selectedItemKeys]);

  return (
    <section className="space-y-6">
      {/* Page Header */}
      <div className="rounded-2xl bg-white/90 dark:bg-slate-800/90 p-6 shadow border border-slatewash/50 dark:border-slate-700">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-ink dark:text-slate-100">
              Returns & Company Return Statements
            </h1>
            <p className="text-[13px] font-medium text-slate-700 dark:text-slate-200 mt-1">
              පාරිභෝගික ආපසු ලැබීම් පරීක්ෂාව සහ සමාගම් වෙත ආපසු යැවීම (Ruhunu Foods &amp; Gajamuthu Foods)
            </p>
          </div>
          {activeTab === "pending" && filteredPending.length > 0 && (
            <button
              onClick={handleOpenStatementConfirm}
              disabled={dispatching}
              className="flex items-center gap-2 rounded-xl bg-ink dark:bg-clay px-5 py-3 text-sm font-bold text-sand dark:text-white shadow-md transition hover:opacity-90 disabled:opacity-50"
            >
              <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
              </svg>
              {selectedItemKeys.length > 0
                ? `Generate ${supplierFilter} Statement (${selectedItemKeys.length} items)`
                : `Generate Full ${supplierFilter} Statement (${filteredPending.length} items)`}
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

      {/* KPI Cards Grid */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-2xl bg-white/90 dark:bg-slate-800/90 p-5 shadow border border-slatewash/40 dark:border-slate-700">
          <div className="text-xs font-bold uppercase tracking-wider text-ink/60 dark:text-slate-400">
            Waiting for Inspection
          </div>
          <div className="mt-2 text-2xl font-extrabold text-amber-600 dark:text-amber-400">
            {pendingInspections.length} Slips
          </div>
          <div className="mt-1 text-xs text-ink/50 dark:text-slate-400">පරීක්ෂා කිරීමට ඇති Returns</div>
        </div>

        <div className="rounded-2xl bg-white/90 dark:bg-slate-800/90 p-5 shadow border border-slatewash/40 dark:border-slate-700">
          <div className="text-xs font-bold uppercase tracking-wider text-ink/60 dark:text-slate-400">
            {supplierFilter} Claim Value
          </div>
          <div className="mt-2 text-2xl font-extrabold text-ink dark:text-slate-100">
            {formatCurrency(stats.totalValue)}
          </div>
          <div className="mt-1 text-xs text-ink/50 dark:text-slate-400">
            {stats.totalItemsCount} units ready for statement
          </div>
        </div>

        <div className="rounded-2xl bg-white/90 dark:bg-slate-800/90 p-5 shadow border border-slatewash/40 dark:border-slate-700">
          <div className="text-xs font-bold uppercase tracking-wider text-ink/60 dark:text-slate-400">
            Oldest Return Age
          </div>
          <div className="mt-2 text-2xl font-extrabold text-ink dark:text-slate-100">
            {stats.oldestAgeDays} Days
          </div>
          <div className="mt-1 text-xs text-ink/50 dark:text-slate-400">
            {stats.oldestAgeDays > 60 ? (
              <span className="font-semibold text-clay">Send soon (&gt; 2 months old)</span>
            ) : (
              "Within normal return window"
            )}
          </div>
        </div>

        <div className="rounded-2xl bg-white/90 dark:bg-slate-800/90 p-5 shadow border border-slatewash/40 dark:border-slate-700">
          <div className="text-xs font-bold uppercase tracking-wider text-ink/60 dark:text-slate-400">
            Pending Breakdown
          </div>
          <div className="mt-2 space-y-1 text-xs">
            <div className="flex items-center justify-between">
              <span className="text-amber-600 dark:text-amber-400 font-semibold">Expired:</span>
              <span className="font-bold text-ink dark:text-slate-100">{stats.expiredCount}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-emerald-600 dark:text-emerald-400 font-semibold">Resellable (Rejected):</span>
              <span className="font-bold text-ink dark:text-slate-100">{stats.resellableCount}</span>
            </div>
            {stats.damagedCount > 0 && (
              <div className="flex items-center justify-between">
                <span className="text-clay font-semibold">Damaged (Legacy):</span>
                <span className="font-bold text-ink dark:text-slate-100">{stats.damagedCount}</span>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Clear Guided Tabs */}
      <div className="flex flex-wrap gap-2 rounded-2xl bg-white/80 dark:bg-slate-800/80 p-2 shadow border border-slatewash/40 dark:border-slate-700">
        {[
          {
            id: "inspection",
            label: "1. Warehouse Inspection",
            sub: "පරීක්ෂා කිරීමට ඇති Returns",
            count: pendingInspections.length
          },
          {
            id: "pending",
            label: "2. Company Return Statement",
            sub: "සමාගමට යැවීමට ඇති",
            count: pendingReturns.length
          },
          {
            id: "history",
            label: "3. Sent Statements & Credits",
            sub: "යැවූ ප්‍රකාශන සහ තත්ත්වය",
            count: dispatchHistory.length
          },
          {
            id: "inspection_history",
            label: "4. Inspection History",
            sub: "පරීක්ෂා කළ ඉතිහාසය",
            count: inspectionHistory.length
          }
        ].map((tab) => {
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id)}
              className={`flex-1 min-w-[180px] rounded-xl px-4 py-3 text-left transition ${
                isActive
                  ? "bg-ink text-sand dark:bg-clay dark:text-white shadow"
                  : "bg-transparent text-ink/70 dark:text-slate-300 hover:bg-slatewash/40 dark:hover:bg-slate-700/60"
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
              <div className={`text-[13px] font-medium mt-0.5 ${isActive ? "text-white/95" : "text-slate-700 dark:text-slate-200"}`}>
                {tab.sub}
              </div>
            </button>
          );
        })}
      </div>

      {loading ? (
        <div className="rounded-2xl bg-white/80 dark:bg-slate-800 p-10 text-center text-sm text-ink/60 dark:text-slate-400 shadow">
          Loading returns information...
        </div>
      ) : activeTab === "inspection" ? (
        /* TAB 1: WAREHOUSE RETURN INSPECTION */
        <div className="space-y-4">
          <div className="rounded-2xl bg-amber-50/80 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 p-4 flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs sm:text-sm text-amber-950 dark:text-amber-200">
              <strong>Step 1 (පළමු පියවර):</strong> Check returned items brought back from vans (Booking, Delivery, and Direct returns). Only <strong>Good / Resellable</strong> units return to sellable stock — expired/rejected units move to the Company Return Statement.
            </p>
            <span className="text-xs font-bold text-amber-900 dark:text-amber-100 bg-amber-200/70 dark:bg-amber-800/70 px-3 py-1 rounded-full">
              {pendingInspections.length} Waiting
            </span>
          </div>

          <div className="overflow-x-auto rounded-2xl bg-white dark:bg-slate-800 shadow border border-slatewash/40 dark:border-slate-700">
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-slatewash dark:border-slate-700 bg-slatewash/30 dark:bg-slate-700/40 text-ink/70 dark:text-slate-300">
                  <th className="p-4 font-bold">Date</th>
                  <th className="p-4 font-bold">Slip / Source</th>
                  <th className="p-4 font-bold">Customer &amp; Rep</th>
                  <th className="p-4 font-bold">Trip / Route</th>
                  <th className="p-4 font-bold">Returned Items</th>
                  <th className="p-4 font-bold text-right">Value</th>
                  <th className="p-4 font-bold text-center">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slatewash dark:divide-slate-700">
                {pendingInspections.map((ret) => (
                  <tr key={ret._id} className="transition hover:bg-slatewash/20 dark:hover:bg-slate-700/30">
                    <td className="p-4 font-semibold text-ink dark:text-slate-100">
                      {formatDate(ret.createdAt)}
                    </td>
                    <td className="p-4 font-mono text-xs font-bold text-ink dark:text-slate-100">
                      <div>{ret.invoiceNo}</div>
                      <span
                        className={`mt-1 inline-block rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider ${
                          ret.returnSource === "booking"
                            ? "bg-blue-100 text-blue-700"
                            : ret.returnSource === "delivery"
                            ? "bg-emerald-100 text-emerald-700"
                            : "bg-slatewash text-ink/70"
                        }`}
                      >
                        {ret.returnSource === "booking"
                          ? "Booking"
                          : ret.returnSource === "delivery"
                          ? "Delivery"
                          : "Direct"}
                      </span>
                    </td>
                    <td className="p-4">
                      <div className="font-semibold text-ink dark:text-slate-100">
                        {ret.customer?.name || "Customer"}
                      </div>
                      <div className="text-xs text-ink/50 dark:text-slate-400">
                        Rep: {ret.cashier?.name || "Sales Rep"}
                      </div>
                    </td>
                    <td className="p-4">
                      <div className="font-semibold text-ink dark:text-slate-100">
                        {ret.tripId?.tripNo || "Field Return"}
                      </div>
                      <div className="text-xs text-ink/50 dark:text-slate-400">
                        {ret.tripId?.route || "-"}
                      </div>
                    </td>
                    <td className="p-4">
                      <div className="space-y-1">
                        {(ret.items || []).map((it, idx) => (
                          <div key={idx} className="text-xs flex flex-wrap items-center gap-1.5">
                            <span className="font-bold text-ink dark:text-slate-100">{it.quantity}x</span>
                            <span className="text-ink/80 dark:text-slate-200">{it.itemName}</span>
                            <span
                              className={`px-1.5 py-0.5 rounded text-[10px] font-bold uppercase ${
                                it.condition === "resellable"
                                  ? "bg-emerald-100 text-emerald-800"
                                  : it.condition === "damaged"
                                  ? "bg-red-100 text-red-800"
                                  : "bg-amber-100 text-amber-800"
                              }`}
                            >
                              {it.condition}
                            </span>
                          </div>
                        ))}
                      </div>
                    </td>
                    <td className="p-4 text-right font-mono font-bold text-ink dark:text-slate-100">
                      {formatCurrency(ret.returnTotal)}
                    </td>
                    <td className="p-4 text-center">
                      <button
                        onClick={() => handleOpenInspect(ret)}
                        className="rounded-xl bg-ink dark:bg-clay px-4 py-2 text-xs font-bold text-sand dark:text-white hover:opacity-90 transition shadow-sm"
                      >
                        Check &amp; Approve
                      </button>
                    </td>
                  </tr>
                ))}
                {pendingInspections.length === 0 && (
                  <tr>
                    <td colSpan="7" className="p-10 text-center text-ink/50 dark:text-slate-400">
                      All caught up! No returns waiting for warehouse inspection.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      ) : activeTab === "pending" ? (
        /* TAB 2: COMPANY RETURN STATEMENT / DISPATCH QUEUE */
        <div className="space-y-4">
          {/* Big Easy Supplier Switcher Cards */}
          <div className="grid gap-3 sm:grid-cols-2">
            {SUPPLIERS.map((sup) => {
              const info = supplierPendingTotals[sup] || { lines: 0, units: 0, value: 0 };
              const active = supplierFilter === sup;
              return (
                <button
                  key={sup}
                  type="button"
                  onClick={() => {
                    setSupplierFilter(sup);
                    setSupplierName(sup);
                    setSelectedItemKeys([]);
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
                      <div className="text-xs text-ink/60 dark:text-slate-400 mt-0.5">
                        {info.lines} items • {info.units} units pending claim
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="text-lg font-extrabold font-mono text-ink dark:text-slate-100">
                        {formatCurrency(info.value)}
                      </div>
                      <span
                        className={`inline-block mt-1 rounded-full px-2.5 py-0.5 text-[10px] font-bold ${
                          active
                            ? "bg-ink text-sand dark:bg-clay dark:text-white"
                            : "bg-slatewash dark:bg-slate-700 text-ink/70 dark:text-slate-300"
                        }`}
                      >
                        {active ? "Selected" : "Switch"}
                      </span>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Search & Condition Filter Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-white/80 dark:bg-slate-800/80 p-4 shadow border border-slatewash/40 dark:border-slate-700">
            <div className="flex flex-1 flex-wrap items-center gap-3">
              <input
                type="text"
                placeholder="Search item code, product, invoice, customer..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="w-full max-w-sm rounded-xl border border-slatewash dark:border-slate-600 px-3 py-2 text-sm bg-white dark:bg-slate-900 text-ink dark:text-slate-100 focus:outline-none"
              />
              <select
                value={conditionFilter}
                onChange={(e) => setConditionFilter(e.target.value)}
                className="rounded-xl border border-slatewash dark:border-slate-600 px-3 py-2 text-sm bg-white dark:bg-slate-900 text-ink dark:text-slate-100 focus:outline-none"
              >
                <option value="all">All Conditions</option>
                <option value="expired">Expired</option>
                <option value="resellable">Resellable (Rejected)</option>
                <option value="damaged">Damaged (Legacy)</option>
              </select>
            </div>
            <div className="text-xs font-semibold text-ink/60 dark:text-slate-400">
              {selectedItemKeys.length > 0
                ? `${selectedItemKeys.length} selected (${formatCurrency(selectedDispatchTotal)})`
                : `Showing ${filteredPending.length} items for ${supplierFilter}`}
            </div>
          </div>

          {/* Pending Items Table */}
          <div className="overflow-x-auto rounded-2xl bg-white dark:bg-slate-800 shadow border border-slatewash/40 dark:border-slate-700">
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-slatewash dark:border-slate-700 bg-slatewash/30 dark:bg-slate-700/40 text-ink/70 dark:text-slate-300">
                  <th className="p-4 w-12">
                    <input
                      type="checkbox"
                      checked={
                        filteredPending.length > 0 &&
                        filteredPending.every((r) => selectedItemKeys.includes(r.key))
                      }
                      onChange={handleSelectAllToggle}
                      className="h-4 w-4 rounded border-slatewash"
                    />
                  </th>
                  <th className="p-4 font-bold">Date / Age</th>
                  <th className="p-4 font-bold">Ref Slip / Source</th>
                  <th className="p-4 font-bold">Customer</th>
                  <th className="p-4 font-bold">Product</th>
                  <th className="p-4 font-bold">Condition</th>
                  <th className="p-4 font-bold text-right">Unit Price</th>
                  <th className="p-4 font-bold text-center">Qty</th>
                  <th className="p-4 font-bold text-right">Claim Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slatewash dark:divide-slate-700">
                {filteredPending.map((item) => {
                  const isSelected = selectedItemKeys.includes(item.key);
                  const ageDays = Math.max(
                    0,
                    Math.floor((new Date() - new Date(item.createdAt)) / (1000 * 60 * 60 * 24))
                  );

                  return (
                    <tr
                      key={item.key}
                      onClick={() => handleSelectToggle(item.key)}
                      className={`cursor-pointer transition hover:bg-slatewash/20 dark:hover:bg-slate-700/30 ${
                        isSelected ? "bg-amber-50/70 dark:bg-amber-900/20" : ""
                      }`}
                    >
                      <td className="p-4" onClick={(e) => e.stopPropagation()}>
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={() => handleSelectToggle(item.key)}
                          className="h-4 w-4 rounded border-slatewash"
                        />
                      </td>
                      <td className="p-4">
                        <div className="font-semibold text-ink dark:text-slate-100">
                          {formatDate(item.createdAt)}
                        </div>
                        <div className="text-xs text-ink/50 dark:text-slate-400">{ageDays} days old</div>
                      </td>
                      <td className="p-4">
                        <span className="font-mono text-xs font-semibold bg-slatewash/60 dark:bg-slate-700 px-2.5 py-1 rounded-full text-ink dark:text-slate-100">
                          {item.invoiceNo}
                        </span>
                        {item.returnSource && (
                          <div className="mt-1">
                            <span
                              className={`inline-block rounded-full px-2 py-0.5 text-[9px] font-bold uppercase tracking-wider ${
                                item.returnSource === "booking"
                                  ? "bg-blue-100 text-blue-700"
                                  : item.returnSource === "delivery"
                                  ? "bg-emerald-100 text-emerald-700"
                                  : "bg-slatewash text-ink/70"
                              }`}
                            >
                              {item.returnSource}
                            </span>
                          </div>
                        )}
                      </td>
                      <td className="p-4 font-semibold text-ink dark:text-slate-100">
                        {item.customer?.name || "Walk-in"}
                      </td>
                      <td className="p-4">
                        <div className="font-semibold text-ink dark:text-slate-100">{item.itemName}</div>
                        <div className="text-xs font-mono text-ink/50 dark:text-slate-400">{item.itemCode}</div>
                      </td>
                      <td className="p-4">
                        <span
                          className={`rounded px-2 py-0.5 text-[10px] font-bold uppercase ${
                            item.condition === "damaged"
                              ? "bg-red-100 text-red-800"
                              : item.condition === "expired"
                              ? "bg-amber-100 text-amber-800"
                              : "bg-emerald-100 text-emerald-800"
                          }`}
                        >
                          {item.condition}
                        </span>
                      </td>
                      <td className="p-4 text-right font-mono text-ink dark:text-slate-100">
                        {formatCurrency(item.returnPrice)}
                      </td>
                      <td className="p-4 text-center font-bold text-ink dark:text-slate-100">
                        {item.quantity}
                      </td>
                      <td className="p-4 text-right font-bold font-mono text-ink dark:text-slate-100">
                        {formatCurrency(item.returnTotal)}
                      </td>
                    </tr>
                  );
                })}

                {filteredPending.length === 0 && (
                  <tr>
                    <td colSpan="9" className="p-10 text-center text-ink/50 dark:text-slate-400">
                      No pending items ready for a {supplierFilter} Company Return Statement.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      ) : activeTab === "history" ? (
        /* TAB 3: SENT COMPANY STATEMENTS & SETTLEMENT TRACKING */
        <div className="overflow-x-auto rounded-2xl bg-white dark:bg-slate-800 shadow border border-slatewash/40 dark:border-slate-700">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-slatewash dark:border-slate-700 bg-slatewash/30 dark:bg-slate-700/40 text-ink/70 dark:text-slate-300">
                <th className="p-4 font-bold">Date</th>
                <th className="p-4 font-bold">Statement No</th>
                <th className="p-4 font-bold">Company</th>
                <th className="p-4 font-bold">Items / Units</th>
                <th className="p-4 font-bold text-right">Claim Total</th>
                <th className="p-4 font-bold">Status</th>
                <th className="p-4 font-bold text-center">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slatewash dark:divide-slate-700">
              {dispatchHistory.map((disp) => {
                const totalUnits = (disp.items || []).reduce((sum, i) => sum + Number(i.quantity || 0), 0);
                const statusInfo =
                  statementStatusMeta[disp.status || "dispatched"] || statementStatusMeta.dispatched;

                return (
                  <tr key={disp._id} className="transition hover:bg-slatewash/10 dark:hover:bg-slate-700/30">
                    <td className="p-4">
                      <div className="font-semibold text-ink dark:text-slate-100">
                        {formatDate(disp.dispatchedAt)}
                      </div>
                      <div className="text-xs text-ink/50 dark:text-slate-400">
                        By {disp.dispatchedBy?.name || "Manager"}
                      </div>
                    </td>
                    <td className="p-4">
                      <span className="font-mono text-xs font-bold bg-slatewash/60 dark:bg-slate-700 px-2.5 py-1 rounded-full text-ink dark:text-slate-100">
                        {disp.supplierInvoiceNo}
                      </span>
                      {disp.creditNoteRef && (
                        <div className="mt-1 text-[11px] font-semibold text-emerald-700 dark:text-emerald-400">
                          Credit Note: {disp.creditNoteRef}
                        </div>
                      )}
                    </td>
                    <td className="p-4 font-bold text-ink dark:text-slate-100">
                      {disp.supplierName || "Ruhunu Foods"}
                    </td>
                    <td className="p-4 text-ink dark:text-slate-200">
                      <div>{(disp.items || []).length} Products</div>
                      <div className="text-xs text-ink/50 dark:text-slate-400">{totalUnits} units</div>
                    </td>
                    <td className="p-4 text-right font-bold font-mono text-ink dark:text-slate-100">
                      {formatCurrency(disp.totalAmount)}
                    </td>
                    <td className="p-4">
                      <span className={`inline-block rounded-full px-2.5 py-1 text-[11px] font-bold ${statusInfo.badge}`}>
                        {statusInfo.label}
                      </span>
                    </td>
                    <td className="p-4">
                      <div className="flex flex-wrap items-center justify-center gap-2">
                        <button
                          onClick={() => handleViewInvoice(disp)}
                          className="rounded-lg border border-ink/20 dark:border-slate-600 px-3 py-1.5 text-xs font-bold text-ink dark:text-slate-100 hover:bg-slatewash/40 dark:hover:bg-slate-700 transition"
                        >
                          View / Send / Print
                        </button>
                        {disp.status === "dispatched" && (
                          <button
                            onClick={() => handleQuickAcknowledge(disp)}
                            disabled={updatingStatus}
                            className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-indigo-700 transition disabled:opacity-50"
                          >
                            Acknowledged
                          </button>
                        )}
                        {disp.status !== "settled" && (
                          <button
                            onClick={() => handleOpenSettleModal(disp, "settled")}
                            disabled={updatingStatus}
                            className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-700 transition disabled:opacity-50"
                          >
                            Credit Received
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}

              {dispatchHistory.length === 0 && (
                <tr>
                  <td colSpan="7" className="p-10 text-center text-ink/50 dark:text-slate-400">
                    No company return statements generated yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      ) : (
        /* TAB 4: INSPECTION HISTORY */
        <div className="overflow-x-auto rounded-2xl bg-white dark:bg-slate-800 shadow border border-slatewash/40 dark:border-slate-700">
          <table className="w-full border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-slatewash dark:border-slate-700 bg-slatewash/30 dark:bg-slate-700/40 text-ink/70 dark:text-slate-300">
                <th className="p-4 font-bold">Inspected Date</th>
                <th className="p-4 font-bold">Slip No</th>
                <th className="p-4 font-bold">Customer</th>
                <th className="p-4 font-bold">Inspected By</th>
                <th className="p-4 font-bold">Result</th>
                <th className="p-4 font-bold">Good Restocked</th>
                <th className="p-4 font-bold">For Company Return</th>
                <th className="p-4 font-bold">Notes</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slatewash dark:divide-slate-700">
              {inspectionHistory.map((ret) => {
                const totalApproved = (ret.items || []).reduce(
                  (sum, i) => sum + Number(i.approvedResellableQty || 0),
                  0
                );
                const totalRejected = (ret.items || []).reduce(
                  (sum, i) => sum + Number(i.rejectedQty || 0),
                  0
                );
                return (
                  <tr key={ret._id} className="hover:bg-slatewash/20 dark:hover:bg-slate-700/30 transition">
                    <td className="p-4 font-medium text-ink dark:text-slate-100">
                      {formatDate(ret.inspectedAt || ret.updatedAt)}
                    </td>
                    <td className="p-4 font-mono font-bold text-xs text-ink dark:text-slate-100">
                      {ret.invoiceNo}
                    </td>
                    <td className="p-4 font-medium text-ink dark:text-slate-100">
                      {ret.customer?.name || "Customer"}
                    </td>
                    <td className="p-4 text-ink/70 dark:text-slate-300">
                      {ret.inspectedBy?.name || "Manager"}
                    </td>
                    <td className="p-4">
                      <span
                        className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider ${
                          ret.inspectionStatus === "approved"
                            ? "bg-emerald-100 text-emerald-800"
                            : ret.inspectionStatus === "rejected"
                            ? "bg-amber-100 text-amber-800"
                            : "bg-blue-100 text-blue-800"
                        }`}
                      >
                        {(ret.inspectionStatus || "").replace("_", " ")}
                      </span>
                    </td>
                    <td className="p-4 font-bold text-emerald-700 dark:text-emerald-400">
                      +{totalApproved} units
                    </td>
                    <td className="p-4 font-bold text-clay">{totalRejected} units</td>
                    <td className="p-4 text-xs text-ink/60 dark:text-slate-400 italic">
                      {ret.inspectionNotes || "-"}
                    </td>
                  </tr>
                );
              })}
              {inspectionHistory.length === 0 && (
                <tr>
                  <td colSpan="8" className="p-10 text-center text-ink/50 dark:text-slate-400">
                    No inspection history recorded yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* GUIDED WAREHOUSE INSPECTION MODAL */}
      {inspectingReturn && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm overflow-y-auto">
          <div className="w-full max-w-2xl rounded-2xl bg-white dark:bg-slate-800 p-6 shadow-2xl space-y-4 border border-slatewash dark:border-slate-700">
            <div className="flex items-start justify-between border-b border-slatewash dark:border-slate-700 pb-3">
              <div>
                <h3 className="text-lg font-extrabold text-ink dark:text-slate-100">
                  Check Returned Stock (ආපසු ලැබුණු භාණ්ඩ පරීක්ෂාව)
                </h3>
                <p className="text-xs text-ink/60 dark:text-slate-400 mt-0.5">
                  Slip: <span className="font-mono font-bold text-ink dark:text-slate-100">{inspectingReturn.invoiceNo}</span> • Customer:{" "}
                  <span className="font-semibold text-ink dark:text-slate-100">
                    {inspectingReturn.customer?.name || "Customer"}
                  </span>
                </p>
              </div>
              <button
                onClick={() => setInspectingReturn(null)}
                className="rounded-lg px-2 py-1 text-ink/50 hover:text-ink dark:text-slate-400 text-xl font-bold"
              >
                &times;
              </button>
            </div>

            <div className="rounded-xl border border-emerald-200 bg-emerald-50 dark:bg-emerald-900/20 dark:border-emerald-800 p-3 text-xs text-emerald-900 dark:text-emerald-200">
              <strong>How this works:</strong> Enter how many units are <strong>Good / Resellable</strong>. Only those Good units return to sellable warehouse stock (<code className="font-mono">R-INSP-*</code> batch). Any remaining units are automatically marked <strong>Expired / Send to Company</strong> and will NOT be restocked.
            </div>

            <div className="space-y-4 max-h-[55vh] overflow-y-auto pr-1">
              {(inspectingReturn.items || []).map((item) => {
                const key = itemFormKey(item);
                const itemForm = inspectionForm[key] || {
                  approvedResellableQty: 0,
                  rejectedQty: item.quantity,
                  rejectionReason: ""
                };
                const maxQty = Number(item.quantity || 0);
                return (
                  <div
                    key={key}
                    className="rounded-xl border border-slatewash dark:border-slate-700 p-4 bg-slate-50 dark:bg-slate-900/50 space-y-3"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <div className="font-bold text-ink dark:text-slate-100 text-sm">{item.itemName}</div>
                        <div className="text-xs font-mono text-ink/50 dark:text-slate-400">{item.itemCode}</div>
                      </div>
                      <div className="text-right">
                        <span className="inline-block rounded-lg bg-ink text-sand dark:bg-slate-700 px-3 py-1 text-xs font-extrabold">
                          Returned Qty: {maxQty}
                        </span>
                        <div className="text-[11px] text-ink/60 dark:text-slate-400 mt-1">
                          Rep marked: <strong className="uppercase">{item.condition}</strong>
                        </div>
                      </div>
                    </div>

                    {/* Quick 1-click presets */}
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => handleGoodQtyChange(item, maxQty)}
                        className={`rounded-lg px-3 py-1.5 text-xs font-bold border transition ${
                          itemForm.approvedResellableQty === maxQty
                            ? "bg-emerald-600 text-white border-emerald-600"
                            : "bg-white dark:bg-slate-800 text-emerald-700 dark:text-emerald-300 border-emerald-300 dark:border-emerald-700"
                        }`}
                      >
                        All {maxQty} Good (Restock)
                      </button>
                      <button
                        type="button"
                        onClick={() => handleGoodQtyChange(item, 0)}
                        className={`rounded-lg px-3 py-1.5 text-xs font-bold border transition ${
                          itemForm.approvedResellableQty === 0
                            ? "bg-amber-600 text-white border-amber-600"
                            : "bg-white dark:bg-slate-800 text-amber-700 dark:text-amber-300 border-amber-300 dark:border-amber-700"
                        }`}
                      >
                        All {maxQty} Expired / Send to Company
                      </button>
                    </div>

                    <div className="grid sm:grid-cols-2 gap-3 pt-2 border-t border-slatewash dark:border-slate-700">
                      <div>
                        <label className="block text-xs font-bold text-emerald-800 dark:text-emerald-300">
                          Good / Resellable Qty (විකිණීමට සුදුසු)
                        </label>
                        <div className="mt-1.5 flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => handleGoodQtyChange(item, Number(itemForm.approvedResellableQty) - 1)}
                            className="h-9 w-9 rounded-lg border border-emerald-300 bg-white dark:bg-slate-800 font-bold text-emerald-800 dark:text-emerald-300"
                          >
                            −
                          </button>
                          <input
                            type="number"
                            min="0"
                            max={maxQty}
                            value={itemForm.approvedResellableQty}
                            onChange={(e) => handleGoodQtyChange(item, e.target.value)}
                            className="h-9 flex-1 rounded-lg border border-emerald-300 bg-white dark:bg-slate-900 px-3 text-center text-sm font-extrabold text-emerald-900 dark:text-emerald-200 focus:outline-none"
                          />
                          <button
                            type="button"
                            onClick={() => handleGoodQtyChange(item, Number(itemForm.approvedResellableQty) + 1)}
                            className="h-9 w-9 rounded-lg border border-emerald-300 bg-white dark:bg-slate-800 font-bold text-emerald-800 dark:text-emerald-300"
                          >
                            +
                          </button>
                        </div>
                        <span className="mt-1 block text-[11px] text-emerald-700/80 dark:text-emerald-400">
                          Restored to sellable R-INSP stock
                        </span>
                      </div>

                      <div>
                        <label className="block text-xs font-bold text-amber-800 dark:text-amber-300">
                          Auto-Calculated: Expired / Rejected Qty
                        </label>
                        <div className="mt-1.5 flex h-9 items-center justify-center rounded-lg border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-900/30 px-3 text-sm font-extrabold text-amber-900 dark:text-amber-200">
                          {itemForm.rejectedQty} units → Company Statement
                        </div>
                        <span className="mt-1 block text-[11px] text-amber-700/80 dark:text-amber-400">
                          Will NOT enter sellable stock
                        </span>
                      </div>
                    </div>

                    {Number(itemForm.rejectedQty) > 0 && (
                      <div>
                        <label className="block text-[11px] font-bold text-ink/60 dark:text-slate-400">
                          Reason / Note for Company Return (Optional)
                        </label>
                        <input
                          type="text"
                          placeholder="e.g. Past expiry date, unsealed packet..."
                          value={itemForm.rejectionReason}
                          onChange={(e) => handleReasonChange(item, e.target.value)}
                          className="mt-1 w-full rounded-lg border border-slatewash dark:border-slate-600 bg-white dark:bg-slate-900 px-3 py-2 text-xs text-ink dark:text-slate-100 focus:outline-none"
                        />
                      </div>
                    )}
                  </div>
                );
              })}

              <div>
                <label className="block text-xs font-bold text-ink/70 dark:text-slate-300 mb-1">
                  Storekeeper / Manager Notes (Optional)
                </label>
                <textarea
                  rows="2"
                  placeholder="Optional verification notes..."
                  value={inspectionNotes}
                  onChange={(e) => setInspectionNotes(e.target.value)}
                  className="w-full rounded-xl border border-slatewash dark:border-slate-600 bg-white dark:bg-slate-900 p-2.5 text-xs text-ink dark:text-slate-100 focus:outline-none"
                />
              </div>
            </div>

            <div className="flex gap-3 pt-3 border-t border-slatewash dark:border-slate-700">
              <button
                type="button"
                onClick={() => setInspectingReturn(null)}
                className="flex-1 rounded-xl border border-slatewash dark:border-slate-600 py-3 text-xs font-bold text-ink dark:text-slate-200 hover:bg-slatewash/30 transition"
                disabled={submittingInspection}
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmInspection}
                disabled={submittingInspection}
                className="flex-[2] rounded-xl bg-emerald-600 py-3 text-sm font-bold text-white hover:bg-emerald-700 transition shadow disabled:opacity-50"
              >
                {submittingInspection ? "Saving Inspection..." : "Confirm Inspection & Update Stock"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* PRINTABLE A4 COMPANY RETURN STATEMENT MODAL + WHATSAPP / EMAIL SHARE */}
      {showInvoiceModal && activeInvoice && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm print:absolute print:inset-0 print:bg-white print:p-0 print:backdrop-blur-none overflow-y-auto">
          <div className="w-full max-w-3xl rounded-2xl bg-white p-6 shadow-2xl print:shadow-none print:max-w-none print:rounded-none printable-invoice print-document-sheet text-slate-900">
            {/* Action Bar (Hidden on Print) */}
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3 border-b border-slatewash pb-3 print:hidden">
              <div>
                <h3 className="text-lg font-extrabold text-ink">Company Return Statement</h3>
                <p className="text-xs text-ink/60">
                  Send directly to {activeInvoice.supplierName} via WhatsApp, Email, or Print A4 PDF
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  onClick={() => handleShareWhatsApp(activeInvoice)}
                  className="rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-emerald-700 transition"
                >
                  Send via WhatsApp
                </button>
                <button
                  onClick={() => handleShareEmail(activeInvoice)}
                  className="rounded-xl bg-blue-600 px-3.5 py-2 text-xs font-bold text-white hover:bg-blue-700 transition"
                >
                  Send via Email
                </button>
                <button
                  onClick={handlePrint}
                  className="rounded-xl bg-ink px-3.5 py-2 text-xs font-bold text-sand hover:bg-ink/90 transition"
                >
                  Print / Save PDF
                </button>
                <button
                  onClick={() => {
                    setShowInvoiceModal(false);
                    setActiveInvoice(null);
                  }}
                  className="rounded-xl border border-slatewash px-3.5 py-2 text-xs font-bold text-ink hover:bg-slatewash/30 transition"
                >
                  Close
                </button>
              </div>
            </div>

            {/* Printable A4 Statement Body */}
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
                      Daily Operations &amp; Warehouse Return Claims • Tel: 0767761382 | Email: dilshanrajitha201@gmail.com
                    </p>
                  </div>
                </div>
                <div className="text-right">
                  <div className="inline-block bg-ink text-sand font-mono text-xs px-3 py-1.5 rounded-md font-bold mb-2">
                    COMPANY RETURN STATEMENT
                  </div>
                  <div className="text-xs font-semibold text-ink/50">Statement Number</div>
                  <div className="font-mono text-sm font-bold text-ink">
                    {activeInvoice.supplierInvoiceNo}
                  </div>
                  <div className="text-xs font-semibold text-ink/50 mt-1.5">Dispatch Date</div>
                  <div className="text-sm font-bold text-ink">
                    {formatDate(activeInvoice.dispatchedAt)}
                  </div>
                  {activeInvoice.creditNoteRef && (
                    <div className="mt-1.5 text-xs font-bold text-emerald-700">
                      Credit Note Ref: {activeInvoice.creditNoteRef}
                    </div>
                  )}
                </div>
              </div>

              {/* Addresses */}
              <div className="grid grid-cols-2 gap-8 my-5 text-sm">
                <div>
                  <div className="font-bold text-ink/50 uppercase tracking-wide text-xs">
                    Returned To (Company):
                  </div>
                  <div className="font-bold text-ink mt-1.5 text-base">
                    {supplierAddresses[activeInvoice.supplierName]?.companyName ||
                      activeInvoice.supplierName ||
                      "Ruhunu Foods"}
                  </div>
                  <div className="text-ink/70 mt-1">
                    {supplierAddresses[activeInvoice.supplierName]?.streetAddress ||
                      "Main Factory & Returns Warehouse"}
                  </div>
                  <div className="text-ink/70">
                    {supplierAddresses[activeInvoice.supplierName]?.cityPostal || "Sri Lanka"}
                  </div>
                  <div className="text-ink/70">
                    {supplierAddresses[activeInvoice.supplierName]?.country || "Sri Lanka"}
                  </div>
                </div>
                <div>
                  <div className="font-bold text-ink/50 uppercase tracking-wide text-xs">
                    Origin Warehouse:
                  </div>
                  <div className="font-bold text-slate-900 mt-1.5 text-base">JSP Central Warehouse</div>
                  <div className="text-slate-700 mt-0.5">130/B, Padavi - Parackramapura</div>
                  <div className="text-slate-700 mt-1">
                    Prepared by: {activeInvoice.dispatchedBy?.name || "Warehouse Manager"}
                  </div>
                  {activeInvoice.transportRef && (
                    <div className="text-ink/70">
                      Transport / Lorry Ref: <strong>{activeInvoice.transportRef}</strong>
                    </div>
                  )}
                  <div className="text-ink/70 mt-1">
                    Status:{" "}
                    <strong className="uppercase">
                      {(activeInvoice.status || "dispatched").replace("_", " ")}
                    </strong>
                  </div>
                </div>
              </div>

              {/* Items Table */}
              <table className="w-full border-collapse text-left text-xs my-5">
                <thead>
                  <tr className="border-b-2 border-ink bg-slatewash/40 font-bold text-ink">
                    <th className="p-2 w-10 text-center">#</th>
                    <th className="p-2">Item Code</th>
                    <th className="p-2">Product &amp; Invoice Ref</th>
                    <th className="p-2 text-center">Condition</th>
                    <th className="p-2 text-center">Qty</th>
                    <th className="p-2 text-right">Billing Price</th>
                    <th className="p-2 text-right">Claim Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slatewash">
                  {(activeInvoice.items || []).map((item, index) => (
                    <tr key={index} className="text-ink/90">
                      <td className="p-2 text-center font-mono">{index + 1}</td>
                      <td className="p-2 font-mono text-[11px]">{item.itemCode}</td>
                      <td className="p-2">
                        <div className="font-bold">{item.itemName}</div>
                        {item.originalInvoiceNo && (
                          <div className="text-[10px] text-ink/50">
                            Ref Slip: {item.originalInvoiceNo}
                          </div>
                        )}
                      </td>
                      <td className="p-2 text-center">
                        <span className="font-semibold uppercase tracking-wider text-[9px] bg-slatewash px-2 py-0.5 rounded">
                          {item.condition}
                        </span>
                      </td>
                      <td className="p-2 text-center font-bold">{item.quantity}</td>
                      <td className="p-2 text-right font-mono">{formatCurrency(item.returnPrice)}</td>
                      <td className="p-2 text-right font-bold font-mono">
                        {formatCurrency(item.returnTotal)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>

              {/* Totals Summary */}
              <div className="flex justify-between items-start border-t border-slatewash pt-4">
                <div className="max-w-xs text-[11px] text-ink/60 italic leading-relaxed">
                  Note: These items were physically verified at JSP Central Warehouse and are returned for supplier credit note settlement under standard return policy.
                </div>
                <div className="w-64">
                  <div className="flex justify-between text-xs py-1">
                    <span className="text-ink/60">Total Product Lines:</span>
                    <span className="font-semibold text-ink">{(activeInvoice.items || []).length}</span>
                  </div>
                  <div className="flex justify-between text-xs py-1">
                    <span className="text-ink/60">Total Units:</span>
                    <span className="font-semibold text-ink">
                      {(activeInvoice.items || []).reduce((sum, item) => sum + Number(item.quantity || 0), 0)}{" "}
                      units
                    </span>
                  </div>
                  <div className="flex justify-between border-t-2 border-ink pt-2 text-sm font-bold text-ink">
                    <span>Total Claim Amount:</span>
                    <span className="font-mono text-base">{formatCurrency(activeInvoice.totalAmount)}</span>
                  </div>
                </div>
              </div>

              {/* Signature Blocks */}
              <div className="grid grid-cols-2 gap-12 mt-14 text-xs text-center">
                <div className="border-t border-ink/40 pt-3">
                  <div className="font-bold text-ink">JSP Warehouse Manager Signature</div>
                  <div className="text-ink/50 mt-0.5">Authorized Representative</div>
                </div>
                <div className="border-t border-ink/40 pt-3">
                  <div className="font-bold text-ink">Company Acknowledgement &amp; Stamp</div>
                  <div className="text-ink/50 mt-0.5">{activeInvoice.supplierName}</div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* CONFIRM GENERATE COMPANY STATEMENT MODAL */}
      {showConfirmModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-800 p-6 shadow-2xl border border-slatewash dark:border-slate-700">
            <h3 className="text-lg font-extrabold text-ink dark:text-slate-100 mb-1">
              Create Company Return Statement
            </h3>
            <p className="text-[13px] font-medium text-slate-700 dark:text-slate-200 mb-4">
              සමාගමට ආපසු යවන භාණ්ඩ ප්‍රකාශනය සාදන්න
            </p>
            <div className="rounded-xl bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 p-3 text-xs text-amber-900 dark:text-amber-200 mb-4">
              This will group <strong>{selectedItemKeys.length}</strong> selected item(s) worth{" "}
              <strong>{formatCurrency(selectedDispatchTotal)}</strong> into a formal{" "}
              <strong>SRI-*</strong> statement for <strong>{supplierName}</strong>.
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-bold text-ink/70 dark:text-slate-300 mb-1">
                  Supplier Company
                </label>
                <select
                  value={supplierName}
                  onChange={(e) => setSupplierName(e.target.value)}
                  className="w-full rounded-xl border border-slatewash dark:border-slate-600 px-3 py-2 text-sm bg-white dark:bg-slate-900 text-ink dark:text-slate-100"
                >
                  {SUPPLIERS.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-bold text-ink/70 dark:text-slate-300 mb-1">
                  Lorry / Transport Reference (Optional)
                </label>
                <input
                  type="text"
                  value={transportRef}
                  onChange={(e) => setTransportRef(e.target.value)}
                  placeholder="e.g. Company Lorry WP-1234 / Driver Sunil"
                  className="w-full rounded-xl border border-slatewash dark:border-slate-600 px-3 py-2 text-sm bg-white dark:bg-slate-900 text-ink dark:text-slate-100"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 border-t border-slatewash dark:border-slate-700 pt-4 mt-5">
              <button
                type="button"
                onClick={() => setShowConfirmModal(false)}
                className="rounded-xl border border-slatewash dark:border-slate-600 px-4 py-2 text-xs font-bold text-ink dark:text-slate-200"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmDispatch}
                disabled={dispatching || selectedItemKeys.length === 0}
                className="rounded-xl bg-ink dark:bg-clay px-5 py-2 text-xs font-bold text-sand dark:text-white hover:opacity-90 disabled:opacity-50"
              >
                {dispatching ? "Creating..." : "Create Statement & View"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* SETTLE / CREDIT RECEIVED MODAL */}
      {settlingStatement && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
          <form
            onSubmit={handleConfirmStatusUpdate}
            className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-800 p-6 shadow-2xl space-y-4 border border-slatewash dark:border-slate-700"
          >
            <div>
              <h3 className="text-lg font-extrabold text-ink dark:text-slate-100">
                Record Supplier Credit Settlement
              </h3>
              <p className="text-[13px] font-medium text-slate-700 dark:text-slate-200 mt-1">
                සමාගමෙන් ණය මුදල / Credit Note ලැබුණු බව සටහන් කරන්න ({settlingStatement.supplierInvoiceNo})
              </p>
            </div>

            <div className="rounded-xl bg-emerald-50 dark:bg-emerald-900/20 border border-emerald-200 dark:border-emerald-800 p-3 text-xs text-emerald-900 dark:text-emerald-200">
              Supplier: <strong>{settlingStatement.supplierName}</strong> • Claim Value:{" "}
              <strong>{formatCurrency(settlingStatement.totalAmount)}</strong>
            </div>

            <div>
              <label className="block text-xs font-bold text-ink/70 dark:text-slate-300 mb-1">
                Credit Note Reference (Optional)
              </label>
              <input
                type="text"
                value={creditNoteRef}
                onChange={(e) => setCreditNoteRef(e.target.value)}
                placeholder="e.g. CN-RUH-2026-089"
                className="w-full rounded-xl border border-slatewash dark:border-slate-600 px-3 py-2 text-sm bg-white dark:bg-slate-900 text-ink dark:text-slate-100"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-ink/70 dark:text-slate-300 mb-1">
                Settlement Notes (Optional)
              </label>
              <textarea
                rows="2"
                value={settlementNotes}
                onChange={(e) => setSettlementNotes(e.target.value)}
                placeholder="e.g. Adjusted against next lorry invoice..."
                className="w-full rounded-xl border border-slatewash dark:border-slate-600 p-2.5 text-sm bg-white dark:bg-slate-900 text-ink dark:text-slate-100"
              />
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t border-slatewash dark:border-slate-700">
              <button
                type="button"
                onClick={() => setSettlingStatement(null)}
                disabled={updatingStatus}
                className="rounded-xl border border-slatewash dark:border-slate-600 px-4 py-2 text-xs font-bold text-ink dark:text-slate-200"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={updatingStatus}
                className="rounded-xl bg-emerald-600 px-5 py-2 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-50"
              >
                {updatingStatus ? "Saving..." : "Confirm Credit Received"}
              </button>
            </div>
          </form>
        </div>
      )}
    </section>
  );
};

export default ReturnsPage;
