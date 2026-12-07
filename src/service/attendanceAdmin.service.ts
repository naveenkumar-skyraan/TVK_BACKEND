import mongoose from "mongoose";
import { UserSchema } from "../model/user.schema.js";
import { AttendanceModel } from "../model/attendance.schema.js";
import { AttendanceService } from "./attendance.service.js";
import { AttendancePolicyService } from "./attendancePolicy.service.js";
import { getAttendanceDayStatus, getAttendanceDayClassification } from "../helper/attendanceDay.js";
import { getIstDateKey, isValidDateKey, getMonthDateKeys } from "../helper/istDate.js";
import { decodeListCursor, encodeListCursor } from "../helper/cursorPagination.js";
import { resolveAttendanceReportPeriod } from "../helper/attendanceReportDate.helper.js";

const ok = (message: string, data: any = {}) => ({ status: 1, message, data: Array.isArray(data) ? data : [data] });
const fail = (message: string, data: any = []) => ({ status: 0, message, data: Array.isArray(data) ? data : [data] });
const validId = (id: unknown): id is string => typeof id === "string" && mongoose.isValidObjectId(id);
const duration = (ms: number) => { const mins = Math.max(0, Math.floor(ms / 60000)); return `${Math.floor(mins / 60)}h ${String(mins % 60).padStart(2, "0")}m`; };

export class AttendanceAdminService {
  private attendance = new AttendanceService();
  private policies = new AttendancePolicyService();

  async list(dateInput: unknown, statusInput: unknown, limitInput: unknown, cursorInput: unknown, searchInput: unknown) {
    const dateKey = String(dateInput || getIstDateKey());
    if (!isValidDateKey(dateKey)) return fail("Provide a valid dateKey in YYYY-MM-DD format");
    const status = String(statusInput || "all").trim().toLowerCase();
    if (!["all", "present", "absent"].includes(status)) return fail("status must be all, present or absent");
    const limit = Math.min(100, Math.max(1, Number(limitInput) || 20));
    const cursor = cursorInput ? decodeListCursor(cursorInput) : null;
    if (cursorInput && (!cursor || cursor.dateKey !== dateKey || cursor.status !== status)) return fail("Invalid or mismatched cursor");
    // Start from the active employee directory, not attendance_records.
    // This is intentional: employees without a punch record must still appear
    // so the admin can see absent/current/upcoming states on working days.
    // A no-attendance weekly holiday is omitted from this list: the admin list
    // filters are intentionally limited to all, present and absent.
    const query: any = { role: "User", s_delete: { $ne: 1 } };
    const search = String(searchInput || "").trim();
    const escapeRegex = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    if (search) query.$or = [
      { name: { $regex: escapeRegex(search), $options: "i" } },
      { employeeCode: { $regex: escapeRegex(search), $options: "i" } },
    ];
    if (cursor) {
      const cursorCondition = { $or: [{ name: { $gt: cursor.name } }, { name: cursor.name, _id: { $gt: new mongoose.Types.ObjectId(cursor.id) } }] };
      if (query.$or) query.$and = [{ $or: query.$or }, cursorCondition];
      else Object.assign(query, cursorCondition);
      delete query.$or;
    }
    const employees: any[] = await UserSchema.find(query).select("name image employeeCode mobile role").sort({ name: 1, _id: 1 }).limit(limit + 1).lean();
    const hasNextPage = employees.length > limit;
    const pageEmployees = employees.slice(0, limit);
    const ids = pageEmployees.map((e) => e._id);
    const records: any[] = ids.length ? await AttendanceModel.find({ employeeId: { $in: ids }, dateKey }).select("employeeId sessions currentStatus lastActionAt").lean() : [];
    // Optional date-specific attendance lookup (left join). No matching
    // attendance document means no session, not a fabricated attendance event.
    const recordMap = new Map(records.map((r) => [String(r.employeeId), r]));
    const rows = await Promise.all(pageEmployees.map(async (employee) => {
      const id = String(employee._id);
      const record: any = recordMap.get(id);
      const sessions = record?.sessions || [];
      const isClockedIn = record?.currentStatus === "CLOCKED_IN" && sessions.some((s: any) => s.clockOutAt === undefined);
      const policy = await this.policies.getPolicyForDate(id, dateKey);
      const attendanceStatus = getAttendanceDayStatus(dateKey, sessions, isClockedIn, getIstDateKey(), policy);
      const classification = getAttendanceDayClassification(dateKey, policy);
      const workingMs = sessions.reduce((sum: number, s: any) => sum + Math.max(0, (s.clockOutAt ?? Date.now()) - Number(s.clockInAt)), 0);
      const sorted = [...sessions].sort((a: any, b: any) => a.clockInAt - b.clockInAt);
      const firstIn = sorted[0]?.clockInAt ?? null;
      const lastOut = sorted.length && sorted[sorted.length - 1].clockOutAt !== undefined ? sorted[sorted.length - 1].clockOutAt : null;
      return { employeeId: id, name: employee.name, image: employee.image || null, employeeCode: employee.employeeCode || null, attendanceStatus, dayType: classification.isHoliday ? "HOLIDAY" : "WORKING_DAY", hasAttendance: sessions.length > 0, isClockedIn, sessionCount: sessions.length, clockInAt: firstIn, clockOutAt: lastOut, workingMilliseconds: workingMs, workingDuration: duration(workingMs) };
    }));
    const workingDayRows = rows.filter((r) => r.attendanceStatus !== "HOLIDAY");
    const filtered = workingDayRows.filter((r) => status === "all" || (status === "present" && ["PRESENT", "CLOCKED_IN"].includes(r.attendanceStatus)) || (status === "absent" && r.attendanceStatus === "ABSENT"));
    // Fetching one page before status filtering can produce short pages. Cursor remains stable; client requests next page.
    const last = pageEmployees[pageEmployees.length - 1];
    const nextCursor = hasNextPage && last ? encodeListCursor({ dateKey, status, name: last.name, id: String(last._id) }) : null;
    return ok("Admin attendance list fetched successfully", { dateKey, status, employees: filtered, pagination: { limit, hasNextPage, nextCursor } });
  }

