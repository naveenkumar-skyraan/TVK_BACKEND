import mongoose, { Schema } from "mongoose";
import type { ITrackingSession } from "../interface/attendanceTracking.interface.js";

const trackingSessionSchema = new Schema<ITrackingSession>(
  {
    employeeId: { type: Schema.Types.ObjectId, required: true, ref: "users" },
    attendanceRecordId: { type: Schema.Types.ObjectId, required: true, ref: "AttendanceRecord" },
    attendanceDateKey: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
    attendanceClockInAt: { type: Number, required: true, min: 1 },
    startedAt: { type: Number, required: true, min: 1 },
    endedAt: { type: Number, min: 1 },
    status: { type: String, enum: ["ACTIVE", "COMPLETED"], default: "ACTIVE", required: true },
    endReason: { type: String, enum: ["CLOCK_OUT", "AUTO_CLOCK_OUT", "MANUAL"] },
    lastPointAt: { type: Number, min: 1 },
    lastEventAt: { type: Number, min: 1 },
  },
  {
    collection: "attendance_tracking_sessions",
    timestamps: { createdAt: "created_at", updatedAt: "updated_at" },
    autoIndex: false,
  }
);

// One employee can have only one active tracking session.
trackingSessionSchema.index(
  { employeeId: 1, status: 1 },
  { unique: true, partialFilterExpression: { status: "ACTIVE" }, name: "uniq_active_tracking_session_employee" }
);
trackingSessionSchema.index(
  { employeeId: 1, attendanceClockInAt: 1 },
  { unique: true, name: "uniq_tracking_attendance_session" }
);
trackingSessionSchema.index(
  { employeeId: 1, attendanceDateKey: -1, startedAt: -1 },
  { name: "idx_tracking_employee_date" }
);

export const AttendanceTrackingSessionModel =
  (mongoose.models.AttendanceTrackingSession as mongoose.Model<ITrackingSession>) ||
  mongoose.model<ITrackingSession>("AttendanceTrackingSession", trackingSessionSchema, "attendance_tracking_sessions");
