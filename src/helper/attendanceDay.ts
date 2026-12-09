import type { IResolvedAttendancePolicy } from "../interface/attendance.interface.js";
import { getIstTimestampForDateTime, isValidDateKey } from "./istDate.js";

export const DEFAULT_ATTENDANCE_POLICY: IResolvedAttendancePolicy = {
  scopeType: "GLOBAL",
  scopeKey: "GLOBAL",
  effectiveFrom: "2000-01-01",
  sundayOff: true,
  saturdayOffOccurrences: [1, 2, 3, 4, 5],
  shiftStartTime: "09:00",
  shiftEndTime: "21:00",
  priority: 0,
};

export interface AttendanceDayClassification {
  dateKey: string;
  dayOfWeek: string;
  dayOfWeekNumber: number;
  saturdayOccurrence: number | null;
  isHoliday: boolean;
  holidayType: "WEEKLY_OFF" | null;
  holidayName: "Sunday" | "Saturday" | null;
  policy: IResolvedAttendancePolicy;
}

export const getAttendanceDayClassification = (
  dateKey: string,
  policy: IResolvedAttendancePolicy = DEFAULT_ATTENDANCE_POLICY
): AttendanceDayClassification => {
  if (!isValidDateKey(dateKey)) {
    throw new Error("Invalid dateKey. Expected YYYY-MM-DD.");
  }

  const [year, month, day] = dateKey.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  const dayOfWeekNumber = date.getUTCDay(); // Sunday = 0, Saturday = 6
  const dayOfWeek = ["SUNDAY", "MONDAY", "TUESDAY", "WEDNESDAY", "THURSDAY", "FRIDAY", "SATURDAY"][dayOfWeekNumber];
  const saturdayOccurrence = dayOfWeekNumber === 6 ? Math.floor((day - 1) / 7) + 1 : null;
  const isSundayOff = dayOfWeekNumber === 0 && policy.sundayOff;
  const isSaturdayOff = dayOfWeekNumber === 6 && saturdayOccurrence !== null &&
    policy.saturdayOffOccurrences.includes(saturdayOccurrence);
  const isHoliday = isSundayOff || isSaturdayOff;

  return {
    dateKey,
    dayOfWeek,
    dayOfWeekNumber,
    saturdayOccurrence,
    isHoliday,
    holidayType: isHoliday ? "WEEKLY_OFF" : null,
    holidayName: isSundayOff ? "Sunday" : isSaturdayOff ? "Saturday" : null,
    policy,
  };
};

/**
 * Any stored clock-in session makes the date Present, even on a weekly holiday.
 * A past scheduled working day with no session is Absent. The current day is
 * Current until the applicable shift end; future dates remain Upcoming.
 */
export const getAttendanceDayStatus = (
  dateKey: string,
  sessions: any[] = [],
  isClockedIn = false,
  todayDateKey: string,
  policy: IResolvedAttendancePolicy = DEFAULT_ATTENDANCE_POLICY,
  nowTimestamp: number = Date.now()
): "CLOCKED_IN" | "PRESENT" | "HOLIDAY" | "ABSENT" | "CURRENT" | "UPCOMING" => {
  if (sessions.length > 0) return isClockedIn ? "CLOCKED_IN" : "PRESENT";

  const classification = getAttendanceDayClassification(dateKey, policy);
  if (classification.isHoliday) return "HOLIDAY";
  if (dateKey < todayDateKey) return "ABSENT";
  if (dateKey === todayDateKey) {
    const shiftEndAt = getIstTimestampForDateTime(dateKey, policy.shiftEndTime);
    return nowTimestamp >= shiftEndAt ? "ABSENT" : "CURRENT";
  }
  return "UPCOMING";
};

export const getAttendancePolicySummary = (policy: IResolvedAttendancePolicy) => ({
  scopeType: policy.scopeType,
  scopeKey: policy.scopeKey,
  effectiveFrom: policy.effectiveFrom,
  sundayOff: policy.sundayOff,
  saturdayOffOccurrences: [...policy.saturdayOffOccurrences],
  shiftStartTime: policy.shiftStartTime,
  shiftEndTime: policy.shiftEndTime,
  priority: policy.priority,
});