  async monthSummary(employeeIdInput: unknown, year: unknown, month: unknown) {
    if (!validId(employeeIdInput)) return fail("Provide a valid employeeId");
    const employee = await UserSchema.findOne({ _id: employeeIdInput, role: "User", s_delete: { $ne: 1 } }).select("_id name employeeCode image").lean();
    if (!employee) return fail("Active employee was not found");
    const result = await this.attendance.getMonthSummary(String(employee._id), year, month);
    if (!result.status) return result;
    return ok("Employee monthly attendance fetched successfully", { employee, ...(result.data?.[0] || {}) });
  }

  async dayDetails(employeeIdInput: unknown, dateInput: unknown) {
    if (!validId(employeeIdInput)) return fail("Provide a valid employeeId");
    const employee = await UserSchema.findOne({ _id: employeeIdInput, role: "User", s_delete: { $ne: 1 } }).select("_id name employeeCode image").lean();
    if (!employee) return fail("Active employee was not found");
    const result = await this.attendance.getDayDetails(String(employee._id), dateInput);
    if (!result.status) return result;
    return ok("Employee attendance details fetched successfully", { employee, ...(result.data?.[0] || {}) });
  }

  async reportData(input: any) {
    const { employeeId } = input || {};
    if (!validId(employeeId)) throw new Error("Provide a valid employeeId");
    const employee: any = await UserSchema.findOne({ _id: employeeId, role: "User", s_delete: { $ne: 1 } })
      .select("name employeeCode image mobile userRole").lean();
    if (!employee) throw new Error("Active employee was not found");

    const generatedAt = Date.now();
    const period = resolveAttendanceReportPeriod(input, generatedAt);
    const { reportType, startDate, endDate, todayDateKey } = period;

    // The database query is bounded by the resolved period. Future calendar dates
    // are never queried and never materialized as empty "upcoming" table rows.
    const records: any[] = await AttendanceModel.find({
      employeeId: new mongoose.Types.ObjectId(employeeId),
      dateKey: { $gte: startDate, $lte: endDate },
    }).sort({ dateKey: 1 }).lean();
    const recordMap = new Map(records.map((record) => [record.dateKey, record]));
    const policyTimeline = await this.policies.loadTimeline(employeeId, endDate);

    const days: any[] = [];
    let presentDays = 0;
    let absentDays = 0;
    let weeklyOffDays = 0;
    let currentDays = 0;
    let holidayWorkedDays = 0;
    let totalWorkingMilliseconds = 0;
    let totalBreakMilliseconds = 0;
    const now = generatedAt;

    for (let timestamp = Date.parse(`${startDate}T00:00:00.000Z`);
      timestamp <= Date.parse(`${endDate}T00:00:00.000Z`);
      timestamp += 86400000) {
      const dateKey = new Date(timestamp).toISOString().slice(0, 10);
      // Defensive assertion: this should be impossible after period resolution.
      if (dateKey > endDate || dateKey > todayDateKey) continue;

      const policy = policyTimeline.resolve(dateKey);
      const classification = getAttendanceDayClassification(dateKey, policy);
      const record: any = recordMap.get(dateKey);
      const sessions = Array.isArray(record?.sessions) ? [...record.sessions].sort((a: any, b: any) => Number(a.clockInAt) - Number(b.clockInAt)) : [];
      const isClockedIn = record?.currentStatus === "CLOCKED_IN" && sessions.some((session: any) => session.clockOutAt === undefined);
      const attendanceStatus = getAttendanceDayStatus(dateKey, sessions, isClockedIn, todayDateKey, policy, now);

      let workingMilliseconds = 0;
      let breakMilliseconds = 0;
      let previousClockOutAt: number | null = null;
      for (const session of sessions) {
        const clockInAt = Number(session.clockInAt);
        const clockOutAt = session.clockOutAt === undefined ? now : Number(session.clockOutAt);
        if (!Number.isFinite(clockInAt) || !Number.isFinite(clockOutAt) || clockOutAt < clockInAt) continue;
        if (previousClockOutAt !== null && clockInAt > previousClockOutAt) breakMilliseconds += clockInAt - previousClockOutAt;
        workingMilliseconds += clockOutAt - clockInAt;
        previousClockOutAt = session.clockOutAt === undefined ? null : clockOutAt;
      }

      const hasAttendance = sessions.length > 0;
      if (hasAttendance) {
        presentDays += 1;
        if (classification.isHoliday) holidayWorkedDays += 1;
      } else if (attendanceStatus === "ABSENT") {
        absentDays += 1;
      } else if (classification.isHoliday) {
        weeklyOffDays += 1;
      } else if (attendanceStatus === "CURRENT") {
        currentDays += 1;
      }
      totalWorkingMilliseconds += workingMilliseconds;
      totalBreakMilliseconds += breakMilliseconds;

      const firstClockInAt = sessions.length ? Number(sessions[0].clockInAt) : null;
      const lastSession = sessions.length ? sessions[sessions.length - 1] : null;
      const lastClockOutAt = lastSession && lastSession.clockOutAt !== undefined ? Number(lastSession.clockOutAt) : null;
      days.push({
        dateKey,
        dayOfWeek: classification.dayOfWeek,
        dayOfWeekShort: classification.dayOfWeek.slice(0, 3),
        attendanceStatus: attendanceStatus.toLowerCase(),
        dayType: classification.isHoliday ? "weekly_off" : "working_day",
        isWeeklyOff: classification.isHoliday,
        weeklyOffName: classification.holidayName,
        hasAttendance,
        isClockedIn,
        sessionCount: sessions.length,
        sessions,
        firstClockInAt,
        lastClockOutAt,
        workingMilliseconds,
        breakMilliseconds,
        workingDuration: duration(workingMilliseconds),
        breakDuration: duration(breakMilliseconds),
        shiftStartTime: policy.shiftStartTime,
        shiftEndTime: policy.shiftEndTime,
      });
    }

    const totalDays = days.length;
    const workingDays = days.filter((day) => !day.isWeeklyOff || day.hasAttendance).length;
    const scheduledDaysWithOutcome = days.filter((day) => !day.isWeeklyOff && day.attendanceStatus !== "current").length;
    const attendedScheduledDays = days.filter((day) => !day.isWeeklyOff && day.hasAttendance).length;
    const attendanceRate = scheduledDaysWithOutcome > 0 ? Math.min(100, Math.round((attendedScheduledDays / scheduledDaysWithOutcome) * 100)) : 0;
    const monthlyMap = new Map<string, any>();
    for (const day of days) {
      const key = day.dateKey.slice(0, 7);
      if (!monthlyMap.has(key)) monthlyMap.set(key, { monthKey: key, monthLabel: new Date(`${key}-01T00:00:00Z`).toLocaleDateString("en-IN", { month: "short", year: "numeric", timeZone: "UTC" }), presentDays: 0, absentDays: 0, workingDays: 0, weeklyOffDays: 0, workingMilliseconds: 0, breakMilliseconds: 0 });
      const item = monthlyMap.get(key);
      if (day.isWeeklyOff && !day.hasAttendance) item.weeklyOffDays++;
      else item.workingDays++;
      if (day.hasAttendance) item.presentDays++;
      else if (day.attendanceStatus === "absent") item.absentDays++;
      item.workingMilliseconds += day.workingMilliseconds;
      item.breakMilliseconds += day.breakMilliseconds;
    }
    const months = [...monthlyMap.values()].map((month) => ({
      ...month,
      workingDuration: duration(month.workingMilliseconds),
      breakDuration: duration(month.breakMilliseconds),
    }));

    return {
      employee: {
        id: String(employee._id),
        name: employee.name || "",
        employeeCode: employee.employeeCode || null,
        userRole: employee.userRole,
        image: employee.image || null,
      },
      reportType,
      startDate,
      endDate,
      todayDateKey,
      generatedAt,
      timezone: "Asia/Kolkata",
      totalDays,
      workingDays,
      presentDays,
      absentDays,
      weeklyOffDays,
      currentDays,
      holidayWorkedDays,
      attendanceRate,
      totalWorkingMilliseconds,
      totalBreakMilliseconds,
      totalWorkingDuration: duration(totalWorkingMilliseconds),
      totalBreakDuration: duration(totalBreakMilliseconds),
      averageWorkingMilliseconds: presentDays ? Math.round(totalWorkingMilliseconds / presentDays) : 0,
      averageBreakMilliseconds: presentDays ? Math.round(totalBreakMilliseconds / presentDays) : 0,
      days,
      months,
    };
  }
}
