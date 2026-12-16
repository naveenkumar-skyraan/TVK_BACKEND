import mongoose, { Schema } from "mongoose";
import type { ITaskAssignment } from "../interface/task.interface.js";

const taskAssignmentSchema = new Schema<ITaskAssignment>(
  {
    taskId: { type: Schema.Types.ObjectId, required: true, ref: "Task" },
    employeeId: { type: Schema.Types.ObjectId, required: true, index: true, ref: "users" },
    assignmentType: {
      type: String,
      enum: ["Primary", "Additional"],
      required: true,
    },
    assignedBy: { type: Schema.Types.ObjectId, required: true, ref: "users" },
    isActive: { type: Boolean, default: true, index: true },
    status: {
      type: String,
      enum: ["Upcoming", "Pending", "In Progress", "Submitted", "Rejected", "Completed", "Reassigned", "Transferred"],
      default: "Upcoming",
      required: true,
    },
    latestSubmissionId: { type: Schema.Types.ObjectId, ref: "TaskSubmission" },
    assignedStartDate: { type: Date },
    assignedEndDate: { type: Date },
    assignedStartDateKey: { type: String, match: /^\d{4}-\d{2}-\d{2}$/ },
    assignedEndDateKey: { type: String, match: /^\d{4}-\d{2}-\d{2}$/ },
    statusBeforeReassignment: {
      type: String,
      enum: ["Upcoming", "Pending", "In Progress", "Submitted", "Rejected", "Completed"],
    },
    reassignedAt: { type: Date },
    reassignedBy: { type: Schema.Types.ObjectId, ref: "users" },
    reassignmentMessage: { type: String, maxlength: 1000 },
  },
  {
    collection: "task_assignments",
    timestamps: { createdAt: "created_at", updatedAt: "updated_at" },
    autoIndex: false,
  }
);

taskAssignmentSchema.index(
  { taskId: 1, employeeId: 1 },
  { unique: true, partialFilterExpression: { isActive: true }, name: "uniq_active_task_employee" }
);
taskAssignmentSchema.index(
  { taskId: 1 },
  { unique: true, partialFilterExpression: { isActive: true, assignmentType: "Primary" }, name: "uniq_active_primary_per_task" }
);
taskAssignmentSchema.index({ employeeId: 1, status: 1, created_at: -1 }, { name: "idx_employee_status_created" });
// Supports employee task feeds without loading every assignment before filtering.
taskAssignmentSchema.index(
  { employeeId: 1, isActive: 1, status: 1, created_at: -1 },
  { name: "idx_employee_active_status_created" }
);
// Supports calendar lookup of only the selected employee's assignments for tasks in a date range.
taskAssignmentSchema.index(
  { employeeId: 1, isActive: 1, taskId: 1 },
  { name: "idx_employee_active_task" }
);
taskAssignmentSchema.index(
  { employeeId: 1, isActive: 1, status: 1, latestSubmissionId: 1 },
  { name: "idx_employee_revision_submission" }
);
taskAssignmentSchema.index({ taskId: 1, status: 1 }, { name: "idx_task_status" });
taskAssignmentSchema.index({ isActive: 1, status: 1, taskId: 1 }, { name: "idx_active_status_task" });

export const TaskAssignmentModel =
  (mongoose.models.TaskAssignment as mongoose.Model<ITaskAssignment>) ||
  mongoose.model<ITaskAssignment>("TaskAssignment", taskAssignmentSchema, "task_assignments");
