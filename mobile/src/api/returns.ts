import { apiClient } from "./client";
import {
  CustomerReturn,
  ActiveTripReturnsResponse,
  CreateCustomerReturnPayload,
  EligibleInvoice,
  ReturnSummaryMetrics,
  MonthlySupplierSummary
} from "../types";

export interface ReturnFilters {
  customerId?: string;
  condition?: string;
  status?: string;
  invoiceNo?: string;
  returnSource?: "booking" | "delivery" | "direct" | "all";
  startDate?: string;
  endDate?: string;
  tripId?: string;
  handoverStatus?: string;
  inspectionStatus?: string;
  search?: string;
  allReps?: boolean;
}

export interface ReturnSummaryParams {
  period?: "today" | "trip" | "month" | "custom";
  tripId?: string;
  startDate?: string;
  endDate?: string;
  month?: string;
}

const getHttpStatus = (err: any): number | undefined =>
  err?.status ?? err?.response?.status ?? err?.originalError?.response?.status;

const EMPTY_ACTIVE_TRIP_RETURNS: ActiveTripReturnsResponse = {
  hasActiveTrip: false,
  trip: null,
  tripId: null,
  summary: {
    collectedUnits: 0,
    totalReturnValue: 0,
    pendingHandoverUnits: 0,
    handedOverUnits: 0,
    conditionBreakdown: {
      resellable: 0,
      damaged: 0,
      expired: 0
    },
    statusBreakdown: {
      pendingInspection: 0,
      approved: 0,
      rejected: 0,
      dispatched: 0
    }
  },
  returns: []
};

const normalizeActiveTripReturnsResponse = (
  raw?: Partial<ActiveTripReturnsResponse> | null
): ActiveTripReturnsResponse => {
  if (!raw) {
    return {
      ...EMPTY_ACTIVE_TRIP_RETURNS,
      summary: {
        ...EMPTY_ACTIVE_TRIP_RETURNS.summary,
        conditionBreakdown: { resellable: 0, damaged: 0, expired: 0 },
        statusBreakdown: { pendingInspection: 0, approved: 0, rejected: 0, dispatched: 0 }
      },
      returns: []
    };
  }

  const normalizedReturns: CustomerReturn[] = Array.isArray(raw.returns)
    ? raw.returns.map((ret) => {
        const effectiveSource =
          ret.returnSource ||
          ret.source ||
          (ret.orderId && !ret.saleId ? "booking" : ret.saleId || ret.orderNo ? "delivery" : "direct");
        return {
          ...ret,
          id: ret.id || ret._id,
          returnSource: effectiveSource,
          source: effectiveSource,
          handoverStatus: ret.handoverStatus || ret.warehouseStatus || "pending_handover",
          warehouseStatus: ret.warehouseStatus || ret.handoverStatus || "pending_handover",
          inspectionStatus: ret.inspectionStatus || "pending_inspection",
          items: Array.isArray(ret.items) ? ret.items : []
        };
      })
    : [];

  let computedUnits = 0;
  let computedValue = 0;
  let computedPendingHandover = 0;
  let computedHandedOver = 0;
  const computedConditions = { resellable: 0, damaged: 0, expired: 0 };
  const computedStatuses = { pendingInspection: 0, approved: 0, rejected: 0, dispatched: 0 };

  normalizedReturns.forEach((ret) => {
    computedValue += Number(ret.returnTotal) || 0;
    let slipUnits = 0;
    (ret.items || []).forEach((item) => {
      const qty = Number(item.quantity) || 0;
      slipUnits += qty;

      if (item.condition === "damaged") {
        computedConditions.damaged += qty;
      } else if (item.condition === "expired") {
        computedConditions.expired += qty;
      } else {
        computedConditions.resellable += qty;
      }

      const isDispatched = item.status === "dispatched" || ret.status === "dispatched";
      const inspStatus = item.inspectionStatus || ret.inspectionStatus || "pending_inspection";
      if (isDispatched) {
        computedStatuses.dispatched += qty;
      } else if (inspStatus === "approved") {
        computedStatuses.approved += qty;
      } else if (inspStatus === "rejected") {
        computedStatuses.rejected += qty;
      } else if (inspStatus === "partially_approved") {
        const appr = Number(item.approvedResellableQty || 0);
        const rej = Number(item.rejectedQty || 0);
        computedStatuses.approved += appr;
        computedStatuses.rejected += rej;
        computedStatuses.pendingInspection += Math.max(0, qty - appr - rej);
      } else {
        computedStatuses.pendingInspection += qty;
      }
    });

    computedUnits += slipUnits;
    if (ret.handoverStatus === "received") {
      computedHandedOver += slipUnits;
    } else {
      computedPendingHandover += slipUnits;
    }
  });

  const rawSummary = raw.summary;

  return {
    hasActiveTrip: Boolean(raw.hasActiveTrip),
    trip: raw.trip ?? null,
    tripId: raw.tripId ?? raw.trip?.tripNo ?? null,
    summary: {
      collectedUnits:
        rawSummary?.collectedUnits !== undefined ? Number(rawSummary.collectedUnits) : computedUnits,
      totalReturnValue:
        rawSummary?.totalReturnValue !== undefined
          ? Number(rawSummary.totalReturnValue)
          : Math.round(computedValue * 100) / 100,
      pendingHandoverUnits:
        rawSummary?.pendingHandoverUnits !== undefined
          ? Number(rawSummary.pendingHandoverUnits)
          : computedPendingHandover,
      handedOverUnits:
        rawSummary?.handedOverUnits !== undefined
          ? Number(rawSummary.handedOverUnits)
          : computedHandedOver,
      conditionBreakdown: rawSummary?.conditionBreakdown || computedConditions,
      statusBreakdown: rawSummary?.statusBreakdown || computedStatuses
    },
    returns: normalizedReturns
  };
};

