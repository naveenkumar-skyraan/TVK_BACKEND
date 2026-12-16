import mongoose from "mongoose";
import { TaskAssignmentModel } from "../model/taskAssignment.schema.js";
import { TaskAssignmentHistoryModel } from "../model/taskAssignmentHistory.schema.js";
import { AttendancePolicyService } from "./attendancePolicy.service.js";
import { getIstTimestampForDateTime, taskDateToIstDateKey } from "../helper/istDate.js";

const policyService = new AttendancePolicyService();
const timeZone = "Asia/Kolkata";

const todayInIst = (): string => {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
};

/**
 * At the employee's configured workday cutoff, expire an unsubmitted active
 * assignment to Pending. Upcoming means not yet started; Pending means the
 * workday deadline passed without submission. Clock-out/break events do not
 * affect task status before this cutoff.
 */
export const reconcileTaskAssignmentCutoffs = async (): Promise<void> => {
  if (mongoose.connection.readyState !== 1) return;
  const todayKey = todayInIst();
  const rows = await TaskAssignmentModel.find({
    isActive: true,
    status: { $in: ["Upcoming", "In Progress"] },
    $or: [
      { assignedStartDateKey: { $lte: todayKey } },
      { assignedStartDateKey: { $exists: false }, assignedStartDate: { $lte: new Date() } },
      { assignedStartDateKey: null, assignedStartDate: { $lte: new Date() } },
    ],
  }).select("_id taskId employeeId status assignedStartDateKey assignedEndDateKey assignedStartDate assignedEndDate").lean() as any[];

  const now = Date.now();
  for (const assignment of rows) {
    try {
      const startKey = assignment.assignedStartDateKey || (assignment.assignedStartDate ? taskDateToIstDateKey(new Date(assignment.assignedStartDate)) : todayKey);
      const endKey = assignment.assignedEndDateKey || (assignment.assignedEndDate ? taskDateToIstDateKey(new Date(assignment.assignedEndDate)) : startKey);
      // A future assignment remains Upcoming. For an assignment spanning
      // multiple days, evaluate today's workday cutoff while it is in range;
      // if its final date has passed, reconcile against that final date.
      if (startKey > todayKey) continue;
      const cutoffDateKey = endKey < todayKey ? endKey : todayKey;
      if (cutoffDateKey < startKey) continue;
      const policy = await policyService.getPolicyForDate(String(assignment.employeeId), cutoffDateKey);
      const cutoffAt = getIstTimestampForDateTime(cutoffDateKey, policy.shiftEndTime);
      if (now < cutoffAt) continue;

      const updated = await TaskAssignmentModel.findOneAndUpdate(
        { _id: assignment._id, isActive: true, status: { $in: ["Upcoming", "In Progress"] } },
        { $set: { status: "Pending" } },
        { new: true },
      ).lean() as any;
      if (!updated) continue;

      await TaskAssignmentHistoryModel.updateOne(
        { eventKey: `assignment:${String(assignment._id)}:pending:${cutoffDateKey}` },
        {
          $setOnInsert: {
            taskId: assignment.taskId,
            assignmentId: assignment._id,
            employeeId: assignment.employeeId,
            status: "Pending",
            timestamp: new Date(cutoffAt),
            actorType: "System",
            details: {
              previousStatus: assignment.status,
              currentStatus: "Pending",
              trigger: "daily_workday_cutoff",
              cutoffDateKey,
              cutoffTime: policy.shiftEndTime,
            },
            eventKey: `assignment:${String(assignment._id)}:pending:${cutoffDateKey}`,
          },
        },
        { upsert: true },
      );
    } catch (error: any) {
      // One employee's policy/data issue must not block cutoff reconciliation
      // for other assignments. The next scheduler pass retries this record.
      console.error("Task assignment cutoff reconciliation failed:", error?.message || error);
    }
  }
};
