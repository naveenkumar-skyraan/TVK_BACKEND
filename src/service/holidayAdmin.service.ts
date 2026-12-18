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
  // Keep MongoDB's date-document _id internal. Flutter identifies a date by
  // dateKey and an individual holiday description by list[].holidayId.
  dateKey: record.dateKey,
  dayOfWeek: getDayOfWeek(record.dateKey),
  isHoliday: Boolean(record.isHoliday),
  list: Array.isArray(record.list)
    ? record.list.map((item: any) => ({
        holidayId: String(item.holidayId),
        name: item.name,
      }))
    : [],
});

const mapSaveRecord = (record: any) => ({
  ...mapHolidayRecord(record),
  year: record.year,
  month: record.month,
  created_at: record.created_at || null,
  updated_at: record.updated_at || null,
});

export class HolidayAdminService {
  /**
   * One endpoint serves both calendar views:
   * - month supplied: return every configured date in that month, without pagination
   * - month omitted: return configured dates for the selected year with cursor pagination
   *
   * There is exactly one MongoDB document per dateKey. Multiple holiday
   * descriptions for that date are returned inside its `list` array.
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

      // The complete month is returned in one response. Annual results use
      // cursor pagination, with one item per date document.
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
      if (!hasMonth && input.cursor !== undefined && input.cursor !== null && input.cursor !== "") {
        const decoded = decodeListCursor(input.cursor);
        if (
          !decoded ||
          Number(decoded.year) !== year ||
          typeof decoded.dateKey !== "string" ||
          !isValidDateKey(decoded.dateKey) ||
          Number(decoded.dateKey.slice(0, 4)) !== year
        ) {
          return failure("Invalid or mismatched holiday cursor");
        }
        cursorDateKey = decoded.dateKey;
      }

      const pageQuery: Record<string, any> = { ...baseQuery };
      if (cursorDateKey) pageQuery.dateKey = { $gt: cursorDateKey };

      const [savedYears, totalRecords, totalHolidays, totalWorkingDayOverrides, records] = await Promise.all([
        HolidayCalendarDayModel.distinct("year", { year: { $gte: currentYear } }),
        HolidayCalendarDayModel.countDocuments(baseQuery),
        HolidayCalendarDayModel.countDocuments({ ...baseQuery, isHoliday: true }),
        HolidayCalendarDayModel.countDocuments({ ...baseQuery, isHoliday: false }),
        hasMonth
          ? HolidayCalendarDayModel.find(pageQuery)
              .select("-_id dateKey year month isHoliday list")
              .sort({ dateKey: 1 })
              .lean()
          : HolidayCalendarDayModel.find(pageQuery)
              .select("-_id dateKey year month isHoliday list")
              .sort({ dateKey: 1 })
              .limit(Number(limit) + 1)
              .lean(),
      ]);

      // Only years that actually contain at least one saved date are listed.
      const availableYears: number[] = Array.from(new Set<number>(
        savedYears
          .map((savedYear: unknown) => Number(savedYear))
          .filter((savedYear: number) => Number.isInteger(savedYear) && savedYear >= currentYear),
      )).sort((left, right) => left - right);

      const hasNextPage = !hasMonth && records.length > Number(limit);
      const pageRecords = hasNextPage ? records.slice(0, Number(limit)) : records;
      const items = pageRecords.map(mapHolidayRecord);
      const lastRecord: any = pageRecords[pageRecords.length - 1];
      const nextCursor = !hasMonth && hasNextPage && lastRecord
        ? encodeListCursor({ year, dateKey: lastRecord.dateKey })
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

  /**
   * Add or update one holiday description inside a date document.
   * - no holidayId: append a new list item (does not replace existing items)
   * - holidayId supplied: update only that matching list item
   * - isHoliday=false: set the date as a working-day override and clear its list
   */
  async save(input: any = {}, adminId: string): Promise<any> {
    try {
      const dateKey = typeof input.dateKey === "string" ? input.dateKey.trim() : "";
      if (!isValidDateKey(dateKey)) {
        return failure("dateKey is required and must be a real date in YYYY-MM-DD format");
      }

      const [year, month] = dateKey.split("-").map(Number);
      if (year < 1900) return failure("dateKey year must be 1900 or later");
      if (typeof input.isHoliday !== "boolean") {
        return failure("isHoliday must be true or false");
      }
      if (!mongoose.isValidObjectId(adminId)) {
        return failure("A valid authenticated admin is required");
      }

      const adminObjectId = new mongoose.Types.ObjectId(adminId);
      let record: any;

      if (!input.isHoliday) {
        if (input.holidayId !== undefined && input.holidayId !== null && input.holidayId !== "") {
          return failure("holidayId cannot be supplied when setting a working day");
        }

        // An explicit working-day save intentionally clears all holiday
        // descriptions for that date because a date cannot be both states.
        record = await HolidayCalendarDayModel.findOneAndUpdate(
          { dateKey },
          {
            $setOnInsert: { dateKey, year, month, createdBy: adminObjectId },
            $set: { isHoliday: false, list: [], updatedBy: adminObjectId },
          },
          { new: true, upsert: true, runValidators: true },
        );
      } else {
        const rawName = input.name ?? input.holidayName;
        const name = typeof rawName === "string" ? rawName.trim() : "";
        if (!name) return failure("name is required when isHoliday is true");
        if (name.length > 120) return failure("name cannot exceed 120 characters");

        if (input.holidayId !== undefined && input.holidayId !== null && input.holidayId !== "") {
          if (!mongoose.isValidObjectId(input.holidayId)) {
            return failure("holidayId must be a valid holiday identifier");
          }
          record = await HolidayCalendarDayModel.findOneAndUpdate(
            { dateKey, "list.holidayId": new mongoose.Types.ObjectId(input.holidayId) },
            {
              $set: {
                "list.$.name": name,
                isHoliday: true,
                updatedBy: adminObjectId,
              },
            },
            { new: true, runValidators: true },
          );
          if (!record) {
            return failure("The supplied holidayId was not found under this dateKey");
          }
        } else {
          const holidayItem = {
            holidayId: new mongoose.Types.ObjectId(),
            name,
          };
          const update = {
            $setOnInsert: { dateKey, year, month, createdBy: adminObjectId },
            $set: { isHoliday: true, updatedBy: adminObjectId },
            $push: { list: holidayItem },
          };

          try {
            record = await HolidayCalendarDayModel.findOneAndUpdate(
              { dateKey },
              update,
              { new: true, upsert: true, runValidators: true },
            );
          } catch (error: any) {
            // Handle two admins adding the first holiday for the same date at
            // nearly the same time. The unique dateKey index allows one insert;
            // the losing upsert retries as an append to that new date document.
            if (error?.code !== 11000) throw error;
            record = await HolidayCalendarDayModel.findOneAndUpdate(
              { dateKey },
              {
                $set: { isHoliday: true, updatedBy: adminObjectId },
                $push: { list: holidayItem },
              },
              { new: true, runValidators: true },
            );
          }
        }
      }

      if (!record) return failure("Unable to save holiday details");
      return success(
        input.isHoliday ? "Holiday details saved successfully" : "Working day saved successfully",
        mapSaveRecord(record),
      );
    } catch (error: any) {
      return failure("Unable to save holiday details", [error.message]);
    }
  }
}
