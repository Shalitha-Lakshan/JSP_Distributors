import { useWindowDimensions } from "react-native";

export interface ResponsiveLayout {
  width: number;
  height: number;
  isLandscape: boolean;
  isPortrait: boolean;
  isPhone: boolean;
  /** True on compact screens (< 380dp wide, e.g. 360dp Android phones & compact iPhones) */
  isSmallPhone: boolean;
  /** Alias for isSmallPhone (< 380dp) */
  isCompact: boolean;
  /** True on tablets / large screens (>= 768dp) */
  isTablet: boolean;
  /** True on large tablets / desktop viewports (>= 1024dp) */
  isLargeTablet: boolean;
  contentMaxWidth?: number;
  modalMaxWidth: number;
  /** Adaptive list/grid column count: 1 on phones, 2 on tablets (>= 768), 3 on large tablets (>= 1024) */
  columns: number;
  /** Adaptive KPI card column count: 1 on compact (< 380), 2 on standard phones, 3-4 on tablets */
  kpiColumns: number;
  /** Recommended screen horizontal padding scaled to viewport */
  horizontalPadding: number;
  spacingMultiplier: number;
}

/**
 * JSP Distributors Unified Responsive Hook
 * Breakpoints:
 * - width < 380dp  -> compact 1-col / wrapped layout (360dp Android phones, iPhone SE)
 * - 380..767dp     -> standard phone layout
 * - >= 768dp       -> tablet multi-column layout
 * - >= 1024dp      -> large tablet / landscape wide layout
 * Automatically updates on screen rotation or window resizing via useWindowDimensions.
 */
export function useResponsive(): ResponsiveLayout {
  const { width, height } = useWindowDimensions();

  const isLandscape = width > height;
  const isPortrait = !isLandscape;
  const isSmallPhone = width < 380;
  const isCompact = isSmallPhone;
  const isTablet = width >= 768;
  const isLargeTablet = width >= 1024;
  const isPhone = width < 768;

  // Adaptive content max-width to prevent excessive horizontal stretching on tablets
  let contentMaxWidth: number | undefined;
  if (width >= 1200) {
    contentMaxWidth = 1120;
  } else if (width >= 1024) {
    contentMaxWidth = 960;
  } else if (width >= 768) {
    contentMaxWidth = 760;
  } else {
    contentMaxWidth = undefined; // Full width on phones
  }

  // Modals fit comfortably on compact phones and never over-stretch on tablets
  const modalMaxWidth = Math.min(580, Math.round(width * 0.94));

  // Dynamic grid columns for card lists (Products, Customers, Sales, Payments)
  let columns = 1;
  if (width >= 1024) {
    columns = 3;
  } else if (width >= 768) {
    columns = 2;
  } else {
    columns = 1;
  }

  // Dynamic KPI columns for summary metric grids
  let kpiColumns = 2;
  if (width >= 1024) {
    kpiColumns = 4;
  } else if (width >= 768) {
    kpiColumns = 3;
  } else if (width < 380) {
    kpiColumns = 1;
  } else {
    kpiColumns = 2;
  }

  const horizontalPadding = isSmallPhone ? 12 : isTablet ? 24 : 16;
  const spacingMultiplier = isTablet ? 1.2 : isSmallPhone ? 0.9 : 1.0;

  return {
    width,
    height,
    isLandscape,
    isPortrait,
    isPhone,
    isSmallPhone,
    isCompact,
    isTablet,
    isLargeTablet,
    contentMaxWidth,
    modalMaxWidth,
    columns,
    kpiColumns,
    horizontalPadding,
    spacingMultiplier
  };
}
