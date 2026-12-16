import mongoose, { Schema } from "mongoose";

export type TaskAssignmentHistoryStatus =
  | "Task Created"
  | "Task Updated"
  | "Assigned"
  | "In Progress"
  | "Pending"
  | "Submitted"
  | "Rejected"
  | "Reassigned"
  | "Transferred"
  | "Completed"
  | "Task Completed";

const reassignedToSchema = new Schema(
  {
    employeeId: { type: Schema.Types.ObjectId, required: true, ref: "users" },
    assignmentId: { type: Schema.Types.ObjectId, required: true, ref: "TaskAssignment" },
    name: { type: String, trim: true },
    assignmentType: { type: String, enum: ["Primary", "Additional"], required: true },
    startDate: { type: Date, required: true },
    endDate: { type: Date, required: true },
  },
  { _id: false },
);

const historyEmployeeSchema = new Schema(
  {
    employeeId: { type: Schema.Types.ObjectId, required: true, ref: "users" },
    assignmentId: { type: Schema.Types.ObjectId, required: true, ref: "TaskAssignment" },
    name: { type: String, trim: true },
    assignmentType: { type: String, enum: ["Primary", "Additional"], required: true },
  },
  { _id: false },
);

const taskAssignmentHistorySchema = new Schema(
  {
    taskId: { type: Schema.Types.ObjectId, required: true, index: true, ref: "Task" },
    assignmentId: { type: Schema.Types.ObjectId, required: false, index: true, ref: "TaskAssignment" },
    employeeId: { type: Schema.Types.ObjectId, required: false, index: true, ref: "users" },
    status: {
      type: String,
      enum: ["Task Created", "Task Updated", "Assigned", "In Progress", "Pending", "Submitted", "Rejected", "Reassigned", "Transferred", "Completed", "Task Completed"],
      required: true,
    },
    timestamp: { type: Date, required: true, default: Date.now },
    // Effective assignment date range captured when this lifecycle event occurred.
    startDate: { type: Date },
    endDate: { type: Date },
    // One grouped Admin history card can list all employees assigned at task creation.
    assignedTo: { type: [reassignedToSchema], default: undefined },
    // Employees grouped into one task-level In Progress history card.
    employees: { type: [historyEmployeeSchema], default: undefined },
    // Employees who received or remained assigned after a Reassigned/Transferred event.
    reassignedTo: { type: [reassignedToSchema], default: undefined },
    reason: { type: String, trim: true, maxlength: 1000 },
    performedBy: { type: Schema.Types.ObjectId, ref: "users" },
    actorType: { type: String, enum: ["Admin", "Employee", "System"] },
    details: { type: Schema.Types.Mixed },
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
