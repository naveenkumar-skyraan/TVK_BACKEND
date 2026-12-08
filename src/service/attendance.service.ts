import mongoose from "mongoose";
import { AttendanceModel } from "../model/attendance.schema.js";
import { AttendanceTrackingSessionModel } from "../model/attendanceTrackingSession.schema.js";
import { attendanceTrackingDatabaseInitialized } from "../db/attendanceTrackingDatabase.js";
import { getIstDateKey, getMonthDateKeys, getIstTimestampForDateTime, isValidDateKey } from "../helper/istDate.js";
import { getAttendanceDayClassification, getAttendanceDayStatus, getAttendancePolicySummary } from "../helper/attendanceDay.js";
import { AttendancePolicyService } from "./attendancePolicy.service.js";
import { AttendanceAutoClockOutService } from "./attendanceAutoClockOut.service.js";

const success = (message: string, data: any = []): any => ({
  status: 1,
  message,
  data: Array.isArray(data) ? data : [data],
});

const failure = (message: string, data: any = []): any => ({
  status: 0,
  message,
  data: Array.isArray(data) ? data : [data],
});

const toObjectId = (value: string): mongoose.Types.ObjectId => new mongoose.Types.ObjectId(value);
const hasOpenSession = (record: any): boolean =>
  Array.isArray(record?.sessions) && record.sessions.some((session: any) => session?.clockOutAt === undefined);

const formatDuration = (milliseconds: number): string => {
  const totalMinutes = Math.max(0, Math.floor(milliseconds / 60000));
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return `${hours}h ${String(minutes).padStart(2, "0")}m`;
};

const calculateDurations = (sessions: any[] = [], now = Date.now()) => {
  const ordered = [...sessions].sort((a, b) => Number(a.clockInAt) - Number(b.clockInAt));
  let workingMilliseconds = 0;
  let breakMilliseconds = 0;
  let previousClockOutAt: number | null = null;

  for (const session of ordered) {
    const clockInAt = Number(session.clockInAt);
    const clockOutAt = session.clockOutAt === undefined ? now : Number(session.clockOutAt);
    if (!Number.isFinite(clockInAt) || !Number.isFinite(clockOutAt) || clockOutAt < clockInAt) continue;

    if (previousClockOutAt !== null && clockInAt > previousClockOutAt) {
      breakMilliseconds += clockInAt - previousClockOutAt;
    }
    workingMilliseconds += clockOutAt - clockInAt;
    if (session.clockOutAt !== undefined) previousClockOutAt = clockOutAt;
    else previousClockOutAt = null;
  }

  return {
    workingMilliseconds,
    breakMilliseconds,
    workingDuration: formatDuration(workingMilliseconds),
    breakDuration: formatDuration(breakMilliseconds),
  };
};

const publicSession = (session: any, now = Date.now()) => {
  const clockInAt = Number(session.clockInAt);
  const clockOutAt = session.clockOutAt === undefined ? null : Number(session.clockOutAt);
  const effectiveEnd = clockOutAt ?? now;
  const durationMilliseconds = Number.isFinite(clockInAt) && effectiveEnd >= clockInAt
    ? effectiveEnd - clockInAt
    : 0;
  return {
    clockInAt,
    clockOutAt,
    isActive: clockOutAt === null,
    autoClockedOut: Boolean(session.autoClockedOut),
    durationMilliseconds,
    duration: formatDuration(durationMilliseconds),
  };
};

export class AttendanceService {
  private policyService = new AttendancePolicyService();
  private autoClockOutService = new AttendanceAutoClockOutService();

