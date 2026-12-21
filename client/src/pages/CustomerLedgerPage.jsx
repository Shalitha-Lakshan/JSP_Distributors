import { useEffect, useMemo, useState } from "react";
import { useParams } from "react-router-dom";
import api from "../api/client";
import "./ReturnsPage.css";

const formatCurrency = (value) =>
  `Rs. ${Number(value || 0).toLocaleString("en-LK", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  })}`;
const formatDate = (value) => (value ? new Date(value).toLocaleDateString("en-LK") : "-");

const CustomerLedgerPage = () => {
  const { id } = useParams();
  const [ledgerData, setLedgerData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");

  const authHeader = useMemo(() => {
    const token = localStorage.getItem("token");
    return { Authorization: `Bearer ${token}` };
  }, []);

  useEffect(() => {
    const load = async () => {
      setLoading(true);
      setError("");
      try {
        const { data } = await api.get(`/api/customers/${id}/ledger`, {
          headers: authHeader
        });
        setLedgerData(data);
      } catch (err) {
        setError(err.response?.data?.message || "Failed to load ledger");
      } finally {
        setLoading(false);
      }
    };

    if (id) {
      load();
    }
  }, [id]);

  const filteredLedger = useMemo(() => {
    if (!ledgerData?.ledger) {
      return [];
    }
    const query = search.trim().toLowerCase();
    const startBound = dateFrom ? new Date(`${dateFrom}T00:00:00`) : null;
    const endBound = dateTo ? new Date(`${dateTo}T23:59:59.999`) : null;

    return ledgerData.ledger.filter((row) => {
      const matchesQuery =
        !query || `${row.ref} ${row.description}`.toLowerCase().includes(query);
      if (!matchesQuery) return false;

      if (startBound || endBound) {
        const rowDate = row.date ? new Date(row.date) : null;
        if (!rowDate || isNaN(rowDate.getTime())) return false;
        if (startBound && rowDate < startBound) return false;
        if (endBound && rowDate > endBound) return false;
      }
      return true;
    });
  }, [ledgerData, search, dateFrom, dateTo]);

  const periodTotals = useMemo(() => {
    const totalDebit = filteredLedger.reduce((sum, r) => sum + Number(r.debit || 0), 0);
    const totalCredit = filteredLedger.reduce((sum, r) => sum + Number(r.credit || 0), 0);
    const closingBalance =
      filteredLedger.length > 0
        ? Number(filteredLedger[filteredLedger.length - 1].balance || 0)
        : Number(ledgerData?.totals?.closingBalance || 0);
    return { totalDebit, totalCredit, closingBalance };
  }, [filteredLedger, ledgerData]);

  if (loading) {
    return (
      <section className="rounded-2xl bg-white/80 p-6 shadow text-sm text-ink/60">
        Loading ledger...
      </section>
    );
  }

  if (error) {
    return (
      <section className="rounded-2xl border border-clay/30 bg-clay/10 p-6 text-sm text-clay">
        {error}
      </section>
    );
  }

  if (!ledgerData) {
    return null;
  }

  const { customer, totals } = ledgerData;
  const hasDateFilter = Boolean(dateFrom || dateTo);

  return (
    <section className="space-y-6">
      <div className="rounded-2xl bg-white/80 p-6 shadow print:hidden">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-semibold">
              Customer Ledger{" "}
              <span className="text-sm font-medium text-slate-600 dark:text-slate-300">
                (පාරිභෝගික ගිණුම් විස්තරය)
              </span>
            </h1>
            <p className="text-sm text-ink/60 mt-0.5">
              Debits, credits, and running balance for {customer.name}.
            </p>
          </div>
          <button
            type="button"
            onClick={() => window.print()}
            className="rounded-xl bg-ink px-5 py-2.5 text-xs font-bold text-sand hover:bg-ink/90 transition shadow-sm"
          >
            Print / Save PDF Statement (මුද්‍රණය කරන්න)
          </button>
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4 print:hidden">
        <div className="rounded-2xl bg-white/90 p-5 shadow">
          <div className="text-xs font-bold uppercase text-slate-600 dark:text-slate-300">Customer</div>
          <div className="mt-2 text-lg font-semibold">{customer.name}</div>
          <div className="mt-1 text-xs text-ink/60">
            {customer.phone || "No phone"}
            {customer.route ? ` • ${customer.route}` : ""}
          </div>
        </div>
        <div className="rounded-2xl bg-white/90 p-5 shadow">
          <div className="text-xs font-bold uppercase text-slate-600 dark:text-slate-300">
            {hasDateFilter ? "Period Debits" : "Total Debits"}
          </div>
          <div className="mt-2 text-2xl font-semibold">
            {formatCurrency(hasDateFilter ? periodTotals.totalDebit : totals.totalDebit)}
          </div>
        </div>
        <div className="rounded-2xl bg-white/90 p-5 shadow">
          <div className="text-xs font-bold uppercase text-slate-600 dark:text-slate-300">
            {hasDateFilter ? "Period Credits" : "Total Credits"}
          </div>
          <div className="mt-2 text-2xl font-semibold">
            {formatCurrency(hasDateFilter ? periodTotals.totalCredit : totals.totalCredit)}
          </div>
        </div>
        <div className="rounded-2xl bg-white/90 p-5 shadow">
          <div className="text-xs font-bold uppercase text-slate-600 dark:text-slate-300">
            Closing Balance
          </div>
          <div className="mt-2 text-2xl font-semibold">
            {formatCurrency(hasDateFilter ? periodTotals.closingBalance : totals.closingBalance)}
          </div>
          <div className="mt-1 text-xs text-ink/60">
            Current Outstanding: {formatCurrency(customer.outstandingBalance || 0)}
          </div>
        </div>
      </div>

      {/* Filters Toolbar (Hidden on Print) */}
      <div className="rounded-2xl bg-white/80 p-5 shadow space-y-3 print:hidden">
        <div className="flex flex-wrap items-end gap-3">
          <div className="flex-1 min-w-[200px]">
            <label className="block text-[11px] font-bold uppercase text-slate-600 dark:text-slate-300 mb-1">
              Search Reference / Description
            </label>
            <input
              className="w-full rounded-lg border border-slatewash px-3 py-2 text-sm"
              placeholder="Search invoice, payment, return..."
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </div>
          <div>
            <label className="block text-[11px] font-bold uppercase text-slate-600 dark:text-slate-300 mb-1">
              From Date (සිට)
            </label>
            <input
              type="date"
              className="rounded-lg border border-slatewash px-3 py-2 text-sm"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
            />
          </div>
          <div>
            <label className="block text-[11px] font-bold uppercase text-slate-600 dark:text-slate-300 mb-1">
              To Date (දක්වා)
            </label>
            <input
              type="date"
              className="rounded-lg border border-slatewash px-3 py-2 text-sm"
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
            />
          </div>
          {(search || dateFrom || dateTo) && (
            <button
              type="button"
              onClick={() => {
                setSearch("");
                setDateFrom("");
                setDateTo("");
              }}
              className="rounded-lg border border-slatewash px-3 py-2 text-xs font-bold text-ink hover:bg-slatewash/40"
            >
              Clear Filters
            </button>
          )}
          <div className="text-xs font-semibold text-ink/60 ml-auto">
            {filteredLedger.length} records
          </div>
        </div>
      </div>

      {/* Printable White-Paper Statement & On-Screen Ledger Table */}
      <div className="rounded-2xl bg-white/90 p-6 shadow printable-invoice print-document-sheet">
        {/* Print-Only Statement Header */}
        <div className="hidden print:block border-b-2 border-slate-900 pb-4 mb-4">
          <div className="flex justify-between items-start">
            <div>
              <h2 className="text-2xl font-black tracking-tight text-slate-900">
                JSP DISTRIBUTORS
              </h2>
              <p className="text-xs text-slate-700">130/B, Padavi - Parackramapura</p>
              <p className="text-xs text-slate-600">
                Tel: 0767761382 | Email: dilshanrajitha201@gmail.com
              </p>
            </div>
            <div className="text-right">
              <div className="text-sm font-black uppercase text-slate-900">
                Customer Account Statement
              </div>
              <div className="text-xs text-slate-600 mt-1">
                Printed: {new Date().toLocaleDateString("en-LK")}
              </div>
              {hasDateFilter && (
                <div className="text-xs font-semibold text-slate-700 mt-0.5">
                  Period: {dateFrom || "Start"} to {dateTo || "Present"}
                </div>
              )}
            </div>
          </div>
          <div className="mt-3 pt-3 border-t border-slate-300 flex justify-between text-xs text-slate-800">
            <div>
              <div>
                <strong>Customer:</strong> {customer.name}
              </div>
              {customer.phone && (
                <div>
                  <strong>Phone:</strong> {customer.phone}
                </div>
              )}
              {customer.route && (
                <div>
                  <strong>Route:</strong> {customer.route}
                </div>
              )}
            </div>
            <div className="text-right">
              <div>
                <strong>Total Debits:</strong>{" "}
                {formatCurrency(hasDateFilter ? periodTotals.totalDebit : totals.totalDebit)}
              </div>
              <div>
                <strong>Total Credits:</strong>{" "}
                {formatCurrency(hasDateFilter ? periodTotals.totalCredit : totals.totalCredit)}
              </div>
              <div className="text-sm font-black mt-1">
                Outstanding Balance: {formatCurrency(customer.outstandingBalance || 0)}
              </div>
            </div>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="min-w-full text-sm">
            <thead>
              <tr className="text-left text-xs font-bold uppercase text-slate-600 dark:text-slate-300 border-b border-slatewash">
                <th className="px-3 py-2">Date</th>
                <th className="px-3 py-2">Reference</th>
                <th className="px-3 py-2">Description</th>
                <th className="px-3 py-2 text-right">Debit</th>
                <th className="px-3 py-2 text-right">Credit</th>
                <th className="px-3 py-2 text-right">Balance</th>
              </tr>
            </thead>
            <tbody>
              {filteredLedger.map((row, index) => (
                <tr key={`${row.ref}-${index}`} className="border-b border-slatewash/70">
                  <td className="px-3 py-2 text-xs text-ink/70">{formatDate(row.date)}</td>
                  <td className="px-3 py-2 font-semibold">{row.ref}</td>
                  <td className="px-3 py-2 text-ink/75">{row.description}</td>
                  <td className="px-3 py-2 text-right">
                    {row.debit ? formatCurrency(row.debit) : "-"}
                  </td>
                  <td className="px-3 py-2 text-right">
                    {row.credit ? formatCurrency(row.credit) : "-"}
                  </td>
                  <td className="px-3 py-2 text-right font-semibold">
                    {formatCurrency(row.balance)}
                  </td>
                </tr>
              ))}
              {filteredLedger.length === 0 && (
                <tr>
                  <td className="px-3 py-6 text-center text-sm text-ink/60" colSpan="6">
                    No ledger records found for the selected filter (ගිණුම් වාර්තා හමු නොවීය).
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
};

export default CustomerLedgerPage;
