import mongoose from "mongoose";
import { HolidayCalendarDayModel } from "../model/holidayCalendarDay.schema.js";
import { decodeListCursor, encodeListCursor } from "../helper/cursorPagination.js";
import { getIstDateKey, isValidDateKey } from "../helper/istDate.js";

const success = (message: string, data: any = {}) => ({
  status: 1,
  message,
  data: Array.isArray(data) ? data : [data],
});

const failure = (message: string, data: any = []) => ({
  status: 0,
  message,
  data: Array.isArray(data) ? data : [data],
});

const getCurrentYear = (): number => Number(getIstDateKey().slice(0, 4));

const getDayOfWeek = (dateKey: string): string => {
  const [year, month, day] = dateKey.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day)).toLocaleDateString("en-US", {
    weekday: "long",
    timeZone: "UTC",
  });
};

const getMonthName = (year: number, month: number): string =>
  new Date(Date.UTC(year, month - 1, 1)).toLocaleDateString("en-US", {
    month: "long",
    timeZone: "UTC",
  });

const mapHolidayRecord = (record: any) => ({
  _id: String(record._id),
  dateKey: record.dateKey,
  dayOfWeek: getDayOfWeek(record.dateKey),
  holidayName: record.isHoliday ? record.holidayName || null : null,
  isHoliday: Boolean(record.isHoliday),
});

export class HolidayAdminService {
  /**
   * One endpoint serves both calendar views:
   * - month supplied: return every configured entry in that month (no pagination)
   * - month omitted: return the selected year's entries with cursor pagination
   *
   * Multiple entries may share the same dateKey. Annual cursor pagination uses
   * the tuple (dateKey, _id), so entries on the same date are never skipped.
   * availableYears is derived only from years that actually have saved records
   * and are not earlier than the current IST year.
   */
  async list(input: any = {}): Promise<any> {
    try {
      const currentYear = getCurrentYear();
      const year = input.year === undefined || input.year === null || input.year === ""
        ? currentYear
        : Number(input.year);
      const hasMonth = input.month !== undefined && input.month !== null && input.month !== "";
      const month = hasMonth ? Number(input.month) : undefined;

      if (!Number.isInteger(year) || year < 1900 || year > 9999) {
        return failure("year must be a valid four-digit calendar year");
      }
      if (hasMonth && (!Number.isInteger(month) || Number(month) < 1 || Number(month) > 12)) {
        return failure("month must be an integer from 1 to 12");
      }

      const baseQuery: Record<string, any> = { year };
      if (hasMonth) baseQuery.month = month;

      // The complete month is returned in one response for calendar rendering.
      // Cursor pagination is used only for the annual list.
      const limit = hasMonth
        ? undefined
        : (input.limit === undefined || input.limit === null || input.limit === ""
            ? 10
            : Number(input.limit));

      if (!hasMonth && (!Number.isInteger(limit) || Number(limit) < 1 || Number(limit) > 100)) {
        return failure("limit must be an integer from 1 to 100");
      }
      if (hasMonth && input.cursor !== undefined && input.cursor !== null && input.cursor !== "") {
        return failure("cursor is supported only for the annual holiday list; monthly results are returned together");
      }

      let cursorDateKey: string | null = null;
      let cursorId: mongoose.Types.ObjectId | null = null;
      if (!hasMonth && input.cursor !== undefined && input.cursor !== null && input.cursor !== "") {
        const decoded = decodeListCursor(input.cursor);
        const id = typeof decoded?.id === "string" ? decoded.id : "";
        if (
          !decoded ||
          Number(decoded.year) !== year ||
          typeof decoded.dateKey !== "string" ||
          !isValidDateKey(decoded.dateKey) ||
          Number(decoded.dateKey.slice(0, 4)) !== year ||
          !/^[a-f\d]{24}$/i.test(id)
        ) {
          return failure("Invalid or mismatched holiday cursor");
        }
        cursorDateKey = decoded.dateKey;
        cursorId = new mongoose.Types.ObjectId(id);
      }

      const pageQuery: Record<string, any> = { ...baseQuery };
      if (cursorDateKey && cursorId) {
        // Continue after the exact last item, not just after its date. This is
        // essential when several holiday entries have the same dateKey.
        pageQuery.$or = [
          { dateKey: { $gt: cursorDateKey } },
          { dateKey: cursorDateKey, _id: { $gt: cursorId } },
        ];
      }

      const [savedYears, totalRecords, totalHolidays, totalWorkingDayOverrides, records] = await Promise.all([
        HolidayCalendarDayModel.distinct("year", { year: { $gte: currentYear } }),
        HolidayCalendarDayModel.countDocuments(baseQuery),
        HolidayCalendarDayModel.countDocuments({ ...baseQuery, isHoliday: true }),
        HolidayCalendarDayModel.countDocuments({ ...baseQuery, isHoliday: false }),
        hasMonth
          ? HolidayCalendarDayModel.find(pageQuery)
              .select("dateKey year month holidayName isHoliday")
              .sort({ dateKey: 1, _id: 1 })
              .lean()
          : HolidayCalendarDayModel.find(pageQuery)
              .select("dateKey year month holidayName isHoliday")
              .sort({ dateKey: 1, _id: 1 })
              .limit(Number(limit) + 1)
              .lean(),
      ]);

      // The dropdown contains only years backed by at least one saved record.
      // The current year is deliberately not inserted when it has no records.
      const availableYears = [...new Set(
        savedYears
          .map(Number)
          .filter((savedYear: number) => Number.isInteger(savedYear) && savedYear >= currentYear),
      )].sort((left, right) => left - right);

      const hasNextPage = !hasMonth && records.length > Number(limit);
      const pageRecords = hasNextPage ? records.slice(0, Number(limit)) : records;
      const items = pageRecords.map(mapHolidayRecord);
      const lastRecord: any = pageRecords[pageRecords.length - 1];
      const nextCursor = !hasMonth && hasNextPage && lastRecord
        ? encodeListCursor({
            year,
            dateKey: lastRecord.dateKey,
            id: String(lastRecord._id),
          })
        : null;

      return success("Holiday list fetched successfully", {
        year,
        ...(hasMonth ? { month, monthName: getMonthName(year, Number(month)) } : {}),
        currentYear,
        availableYears,
        totalRecords,
        totalHolidays,
        totalWorkingDayOverrides,
        items,
        ...(!hasMonth ? {
          pagination: {
            limit,
            nextCursor,
            hasNextPage,
          },
        } : {}),
      });
    } catch (error: any) {
      return failure("Unable to fetch holiday list", [error.message]);
    }
  }

