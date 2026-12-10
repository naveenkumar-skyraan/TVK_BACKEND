import mongoose, { Schema } from "mongoose";

export type TaskAssignmentHistoryStatus =
  | "Assigned"
  | "Submitted"
  | "Rejected"
  | "Reassigned"
  | "Transferred"
  | "Completed";

const taskAssignmentHistorySchema = new Schema(
  {
    taskId: { type: Schema.Types.ObjectId, required: true, index: true, ref: "Task" },
    assignmentId: { type: Schema.Types.ObjectId, required: true, index: true, ref: "TaskAssignment" },
    employeeId: { type: Schema.Types.ObjectId, required: true, index: true, ref: "users" },
    status: {
      type: String,
      enum: ["Assigned", "Submitted", "Rejected", "Reassigned", "Transferred", "Completed"],
      required: true,
    },
    timestamp: { type: Date, required: true, default: Date.now },
    reason: { type: String, trim: true, maxlength: 1000 },
    performedBy: { type: Schema.Types.ObjectId, ref: "users" },
    sourceId: { type: Schema.Types.ObjectId },
    eventKey: { type: String, required: true, unique: true },
  },
  {
    collection: "task_assignment_history",
    timestamps: { createdAt: "created_at", updatedAt: "updated_at" },
    autoIndex: false,
  }
);

taskAssignmentHistorySchema.index(
  { assignmentId: 1, timestamp: -1, _id: -1 },
  { name: "idx_task_assignment_history_cursor" }
);
taskAssignmentHistorySchema.index(
  { employeeId: 1, assignmentId: 1, timestamp: -1 },
  { name: "idx_task_history_employee_assignment" }
);
taskAssignmentHistorySchema.index(
  { taskId: 1, timestamp: -1 },
  { name: "idx_task_history_task_timestamp" }
);

export const TaskAssignmentHistoryModel =
  (mongoose.models.TaskAssignmentHistory as mongoose.Model<any>) ||
  mongoose.model("TaskAssignmentHistory", taskAssignmentHistorySchema, "task_assignment_history");
