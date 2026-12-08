import mongoose, { Schema } from "mongoose";
import type { IAttendanceLocationPoint } from "../interface/attendanceTracking.interface.js";

const geoPointSchema = new Schema(
  {
    type: { type: String, enum: ["Point"], required: true, default: "Point" },
    coordinates: {
      type: [Number],
      required: true,
      validate: {
        validator: (value: number[]) => Array.isArray(value) && value.length === 2 &&
          Number.isFinite(value[0]) && Number.isFinite(value[1]) &&
          value[0] >= -180 && value[0] <= 180 && value[1] >= -90 && value[1] <= 90,
        message: "location.coordinates must be [longitude, latitude]",
      },
    },
  },
  { _id: false }
);

const attendanceLocationPointSchema = new Schema<IAttendanceLocationPoint>(
  {
    employeeId: { type: Schema.Types.ObjectId, required: true, ref: "users" },
    trackingSessionId: { type: Schema.Types.ObjectId, required: true, ref: "AttendanceTrackingSession" },
    attendanceDateKey: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
    pointId: { type: String, required: true, trim: true, maxlength: 100 },
    sequence: { type: Number, min: 0 },
    capturedAt: { type: Number, required: true, min: 1 },
    receivedAt: { type: Number, required: true, min: 1 },
    location: { type: geoPointSchema, required: true },
    accuracyMeters: { type: Number, min: 0 },
    speedMps: { type: Number, min: 0 },
    headingDegrees: { type: Number, min: 0, max: 360 },
  },
  {
    collection: "attendance_location_points",
    timestamps: { createdAt: "created_at", updatedAt: false },
    autoIndex: false,
  }
);

// No TTL index: historical route points must remain available for admin history.
attendanceLocationPointSchema.index(
  { trackingSessionId: 1, pointId: 1 },
  { unique: true, name: "uniq_tracking_session_point" }
);
attendanceLocationPointSchema.index(
  { trackingSessionId: 1, capturedAt: 1, _id: 1 },
  { name: "idx_tracking_points_session_time" }
);
attendanceLocationPointSchema.index(
  { employeeId: 1, capturedAt: -1 },
  { name: "idx_tracking_points_employee_time" }
);
attendanceLocationPointSchema.index(
  { location: "2dsphere" },
  { name: "idx_tracking_points_geo" }
);

export const AttendanceLocationPointModel =
  (mongoose.models.AttendanceLocationPoint as mongoose.Model<IAttendanceLocationPoint>) ||
  mongoose.model<IAttendanceLocationPoint>("AttendanceLocationPoint", attendanceLocationPointSchema, "attendance_location_points");
