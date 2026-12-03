import mongoose, { Schema } from "mongoose";
import type { ITask, ITaskDocument } from "../interface/task.interface.js";

const taskDocumentSchema = new Schema<ITaskDocument>(
  {
    originalName: { type: String, required: true },
    storedName: { type: String, required: true },
    mimeType: { type: String, required: true },
    size: { type: Number, required: true },
    storagePath: { type: String, required: true },
    uploadedBy: { type: Schema.Types.ObjectId, required: true, ref: "users" },
    uploadedAt: { type: Date, default: Date.now },
  },
  { _id: true }
);

const taskSchema = new Schema<ITask>(
  {
    title: { type: String, required: true, trim: true, maxlength: 200 },
    description: { type: String, required: true, trim: true, maxlength: 10000 },
    // BSON Date keeps the original task scheduling instant for existing admin flows.
    startDate: { type: Date, required: true },
    endDate: { type: Date, required: true },
    // Indexed IST calendar-day keys make month/date filters timezone-safe and inexpensive.
    startDateKey: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
    endDateKey: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
    createdBy: { type: Schema.Types.ObjectId, required: true, ref: "users" },
    documents: { type: [taskDocumentSchema], default: [] },
  },
  {
    collection: "tasks",
    timestamps: { createdAt: "created_at", updatedAt: "updated_at" },
    autoIndex: false,
  }
);

taskSchema.index({ startDateKey: 1, endDateKey: 1 }, { name: "idx_tasks_ist_date_range" });
taskSchema.index({ endDateKey: 1, startDateKey: 1 }, { name: "idx_tasks_ist_end_start" });
taskSchema.index({ startDateKey: -1, created_at: -1 }, { name: "idx_tasks_start_created" });
taskSchema.index({ createdBy: 1, created_at: -1 });
taskSchema.index({ title: 1 });

export const TaskModel =
  (mongoose.models.Task as mongoose.Model<ITask>) ||
  mongoose.model<ITask>("Task", taskSchema, "tasks");
