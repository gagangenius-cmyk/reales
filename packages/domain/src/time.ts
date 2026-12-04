/**
 * Business calendar dates are UAE dates. The UAE has no daylight saving: Gulf Standard Time is UTC+4 all year.
 * Using a UTC date for "today" is wrong between 00:00 and 04:00 in Dubai (it still says yesterday), which lets an
 * expired permit or KYC pass for four hours and puts due dates a day out.
 */
export const DUBAI_OFFSET_MS = 4 * 3_600_000;

/** The calendar date (YYYY-MM-DD) in Dubai at instant `at` (a Date or epoch milliseconds; default now). */
export const dubaiDay = (at: Date | number = Date.now()): string =>
  new Date((typeof at === "number" ? at : at.getTime()) + DUBAI_OFFSET_MS).toISOString().slice(0, 10);
