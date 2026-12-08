import mongoose, { Schema } from "mongoose";
import type { IAttendanceTrackingEvent } from "../interface/attendanceTracking.interface.js";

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

const attendanceTrackingEventSchema = new Schema<IAttendanceTrackingEvent>(
  {
    employeeId: { type: Schema.Types.ObjectId, required: true, ref: "users" },
    trackingSessionId: { type: Schema.Types.ObjectId, required: true, ref: "AttendanceTrackingSession" },
    attendanceDateKey: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
    eventId: { type: String, required: true, trim: true, maxlength: 100 },
    eventType: { type: String, enum: ["VISIT", "SPOT", "TRIP", "HEARTBEAT"], required: true },
    action: { type: String, enum: ["ARRIVE", "DEPART", "MARK", "START", "END", "PING"], required: true },
    occurredAt: { type: Number, required: true, min: 1 },
    receivedAt: { type: Number, required: true, min: 1 },
    location: { type: geoPointSchema },
    tripId: { type: String, trim: true, maxlength: 100 },
    visitId: { type: String, trim: true, maxlength: 100 },
    placeId: { type: String, trim: true, maxlength: 150 },
    placeName: { type: String, trim: true, maxlength: 200 },
    label: { type: String, trim: true, maxlength: 200 },
    batteryPercent: { type: Number, min: 0, max: 100 },
    networkType: { type: String, trim: true, maxlength: 40 },
  },
  {
    collection: "attendance_tracking_events",
    timestamps: { createdAt: "created_at", updatedAt: false },
    autoIndex: false,
  }
);

attendanceTrackingEventSchema.index(
  { trackingSessionId: 1, eventId: 1 },
  { unique: true, name: "uniq_tracking_session_event" }
);
attendanceTrackingEventSchema.index(
  { trackingSessionId: 1, occurredAt: 1, _id: 1 },
  { name: "idx_tracking_events_session_time" }
);
attendanceTrackingEventSchema.index(
  { employeeId: 1, attendanceDateKey: 1, eventType: 1, occurredAt: 1 },
  { name: "idx_tracking_events_employee_date_type" }
);

export const AttendanceTrackingEventModel =
  (mongoose.models.AttendanceTrackingEvent as mongoose.Model<IAttendanceTrackingEvent>) ||
  mongoose.model<IAttendanceTrackingEvent>("AttendanceTrackingEvent", attendanceTrackingEventSchema, "attendance_tracking_events");