  async getCurrentStatus(employeeId: string): Promise<any> {
    try {
      // Close an overdue session before reporting the current state.
      // This preserves the existing automatic clock-out behaviour.
      await this.autoClockOutService.closeOverdueForEmployee(employeeId);

      const employeeObjectId = toObjectId(employeeId);
      const todayDateKey = getIstDateKey();

      // Find an open session first. If there is none, load today's record so
      // completed sessions are still included in elapsedMilliseconds.
      const activeRecord = await AttendanceModel.findOne({
        employeeId: employeeObjectId,
        currentStatus: "CLOCKED_IN",
        sessions: { $elemMatch: { clockOutAt: { $exists: false } } },
      })
        .select("dateKey sessions currentStatus")
        .lean();

      const attendanceRecord = activeRecord || await AttendanceModel.findOne({
        employeeId: employeeObjectId,
        dateKey: todayDateKey,
      })
        .select("dateKey sessions currentStatus")
        .lean();

      const attendanceDateKey = attendanceRecord?.dateKey || todayDateKey;
      const sessions = Array.isArray(attendanceRecord?.sessions) ? attendanceRecord.sessions : [];
      const activeSession = [...sessions]
        .reverse()
        .find((session: any) => session?.clockOutAt === undefined);
      const isClockedIn = Boolean(activeRecord && activeSession);

      // Use the same duration calculation as daily and monthly summaries:
      // completed sessions + the currently open session (if any).
      const now = Date.now();
      const durations = calculateDurations(sessions, now);
      const policy = await this.policyService.getPolicyForDate(employeeId, attendanceDateKey);

      return success("Current attendance status fetched successfully", {
        isClockedIn,
        elapsedMilliseconds: durations.workingMilliseconds,
        scheduledAutoClockOutAt: getIstTimestampForDateTime(attendanceDateKey, policy.shiftEndTime),
      });
    } catch (error: any) {
      return failure("Unable to fetch attendance status", [error.message]);
    }
  }

