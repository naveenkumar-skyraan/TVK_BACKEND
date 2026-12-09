import mongoose, { Schema } from "mongoose";
import type { IAttendancePolicy } from "../interface/attendance.interface.js";

const attendancePolicySchema = new Schema<IAttendancePolicy>(
  {
    scopeType: {
      type: String,
      enum: ["GLOBAL", "DISTRICT", "CONSTITUENCY", "PANJAYATH", "EMPLOYEE"],
      required: true,
    },
    scopeKey: {
      type: String,
      required: true,
      trim: true,
      validate: {
        validator: function (this: any, value: string) {
          return this.scopeType === "GLOBAL"
            ? value === "GLOBAL"
            : Boolean(this.scopeId) && value === `${this.scopeType}:${String(this.scopeId)}`;
        },
        message: "scopeKey must match the policy scope type and scopeId",
      },
    },
    scopeId: {
      type: Schema.Types.ObjectId,
      required: function (this: any) { return this.scopeType !== "GLOBAL"; },
    },
    effectiveFrom: {
      type: String,
      required: true,
      match: /^\d{4}-\d{2}-\d{2}$/,
      validate: {
        validator: (value: string) => {
          if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
          const [year, month, day] = value.split("-").map(Number);
          const parsed = new Date(Date.UTC(year, month - 1, day));
          return parsed.getUTCFullYear() === year && parsed.getUTCMonth() === month - 1 && parsed.getUTCDate() === day;
        },
        message: "effectiveFrom must be a real date in YYYY-MM-DD format",
      },
    },
    sundayOff: { type: Boolean, default: true, required: true },
    saturdayOffOccurrences: {
      type: [Number],
      default: [1, 2, 3, 4, 5],
      validate: {
        validator: (values: number[]) => Array.isArray(values) &&
          new Set(values).size === values.length &&
          values.every((value) => Number.isInteger(value) && value >= 1 && value <= 5),
        message: "saturdayOffOccurrences must contain Saturday occurrence numbers from 1 to 5",
      },
    },
    shiftStartTime: {
      type: String,
      default: "09:00",
      required: true,
      match: /^(?:[01]\d|2[0-3]):[0-5]\d$/,
    },
    shiftEndTime: {
      type: String,
      default: "21:00",
      required: true,
      match: /^(?:[01]\d|2[0-3]):[0-5]\d$/,
      validate: {
        validator: function (this: any, value: string) {
          return typeof value === "string" && typeof this.shiftStartTime === "string" && value > this.shiftStartTime;
        },
        message: "shiftEndTime must be later than shiftStartTime",
      },
    },
    priority: { type: Number, default: 0, required: true },
  },
  {
    collection: "attendance_policies",
    timestamps: { createdAt: "created_at", updatedAt: "updated_at" },
    autoIndex: false,
  }
);

// Append-only policy timeline: one policy start date per scope.
attendancePolicySchema.index(
  { scopeKey: 1, effectiveFrom: 1 },
  { unique: true, name: "uniq_attendance_policy_scope_effective_from" }
);
attendancePolicySchema.index(
  { scopeType: 1, scopeId: 1, effectiveFrom: -1 },
  { name: "idx_attendance_policy_scope_timeline" }
);

export const AttendancePolicyModel =
  (mongoose.models.AttendancePolicy as mongoose.Model<IAttendancePolicy>) ||
  mongoose.model<IAttendancePolicy>("AttendancePolicy", attendancePolicySchema, "attendance_policies");
