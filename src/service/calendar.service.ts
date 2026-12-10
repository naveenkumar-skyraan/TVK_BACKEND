import mongoose from "mongoose";
import { NoteModel } from "../model/note.schema.js";
import { TaskAssignmentModel } from "../model/taskAssignment.schema.js";
import { getIstDateKey, getMonthDateKeys, isValidDateKey } from "../helper/istDate.js";

const success = (message: string, data: any = []): any => ({
  status: 1,
  message,
  data: Array.isArray(data) ? data : [data],
});

const failure = (message: string, data: any = []): any => ({
  status: 0,
  message,
  data: Array.isArray(data) ? data : [data],
});

const objectId = (value: string): mongoose.Types.ObjectId =>
  new mongoose.Types.ObjectId(value);

const TASK_TRANSFERRED_MESSAGE =
  "The task is transferred; you cannot continue or submit this task anymore.";

/**
 * Fetch active assignments and transferred history for the authenticated user.
 * Assignment-level date keys take precedence over the task's original date keys.
 * This is important because an admin can change the date range while reassigning
 * a task, while the previous employee must retain the old range in history.
 */
const buildAssignmentDateRangePipeline = (
  employeeObjectId: mongoose.Types.ObjectId,
  fromDateKey: string,
  toDateKey: string,
  includeTaskDetails = false,
): any[] => {
  const taskProjection: Record<string, any> = {
    _id: "$task._id",
    startDate: { $ifNull: ["$assignedStartDate", "$task.startDate"] },
    endDate: { $ifNull: ["$assignedEndDate", "$task.endDate"] },
    startDateKey: "$_calendarStartDateKey",
    endDateKey: "$_calendarEndDateKey",
  };

  if (includeTaskDetails) {
    taskProjection.title = "$task.title";
    taskProjection.description = "$task.description";
    taskProjection.documentCount = {
      $size: { $ifNull: ["$task.documents", []] },
    };
  }

  return [
    {
      $match: {
        employeeId: employeeObjectId,
        $or: [
          { isActive: true },
          { isActive: false, status: { $in: ["Reassigned", "Transferred"] } },
        ],
      },
    },
    {
      $lookup: {
        from: "tasks",
        localField: "taskId",
        foreignField: "_id",
        as: "task",
      },
    },
    { $unwind: "$task" },
    {
      $addFields: {
        _calendarStartDateKey: {
          $ifNull: ["$assignedStartDateKey", "$task.startDateKey"],
        },
        _calendarEndDateKey: {
          $ifNull: ["$assignedEndDateKey", "$task.endDateKey"],
        },
      },
    },
    {
      $match: {
        _calendarStartDateKey: { $lte: toDateKey },
        _calendarEndDateKey: { $gte: fromDateKey },
      },
    },
    { $sort: { _calendarStartDateKey: 1, created_at: 1, _id: 1 } },
    {
      $project: {
        _id: 0,
        assignment: {
          _id: "$_id",
          assignmentType: "$assignmentType",
          status: "$status",
          isActive: "$isActive",
          assignedAt: "$created_at",
          reassignedAt: "$reassignedAt",
          statusBeforeReassignment: "$statusBeforeReassignment",
        },
        task: taskProjection,
      },
    },
  ];
};

const sanitizeCalendarTask = (row: any) => {
  const assignment = row.assignment || {};
  const task = row.task || {};
  const isHistory = assignment.isActive === false && ["Reassigned", "Transferred"].includes(assignment.status);
  const assignmentStartDateKey = task.startDateKey || "";
  const assignmentHasStarted = Boolean(assignmentStartDateKey) && assignmentStartDateKey <= getIstDateKey();

  const result: any = {
    assignmentId: assignment._id,
    assignmentType: assignment.assignmentType,
    status: assignment.status,
    isActive: assignment.isActive === true,
    isHistory,
    canSubmit:
      !isHistory && assignmentHasStarted && ["In Progress", "Rejected", "Reassigned"].includes(assignment.status),
    assignedAt: assignment.assignedAt || null,
    taskId: task._id,
    title: task.title,
    startDate: task.startDate,
    endDate: task.endDate,
    startDateKey: task.startDateKey,
    endDateKey: task.endDateKey,
  };

  if (isHistory) {
    // Keep transferred task cards visible in history, but never expose the
    // original task description or documents to a previous assignee.
    result.reassignedAt = assignment.reassignedAt || null;
    result.statusBeforeReassignment = assignment.statusBeforeReassignment || null;
    result.reassignmentMessage = TASK_TRANSFERRED_MESSAGE;
    result.documentCount = 0;
  } else {
    result.description = task.description || "";
    result.documentCount = Number(task.documentCount || 0);
  }

  return result;
};

