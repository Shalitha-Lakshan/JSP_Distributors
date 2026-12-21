/**
 * Sri Lanka Standard Time (Asia/Colombo, UTC+05:30) date helpers.
 * Avoids UTC midnight drift when the backend runs on UTC servers (e.g., Render).
 */

const SL_OFFSET_MS = 330 * 60 * 1000; // +05:30

/**
 * Returns YYYY-MM-DD in Asia/Colombo (+05:30).
 */
function getSriLankaDateString(date = new Date()) {
  const shifted = new Date(date.getTime() + SL_OFFSET_MS);
  const y = shifted.getUTCFullYear();
  const m = String(shifted.getUTCMonth() + 1).padStart(2, "0");
  const d = String(shifted.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/**
 * Returns YYYY-MM in Asia/Colombo (+05:30).
 */
function getSriLankaMonthString(date = new Date()) {
  return getSriLankaDateString(date).slice(0, 7);
}

/**
 * Returns { start, end, nextDayStart, dateStr } representing the Sri Lanka calendar day (+05:30).
 * `start` is 00:00:00.000+05:30, `end` is 23:59:59.999+05:30, `nextDayStart` is exclusive upper bound.
 */
function getSriLankaDayBounds(dateStr) {
  const resolved =
    dateStr && /^\d{4}-\d{2}-\d{2}$/.test(String(dateStr).trim())
      ? String(dateStr).trim()
      : getSriLankaDateString();
  const start = new Date(`${resolved}T00:00:00.000+05:30`);
  const end = new Date(`${resolved}T23:59:59.999+05:30`);
  const nextDayStart = new Date(start.getTime() + 24 * 60 * 60 * 1000);
  return { start, end, nextDayStart, dateStr: resolved };
}

/**
 * Returns { start, end, nextMonthStart, monthStr, daysInMonth } for YYYY-MM in +05:30.
 */
function getSriLankaMonthBounds(monthStr) {
  const resolved =
    monthStr && /^\d{4}-\d{2}$/.test(String(monthStr).trim())
      ? String(monthStr).trim()
      : getSriLankaMonthString();
  const [yStr, mStr] = resolved.split("-");
  const y = Number(yStr);
  const m = Number(mStr);
  const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const start = new Date(`${resolved}-01T00:00:00.000+05:30`);
  const end = new Date(`${resolved}-${String(lastDay).padStart(2, "0")}T23:59:59.999+05:30`);
  const nextMonthStart = new Date(end.getTime() + 1);
  return { start, end, nextMonthStart, monthStr: resolved, daysInMonth: lastDay };
}

/**
 * Returns { start, end } Date bounds for a YYYY-MM-DD range in +05:30.
 */
function getSriLankaRangeBounds(fromDateStr, toDateStr) {
  const start = fromDateStr
    ? /^\d{4}-\d{2}-\d{2}$/.test(String(fromDateStr).trim())
      ? new Date(`${String(fromDateStr).trim()}T00:00:00.000+05:30`)
      : new Date(fromDateStr)
    : null;
  const end = toDateStr
    ? /^\d{4}-\d{2}-\d{2}$/.test(String(toDateStr).trim())
      ? new Date(`${String(toDateStr).trim()}T23:59:59.999+05:30`)
      : new Date(toDateStr)
    : null;
  return { start, end };
}

/**
 * Returns a list of YYYY-MM strings going back `monthsBack` months ending at the current SL month.
 */
function getRecentSriLankaMonths(monthsBack = 12, now = new Date()) {
  const currentMonth = getSriLankaMonthString(now);
  const [y, m] = currentMonth.split("-").map(Number);
  const months = [];
  for (let i = monthsBack - 1; i >= 0; i--) {
    const dt = new Date(Date.UTC(y, m - 1 - i, 1));
    const yy = dt.getUTCFullYear();
    const mm = String(dt.getUTCMonth() + 1).padStart(2, "0");
    months.push(`${yy}-${mm}`);
  }
  return months;
}

module.exports = {
  getSriLankaDateString,
  getSriLankaMonthString,
  getSriLankaDayBounds,
  getSriLankaMonthBounds,
  getSriLankaRangeBounds,
  getRecentSriLankaMonths
};