  async recordTiming(
    employeeId: string,
    actionInput: string,
    latitudeInput: unknown,
    longitudeInput: unknown,
  ): Promise<any> {
    try {
      const action = String(actionInput || "").trim().toUpperCase();
      if (!["CLOCK_IN", "CLOCK_OUT"].includes(action)) {
        return failure("Action must be CLOCK_IN or CLOCK_OUT");
      }

      const hasLatitude = latitudeInput !== undefined && latitudeInput !== null && String(latitudeInput).trim() !== "";
      const hasLongitude = longitudeInput !== undefined && longitudeInput !== null && String(longitudeInput).trim() !== "";
      if (!hasLatitude || !hasLongitude) {
        return failure("Latitude and longitude are required");
      }

      const latitude = Number(latitudeInput);
      const longitude = Number(longitudeInput);
      if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90 ||
          !Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
        return failure("Provide valid latitude (-90 to 90) and longitude (-180 to 180)");
      }
      const location = { latitude, longitude };

      const employeeObjectId = toObjectId(employeeId);
      const timestamp = Date.now();
      const dateKey = getIstDateKey(timestamp);
      const autoClosedAt = await this.autoClockOutService.closeOverdueForEmployee(employeeId);
      if (action === "CLOCK_OUT" && autoClosedAt !== null) {
        return success("Your attendance was automatically clocked out at the scheduled shift end", {
          timestamp: autoClosedAt,
          isClockedIn: false,
          autoClockedOut: true,
        });
      }
      if (action === "CLOCK_OUT") {
        const alreadyAutoClosed = await AttendanceModel.findOne({
          employeeId: employeeObjectId,
          dateKey,
          sessions: { $elemMatch: { autoClockedOut: true, clockOutAt: { $exists: true } } },
        }).sort({ updated_at: -1 }).lean() as any;
        const autoClosedSession = alreadyAutoClosed?.sessions?.slice().reverse()
          .find((session: any) => session.autoClockedOut === true && session.clockOutAt !== undefined);
        if (autoClosedSession) {
          return success("Your attendance was already automatically clocked out at the scheduled shift end", {
            timestamp: Number(autoClosedSession.clockOutAt),
            isClockedIn: false,
            autoClockedOut: true,
          });
        }
      }
      const policy = await this.policyService.getPolicyForDate(employeeId, dateKey);
      const shiftEndAt = getIstTimestampForDateTime(dateKey, policy.shiftEndTime);

      if (action === "CLOCK_IN") {
        if (timestamp >= shiftEndAt) {
          return failure(`Clock-in is unavailable after the scheduled shift end (${policy.shiftEndTime} IST)`);
        }
        const activeRecord = await AttendanceModel.findOne({
          employeeId: employeeObjectId,
          currentStatus: "CLOCKED_IN",
        }).lean();
        if (activeRecord && hasOpenSession(activeRecord)) {
          const activeSession = [...activeRecord.sessions].reverse()
            .find((session: any) => session.clockOutAt === undefined);
          return failure("You are already clocked in. Please clock out before starting another session", {
            isClockedIn: true,
            activeClockInAt: activeSession?.clockInAt ?? null,
          });
        }

        let attendanceRecord: any;
        try {
          attendanceRecord = await AttendanceModel.findOneAndUpdate(
            { employeeId: employeeObjectId, dateKey },
            {
              $setOnInsert: {
                employeeId: employeeObjectId,
                dateKey,
                sessions: [],
                currentStatus: "CLOCKED_OUT",
              },
            },
            { new: true, upsert: true, setDefaultsOnInsert: true }
          ).lean();
        } catch (error: any) {
          if (error?.code !== 11000) throw error;
          attendanceRecord = await AttendanceModel.findOne({ employeeId: employeeObjectId, dateKey }).lean();
        }

        if (!attendanceRecord) return failure("Unable to initialize today's attendance record");

        const updated = await AttendanceModel.findOneAndUpdate(
          {
            _id: attendanceRecord._id,
            currentStatus: { $ne: "CLOCKED_IN" },
            sessions: { $not: { $elemMatch: { clockOutAt: { $exists: false } } } },
          },
          {
            $push: { sessions: { clockInAt: timestamp, clockInLocation: location } },
            $set: { currentStatus: "CLOCKED_IN", lastActionAt: timestamp },
          },
          { new: true, runValidators: true }
        ).lean();

        if (!updated) {
          return failure("You are already clocked in or an attendance session is still open");
        }

        return success("Clock-in recorded successfully", {
          timestamp,
          isClockedIn: true,
          autoClockedOut: false,
        });
      }

      const activeRecord = await AttendanceModel.findOne({
        employeeId: employeeObjectId,
        currentStatus: "CLOCKED_IN",
        sessions: { $elemMatch: { clockOutAt: { $exists: false } } },
      }).sort({ dateKey: -1 });

      if (!activeRecord) {
        return failure("You are not currently clocked in. Please clock in before clocking out");
      }

      const openAttendanceSession = [...(activeRecord.sessions || [])].reverse()
        .find((session: any) => session?.clockOutAt === undefined);
      const updated = await AttendanceModel.findOneAndUpdate(
        {
          _id: activeRecord._id,
          currentStatus: "CLOCKED_IN",
          sessions: { $elemMatch: { clockOutAt: { $exists: false } } },
        },
        {
          $set: {
            "sessions.$.clockOutAt": timestamp,
            "sessions.$.clockOutLocation": location,
            "sessions.$.autoClockedOut": false,
            currentStatus: "CLOCKED_OUT",
            lastActionAt: timestamp,
          },
        },
        { new: true, runValidators: true }
      ).lean();

      if (!updated) return failure("The attendance session has already been closed");

      if (openAttendanceSession && attendanceTrackingDatabaseInitialized) {
        try {
          await AttendanceTrackingSessionModel.updateOne(
            {
              employeeId: employeeObjectId,
              attendanceClockInAt: Number(openAttendanceSession.clockInAt),
              status: "ACTIVE",
            },
            { $set: { status: "COMPLETED", endedAt: timestamp, endReason: "CLOCK_OUT" } }
          );
        } catch (trackingError: any) {
          console.error("Unable to close linked tracking session after clock-out:", trackingError?.message || trackingError);
        }
      }

      return success("Clock-out recorded successfully", {
        timestamp,
        isClockedIn: false,
        autoClockedOut: false,
      });
    } catch (error: any) {
      if (error?.code === 11000) {
        return failure("An active attendance session already exists. Please check your current status");
      }
      return failure("Unable to record attendance timing", [error.message]);
    }
  }

  async getMonthSummary(employeeId: string, yearInput: unknown, monthInput: unknown): Promise<any> {
    try {
      const year = Number(yearInput);
      const month = Number(monthInput);
      if (!Number.isInteger(year) || year < 2000 || year > 2100 || !Number.isInteger(month) || month < 1 || month > 12) {
        return failure("Provide a valid year and month (month must be 1-12)");
      }

      const monthStart = `${year}-${String(month).padStart(2, "0")}-01`;
      const nextMonthDate = new Date(Date.UTC(year, month, 1));
      const nextMonth = `${nextMonthDate.getUTCFullYear()}-${String(nextMonthDate.getUTCMonth() + 1).padStart(2, "0")}-01`;
      await this.autoClockOutService.closeOverdueForEmployee(employeeId);
      const [policyTimeline, records] = await Promise.all([
        this.policyService.loadTimeline(employeeId, nextMonth),
        AttendanceModel.find({
          employeeId: toObjectId(employeeId),
          dateKey: { $gte: monthStart, $lt: nextMonth },
        }).select("dateKey sessions currentStatus lastActionAt").sort({ dateKey: 1 }).lean(),
      ]);

      const recordMap = new Map(records.map((record: any) => [record.dateKey, record]));
      const dateKeys = getMonthDateKeys(year, month);
      const todayDateKey = getIstDateKey();
      let presentDays = 0;
      let absentDays = 0;
      let holidayDays = 0;
      let holidayAttendanceDays = 0;
      let currentDays = 0;
      let upcomingDays = 0;
      let totalWorkingMilliseconds = 0;
      let totalBreakMilliseconds = 0;

      const days = dateKeys.map((dateKey) => {
        const record: any = recordMap.get(dateKey);
        const sessions = Array.isArray(record?.sessions) ? record.sessions : [];
        const durations = calculateDurations(sessions);
        const hasAttendance = sessions.length > 0;
        const isClockedIn = Boolean(record?.currentStatus === "CLOCKED_IN" && hasOpenSession(record));
        const policy = policyTimeline.resolve(dateKey);
        const classification = getAttendanceDayClassification(dateKey, policy);
        const attendanceStatus = getAttendanceDayStatus(dateKey, sessions, isClockedIn, todayDateKey, policy);

        if (hasAttendance) presentDays += 1;
        if (attendanceStatus === "ABSENT") absentDays += 1;
        if (classification.isHoliday) holidayDays += 1;
        if (classification.isHoliday && hasAttendance) holidayAttendanceDays += 1;
        if (attendanceStatus === "CURRENT") currentDays += 1;
        if (attendanceStatus === "UPCOMING") upcomingDays += 1;
        totalWorkingMilliseconds += durations.workingMilliseconds;
        totalBreakMilliseconds += durations.breakMilliseconds;

        return {
          dateKey,
          dayOfWeek: classification.dayOfWeek,
          isCurrentDate: dateKey === todayDateKey,
          attendanceStatus,
          dayType: classification.isHoliday ? "HOLIDAY" : "WORKING_DAY",
          hasAttendance,
          isClockedIn,
          isHoliday: classification.isHoliday,
          holidayType: classification.holidayType,
          holidayName: classification.holidayName,
          saturdayOccurrence: classification.saturdayOccurrence,
          attendancePolicy: getAttendancePolicySummary(policy),
          shiftStartTime: policy.shiftStartTime,
          shiftEndTime: policy.shiftEndTime,
          scheduledAutoClockOutAt: getIstTimestampForDateTime(dateKey, policy.shiftEndTime),
          sessionCount: sessions.length,
          workingMilliseconds: durations.workingMilliseconds,
          breakMilliseconds: durations.breakMilliseconds,
        };
      });

      return success("Monthly attendance fetched successfully", {
        year,
        month,
        timezone: "Asia/Kolkata",
        totalDays: dateKeys.length,
        presentDays,
        absentDays,
        holidayDays,
        holidayAttendanceDays,
        currentDays,
        upcomingDays,
        policyResolution: "EMPLOYEE > PANJAYATH > CONSTITUENCY > DISTRICT > GLOBAL",
        policyHistory: "Effective-dated policy records preserve previous calendar classifications.",
        absenceCalculationAvailable: true,
        weeklyOffPolicyAvailable: true,
        publicHolidayDataAvailable: false,
        holidaySource: "CONFIGURED_WEEKLY_OFF_POLICY",
        note: "Present takes precedence when at least one clock-in session is stored. Scheduled working days without attendance become Absent after the applicable shift end. Sundays and configured Saturdays are Holidays according to the employee and geographical policy effective on each date.",
        totalWorkingMilliseconds,
        totalBreakMilliseconds,
        totalWorkingDuration: formatDuration(totalWorkingMilliseconds),
        totalBreakDuration: formatDuration(totalBreakMilliseconds),
        days,
      });
    } catch (error: any) {
      return failure("Unable to fetch monthly attendance", [error.message]);
    }
  }

  async getDayDetails(employeeId: string, dateInput: unknown): Promise<any> {
    try {
      const dateKey = String(dateInput || "");
      if (!isValidDateKey(dateKey)) return failure("Provide a valid date in YYYY-MM-DD format");

      await this.autoClockOutService.closeOverdueForEmployee(employeeId);
      const [policy, record] = await Promise.all([
        this.policyService.getPolicyForDate(employeeId, dateKey),
        AttendanceModel.findOne({
          employeeId: toObjectId(employeeId),
          dateKey,
        }).select("dateKey sessions currentStatus lastActionAt").lean(),
      ]);
      const rawSessions = Array.isArray(record?.sessions) ? record.sessions : [];
      const sessions = rawSessions.map((session: any) => publicSession(session));
      const durations = calculateDurations(rawSessions);
      const todayDateKey = getIstDateKey();
      const isClockedIn = Boolean(record?.currentStatus === "CLOCKED_IN" && hasOpenSession(record));
      const classification = getAttendanceDayClassification(dateKey, policy);
      const attendanceStatus = getAttendanceDayStatus(dateKey, rawSessions, isClockedIn, todayDateKey, policy);

      return success("Attendance day details fetched successfully", {
        dateKey,
        timezone: "Asia/Kolkata",
        currentStatus: record?.currentStatus || "CLOCKED_OUT",
        attendanceStatus,
        dayType: classification.isHoliday ? "HOLIDAY" : "WORKING_DAY",
        hasAttendance: rawSessions.length > 0,
        isHoliday: classification.isHoliday,
        holidayType: classification.holidayType,
        holidayName: classification.holidayName,
        dayOfWeek: classification.dayOfWeek,
        saturdayOccurrence: classification.saturdayOccurrence,
        attendancePolicy: getAttendancePolicySummary(policy),
        shiftStartTime: policy.shiftStartTime,
        shiftEndTime: policy.shiftEndTime,
        scheduledAutoClockOutAt: getIstTimestampForDateTime(dateKey, policy.shiftEndTime),
        sessions,
        sessionCount: sessions.length,
        workingMilliseconds: durations.workingMilliseconds,
        breakMilliseconds: durations.breakMilliseconds,
        workingDuration: durations.workingDuration,
        breakDuration: durations.breakDuration,
      });
    } catch (error: any) {
      return failure("Unable to fetch attendance day details", [error.message]);
    }
  }
}