  /** Every save creates a new entry, even when dateKey already exists. */
  async save(input: any = {}, adminId: string): Promise<any> {
    try {
      const dateKey = typeof input.dateKey === "string" ? input.dateKey.trim() : "";
      if (!isValidDateKey(dateKey)) {
        return failure("dateKey is required and must be a real date in YYYY-MM-DD format");
      }
      const dateYear = Number(dateKey.slice(0, 4));
      if (dateYear < 1900) return failure("dateKey year must be 1900 or later");

      if (typeof input.isHoliday !== "boolean") {
        return failure("isHoliday must be true or false");
      }

      let holidayName: string | null = null;
      if (input.isHoliday) {
        holidayName = typeof input.holidayName === "string" ? input.holidayName.trim() : "";
        if (!holidayName) return failure("holidayName is required when isHoliday is true");
        if (holidayName.length > 120) return failure("holidayName cannot exceed 120 characters");
      }

      if (!mongoose.isValidObjectId(adminId)) {
        return failure("A valid authenticated admin is required");
      }

      const [year, month] = dateKey.split("-").map(Number);
      const adminObjectId = new mongoose.Types.ObjectId(adminId);
      // Do not upsert by dateKey: a single date may have multiple holiday names.
      const record = await HolidayCalendarDayModel.create({
        dateKey,
        year,
        month,
        holidayName,
        isHoliday: input.isHoliday,
        createdBy: adminObjectId,
        updatedBy: adminObjectId,
      });

      return success("Holiday entry added successfully", {
        _id: String(record._id),
        dateKey: record.dateKey,
        year: record.year,
        month: record.month,
        dayOfWeek: getDayOfWeek(record.dateKey),
        holidayName: record.isHoliday ? record.holidayName || null : null,
        isHoliday: Boolean(record.isHoliday),
        created_at: record.created_at || null,
        updated_at: record.updated_at || null,
      });
    } catch (error: any) {
      return failure("Unable to add holiday entry", [error.message]);
    }
  }
}
