import mongoose, { Schema } from "mongoose";
import type { ITaskSubmission } from "../interface/task.interface.js";

const submissionDocumentSchema = new Schema(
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

const taskSubmissionSchema = new Schema<ITaskSubmission>(
  {
    taskId: { type: Schema.Types.ObjectId, required: true, index: true, ref: "Task" },
    assignmentId: { type: Schema.Types.ObjectId, required: true, index: true, ref: "TaskAssignment" },
    employeeId: { type: Schema.Types.ObjectId, required: true, index: true, ref: "users" },
    version: { type: Number, required: true, min: 1 },
    completionDescription: { type: String, required: true, trim: true, maxlength: 10000 },
    documents: { type: [submissionDocumentSchema], default: [] },
    status: {
      type: String,
      enum: ["Submitted", "Approved", "Rejected", "Revision Requested"],
      default: "Submitted",
      required: true,
    },
    rejectionReason: { type: String, default: "" },
    revisionReason: { type: String, trim: true, maxlength: 2000 },
    reviewedBy: { type: Schema.Types.ObjectId, ref: "users" },
    reviewedAt: { type: Date },
    submittedAt: { type: Date, default: Date.now },
  },
  {
    collection: "task_submissions",
    timestamps: { createdAt: "created_at", updatedAt: "updated_at" },
    autoIndex: false,
  }
);

taskSubmissionSchema.index({ assignmentId: 1, version: 1 }, { unique: true });
taskSubmissionSchema.index({ taskId: 1, status: 1 });
taskSubmissionSchema.index({ employeeId: 1, submittedAt: -1 });
taskSubmissionSchema.index({ employeeId: 1, status: 1 }, { name: "idx_submission_employee_status" });

export const TaskSubmissionModel =
  (mongoose.models.TaskSubmission as mongoose.Model<ITaskSubmission>) ||
  mongoose.model<ITaskSubmission>("TaskSubmission", taskSubmissionSchema, "task_submissions");
