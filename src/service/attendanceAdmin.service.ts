import mongoose from "mongoose";
import { UserSchema } from "../model/user.schema.js";
import { AttendanceModel } from "../model/attendance.schema.js";
import { AttendanceService } from "./attendance.service.js";
import { AttendancePolicyService } from "./attendancePolicy.service.js";
import { getAttendanceDayStatus, getAttendanceDayClassification } from "../helper/attendanceDay.js";
import { getIstDateKey, isValidDateKey, getMonthDateKeys } from "../helper/istDate.js";
import { decodeListCursor, encodeListCursor } from "../helper/cursorPagination.js";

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
    const { employeeId, reportType } = input || {};
    if (!validId(employeeId)) throw new Error("Provide a valid employeeId");
    const employee: any = await UserSchema.findOne({ _id: employeeId, role: "User", s_delete: { $ne: 1 } }).select("name employeeCode image mobile").lean();
    if (!employee) throw new Error("Active employee was not found");
    const type = String(reportType || "").toLowerCase();
    if (!["daily", "monthly", "yearly", "custom"].includes(type)) throw new Error("reportType must be daily, monthly, yearly or custom");
    let startDate: string; let endDate: string;
    const todayKey = getIstDateKey();
    if (type === "daily") startDate = endDate = String(input.dateKey || input.date || "");
    else if (type === "monthly") {
      const y = Number(input.year), m = Number(input.month);
      if (!Number.isInteger(y) || y < 2000 || y > 2100 || !Number.isInteger(m) || m < 1 || m > 12) throw new Error("Provide a valid month and year");
      startDate = `${y}-${String(m).padStart(2,"0")}-01`;
      const calendarMonthEnd = getMonthDateKeys(y,m).at(-1)!;
      if (startDate > todayKey) throw new Error("A monthly report cannot be generated for a future month");
      // For the current month, include dates only through today. Past months remain complete.
      endDate = calendarMonthEnd > todayKey ? todayKey : calendarMonthEnd;
    } else if (type === "yearly") {
      const y = Number(input.year);
      if (!Number.isInteger(y) || y < 2000 || y > 2100) throw new Error("Provide a valid year");
      startDate = `${y}-01-01`;
      const calendarYearEnd = `${y}-12-31`;
      if (startDate > todayKey) throw new Error("A yearly report cannot be generated for a future year");
      // For the current year, include January 1 through today only. Past years remain complete.
      endDate = calendarYearEnd > todayKey ? todayKey : calendarYearEnd;
    } else { startDate = String(input.startDate || ""); endDate = String(input.endDate || ""); }
    if (!isValidDateKey(startDate) || !isValidDateKey(endDate) || startDate > endDate) throw new Error("Provide a valid date range; start date must not be after end date");
    const span = Math.round((Date.parse(`${endDate}T00:00:00Z`) - Date.parse(`${startDate}T00:00:00Z`)) / 86400000) + 1;
    if (span > 366) throw new Error("A report cannot exceed 366 days");
    const records: any[] = await AttendanceModel.find({ employeeId: new mongoose.Types.ObjectId(employeeId), dateKey: { $gte: startDate, $lte: endDate } }).sort({ dateKey: 1 }).lean();
    const recordMap = new Map(records.map((r) => [r.dateKey, r]));
    const days = [];
    const policyTimeline = await this.policies.loadTimeline(employeeId, endDate);
    let presentDays=0, absentDays=0, holidayDays=0, totalWorkingMilliseconds=0, totalBreakMilliseconds=0;
    for (let t=Date.parse(`${startDate}T00:00:00Z`); t<=Date.parse(`${endDate}T00:00:00Z`); t+=86400000) {
      const dateKey = new Date(t).toISOString().slice(0,10);
      const policy = policyTimeline.resolve(dateKey);
      const record: any = recordMap.get(dateKey);
      const sessions = record?.sessions || [];
      const isClockedIn = record?.currentStatus === "CLOCKED_IN" && sessions.some((s:any)=>s.clockOutAt===undefined);
      const status = getAttendanceDayStatus(dateKey,sessions,isClockedIn,getIstDateKey(),policy);
      const classification = getAttendanceDayClassification(dateKey,policy);
      let work=0, breaks=0, previousOut: number|null=null;
      for (const s of sessions) { const end = s.clockOutAt ?? Date.now(); work += Math.max(0,end-s.clockInAt); if(previousOut!==null && s.clockInAt>previousOut) breaks += s.clockInAt-previousOut; previousOut=s.clockOutAt ?? null; }
      if (sessions.length) presentDays++; else if(status === "ABSENT") absentDays++;
      if(classification.isHoliday) holidayDays++;
      totalWorkingMilliseconds+=work; totalBreakMilliseconds+=breaks;
      days.push({ dateKey, dayOfWeek: classification.dayOfWeek, attendanceStatus: status, dayType: classification.isHoliday?"HOLIDAY":"WORKING_DAY", sessionCount:sessions.length, sessions, workingMilliseconds:work, breakMilliseconds:breaks, workingDuration:duration(work), breakDuration:duration(breaks), shiftStartTime:policy.shiftStartTime, shiftEndTime:policy.shiftEndTime });
    }
    return { employee, reportType:type, startDate, endDate, generatedAt:Date.now(), timezone:"Asia/Kolkata", totalDays:span, presentDays, absentDays, holidayDays, totalWorkingMilliseconds, totalBreakMilliseconds, totalWorkingDuration:duration(totalWorkingMilliseconds), totalBreakDuration:duration(totalBreakMilliseconds), days };
  }
}
