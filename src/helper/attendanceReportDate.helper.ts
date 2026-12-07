import { getIstDateKey, getMonthDateKeys, isValidDateKey } from "./istDate.js";

export type AttendanceReportType = "daily" | "monthly" | "yearly" | "custom";
export interface AttendanceReportPeriod { reportType: AttendanceReportType; startDate: string; endDate: string; todayDateKey: string; }

const compare = (a: string, b: string) => a.localeCompare(b);
const daySpan = (startDate: string, endDate: string) =>
  Math.floor((Date.parse(`${endDate}T00:00:00.000Z`) - Date.parse(`${startDate}T00:00:00.000Z`)) / 86400000) + 1;

/** Resolve report date bounds in Asia/Kolkata. No report may contain future days. */
export const resolveAttendanceReportPeriod = (input: any, nowTimestamp = Date.now()): AttendanceReportPeriod => {
  const reportType = String(input?.reportType || "").trim().toLowerCase() as AttendanceReportType;
  if (!["daily", "monthly", "yearly", "custom"].includes(reportType)) {
    throw new Error("reportType must be daily, monthly, yearly or custom");
  }
  const todayDateKey = getIstDateKey(nowTimestamp);
  let startDate = "";
  let endDate = "";

  if (reportType === "daily") {
    startDate = endDate = String(input?.dateKey || input?.date || "");
  } else if (reportType === "monthly") {
    const year = Number(input?.year);
    const month = Number(input?.month);
    if (!Number.isInteger(year) || year < 2000 || year > 2100 || !Number.isInteger(month) || month < 1 || month > 12) {
      throw new Error("Provide a valid month and year");
    }
    startDate = `${year}-${String(month).padStart(2, "0")}-01`;
    const monthDays = getMonthDateKeys(year, month);
    const monthEnd = monthDays[monthDays.length - 1];
    if (compare(startDate, todayDateKey) > 0) throw new Error("A monthly report cannot be generated for a future month");
    endDate = compare(monthEnd, todayDateKey) > 0 ? todayDateKey : monthEnd;
  } else if (reportType === "yearly") {
    const year = Number(input?.year);
    if (!Number.isInteger(year) || year < 2000 || year > 2100) throw new Error("Provide a valid year");
    startDate = `${year}-01-01`;
    const yearEnd = `${year}-12-31`;
    if (compare(startDate, todayDateKey) > 0) throw new Error("A yearly report cannot be generated for a future year");
    endDate = compare(yearEnd, todayDateKey) > 0 ? todayDateKey : yearEnd;
  } else {
    startDate = String(input?.startDate || "");
    endDate = String(input?.endDate || "");
  }

  if (!isValidDateKey(startDate) || !isValidDateKey(endDate) || compare(startDate, endDate) > 0) {
    throw new Error("Provide valid report dates; start date must not be after end date");
  }
  if (compare(startDate, todayDateKey) > 0 || compare(endDate, todayDateKey) > 0) {
    throw new Error("Attendance reports cannot include future dates");
  }
  const span = daySpan(startDate, endDate);
  if (span > 366) throw new Error("A report cannot exceed 366 calendar days");

  return { reportType, startDate, endDate, todayDateKey };
};
