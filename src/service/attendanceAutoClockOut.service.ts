import mongoose from "mongoose";
import { AttendanceModel } from "../model/attendance.schema.js";
import { AttendanceTrackingSessionModel } from "../model/attendanceTrackingSession.schema.js";
import { attendanceTrackingDatabaseInitialized } from "../db/attendanceTrackingDatabase.js";
import { AttendancePolicyService } from "./attendancePolicy.service.js";
import { getIstTimestampForDateTime } from "../helper/istDate.js";
import { reconcileTaskAssignmentCutoffs } from "./taskAssignmentCutoff.service.js";

const policyService = new AttendancePolicyService();
let schedulerHandle: ReturnType<typeof setInterval> | null = null;
let schedulerRunInProgress = false;

const closeRecordAtShiftEnd = async (record: any, now: number): Promise<number | null> => {
  const openSession = [...(record.sessions || [])].reverse()
    .find((session: any) => session?.clockOutAt === undefined);
  if (!openSession) return null;

  const policy = await policyService.getPolicyForDate(String(record.employeeId), record.dateKey);
  const shiftEndAt = getIstTimestampForDateTime(record.dateKey, policy.shiftEndTime);
  if (now < shiftEndAt) return null;

  // In normal operation clock-in after shift end is rejected. max() safely
  // closes any legacy/stale record created by an older source version.
  const autoClockOutAt = Math.max(Number(openSession.clockInAt) || shiftEndAt, shiftEndAt);
  const updated = await AttendanceModel.findOneAndUpdate(
    {
      _id: record._id,
      currentStatus: "CLOCKED_IN",
      sessions: {
        $elemMatch: {
          clockOutAt: { $exists: false },
          clockInAt: Number(openSession.clockInAt),
        },
      },
    },
    {
      $set: {
        "sessions.$.clockOutAt": autoClockOutAt,
        "sessions.$.autoClockedOut": true,
        currentStatus: "CLOCKED_OUT",
        lastActionAt: autoClockOutAt,
      },
    },
    { new: true, runValidators: true }
  ).lean();

  if (updated) {
    if (attendanceTrackingDatabaseInitialized) {
      try {
        await AttendanceTrackingSessionModel.updateOne(
          {
            employeeId: record.employeeId,
            attendanceClockInAt: Number(openSession.clockInAt),
            status: "ACTIVE",
          },
          { $set: { status: "COMPLETED", endedAt: autoClockOutAt, endReason: "AUTO_CLOCK_OUT" } }
        );
      } catch (trackingError: any) {
        console.error(
          "Unable to close linked tracking session after automatic clock-out:",
          trackingError?.message || trackingError
        );
      }
    }
    return autoClockOutAt;
  }
  return null;
};

export class AttendanceAutoClockOutService {
  async closeOverdueForEmployee(employeeId: string): Promise<number | null> {
    if (!mongoose.isValidObjectId(employeeId)) return null;
    const records = await AttendanceModel.find({
      employeeId: new mongoose.Types.ObjectId(employeeId),
      currentStatus: "CLOCKED_IN",
      sessions: { $elemMatch: { clockOutAt: { $exists: false } } },
    }).sort({ dateKey: -1 }).lean();

    const now = Date.now();
    for (const record of records as any[]) {
      const closedAt = await closeRecordAtShiftEnd(record, now);
      if (closedAt !== null) return closedAt;
    }
    return null;
  }

  async reconcileAllOverdueSessions(): Promise<void> {
    if (schedulerRunInProgress || mongoose.connection.readyState !== 1) return;
    schedulerRunInProgress = true;
    try {
      const records = await AttendanceModel.find({
        currentStatus: "CLOCKED_IN",
        sessions: { $elemMatch: { clockOutAt: { $exists: false } } },
      }).sort({ dateKey: 1 }).lean();
      const now = Date.now();
      for (const record of records as any[]) {
        try {
          await closeRecordAtShiftEnd(record, now);
        } catch (error: any) {
          console.error("Attendance auto clock-out reconciliation failed:", error?.message || error);
        }
      }
      await reconcileTaskAssignmentCutoffs();
    } catch (error: any) {
      
    } finally {
      schedulerRunInProgress = false;
    }
  }
}

/**
 * Runs in-process reconciliation every 15 seconds. The stored clockOutAt is
 * always the exact configured shift-end instant (default 21:00 IST), not the
 * polling time. This also repairs overdue open sessions after a server restart.
 */
export const startAttendanceAutoClockOutScheduler = (): void => {
  if (schedulerHandle) return;
  const service = new AttendanceAutoClockOutService();
  void service.reconcileAllOverdueSessions();
  void reconcileTaskAssignmentCutoffs();
  schedulerHandle = setInterval(() => {
    void service.reconcileAllOverdueSessions();
  }, 15_000);
  (schedulerHandle as any).unref?.();
  
};