export class CalendarService {
  /**
   * Returns date-wise task and note counts for the Flutter calendar.
   * The mobile app creates the visual calendar grid. Attendance is handled only
   * by the Attendance APIs and is deliberately not queried here.
   *
   * selectedDate is retained for backward compatibility. New integrations
   * should call /calendar/day-details for the selected date's lists.
   */
  async getMonth(employeeId: string, input: any): Promise<any> {
    try {
      if (!mongoose.Types.ObjectId.isValid(employeeId)) {
        return failure("Invalid employee ID");
      }

      const year = Number(input?.year);
      const month = Number(input?.month);
      if (
        !Number.isInteger(year) ||
        year < 2000 ||
        year > 2100 ||
        !Number.isInteger(month) ||
        month < 1 ||
        month > 12
      ) {
        return failure("Provide a valid year and month (month must be 1-12)");
      }

      const dateKeys = getMonthDateKeys(year, month);
      const monthStart = dateKeys[0];
      const monthLastDate = dateKeys[dateKeys.length - 1];
      const nextMonthDate = new Date(Date.UTC(year, month, 1));
      const monthEndExclusive = `${nextMonthDate.getUTCFullYear()}-${String(
        nextMonthDate.getUTCMonth() + 1,
      ).padStart(2, "0")}-01`;
      const employeeObjectId = objectId(employeeId);

      const [assignmentRows, noteRows] = await Promise.all([
        TaskAssignmentModel.aggregate(
          buildAssignmentDateRangePipeline(
            employeeObjectId,
            monthStart,
            monthLastDate,
            false,
          ),
        ).allowDiskUse(true),
        NoteModel.find({
          employeeId: employeeObjectId,
          dateKey: { $gte: monthStart, $lt: monthEndExclusive },
        })
          .select("dateKey")
          .lean(),
      ]);

      const taskCountByDate = new Map<string, number>();
      for (const row of assignmentRows as any[]) {
        const startDateKey = String(row?.task?.startDateKey || "");
        const endDateKey = String(row?.task?.endDateKey || "");
        if (!isValidDateKey(startDateKey) || !isValidDateKey(endDateKey)) continue;

        for (const dateKey of dateKeys) {
          if (dateKey >= startDateKey && dateKey <= endDateKey) {
            taskCountByDate.set(dateKey, (taskCountByDate.get(dateKey) || 0) + 1);
          }
        }
      }

      const noteCountByDate = new Map<string, number>();
      for (const note of noteRows as any[]) {
        const dateKey = String(note?.dateKey || "");
        if (!isValidDateKey(dateKey)) continue;
        noteCountByDate.set(dateKey, (noteCountByDate.get(dateKey) || 0) + 1);
      }

      // Return one lightweight count object per day. The Flutter calendar owns
      // the grid and treats days with zero counts as empty markers.
      const days = dateKeys.map((dateKey) => ({
        dateKey,
        assignedTaskCount: taskCountByDate.get(dateKey) || 0,
        noteCount: noteCountByDate.get(dateKey) || 0,
      }));

      let selectedDateDetails: any = null;
      const selectedDate = String(input?.selectedDate || "");
      if (selectedDate) {
        if (
          !isValidDateKey(selectedDate) ||
          selectedDate < monthStart ||
          selectedDate > monthLastDate
        ) {
          return failure(
            "selectedDate must be a valid date inside the requested calendar month",
          );
        }
        selectedDateDetails = await this.getSelectedDateData(
          employeeObjectId,
          selectedDate,
        );
      }

      return success("Calendar data fetched successfully", {
        year,
        month,
        timezone: "Asia/Kolkata",
        days,
        ...(selectedDate ? { selectedDateDetails } : {}),
      });
    } catch (error: any) {
      return failure("Unable to fetch calendar data", [error.message]);
    }
  }

  async getDayDetails(employeeId: string, dateInput: unknown): Promise<any> {
    try {
      if (!mongoose.Types.ObjectId.isValid(employeeId)) {
        return failure("Invalid employee ID");
      }

      const dateKey = String(dateInput || "");
      if (!isValidDateKey(dateKey)) {
        return failure("Provide a valid date in YYYY-MM-DD format");
      }

      const details = await this.getSelectedDateData(objectId(employeeId), dateKey);
      return success("Calendar day details fetched successfully", details);
    } catch (error: any) {
      return failure("Unable to fetch calendar day details", [error.message]);
    }
  }

  private async getSelectedDateData(
    employeeObjectId: mongoose.Types.ObjectId,
    dateKey: string,
  ): Promise<any> {
    const [assignmentRows, notes] = await Promise.all([
      TaskAssignmentModel.aggregate(
        buildAssignmentDateRangePipeline(
          employeeObjectId,
          dateKey,
          dateKey,
          true,
        ),
      ).allowDiskUse(true),
      NoteModel.find({ employeeId: employeeObjectId, dateKey })
        .select("_id dateKey title description created_at updated_at")
        .sort({ created_at: 1, _id: 1 })
        .lean(),
    ]);

    const assignedTasks = (assignmentRows as any[]).map(sanitizeCalendarTask);
    const sanitizedNotes = (notes as any[]).map((note: any) => ({
      _id: note._id,
      dateKey: note.dateKey,
      title: note.title || "",
      description: note.description,
      created_at: note.created_at,
      updated_at: note.updated_at,
    }));

    return {
      dateKey,
      assignedTaskCount: assignedTasks.length,
      noteCount: sanitizedNotes.length,
      assignedTasks,
      notes: sanitizedNotes,
    };
  }
}
