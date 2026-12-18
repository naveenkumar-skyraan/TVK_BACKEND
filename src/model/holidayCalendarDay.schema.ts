import mongoose, { Schema } from "mongoose";

export interface IHolidayCalendarItem {
  holidayId: mongoose.Types.ObjectId;
  name: string;
}

export interface IHolidayCalendarDay extends mongoose.Document {
  dateKey: string;
  year: number;
  month: number;
  isHoliday: boolean;
  list: IHolidayCalendarItem[];
  createdBy?: mongoose.Types.ObjectId;
  updatedBy?: mongoose.Types.ObjectId;
  created_at?: Date;
  updated_at?: Date;
}

const holidayItemSchema = new Schema<IHolidayCalendarItem>(
  {
    holidayId: {
      type: Schema.Types.ObjectId,
      required: true,
      default: () => new mongoose.Types.ObjectId(),
    },
    name: { type: String, required: true, trim: true, maxlength: 120 },
  },
  { _id: false },
);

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
    isHoliday: { type: Boolean, required: true },
    list: { type: [holidayItemSchema], default: [] },
    createdBy: { type: Schema.Types.ObjectId, ref: "users" },
    updatedBy: { type: Schema.Types.ObjectId, ref: "users" },
  },
  {
    collection: "holiday_calendar_days",
    timestamps: { createdAt: "created_at", updatedAt: "updated_at" },
    autoIndex: false,
  },
);

// One document represents one calendar date. Multiple holiday descriptions
// for that date are stored in the document's `list` array.
holidayCalendarDaySchema.index(
  { dateKey: 1 },
  { unique: true, name: "uniq_holiday_calendar_date" },
);
holidayCalendarDaySchema.index(
  { year: 1, dateKey: 1 },
  { name: "idx_holiday_calendar_year_date" },
);
holidayCalendarDaySchema.index(
  { year: 1, month: 1, dateKey: 1 },
  { name: "idx_holiday_calendar_year_month_date" },
);

export const HolidayCalendarDayModel =
  (mongoose.models.HolidayCalendarDay as mongoose.Model<IHolidayCalendarDay>) ||
  mongoose.model<IHolidayCalendarDay>(
    "HolidayCalendarDay",
    holidayCalendarDaySchema,
    "holiday_calendar_days",
  );
