import mongoose, { Schema } from "mongoose";

export interface IHolidayCalendarDay extends mongoose.Document {
  dateKey: string;
  year: number;
  month: number;
  holidayName: string | null;
  isHoliday: boolean;
  createdBy?: mongoose.Types.ObjectId;
  updatedBy?: mongoose.Types.ObjectId;
  created_at?: Date;
  updated_at?: Date;
}

const holidayCalendarDaySchema = new Schema<IHolidayCalendarDay>(
  {
    dateKey: {
      type: String,
      required: true,
      match: /^\d{4}-\d{2}-\d{2}$/,
      validate: {
        validator: (value: string) => {
          if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
          const [year, month, day] = value.split("-").map(Number);
          const date = new Date(Date.UTC(year, month - 1, day));
          return date.getUTCFullYear() === year &&
            date.getUTCMonth() === month - 1 &&
            date.getUTCDate() === day;
        },
        message: "dateKey must be a real date in YYYY-MM-DD format",
      },
    },
    year: { type: Number, required: true, min: 1900, max: 9999 },
    month: { type: Number, required: true, min: 1, max: 12 },
    holidayName: { type: String, trim: true, default: null, maxlength: 120 },
    isHoliday: { type: Boolean, required: true },
    createdBy: { type: Schema.Types.ObjectId, ref: "users" },
    updatedBy: { type: Schema.Types.ObjectId, ref: "users" },
  },
  {
    collection: "holiday_calendar_days",
    timestamps: { createdAt: "created_at", updatedAt: "updated_at" },
    autoIndex: false,
  }
);

// A date can have multiple independent entries (for example, multiple
// holidays on the same day). Do not add a unique index on dateKey.
// The _id tie-breaker makes cursor pagination stable for repeated dateKeys.
holidayCalendarDaySchema.index(
  { year: 1, dateKey: 1, _id: 1 },
  { name: "idx_holiday_calendar_year_date_id" }
);
holidayCalendarDaySchema.index(
  { year: 1, month: 1, dateKey: 1, _id: 1 },
  { name: "idx_holiday_calendar_year_month_date_id" }
);

export const HolidayCalendarDayModel =
  (mongoose.models.HolidayCalendarDay as mongoose.Model<IHolidayCalendarDay>) ||
  mongoose.model<IHolidayCalendarDay>(
    "HolidayCalendarDay",
    holidayCalendarDaySchema,
    "holiday_calendar_days"
  );
