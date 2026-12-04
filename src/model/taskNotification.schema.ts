import mongoose, { Schema } from "mongoose";

const taskNotificationSchema = new Schema(
  {
    recipientId: { type: Schema.Types.ObjectId, required: true, index: true, ref: "users" },
    taskId: { type: Schema.Types.ObjectId, required: true, index: true, ref: "Task" },
    assignmentId: { type: Schema.Types.ObjectId, required: true, ref: "TaskAssignment" },
    type: { type: String, enum: ["TASK_TRANSFERRED"], required: true },
    title: { type: String, required: true, maxlength: 160 },
    message: { type: String, required: true, maxlength: 1000 },
    metadata: { type: Schema.Types.Mixed, default: {} },
    isRead: { type: Boolean, default: false, index: true },
    readAt: { type: Date },
  },
  {
    collection: "task_notifications",
    timestamps: { createdAt: "created_at", updatedAt: "updated_at" },
    autoIndex: false,
  }
);

taskNotificationSchema.index(
  { recipientId: 1, created_at: -1, _id: -1 },
  { name: "idx_task_notifications_recipient_created_cursor" }
);
taskNotificationSchema.index(
  { recipientId: 1, isRead: 1, created_at: -1, _id: -1 },
  { name: "idx_task_notifications_recipient_read_created_cursor" }
);

export const TaskNotificationModel =
  (mongoose.models.TaskNotification as mongoose.Model<any>) ||
  mongoose.model("TaskNotification", taskNotificationSchema, "task_notifications");