export const returnsApi = {
  /**
   * Authoritative Single Source of Truth: Fetch Active Trip Returns and Summary together
   * Calls GET /api/returns/active-trip with resilient 404 fallbacks to /api/returns/active and /api/trips/active/returns
   */
  getActiveTripReturns: async (): Promise<ActiveTripReturnsResponse> => {
    const endpoints = [
      "/api/returns/active-trip",
      "/api/returns/active",
      "/api/trips/active/returns"
    ];

    let lastError: any = null;
    for (let i = 0; i < endpoints.length; i++) {
      try {
        const response = await apiClient.get<ActiveTripReturnsResponse>(endpoints[i]);
        return normalizeActiveTripReturnsResponse(response.data);
      } catch (err: any) {
        lastError = err;
        const status = getHttpStatus(err);
        // Only fall back to alternate route aliases on HTTP 404
        if (status !== 404 || i === endpoints.length - 1) {
          throw err;
        }
      }
    }

    throw lastError;
  },

  /**
   * Fetch customer returns with optional filters
   */
  getReturns: async (filters?: ReturnFilters): Promise<CustomerReturn[]> => {
    const params = new URLSearchParams();
    if (filters?.customerId) params.append("customerId", filters.customerId);
    if (filters?.condition && filters.condition !== "all") params.append("condition", filters.condition);
    if (filters?.status && filters.status !== "all") params.append("status", filters.status);
    if (filters?.returnSource && filters.returnSource !== "all") {
      params.append("returnSource", filters.returnSource);
    }
    if (filters?.handoverStatus && filters.handoverStatus !== "all") {
      params.append("handoverStatus", filters.handoverStatus);
    }
    if (filters?.inspectionStatus && filters.inspectionStatus !== "all") {
      params.append("inspectionStatus", filters.inspectionStatus);
    }
    if (filters?.invoiceNo) params.append("invoiceNo", filters.invoiceNo);
    if (filters?.startDate) params.append("startDate", filters.startDate);
    if (filters?.endDate) params.append("endDate", filters.endDate);
    if (filters?.tripId) params.append("tripId", filters.tripId);
    if (filters?.search) params.append("search", filters.search);
    if (filters?.allReps) params.append("allReps", "true");

    const queryStr = params.toString() ? `?${params.toString()}` : "";
    const response = await apiClient.get<CustomerReturn[]>(`/api/returns${queryStr}`);
    return Array.isArray(response.data) ? response.data : [];
  },

  /**
   * Fetch aggregate return summary metrics
   */
  getReturnsSummary: async (params?: ReturnSummaryParams): Promise<ReturnSummaryMetrics> => {
    const searchParams = new URLSearchParams();
    if (params?.period) searchParams.append("period", params.period);
    if (params?.tripId) searchParams.append("tripId", params.tripId);
    if (params?.startDate) searchParams.append("startDate", params.startDate);
    if (params?.endDate) searchParams.append("endDate", params.endDate);
    if (params?.month) searchParams.append("month", params.month);

    const queryStr = searchParams.toString() ? `?${searchParams.toString()}` : "";
    const response = await apiClient.get<ReturnSummaryMetrics>(`/api/returns/summary${queryStr}`);
    return {
      collectedUnits: Number(response.data?.collectedUnits || 0),
      totalReturnValue: Number(response.data?.totalReturnValue || 0),
      pendingInspectionUnits: Number(response.data?.pendingInspectionUnits || 0),
      pendingDispatchUnits: Number(response.data?.pendingDispatchUnits || 0),
      dispatchedUnits: Number(response.data?.dispatchedUnits || 0)
    };
  },

  /**
   * Fetch monthly supplier return aggregated summary
   */
  getMonthlySupplierSummary: async (month?: string): Promise<MonthlySupplierSummary> => {
    const params = new URLSearchParams();
    if (month) params.append("month", month);
    const queryStr = params.toString() ? `?${params.toString()}` : "";
    const response = await apiClient.get<MonthlySupplierSummary>(
      `/api/returns/monthly-supplier-summary${queryStr}`
    );
    return response.data;
  },

  /**
   * Acknowledge warehouse physical handover
   */
  receiveReturnsAtWarehouse: async (
    id: string,
    payload?: {
      items?: Array<{ itemCode: string; quantityReceived?: number; handoverNotes?: string }>;
      handoverNotes?: string;
    }
  ): Promise<{ message: string; returnRecord: CustomerReturn }> => {
    const response = await apiClient.post<{ message: string; returnRecord: CustomerReturn }>(
      `/api/returns/${id}/receive`,
      payload || {}
    );
    return response.data;
  },

  /**
   * Fetch eligible invoices with returnable quantities for a specific customer
   */
  getEligibleInvoices: async (customerId: string): Promise<EligibleInvoice[]> => {
    const response = await apiClient.get<EligibleInvoice[]>(
      `/api/returns/eligible-invoices/${customerId}`
    );
    return Array.isArray(response.data) ? response.data : [];
  },

  /**
   * Record an independent customer return
   */
  createCustomerReturn: async (
    payload: CreateCustomerReturnPayload
  ): Promise<CustomerReturn> => {
    const response = await apiClient.post<CustomerReturn>("/api/returns", payload);
    return response.data;
  }
};
