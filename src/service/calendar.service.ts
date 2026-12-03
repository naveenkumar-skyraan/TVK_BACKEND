import mongoose from "mongoose";
import { AttendanceModel } from "../model/attendance.schema.js";
import { NoteModel } from "../model/note.schema.js";
import { TaskAssignmentModel } from "../model/taskAssignment.schema.js";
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

const objectId = (value: string): mongoose.Types.ObjectId => new mongoose.Types.ObjectId(value);

const sanitizeCalendarTask = (assignment: any, task: any) => ({
  assignmentId: assignment._id,
  assignmentType: assignment.assignmentType,
  status: assignment.status,
  assignedAt: assignment.created_at,
  taskId: task._id,
  title: task.title,
  description: task.description,
  startDate: task.startDate,
  endDate: task.endDate,
  startDateKey: task.startDateKey,
  endDateKey: task.endDateKey,
});

export class CalendarService {
  private policyService = new AttendancePolicyService();
  private autoClockOutService = new AttendanceAutoClockOutService();

  async getMonth(employeeId: string, input: any): Promise<any> {
    try {
      const year = Number(input?.year);
      const month = Number(input?.month);
      if (!Number.isInteger(year) || year < 2000 || year > 2100 || !Number.isInteger(month) || month < 1 || month > 12) {
        return failure("Provide a valid year and month (month must be 1-12)");
      }

      const dateKeys = getMonthDateKeys(year, month);
      const monthStart = dateKeys[0];
      const nextMonthDate = new Date(Date.UTC(year, month, 1));
      const monthEndExclusive = `${nextMonthDate.getUTCFullYear()}-${String(nextMonthDate.getUTCMonth() + 1).padStart(2, "0")}-01`;
      const employeeObjectId = objectId(employeeId);
      await this.autoClockOutService.closeOverdueForEmployee(employeeId);

      const monthLastDate = dateKeys[dateKeys.length - 1];
      const [policyTimeline, attendanceRecords, notes, assignmentRows] = await Promise.all([
        this.policyService.loadTimeline(employeeId, monthEndExclusive),
        AttendanceModel.find({
          employeeId: employeeObjectId,
          dateKey: { $gte: monthStart, $lt: monthEndExclusive },
        }).select("dateKey sessions currentStatus lastActionAt").sort({ dateKey: 1 }).lean(),
        NoteModel.find({
          employeeId: employeeObjectId,
          dateKey: { $gte: monthStart, $lt: monthEndExclusive },
        }).select("_id dateKey title description created_at updated_at").sort({ dateKey: 1, created_at: 1 }).lean(),
        // Start with this employee's active assignments, then join only the task
        // fields needed for this month. No all-assignment or all-task fetch occurs in Node.
        TaskAssignmentModel.aggregate([
          { $match: { employeeId: employeeObjectId, isActive: true } },
          {
            $lookup: {
              from: "tasks",
              let: { assignedTaskId: "$taskId" },
              pipeline: [
                { $match: { $expr: { $eq: ["$_id", "$$assignedTaskId"] } } },
                { $match: { startDateKey: { $lte: monthLastDate }, endDateKey: { $gte: monthStart } } },
                { $project: { _id: 1, title: 1, description: 1, startDate: 1, endDate: 1, startDateKey: 1, endDateKey: 1 } },
              ],
              as: "task",
            },
          },
          { $unwind: "$task" },
          { $sort: { "task.startDateKey": 1, created_at: -1 } },
          {
            $project: {
              _id: 0,
              assignment: {
                _id: "$_id",
                taskId: "$taskId",
                employeeId: "$employeeId",
                assignmentType: "$assignmentType",
                status: "$status",
                created_at: "$created_at",
              },
              task: 1,
            },
          },
        ]).allowDiskUse(true),
      ]);

      const calendarTasks = (assignmentRows as any[]).map((row: any) =>
        sanitizeCalendarTask(row.assignment, row.task)
      );

      const tasksByDate = new Map<string, any[]>();
      for (const task of calendarTasks) {
        const startKey = task.startDateKey;
        const endKey = task.endDateKey;
        if (!startKey || !endKey) continue;
        for (const dateKey of dateKeys) {
          if (dateKey >= startKey && dateKey <= endKey) {
            const items = tasksByDate.get(dateKey) || [];
            items.push(task);
            tasksByDate.set(dateKey, items);
          }
        }
      }

      const attendanceByDate = new Map(attendanceRecords.map((record: any) => [record.dateKey, record]));
      const notesByDate = new Map<string, any[]>();
      for (const note of notes as any[]) {
        const items = notesByDate.get(note.dateKey) || [];
        items.push({
          _id: note._id,
          dateKey: note.dateKey,
          title: note.title || "",
          description: note.description,
          created_at: note.created_at,
          updated_at: note.updated_at,
        });
        notesByDate.set(note.dateKey, items);
      }

      const todayDateKey = getIstDateKey();
      let presentDays = 0;
      let absentDays = 0;
      let holidayDays = 0;
      let holidayAttendanceDays = 0;
      const days = dateKeys.map((dateKey) => {
        const attendance: any = attendanceByDate.get(dateKey);
        const dateTasks = tasksByDate.get(dateKey) || [];
        const dateNotes = notesByDate.get(dateKey) || [];
        const sessions = Array.isArray(attendance?.sessions) ? attendance.sessions : [];
        const hasAttendance = sessions.length > 0;
        const isClockedIn = Boolean(attendance?.currentStatus === "CLOCKED_IN" && sessions.some((item: any) => item.clockOutAt === undefined));
        const policy = policyTimeline.resolve(dateKey);
        const classification = getAttendanceDayClassification(dateKey, policy);
        const attendanceStatus = getAttendanceDayStatus(dateKey, sessions, isClockedIn, todayDateKey, policy);

        if (hasAttendance) presentDays += 1;
        if (attendanceStatus === "ABSENT") absentDays += 1;
        if (classification.isHoliday) holidayDays += 1;
        if (classification.isHoliday && hasAttendance) holidayAttendanceDays += 1;

        const markers: string[] = [];
        if (hasAttendance) markers.push("ATTENDANCE");
        if (attendanceStatus === "ABSENT") markers.push("ABSENT");
        if (classification.isHoliday) markers.push("HOLIDAY");
        if (dateTasks.length) markers.push("ASSIGNED_TASK");
        if (dateNotes.length) markers.push("MY_NOTES");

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
          assignedTaskCount: dateTasks.length,
          noteCount: dateNotes.length,
          markers,
        };
      });

      const selectedDate = String(input?.selectedDate || "");
      let selectedDateDetails: any = null;
      if (selectedDate) {
        if (!isValidDateKey(selectedDate) || selectedDate < monthStart || selectedDate >= monthEndExclusive) {
          return failure("selectedDate must be a valid date inside the requested calendar month");
        }
        const selectedAttendance: any = attendanceByDate.get(selectedDate);
        const selectedTasks = tasksByDate.get(selectedDate) || [];
        const selectedNotes = notesByDate.get(selectedDate) || [];
        const selectedSessions = Array.isArray(selectedAttendance?.sessions) ? selectedAttendance.sessions : [];
        const selectedIsClockedIn = Boolean(selectedAttendance?.currentStatus === "CLOCKED_IN" &&
          selectedSessions.some((item: any) => item.clockOutAt === undefined));
        const selectedPolicy = policyTimeline.resolve(selectedDate);
        const selectedClassification = getAttendanceDayClassification(selectedDate, selectedPolicy);
        selectedDateDetails = {
          dateKey: selectedDate,
          attendanceStatus: getAttendanceDayStatus(selectedDate, selectedSessions, selectedIsClockedIn, todayDateKey, selectedPolicy),
          dayType: selectedClassification.isHoliday ? "HOLIDAY" : "WORKING_DAY",
          isHoliday: selectedClassification.isHoliday,
          holidayType: selectedClassification.holidayType,
          holidayName: selectedClassification.holidayName,
          attendancePolicy: getAttendancePolicySummary(selectedPolicy),
          shiftStartTime: selectedPolicy.shiftStartTime,
          shiftEndTime: selectedPolicy.shiftEndTime,
          scheduledAutoClockOutAt: getIstTimestampForDateTime(selectedDate, selectedPolicy.shiftEndTime),
          attendance: selectedAttendance ? {
            currentStatus: selectedAttendance.currentStatus,
            sessions: selectedSessions,
            lastActionAt: selectedAttendance.lastActionAt ?? null,
          } : null,
          assignedTasks: selectedTasks,
          notes: selectedNotes,
        };
      }

      return success("Calendar data fetched successfully", {
        year,
        month,
        timezone: "Asia/Kolkata",
        days,
        attendanceSummary: {
          presentDays,
          absentDays,
          holidayDays,
          holidayAttendanceDays,
          policyResolution: "EMPLOYEE > PANJAYATH > CONSTITUENCY > DISTRICT > GLOBAL",
          policyHistory: "Effective-dated policy records preserve previous calendar classifications.",
          absenceCalculationAvailable: true,
          weeklyOffPolicyAvailable: true,
          publicHolidayDataAvailable: false,
          holidaySource: "CONFIGURED_WEEKLY_OFF_POLICY",
          note: "Present takes precedence when at least one clock-in session is stored. Scheduled working days without attendance become Absent after the applicable shift end. Weekly holidays follow the employee and geographical policy effective on each date.",
        },
        assignedTasks: calendarTasks,
        notes: (notes as any[]).map((note: any) => ({
          _id: note._id,
          dateKey: note.dateKey,
          title: note.title || "",
          description: note.description,
          created_at: note.created_at,
          updated_at: note.updated_at,
        })),
        selectedDateDetails,
      });
    } catch (error: any) {
      return failure("Unable to fetch calendar data", [error.message]);
    }
  }
}
