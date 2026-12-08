import mongoose, { Schema } from "mongoose";
import type { IAttendanceRecord, IAttendanceSession } from "../interface/attendance.interface.js";

const attendanceCoordinatesSchema = new Schema(
  {
    latitude: { type: Number, required: true, min: -90, max: 90 },
    longitude: { type: Number, required: true, min: -180, max: 180 },
  },
  { _id: false }
);

const attendanceSessionSchema = new Schema<IAttendanceSession>(
  {
    clockInAt: { type: Number, required: true, min: 1 },
    clockInLocation: { type: attendanceCoordinatesSchema },
    // Intentionally optional while the employee is currently clocked in.
    clockOutAt: { type: Number, min: 1 },
    clockOutLocation: { type: attendanceCoordinatesSchema },
    autoClockedOut: { type: Boolean, default: false },
  },
  { _id: false }
);

const attendanceSchema = new Schema<IAttendanceRecord>(
  {
    employeeId: { type: Schema.Types.ObjectId, required: true, ref: "users" },
    dateKey: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
    sessions: { type: [attendanceSessionSchema], default: [] },
    currentStatus: {
      type: String,
      enum: ["CLOCKED_IN", "CLOCKED_OUT"],
      default: "CLOCKED_OUT",
      required: true,
    },
    lastActionAt: { type: Number, min: 1 },
  },
  {
    collection: "attendance_records",
    timestamps: { createdAt: "created_at", updatedAt: "updated_at" },
    autoIndex: false,
  }
);

attendanceSchema.index({ employeeId: 1, dateKey: 1 }, { unique: true, name: "uniq_attendance_employee_date" });
// A user may have only one open attendance day/session at a time.
attendanceSchema.index(
  { employeeId: 1 },
  {
    unique: true,
    partialFilterExpression: { currentStatus: "CLOCKED_IN" },
    name: "uniq_attendance_active_employee",
  }
);
attendanceSchema.index({ dateKey: 1, currentStatus: 1 }, { name: "idx_attendance_date_status" });

export const AttendanceModel =
  (mongoose.models.AttendanceRecord as mongoose.Model<IAttendanceRecord>) ||
  mongoose.model<IAttendanceRecord>("AttendanceRecord", attendanceSchema, "attendance_records");
