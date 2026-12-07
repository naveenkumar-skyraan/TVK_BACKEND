import fs from "node:fs";
import path from "node:path";
import mongoose from "mongoose";
import { UserSchema } from "../model/user.schema.js";
import { TaskModel } from "../model/task.schema.js";
import { TaskAssignmentModel } from "../model/taskAssignment.schema.js";
import { TaskSubmissionModel } from "../model/taskSubmission.schema.js";
import { TaskNotificationModel } from "../model/taskNotification.schema.js";
import panjayathSchema from "../model/panjayath.schema.js";
import constituencySchema from "../model/constituency.schema.js";
import districtSchema from "../model/district.schema.js";
import { isValidDateKey, taskDateToIstDateKey } from "../helper/istDate.js";
import { getApiBaseUrl } from "../helper/apiBaseUrl.js";
import { decodeListCursor, encodeListCursor } from "../helper/cursorPagination.js";

const isValidId = (id: string): boolean => mongoose.Types.ObjectId.isValid(id);
const objectId = (id: string): mongoose.Types.ObjectId => new mongoose.Types.ObjectId(id);
const taskTimeZone = "Asia/Kolkata";

const zonedDateKey = (date: Date): string => {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: taskTimeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
};

const dateKeyInTaskTimeZone = (value: Date | string): string => {
  const date = new Date(value);
  const isUtcMidnight = date.getUTCHours() === 0 && date.getUTCMinutes() === 0 &&
    date.getUTCSeconds() === 0 && date.getUTCMilliseconds() === 0;
  if (isUtcMidnight) return date.toISOString().slice(0, 10);
  return zonedDateKey(date);
};

const currentTaskDateKey = (): string => zonedDateKey(new Date());

const hasTaskStarted = (value: Date | string): boolean => {
  const date = new Date(value);
  const isUtcMidnight = date.getUTCHours() === 0 && date.getUTCMinutes() === 0 &&
    date.getUTCSeconds() === 0 && date.getUTCMilliseconds() === 0;
  return isUtcMidnight
    ? dateKeyInTaskTimeZone(date) <= currentTaskDateKey()
    : date <= new Date();
};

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

// Keep all employee-facing transfer messages neutral. The previous assignee
// must not learn who received the task after reassignment.
const TASK_TRANSFERRED_MESSAGE =
  "The task is transferred; you cannot continue or submit this task anymore.";

const sanitizeTaskNotification = (notification: any): any => {
  const item = typeof notification?.toObject === "function" ? notification.toObject() : notification;
  return {
    _id: item._id,
    taskId: item.taskId,
    assignmentId: item.assignmentId,
    type: item.type,
    title: item.title,
    message: item.type === "TASK_TRANSFERRED" ? TASK_TRANSFERRED_MESSAGE : item.message,
    isRead: item.isRead,
    readAt: item.readAt || null,
    created_at: item.created_at,
    updated_at: item.updated_at,
  };
};

const sanitizeDocuments = (documents: any[] = []): any[] =>
  documents.map((document: any) => {
    const item = typeof document?.toObject === "function" ? document.toObject() : document;
    return {
      _id: item._id,
      originalName: item.originalName,
      mimeType: item.mimeType,
      size: item.size,
      uploadedAt: item.uploadedAt,
      previewUrl: `${getApiBaseUrl()}/task/documents/${item._id}`,
    };
  });

const sanitizeTask = (task: any): any => {
  const item = typeof task?.toObject === "function" ? task.toObject() : task;
  return { ...item, documents: sanitizeDocuments(item.documents || []) };
};

const sanitizeSubmission = (submission: any): any => {
  const item = typeof submission?.toObject === "function" ? submission.toObject() : submission;
  return { ...item, documents: sanitizeDocuments(item.documents || []) };
};

const parseIdArray = (value: any): string[] => {
  if (Array.isArray(value)) return value.map((item) => String(item).trim()).filter(Boolean);
  if (typeof value !== "string" || !value.trim()) return [];

  try {
    const parsed = JSON.parse(value);
    if (Array.isArray(parsed)) return parsed.map((item) => String(item).trim()).filter(Boolean);
  } catch (_error) {
    // Multipart clients may send comma-separated IDs instead of JSON.
  }

  return value.split(",").map((item) => item.trim()).filter(Boolean);
};

const mapUploadedFiles = (files: Express.Multer.File[], uploadedBy: string): any[] =>
  files.map((file) => ({
    originalName: file.originalname,
    storedName: file.filename,
    mimeType: file.mimetype,
    size: file.size,
    storagePath: path.resolve(file.path),
    uploadedBy: objectId(uploadedBy),
    uploadedAt: new Date(),
  }));

export const removeUploadedFiles = (files: Express.Multer.File[] = []): void => {
  for (const file of files) {
    try {
      if (file.path && fs.existsSync(file.path)) fs.unlinkSync(file.path);
    } catch (error) {
      
    }
  }
};

const getActiveEmployees = async (employeeIds: string[]): Promise<any[]> => {
  const uniqueIds = [...new Set(employeeIds)];
  if (uniqueIds.some((id) => !isValidId(id))) {
    throw new Error("One or more employee IDs are invalid");
  }

  const employees = await UserSchema.find({
    _id: { $in: uniqueIds.map(objectId) },
    role: "User",
    s_delete: { $ne: 1 },
  }).select("name mobile role userRole image s_delete").lean();

  if (employees.length !== uniqueIds.length) {
    throw new Error("One or more selected employees are unavailable or inactive");
  }

  return employees;
};

const getUsersByIds = async (ids: any[]): Promise<Map<string, any>> => {
  const uniqueIds = [...new Set(ids.filter(Boolean).map((id) => String(id)))];
  if (!uniqueIds.length) return new Map();

  const users = await UserSchema.find({ _id: { $in: uniqueIds.map(objectId) } })
    .select("name mobile role userRole employeeCode image s_delete")
    .lean();

  return new Map(users.map((user: any) => [String(user._id), user]));
};

const refreshStartedAssignments = async (employeeId: string): Promise<void> => {
  const todayKey = currentTaskDateKey();
  const startedRows = await TaskAssignmentModel.aggregate([
    { $match: { employeeId: objectId(employeeId), isActive: true, status: "Upcoming" } },
    {
      $lookup: {
        from: "tasks",
        let: { assignedTaskId: "$taskId" },
        pipeline: [
          { $match: { $expr: { $eq: ["$_id", "$$assignedTaskId"] } } },
          { $match: { startDateKey: { $lte: todayKey } } },
          { $project: { _id: 1 } },
        ],
        as: "startedTask",
      },
    },
    { $match: { "startedTask.0": { $exists: true } } },
    { $project: { _id: 1 } },
  ]);

  if (!startedRows.length) return;
  await TaskAssignmentModel.updateMany(
    { _id: { $in: startedRows.map((item: any) => item._id) }, employeeId: objectId(employeeId), status: "Upcoming", isActive: true },
    { $set: { status: "In Progress" } }
  );
};

const refreshAllStartedAssignments = async (): Promise<void> => {
  const todayKey = currentTaskDateKey();
  const startedRows = await TaskAssignmentModel.aggregate([
    { $match: { isActive: true, status: "Upcoming" } },
    {
      $lookup: {
        from: "tasks",
        let: { assignedTaskId: "$taskId" },
        pipeline: [
          { $match: { $expr: { $eq: ["$_id", "$$assignedTaskId"] } } },
          { $match: { startDateKey: { $lte: todayKey } } },
          { $project: { _id: 1 } },
        ],
        as: "startedTask",
      },
    },
    { $match: { "startedTask.0": { $exists: true } } },
    { $project: { _id: 1 } },
  ]);
  if (!startedRows.length) return;
  await TaskAssignmentModel.updateMany(
    { _id: { $in: startedRows.map((item: any) => item._id) }, status: "Upcoming", isActive: true },
    { $set: { status: "In Progress" } }
  );
};

const normalizeTaskDateFilter = (value: unknown): string | null => {
  if (typeof value !== "string" || !isValidDateKey(value)) return null;
  return value;
};

const escapeRegex = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export class TaskService {
  async getEmployeeOptions(search = "", cursor?: string): Promise<any> {
    try {
      const limit = 10;
      const query: any = { role: "User", s_delete: { $ne: 1 } };
      const normalizedSearch = String(search || "").trim();
      if (normalizedSearch) {
        query.$or = [
          { name: { $regex: escapeRegex(normalizedSearch), $options: "i" } },
          { mobile: /^\d+$/.test(normalizedSearch) ? Number(normalizedSearch) : -1 },
          { userRole: { $regex: escapeRegex(normalizedSearch), $options: "i" } },
          { employeeCode: { $regex: escapeRegex(normalizedSearch), $options: "i" } },
        ];
      }
      if (cursor) {
        const decoded = decodeListCursor(cursor);
        if (!decoded || typeof decoded.name !== "string" || !isValidId(String(decoded._id))) return failure("Invalid employee cursor");
        const cursorFilter = { $or: [{ name: { $gt: decoded.name } }, { name: decoded.name, _id: { $gt: objectId(String(decoded._id)) } }] };
        if (query.$or) {
          query.$and = [{ $or: query.$or }, cursorFilter];
          delete query.$or;
        } else query.$or = cursorFilter.$or;
      }
      const records = await UserSchema.find(query)
        .select("name mobile role userRole image employeeCode")
        .sort({ name: 1, _id: 1 })
        .limit(limit + 1)
        .lean();
      const hasNextPage = records.length > limit;
      const employees = hasNextPage ? records.slice(0, limit) : records;
      const last: any = employees[employees.length - 1];
      const nextCursor = hasNextPage && last ? encodeListCursor({ name: last.name || "", _id: String(last._id) }) : null;
      return success("Employees fetched successfully", { employees, pagination: { limit, nextCursor, hasNextPage } });
    } catch (error: any) {
      return failure("Unable to fetch employees", [error.message]);
    }
  }

  async createTask(data: any, adminId: string, files: Express.Multer.File[] = []): Promise<any> {
    let createdTaskId: any = null;
    try {
      const title = String(data.title || "").trim();
      const description = String(data.description || "").trim();
      const startDate = new Date(data.startDate);
      const endDate = new Date(data.endDate);
      const primaryEmployeeId = String(data.primaryEmployeeId || "").trim();
      const additionalEmployeeIds = parseIdArray(data.additionalEmployeeIds);

      if (!title || !description || !data.startDate || !data.endDate || !primaryEmployeeId) {
        return failure("Title, description, start date, end date and primary employee are required");
      }
      if (title.length > 200 || description.length > 10000) {
        return failure("Task title or description exceeds the allowed length");
      }
      if (Number.isNaN(startDate.getTime()) || Number.isNaN(endDate.getTime()) || endDate < startDate) {
        return failure("Please provide valid task dates. End date cannot be before start date");
      }

      const employeeIds = [primaryEmployeeId, ...additionalEmployeeIds];
      if (new Set(employeeIds).size !== employeeIds.length) {
        return failure("The same employee cannot be selected more than once");
      }
      await getActiveEmployees(employeeIds);

      const task = await TaskModel.create({
        title,
        description,
        startDate,
        endDate,
        startDateKey: taskDateToIstDateKey(startDate),
        endDateKey: taskDateToIstDateKey(endDate),
        createdBy: objectId(adminId),
        documents: mapUploadedFiles(files, adminId),
      });
      createdTaskId = task._id;

      await TaskAssignmentModel.insertMany([
        {
          taskId: task._id,
          employeeId: objectId(primaryEmployeeId),
          assignmentType: "Primary",
          assignedBy: objectId(adminId),
          status: hasTaskStarted(startDate) ? "In Progress" : "Upcoming",
          assignedStartDate: startDate,
          assignedEndDate: endDate,
          assignedStartDateKey: taskDateToIstDateKey(startDate),
          assignedEndDateKey: taskDateToIstDateKey(endDate),
        },
        ...additionalEmployeeIds.map((employeeId) => ({
          taskId: task._id,
          employeeId: objectId(employeeId),
          assignmentType: "Additional",
          assignedBy: objectId(adminId),
          status: hasTaskStarted(startDate) ? "In Progress" : "Upcoming",
          assignedStartDate: startDate,
          assignedEndDate: endDate,
          assignedStartDateKey: taskDateToIstDateKey(startDate),
          assignedEndDateKey: taskDateToIstDateKey(endDate),
        })),
      ]);

      return success("Task created and assigned successfully", {
        task: sanitizeTask(task),
        assignments: await TaskAssignmentModel.find({ taskId: task._id }).lean(),
      });
    } catch (error: any) {
      if (createdTaskId) {
        await TaskAssignmentModel.deleteMany({ taskId: createdTaskId }).catch(() => undefined);
        await TaskModel.deleteOne({ _id: createdTaskId }).catch(() => undefined);
      }
      removeUploadedFiles(files);
      return failure("Unable to create task", [error.message]);
    }
  }

  async listAdminTasks(filters: any = {}): Promise<any> {
    try {
      // Refresh time-based assignment states before calculating the task progress summary.
      // The admin task-list screen has no status or search filters.
      await refreshAllStartedAssignments();

      // The admin calendar selects one IST date. A task is visible on every
      // date between its start and end date, inclusive.
      // The calendar-selected date must come from the client. Do not silently
      // substitute today's date when the client omits dateKey.
      const dateKey = normalizeTaskDateFilter(filters.dateKey);
      if (!dateKey) return failure("dateKey is required and must use YYYY-MM-DD format");

      const limit = Math.min(100, Math.max(1, Number(filters.limit) || 20));
      const query: any = {
        startDateKey: { $lte: dateKey },
        endDateKey: { $gte: dateKey },
      };

      // Only tasks with at least one current active assignee belong in the admin task feed.
      // Completion state is returned as a summary, not used as a listing filter.
      const matchingTaskIds = await TaskAssignmentModel.distinct("taskId", { isActive: true });
      query._id = { $in: matchingTaskIds };

      if (filters.cursor) {
        const decoded = decodeListCursor(filters.cursor);
        const createdAt = decoded?.createdAt ? new Date(decoded.createdAt) : null;
        if (
          !decoded || typeof decoded.startDateKey !== "string" ||
          !isValidDateKey(decoded.startDateKey) || !createdAt ||
          Number.isNaN(createdAt.getTime()) || !isValidId(String(decoded._id))
        ) {
          return failure("Invalid task cursor");
        }
        query.$and = [
          ...(query.$and || []),
          {
            $or: [
              { startDateKey: { $lt: decoded.startDateKey } },
              { startDateKey: decoded.startDateKey, created_at: { $lt: createdAt } },
              { startDateKey: decoded.startDateKey, created_at: createdAt, _id: { $lt: objectId(String(decoded._id)) } },
            ],
          },
        ];
      }

      const records = await TaskModel.find(query)
        .sort({ startDateKey: -1, created_at: -1, _id: -1 })
        .limit(limit + 1)
        .lean();
      const hasNextPage = records.length > limit;
      const tasks = hasNextPage ? records.slice(0, limit) : records;
      const taskIds = tasks.map((task: any) => task._id);
      const assignments = taskIds.length
        ? await TaskAssignmentModel.find({ taskId: { $in: taskIds }, isActive: true }).sort({ created_at: 1 }).lean()
        : [];
      const users = await getUsersByIds([
        ...assignments.map((item: any) => item.employeeId),
        ...tasks.map((item: any) => item.createdBy),
      ]);

      const assignmentGroups = new Map<string, any[]>();
      for (const assignment of assignments as any[]) {
        const key = String(assignment.taskId);
        const employee = users.get(String(assignment.employeeId)) || null;
        const current = assignmentGroups.get(key) || [];
        current.push({ ...assignment, employee });
        assignmentGroups.set(key, current);
      }

      const result = tasks.map((task: any) => {
        const activeAssignments = assignmentGroups.get(String(task._id)) || [];
        const employeeCount = activeAssignments.length;
        // A submission counts as completed only after admin approval changes the
        // assignment status to "Completed". Submitted or rejected work does not count.
        const completedCount = activeAssignments.filter(
          (assignment: any) => assignment.status === "Completed",
        ).length;
        return {
          ...sanitizeTask(task),
          createdByUser: users.get(String(task.createdBy)) || null,
          employeeCount,
          completedCount,
          progressStatus: employeeCount > 0 && completedCount === employeeCount
            ? "Completed"
            : "Incomplete",
        };
      });

      const lastTask: any = tasks[tasks.length - 1];
      const nextCursor = hasNextPage && lastTask
        ? encodeListCursor({
            startDateKey: lastTask.startDateKey,
            createdAt: new Date(lastTask.created_at).toISOString(),
            _id: String(lastTask._id),
          })
        : null;

      return success("Tasks fetched successfully", {
        dateKey,
        tasks: result,
        pagination: { limit, nextCursor, hasNextPage },
      });
    } catch (error: any) {
      return failure("Unable to fetch tasks", [error.message]);
    }
  }

  async getAdminTask(taskId: string): Promise<any> {
    try {
      await refreshAllStartedAssignments();
      if (!isValidId(taskId)) return failure("Invalid task ID");
      const [task, assignments] = await Promise.all([
        TaskModel.findById(taskId).lean(),
        TaskAssignmentModel.find({ taskId: objectId(taskId) }).sort({ created_at: 1 }).lean(),
      ]);
      if (!task) return failure("Task not found");
      const users = await getUsersByIds([
        ...assignments.map((item: any) => item.employeeId),
        task.createdBy,
      ]);
      const enrichedAssignments = assignments.map((assignment: any) => ({
        ...assignment,
        employee: users.get(String(assignment.employeeId)) || null,
      }));
      const activeAssignments = enrichedAssignments.filter((item: any) => item.isActive === true);
      const primaryAssignment = activeAssignments.find((item: any) => item.assignmentType === "Primary") || null;
      const additionalAssignments = activeAssignments.filter((item: any) => item.assignmentType === "Additional");
      const statusCounts: Record<string, number> = {
        Upcoming: 0,
        "In Progress": 0,
        Submitted: 0,
        Rejected: 0,
        Completed: 0,
      };
      for (const assignment of activeAssignments) {
        statusCounts[assignment.status] = (statusCounts[assignment.status] || 0) + 1;
      }

      return success("Task details fetched successfully", {
        ...sanitizeTask(task),
        createdByUser: users.get(String(task.createdBy)) || null,
        assignmentConfig: {
          // Each employee identity is returned once: ID and name together.
          primaryEmployee: primaryAssignment ? {
            employeeId: String(primaryAssignment.employeeId),
            name: users.get(String(primaryAssignment.employeeId))?.name || null,
          } : null,
          additionalEmployees: additionalAssignments.map((item: any) => ({
            employeeId: String(item.employeeId),
            name: users.get(String(item.employeeId))?.name || null,
          })),
        },
        assignments: enrichedAssignments,
        employeeCount: activeAssignments.length,
        completedCount: statusCounts.Completed,
        statusCounts,
      });
    } catch (error: any) {
      return failure("Unable to fetch task details", [error.message]);
    }
  }

  private async syncTaskRoster(
    taskId: string,
    primaryEmployeeId: string,
    additionalEmployeeIds: string[],
    adminId: string,
    startDate: Date,
    endDate: Date,
  ): Promise<any> {
    const requestedEmployeeIds = [primaryEmployeeId, ...additionalEmployeeIds];
    const startDateKey = taskDateToIstDateKey(startDate);
    const endDateKey = taskDateToIstDateKey(endDate);
    const nextActiveStatus = hasTaskStarted(startDate) ? "In Progress" : "Upcoming";
    const reassignedAt = new Date();

    const currentAssignments = await TaskAssignmentModel.find({
      taskId: objectId(taskId),
      isActive: true,
    }).lean();
    const currentByEmployee = new Map(
      currentAssignments.map((assignment: any) => [String(assignment.employeeId), assignment]),
    );
    const requestedSet = new Set(requestedEmployeeIds);
    const removedAssignments = currentAssignments.filter(
      (assignment: any) => !requestedSet.has(String(assignment.employeeId)),
    );
    const retainedAssignments = currentAssignments.filter(
      (assignment: any) => requestedSet.has(String(assignment.employeeId)),
    );
    const newEmployeeIds = requestedEmployeeIds.filter(
      (employeeId) => !currentByEmployee.has(employeeId),
    );

    // Removed employees retain a history record but lose access to the active task.
    for (const assignment of removedAssignments as any[]) {
      const oldStartDate = assignment.assignedStartDate || startDate;
      const oldEndDate = assignment.assignedEndDate || endDate;
      await TaskAssignmentModel.updateOne(
        { _id: assignment._id, isActive: true },
        {
          $set: {
            isActive: false,
            status: "Reassigned",
            statusBeforeReassignment: assignment.status,
            assignedStartDate: oldStartDate,
            assignedEndDate: oldEndDate,
            assignedStartDateKey: assignment.assignedStartDateKey || taskDateToIstDateKey(oldStartDate),
            assignedEndDateKey: assignment.assignedEndDateKey || taskDateToIstDateKey(oldEndDate),
            reassignedAt,
            reassignedBy: objectId(adminId),
            reassignmentMessage: TASK_TRANSFERRED_MESSAGE,
          },
        },
      );
    }

    // Demote the current primary before promoting the selected primary.
    await TaskAssignmentModel.updateMany(
      { taskId: objectId(taskId), isActive: true },
      { $set: { assignmentType: "Additional" } },
    );

    // Reassign is a roster operation, not a submission-review action.
    // Every employee who remains on the roster receives the task as assigned
    // again, regardless of their previous assignment status. Keep old
    // submissions in task_submissions for history, but clear the active pointer
    // so an old submission cannot be mistaken for the current assignment state.
    for (const assignment of retainedAssignments as any[]) {
      await TaskAssignmentModel.updateOne(
        { _id: assignment._id, isActive: true },
        {
          $set: {
            assignmentType: "Additional",
            assignedStartDate: startDate,
            assignedEndDate: endDate,
            assignedStartDateKey: startDateKey,
            assignedEndDateKey: endDateKey,
            status: nextActiveStatus,
            latestSubmissionId: null,
          },
        },
      );
    }

    const createdAssignments = newEmployeeIds.length
      ? await TaskAssignmentModel.insertMany(
          newEmployeeIds.map((employeeId) => ({
            taskId: objectId(taskId),
            employeeId: objectId(employeeId),
            assignmentType: "Additional",
            assignedBy: objectId(adminId),
            status: nextActiveStatus,
            assignedStartDate: startDate,
            assignedEndDate: endDate,
            assignedStartDateKey: startDateKey,
            assignedEndDateKey: endDateKey,
          })),
        )
      : [];

    const primaryAssignment = await TaskAssignmentModel.findOneAndUpdate(
      {
        taskId: objectId(taskId),
        employeeId: objectId(primaryEmployeeId),
        isActive: true,
      },
      { $set: { assignmentType: "Primary" } },
      { new: true },
    );
    if (!primaryAssignment) {
      throw new Error("Unable to set the selected primary employee for this task");
    }

    let notificationsCreated = 0;
    let notificationWarning: string | undefined;
    if (removedAssignments.length) {
      try {
        await TaskNotificationModel.insertMany(
          (removedAssignments as any[]).map((assignment: any) => ({
            recipientId: assignment.employeeId,
            taskId: objectId(taskId),
            assignmentId: assignment._id,
            type: "TASK_TRANSFERRED",
            title: "Task transferred",
            message: TASK_TRANSFERRED_MESSAGE,
            metadata: {},
          })),
        );
        notificationsCreated = removedAssignments.length;
      } catch (_notificationError) {
        notificationWarning =
          "Task changes were saved, but one or more in-app transfer notifications could not be created";
      }
    }

    const finalAssignments = await TaskAssignmentModel.find({ taskId: objectId(taskId) })
      .sort({ created_at: 1 })
      .lean();
    const users = await getUsersByIds(
      finalAssignments.map((item: any) => item.employeeId),
    );

    return {
      assignments: finalAssignments.map((assignment: any) => ({
        ...assignment,
        employee: users.get(String(assignment.employeeId)) || null,
      })),
      reassignedEmployees: removedAssignments.map((assignment: any) => ({
        assignmentId: assignment._id,
        employeeId: assignment.employeeId,
        employee: users.get(String(assignment.employeeId)) || null,
        status: "Reassigned",
        isActive: false,
      })),
      newAssignments: createdAssignments.map((assignment: any) => ({
        ...assignment.toObject(),
        employee: users.get(String(assignment.employeeId)) || null,
      })),
      notificationsCreated,
      ...(notificationWarning ? { notificationWarning } : {}),
    };
  }

  async updateTask(
    taskId: string,
    data: any,
    adminId: string,
    files: Express.Multer.File[] = [],
  ): Promise<any> {
    let taskSaved = false;
    try {
      if (!isValidId(taskId)) return failure("Invalid task ID");
      const task = await TaskModel.findById(taskId);
      if (!task) return failure("Task not found");

      const updates: any = {};
      if (data.title !== undefined) {
        const title = String(data.title).trim();
        if (!title || title.length > 200) {
          return failure("Task title is required and must not exceed 200 characters");
        }
        updates.title = title;
      }
      if (data.description !== undefined) {
        const description = String(data.description).trim();
        if (!description || description.length > 10000) {
          return failure("Task description is required and must not exceed 10000 characters");
        }
        updates.description = description;
      }
      if (data.startDate !== undefined) {
        const value = new Date(data.startDate);
        if (Number.isNaN(value.getTime())) return failure("Invalid start date");
        updates.startDate = value;
      }
      if (data.endDate !== undefined) {
        const value = new Date(data.endDate);
        if (Number.isNaN(value.getTime())) return failure("Invalid end date");
        updates.endDate = value;
      }

      const nextStart = updates.startDate || task.startDate;
      const nextEnd = updates.endDate || task.endDate;
      if (nextEnd < nextStart) return failure("End date cannot be before start date");
      updates.startDateKey = taskDateToIstDateKey(nextStart);
      updates.endDateKey = taskDateToIstDateKey(nextEnd);

      const assignmentDatesChanged =
        data.startDate !== undefined || data.endDate !== undefined;
      const primaryEmployeeProvided =
        Object.prototype.hasOwnProperty.call(data, "primaryEmployeeId");
      const additionalEmployeesProvided =
        Object.prototype.hasOwnProperty.call(data, "additionalEmployeeIds");

      if (additionalEmployeesProvided && !primaryEmployeeProvided) {
        return failure(
          "primaryEmployeeId is required when updating the task assignment roster",
        );
      }

      let primaryEmployeeId = "";
      let additionalEmployeeIds: string[] = [];
      const rosterUpdateRequested = primaryEmployeeProvided;
      if (rosterUpdateRequested) {
        primaryEmployeeId = String(data.primaryEmployeeId || "").trim();
        if (!primaryEmployeeId) {
          return failure("Primary employee is required when updating task assignments");
        }
        // Match task creation: an omitted/empty additional list means no additional employees.
        additionalEmployeeIds = parseIdArray(data.additionalEmployeeIds);
        const requestedEmployeeIds = [primaryEmployeeId, ...additionalEmployeeIds];
        if (new Set(requestedEmployeeIds).size !== requestedEmployeeIds.length) {
          return failure("The same employee cannot be selected more than once");
        }
        try {
          await getActiveEmployees(requestedEmployeeIds);
        } catch (error: any) {
          return failure(error.message || "One or more selected employees are unavailable");
        }
      }

      if (files.length) {
        task.documents.push(...mapUploadedFiles(files, adminId));
      }
      Object.assign(task, updates);
      await task.save();
      taskSaved = true;

      let assignmentUpdate: any;
      let assignmentSyncWarning: string | undefined;
      if (rosterUpdateRequested) {
        try {
          assignmentUpdate = await this.syncTaskRoster(
            taskId,
            primaryEmployeeId,
            additionalEmployeeIds,
            adminId,
            nextStart,
            nextEnd,
          );
        } catch (_assignmentSyncError) {
          assignmentSyncWarning =
            "Task details were saved, but the assignment roster could not be fully synchronized. Fetch the task details and retry the roster update.";
        }
      } else if (assignmentDatesChanged) {
        try {
          await TaskAssignmentModel.updateMany(
            { taskId: objectId(taskId), isActive: true },
            {
              $set: {
                assignedStartDate: nextStart,
                assignedEndDate: nextEnd,
                assignedStartDateKey: updates.startDateKey,
                assignedEndDateKey: updates.endDateKey,
              },
            },
          );
          await TaskAssignmentModel.updateMany(
            {
              taskId: objectId(taskId),
              isActive: true,
              status: { $in: ["Upcoming", "In Progress"] },
            },
            { $set: { status: hasTaskStarted(nextStart) ? "In Progress" : "Upcoming" } },
          );
        } catch (_assignmentSyncError) {
          assignmentSyncWarning =
            "Task details were saved, but active assignment dates could not be synchronized. Retry the same date update.";
        }
      }

      return success("Task updated successfully", {
        ...sanitizeTask(task),
        ...(assignmentUpdate ? { assignmentUpdate } : {}),
        ...(assignmentSyncWarning ? { assignmentSyncWarning } : {}),
      });
    } catch (error: any) {
      if (!taskSaved) removeUploadedFiles(files);
      return failure("Unable to update task", [error.message]);
    }
  }

  async getAdminEmployeeProfile(employeeId: string, filters: any = {}): Promise<any> {
    try {
      if (!isValidId(employeeId)) return failure("Invalid employee ID");

      const employee = await UserSchema.findOne({
        _id: objectId(employeeId),
        role: "User",
        s_delete: { $ne: 1 },
      })
        .select("name mobile email employeeCode role userRole image panjaythIds s_delete")
        .lean();

      if (!employee) return failure("Active employee not found");

      const panjaythIds = (employee.panjaythIds || [])
        .map((id: any) => String(id))
        .filter((id: string) => isValidId(id))
        .map((id: string) => objectId(id));
      const panjayaths = panjaythIds.length
        ? await panjayathSchema.find({ _id: { $in: panjaythIds }, s_delete: { $ne: 1 } })
            .select("name constituencyId")
            .lean()
        : [];

      const constituencyIds = [...new Set(panjayaths.map((item: any) => String(item.constituencyId)).filter(Boolean))];
      const constituencies = constituencyIds.length
        ? await constituencySchema.find({ _id: { $in: constituencyIds.map(objectId) }, s_delete: { $ne: 1 } })
            .select("name districtId")
            .lean()
        : [];

      const districtIds = [...new Set(constituencies.map((item: any) => String(item.districtId)).filter(Boolean))];
      const districts = districtIds.length
        ? await districtSchema.find({ _id: { $in: districtIds.map(objectId) }, s_delete: { $ne: 1 } })
            .select("name")
            .lean()
        : [];

      const constituencyMap = new Map(constituencies.map((item: any) => [String(item._id), item]));
      const districtMap = new Map(districts.map((item: any) => [String(item._id), item]));
      const assignedPanjayaths = panjayaths.map((panjayath: any) => {
        const constituency: any = constituencyMap.get(String(panjayath.constituencyId)) || null;
        const district: any = constituency ? districtMap.get(String(constituency.districtId)) || null : null;
        return {
          _id: panjayath._id,
          name: panjayath.name,
          constituency: constituency ? {
            _id: constituency._id,
            name: constituency.name,
          } : null,
          district: district ? {
            _id: district._id,
            name: district.name,
          } : null,
        };
      });

      const districtNames = [...new Set(assignedPanjayaths.map((item: any) => item.district?.name).filter(Boolean))];
      const assignments = await TaskAssignmentModel.find({
        employeeId: objectId(employeeId),
        isActive: true,
      }).select("status").lean();
      const statusCounts: Record<string, number> = {
        Upcoming: 0,
        "In Progress": 0,
        Submitted: 0,
        Rejected: 0,
        Completed: 0,
      };
      for (const assignment of assignments as any[]) {
        statusCounts[assignment.status] = (statusCounts[assignment.status] || 0) + 1;
      }

      const profileTaskStatus = String(filters.status || "All").trim();
      const profileTaskStatuses = ["All", "Today", "Completed", "Upcoming", "Rejected"];
      if (!profileTaskStatuses.includes(profileTaskStatus)) {
        return failure("Unsupported profile task status filter");
      }
      const profileTasksResult = await this.listEmployeeTasks(
        employeeId,
        { status: profileTaskStatus, cursor: filters.cursor },
        true,
        false,
      );
      if (profileTasksResult?.status !== 1) return profileTasksResult;
      const profileTasksPayload = Array.isArray(profileTasksResult.data)
        ? profileTasksResult.data[0]
        : profileTasksResult.data;

      return success("Employee profile fetched successfully", {
        employee: {
          _id: employee._id,
          employeeId: String(employee._id),
          employeeCode: employee.employeeCode || null,
          name: employee.name,
          designation: employee.userRole || null,
          mobile: employee.mobile !== undefined && employee.mobile !== null ? String(employee.mobile) : null,
          email: employee.email || null,
          image: employee.image || null,
          role: employee.role,
          userRole: employee.userRole || null,
          panjaythIds: (employee.panjaythIds || []).map((id: any) => String(id)),
          panjayaths: assignedPanjayaths,
          constituencies: constituencies.map((item: any) => ({ _id: item._id, name: item.name })),
          districts: districts.map((item: any) => ({ _id: item._id, name: item.name })),
          districtName: districtNames.length ? districtNames.join(", ") : null,
        },
        taskSummary: {
          employeeCount: assignments.length,
          completedCount: statusCounts.Completed,
          statusCounts,
        },
        profileDataAvailability: {
          emailAvailable: Boolean(employee.email),
          employeeCodeAvailable: Boolean(employee.employeeCode),
          districtAvailable: districtNames.length > 0,
        },
        taskFilter: profileTaskStatus,
        tasks: profileTasksPayload?.tasks || [],
        taskPagination: profileTasksPayload?.pagination || {
          limit: 10,
          nextCursor: null,
          hasNextPage: false,
        },
      });
    } catch (error: any) {
      return failure("Unable to fetch employee profile", [error.message]);
    }
  }

  async listAdminEmployeeTasks(employeeId: string, filters: any = {}): Promise<any> {
    try {
      if (!isValidId(employeeId)) return failure("Invalid employee ID");

      const employeeExists = await UserSchema.exists({
        _id: objectId(employeeId), role: "User", s_delete: { $ne: 1 },
      });
      if (!employeeExists) return failure("Active employee not found");

      // Employee-tab "View Tasks": calendar-driven list for this employee only.
      // A selected dateKey is mandatory; never silently replace a missing selection with today.
      // This endpoint intentionally accepts no status, search, or date-range filters.
      const dateKey = normalizeTaskDateFilter(filters.dateKey);
      if (!dateKey) return failure("dateKey is required and must use YYYY-MM-DD format");

      const dateFilters = {
        dateKey,
        limit: filters.limit,
        cursor: filters.cursor,
      };
      const result = await this.listEmployeeTasks(employeeId, dateFilters, true, true);
      if (result?.status !== 1) return result;

      const payload = Array.isArray(result.data) ? result.data[0] : result.data;
      return success("Employee tasks fetched successfully", {
        dateKey,
        tasks: payload?.tasks || [],
        pagination: payload?.pagination || { limit: 10, nextCursor: null, hasNextPage: false },
      });
    } catch (error: any) {
      return failure("Unable to fetch employee tasks", [error.message]);
    }
  }

  async listEmployeeTasksForDate(employeeId: string, filters: any = {}): Promise<any> {
    try {
      const dateKey = normalizeTaskDateFilter(filters.dateKey);
      if (!dateKey) return failure("dateKey is required and must use YYYY-MM-DD format");

      // Reuse the existing assignment/date matching and cursor implementation.
      // useAssignedDateFilter=true disables status/search/fromDate/toDate filtering.
      const result = await this.listEmployeeTasks(
        employeeId,
        { dateKey, limit: filters.limit, cursor: filters.cursor },
        true,
        true,
      );
      if (result?.status !== 1) return result;

      const payload = Array.isArray(result.data) ? result.data[0] : result.data;
      return success("Your tasks fetched successfully", {
        dateKey,
        tasks: payload?.tasks || [],
        pagination: payload?.pagination || { limit: 10, nextCursor: null, hasNextPage: false },
      });
    } catch (error: any) {
      return failure("Unable to fetch your tasks", [error.message]);
    }
  }

  async listEmployeeTasks(
    employeeId: string,
    filters: any = {},
    includeLatestSubmission = false,
    useAssignedDateFilter = false,
  ): Promise<any> {
    try {
      if (!isValidId(employeeId)) return failure("Invalid employee ID");
      const requestedLimit = Number(filters.limit);
      const limit = useAssignedDateFilter && Number.isFinite(requestedLimit) && requestedLimit > 0
        ? Math.min(100, Math.floor(requestedLimit))
        : 10;
      const selectedDateKey = useAssignedDateFilter
        ? normalizeTaskDateFilter(filters.dateKey)
        : null;
      if (useAssignedDateFilter && !selectedDateKey) return failure("dateKey must use YYYY-MM-DD format");
      // Calendar-date lists (User and Admin employee view) have no status filter.
      // Status filters are used only by the internal admin employee-profile list.
      const status = useAssignedDateFilter ? null : String(filters.status || "All").trim();
      const allowedStatuses = ["All", "Today", "Upcoming", "In Progress", "Submitted", "Completed", "Rejected", "History", "Reassigned"];
      if (!useAssignedDateFilter && !allowedStatuses.includes(status as string)) {
        return failure("Unsupported task status filter");
      }
      if (useAssignedDateFilter || ["All", "Today", "Upcoming", "In Progress"].includes(status as string)) {
        // Keep assignment lifecycle statuses current even though this calendar list
        // deliberately does not filter by status.
        await refreshStartedAssignments(employeeId);
      }

      const isReassignedHistory = !useAssignedDateFilter && (status === "History" || status === "Reassigned");
      const assignmentMatch: any = {
        employeeId: objectId(employeeId),
        isActive: isReassignedHistory ? false : true,
      };
      if (isReassignedHistory) {
        assignmentMatch.status = "Reassigned";
      } else if (!useAssignedDateFilter && ["Upcoming", "In Progress", "Submitted", "Completed", "Rejected"].includes(status as string)) {
        assignmentMatch.status = status;
      }
      const pipeline: any[] = [
        { $match: assignmentMatch },
        { $lookup: { from: "tasks", localField: "taskId", foreignField: "_id", as: "task" } },
        { $unwind: "$task" },
      ];
      const taskMatch: any = {};
      const sortDateField = isReassignedHistory || useAssignedDateFilter
        ? "assignedStartDateKey"
        : "task.startDateKey";
      if (!useAssignedDateFilter && status === "Today") {
        const todayKey = currentTaskDateKey();
        taskMatch["task.startDateKey"] = { $lte: todayKey };
        taskMatch["task.endDateKey"] = { $gte: todayKey };
      }
      if (useAssignedDateFilter && selectedDateKey) {
        // Calendar lists are date-wise, matching the assignment period for this
        // employee rather than querying a general task feed or global task dates.
        taskMatch.assignedStartDateKey = { $lte: selectedDateKey };
        taskMatch.assignedEndDateKey = { $gte: selectedDateKey };
      } else if (!useAssignedDateFilter) {
        // Search remains available to internal task-list callers. Public Task User
        // calendar requests do not accept search or date-range parameters.
        const search = String(filters.search || "").trim();
        if (search) {
          const safeRegex = new RegExp(escapeRegex(search), "i");
          taskMatch.$or = [{ "task.title": safeRegex }, { "task.description": safeRegex }];
        }
      }
      if (Object.keys(taskMatch).length) pipeline.push({ $match: taskMatch });

      if (filters.cursor) {
        const decoded = decodeListCursor(filters.cursor);
        const createdAt = decoded?.createdAt ? new Date(decoded.createdAt) : null;
        if (!decoded || typeof decoded.sortDate !== "string" || !createdAt || Number.isNaN(createdAt.getTime()) || !isValidId(String(decoded._id))) return failure("Invalid task cursor");
        pipeline.push({ $match: { $or: [
          { [sortDateField]: { $lt: decoded.sortDate } },
          { [sortDateField]: decoded.sortDate, created_at: { $lt: createdAt } },
          { [sortDateField]: decoded.sortDate, created_at: createdAt, _id: { $lt: objectId(String(decoded._id)) } },
        ] } });
      }
      pipeline.push({ $sort: { [sortDateField]: -1, created_at: -1, _id: -1 } }, { $limit: limit + 1 });
      if (includeLatestSubmission) {
        pipeline.push(
          { $lookup: { from: "task_submissions", localField: "latestSubmissionId", foreignField: "_id", as: "latestSubmission" } },
          { $unwind: { path: "$latestSubmission", preserveNullAndEmptyArrays: true } },
        );
      }
      pipeline.push({ $project: {
        _id: 0,
        assignment: {
          _id: "$_id", employeeId: "$employeeId", assignmentType: "$assignmentType", status: "$status",
          latestSubmissionId: "$latestSubmissionId", isActive: "$isActive", reassignedAt: "$reassignedAt",
          statusBeforeReassignment: "$statusBeforeReassignment", assignedStartDate: "$assignedStartDate",
          assignedEndDate: "$assignedEndDate", assignedStartDateKey: "$assignedStartDateKey",
          assignedEndDateKey: "$assignedEndDateKey", created_at: "$created_at",
        },
        task: 1,
        ...(includeLatestSubmission ? { latestSubmission: 1 } : {}),
      } });
      const rows = await TaskAssignmentModel.aggregate(pipeline).allowDiskUse(true);
      const hasNextPage = rows.length > limit;
      const selectedRows = hasNextPage ? rows.slice(0, limit) : rows;
      const tasks = selectedRows.map((row: any) => {
        const isHistory = row.assignment.isActive === false && row.assignment.status === "Reassigned";
        const taskData = sanitizeTask(row.task);
        if (isHistory) {
          taskData.startDate = row.assignment.assignedStartDate || taskData.startDate;
          taskData.endDate = row.assignment.assignedEndDate || taskData.endDate;
          taskData.startDateKey = row.assignment.assignedStartDateKey || taskData.startDateKey;
          taskData.endDateKey = row.assignment.assignedEndDateKey || taskData.endDateKey;
          delete taskData.description;
          taskData.documents = [];
        }
        return {
          assignmentId: row.assignment._id, employeeId: row.assignment.employeeId,
          assignmentType: row.assignment.assignmentType, status: row.assignment.status,
          isActive: row.assignment.isActive === true, isHistory,
          canSubmit: row.assignment.isActive === true && ["In Progress", "Rejected"].includes(row.assignment.status),
          latestSubmissionId: row.assignment.latestSubmissionId || null, reassignedAt: row.assignment.reassignedAt || null,
          reassignmentMessage: isHistory ? TASK_TRANSFERRED_MESSAGE : null,
          statusBeforeReassignment: row.assignment.statusBeforeReassignment || null,
          ...(includeLatestSubmission ? { latestSubmission: row.latestSubmission?._id ? sanitizeSubmission(row.latestSubmission) : null } : {}),
          assignedAt: row.assignment.created_at,
          ...taskData,
        };
      });
      const lastRow: any = selectedRows[selectedRows.length - 1];
      const lastTask = lastRow?.task;
      const lastSortDate = isReassignedHistory || useAssignedDateFilter
        ? lastRow?.assignment?.assignedStartDateKey
        : lastTask?.startDateKey;
      const nextCursor = hasNextPage && lastRow ? encodeListCursor({ sortDate: lastSortDate, createdAt: new Date(lastRow.assignment.created_at).toISOString(), _id: String(lastRow.assignment._id) }) : null;
      return success("Your tasks fetched successfully", { tasks, pagination: { limit, nextCursor, hasNextPage } });
    } catch (error: any) {
      return failure("Unable to fetch your tasks", [error.message]);
    }
  }

  async getEmployeeTask(assignmentId: string, employeeId: string): Promise<any> {
    try {
      await refreshStartedAssignments(employeeId);
      if (!isValidId(assignmentId)) return failure("Invalid assignment ID");
      const assignment = await TaskAssignmentModel.findOne({
        _id: objectId(assignmentId),
        employeeId: objectId(employeeId),
        $or: [
          { isActive: true },
          { isActive: false, status: "Reassigned" },
        ],
      }).lean();
      if (!assignment) return failure("Task assignment not found");
      const [task, latestSubmission] = await Promise.all([
        TaskModel.findById(assignment.taskId).lean(),
        assignment.latestSubmissionId
          ? TaskSubmissionModel.findById(assignment.latestSubmissionId).lean()
          : Promise.resolve(null),
      ]);
      if (!task) return failure("Task not found");

      const [assignedBy, createdBy] = await Promise.all([
        UserSchema.findById(assignment.assignedBy).select("name role userRole image").lean(),
        UserSchema.findById(task.createdBy).select("name role userRole image").lean(),
      ]);
      const isHistory = assignment.isActive !== true && assignment.status === "Reassigned";
      // Never include the new roster IDs or any previously stored transfer text
      // in an employee-facing assignment object (including legacy records).
      const employeeAssignment: any = { ...(assignment as any) };
      delete employeeAssignment.reassignedToEmployeeIds;
      delete employeeAssignment.reassignmentMessage;
      const taskData = sanitizeTask(task);
      if (isHistory) {
        taskData.startDate = assignment.assignedStartDate || taskData.startDate;
        taskData.endDate = assignment.assignedEndDate || taskData.endDate;
        taskData.startDateKey = assignment.assignedStartDateKey || taskData.startDateKey;
        taskData.endDateKey = assignment.assignedEndDateKey || taskData.endDateKey;
        // A reassigned user may see a historical assignment summary only.
        // Original task details and documents are no longer accessible.
        delete taskData.description;
        taskData.documents = [];
      }
      return success("Task details fetched successfully", {
        assignment: employeeAssignment,
        task: taskData,
        assignedBy,
        createdBy,
        isHistory,
        canSubmit: !isHistory && ["In Progress", "Rejected"].includes(assignment.status),
        reassignmentMessage: isHistory ? TASK_TRANSFERRED_MESSAGE : null,
        latestSubmission: latestSubmission ? sanitizeSubmission(latestSubmission) : null,
      });
    } catch (error: any) {
      return failure("Unable to fetch task details", [error.message]);
    }
  }

  async submitTask(
    assignmentId: string,
    employeeId: string,
    description: string,
    files: Express.Multer.File[] = []
  ): Promise<any> {
    let createdSubmissionId: any = null;
    try {
      if (!isValidId(assignmentId)) return failure("Invalid assignment ID");
      const completionDescription = String(description || "").trim();
      if (!completionDescription) return failure("Completion description is required");
      if (completionDescription.length > 10000) return failure("Completion description must not exceed 10000 characters");

      const assignment = await TaskAssignmentModel.findOne({
        _id: objectId(assignmentId),
        employeeId: objectId(employeeId),
      });
      if (!assignment) return failure("Task assignment not found");
      if (assignment.isActive !== true || assignment.status === "Reassigned") {
        return failure(TASK_TRANSFERRED_MESSAGE);
      }
      if (!["In Progress", "Rejected"].includes(assignment.status)) {
        return failure("Only in-progress or rejected tasks can be submitted");
      }

      const task = await TaskModel.findById(assignment.taskId);
      if (!task) return failure("Task not found");
      if (!hasTaskStarted(task.startDate)) return failure("This task has not started yet");

      const previousCount = await TaskSubmissionModel.countDocuments({ assignmentId: assignment._id });
      const submission = await TaskSubmissionModel.create({
        taskId: assignment.taskId,
        assignmentId: assignment._id,
        employeeId: objectId(employeeId),
        version: previousCount + 1,
        completionDescription,
        documents: mapUploadedFiles(files, employeeId),
        status: "Submitted",
        submittedAt: new Date(),
      });
      createdSubmissionId = submission._id;

      assignment.status = "Submitted";
      assignment.latestSubmissionId = submission._id;
      await assignment.save();

      return success("Task submitted successfully", sanitizeSubmission(submission));
    } catch (error: any) {
      if (createdSubmissionId) {
        await TaskSubmissionModel.deleteOne({ _id: createdSubmissionId }).catch(() => undefined);
      }
      removeUploadedFiles(files);
      return failure("Unable to submit task", [error.message]);
    }
  }

  async listAssignmentSubmissions(assignmentId: string, requesterId: string, isAdmin: boolean, cursor?: string): Promise<any> {
    try {
      if (!isValidId(assignmentId)) return failure("Invalid assignment ID");
      const assignment = await TaskAssignmentModel.findById(assignmentId).lean();
      if (!assignment) return failure("Task assignment not found");
      const canViewOwnHistory = assignment.isActive === true || (assignment.isActive === false && assignment.status === "Reassigned");
      if (!isAdmin && (String(assignment.employeeId) !== requesterId || !canViewOwnHistory)) return failure("You are not allowed to view these submissions");
      const limit = 10;
      const query: any = { assignmentId: objectId(assignmentId) };
      if (cursor) {
        const decoded = decodeListCursor(cursor);
        if (!decoded || !Number.isInteger(Number(decoded.version)) || !isValidId(String(decoded._id))) return failure("Invalid submission cursor");
        query.$or = [
          { version: { $gt: Number(decoded.version) } },
          { version: Number(decoded.version), _id: { $gt: objectId(String(decoded._id)) } },
        ];
      }
      const rows = await TaskSubmissionModel.find(query).sort({ version: 1, _id: 1 }).limit(limit + 1).lean();
      const hasNextPage = rows.length > limit;
      const submissions = hasNextPage ? rows.slice(0, limit) : rows;
      const reviewerIds = submissions.map((item: any) => item.reviewedBy).filter(Boolean);
      const users = await getUsersByIds(reviewerIds);
      const last: any = submissions[submissions.length - 1];
      const nextCursor = hasNextPage && last ? encodeListCursor({ version: last.version, _id: String(last._id) }) : null;
      return success("Submission history fetched successfully", {
        submissions: submissions.map((item: any) => ({ ...sanitizeSubmission(item), reviewer: item.reviewedBy ? users.get(String(item.reviewedBy)) || null : null })),
        pagination: { limit, nextCursor, hasNextPage },
      });
    } catch (error: any) {
      return failure("Unable to fetch submission history", [error.message]);
    }
  }

  async reviewSubmission(
    assignmentId: string,
    submissionId: string,
    action: string,
    rejectionReason: string,
    adminId: string
  ): Promise<any> {
    try {
      const normalizedAssignmentId = String(assignmentId || "").trim();
      const normalizedSubmissionId = String(submissionId || "").trim();

      if (!isValidId(normalizedAssignmentId)) {
        return failure("Invalid assignment ID. Use the _id from the task assignments array, not the task ID.");
      }
      if (!isValidId(normalizedSubmissionId)) {
        return failure("Invalid submission ID. Send the _id of the latest submission returned by the assignment submission API.");
      }

      const assignment = await TaskAssignmentModel.findById(objectId(normalizedAssignmentId));
      if (!assignment) {
        const taskExists = await TaskModel.exists({ _id: objectId(normalizedAssignmentId) });
        return failure(
          taskExists
            ? "The supplied ID belongs to a task, not an assignment. Use assignments[]._id from GET /task/admin/tasks/:taskId."
            : "Assignment not found. Check the assignmentId in the URL."
        );
      }
      if (assignment.isActive !== true || assignment.status === "Reassigned") {
        return failure("This assignment is no longer active because it was transferred to another employee. It cannot be reviewed.");
      }

      const normalizedAction = String(action || "").trim().toLowerCase();
      if (!normalizedAction) {
        return failure("Action is required. Use completed to approve or rejected to reject the submission.");
      }
      if (!["approve", "approved", "completed", "reject", "rejected"].includes(normalizedAction)) {
        return failure("Action must be completed/approved or rejected.");
      }

      const isReject = normalizedAction === "reject" || normalizedAction === "rejected";
      const normalizedRejectionReason = String(rejectionReason || "").trim();
      if (isReject && !normalizedRejectionReason) {
        return failure("rejectionReason is required when action is rejected.");
      }
      if (!isReject && normalizedRejectionReason) {
        return failure("rejectionReason can only be supplied when action is rejected.");
      }

      const submissionObjectId = objectId(normalizedSubmissionId);
      const submission = await TaskSubmissionModel.findById(submissionObjectId);
      if (!submission) {
        return failure("Submission not found. Refresh the assignment and use the latest submission _id.");
      }
      if (String(submission.assignmentId) !== String(assignment._id)) {
        return failure("This submission does not belong to the assignmentId supplied in the URL. Use the matching assignment and submission IDs.");
      }
      if (
        String(submission.taskId) !== String(assignment.taskId) ||
        String(submission.employeeId) !== String(assignment.employeeId)
      ) {
        return failure("Submission and assignment ownership do not match. Refresh the task details and use the matching IDs.");
      }

      const latestSubmissionId = String(assignment.latestSubmissionId || "").trim();
      if (!latestSubmissionId) {
        return failure("This assignment has no current submission to review. The employee must submit the task again before review.");
      }
      if (normalizedSubmissionId !== latestSubmissionId) {
        return failure("The supplied submissionId is not the latest submission for this assignment. Refresh the assignment and use its latestSubmissionId.");
      }
      if (assignment.status !== "Submitted") {
        return failure(`This assignment is not awaiting review. Current assignment status: ${assignment.status}.`);
      }
      if (submission.status !== "Submitted") {
        return failure(`This submission is not awaiting review. Current submission status: ${submission.status}.`);
      }

      // Only the exact current submission for this active assignment can be reviewed.
      // Reassignment is a separate roster operation handled by updateTask().
      const nextAssignmentStatus = isReject ? "Rejected" : "Completed";
      const updatedAssignment = await TaskAssignmentModel.findOneAndUpdate(
        {
          _id: assignment._id,
          isActive: true,
          status: "Submitted",
          latestSubmissionId: submissionObjectId,
        },
        { $set: { status: nextAssignmentStatus } },
        { new: true }
      );
      if (!updatedAssignment) {
        return failure("The assignment changed while this review was being processed. Refresh the task and review the current submission.");
      }

      const reviewedSubmission = await TaskSubmissionModel.findOneAndUpdate(
        {
          _id: submissionObjectId,
          assignmentId: assignment._id,
          status: "Submitted",
        },
        {
          $set: {
            status: isReject ? "Rejected" : "Approved",
            rejectionReason: isReject ? normalizedRejectionReason : "",
            reviewedBy: objectId(adminId),
            reviewedAt: new Date(),
          },
        },
        { new: true, runValidators: true }
      );

      if (!reviewedSubmission) {
        // Restore the assignment's reviewable state if the submission update lost a race.
        await TaskAssignmentModel.updateOne(
          {
            _id: assignment._id,
            status: nextAssignmentStatus,
            latestSubmissionId: submissionObjectId,
          },
          { $set: { status: "Submitted" } }
        );
        return failure("The submission was already reviewed or changed. Refresh the assignment and use its current latest submission.");
      }

      const successMessage = isReject
        ? "Submission rejected successfully"
        : "Task approved and completed successfully";

      return success(successMessage, {
        assignment: updatedAssignment,
        submission: sanitizeSubmission(reviewedSubmission),
      });
    } catch (error: any) {
      return failure("Unable to review submission", [error.message]);
    }
  }

  async listTaskNotifications(employeeId: string, filters: any = {}): Promise<any> {
    try {
      const limit = 10;
      const query: any = { recipientId: objectId(employeeId) };
      if (filters.unreadOnly === true || String(filters.unreadOnly).toLowerCase() === "true") query.isRead = false;
      if (filters.cursor) {
        const decoded = decodeListCursor(filters.cursor);
        const createdAt = decoded?.createdAt ? new Date(decoded.createdAt) : null;
        if (!decoded || !createdAt || Number.isNaN(createdAt.getTime()) || !isValidId(String(decoded._id))) return failure("Invalid notification cursor");
        query.$or = [
          { created_at: { $lt: createdAt } },
          { created_at: createdAt, _id: { $lt: objectId(String(decoded._id)) } },
        ];
      }
      const [rows, unreadCount] = await Promise.all([
        TaskNotificationModel.find(query).sort({ created_at: -1, _id: -1 }).limit(limit + 1).lean(),
        TaskNotificationModel.countDocuments({ recipientId: objectId(employeeId), isRead: false }),
      ]);
      const hasNextPage = rows.length > limit;
      const notifications = hasNextPage ? rows.slice(0, limit) : rows;
      const last: any = notifications[notifications.length - 1];
      const nextCursor = hasNextPage && last ? encodeListCursor({ createdAt: new Date(last.created_at).toISOString(), _id: String(last._id) }) : null;
      return success("Task notifications fetched successfully", {
        notifications: notifications.map(sanitizeTaskNotification), unreadCount,
        pagination: { limit, nextCursor, hasNextPage },
      });
    } catch (error: any) {
      return failure("Unable to fetch task notifications", [error.message]);
    }
  }

  async markTaskNotificationRead(employeeId: string, notificationId: string): Promise<any> {
    try {
      if (!isValidId(notificationId)) return failure("Invalid notification ID");
      const notification = await TaskNotificationModel.findOneAndUpdate(
        { _id: objectId(notificationId), recipientId: objectId(employeeId) },
        { $set: { isRead: true, readAt: new Date() } },
        { new: true }
      ).lean();
      if (!notification) return failure("Task notification not found");
      return success("Task notification marked as read", sanitizeTaskNotification(notification));
    } catch (error: any) {
      return failure("Unable to update task notification", [error.message]);
    }
  }

  async getDocument(documentId: string, requesterId: string, isAdmin: boolean): Promise<any> {
    try {
      if (!isValidId(documentId)) return { status: 0, message: "Invalid document ID" };
      const id = objectId(documentId);
      const task = await TaskModel.findOne({ "documents._id": id }).lean();
      if (task) {
        if (!isAdmin) {
          const assignment = await TaskAssignmentModel.findOne({
            taskId: task._id,
            employeeId: objectId(requesterId),
            isActive: true,
          }).lean();
          if (!assignment) return { status: 0, message: "You are not allowed to view this document" };
        }
        const document = (task.documents || []).find((item: any) => String(item._id) === documentId);
        return document ? { status: 1, document } : { status: 0, message: "Document not found" };
      }

      const submission = await TaskSubmissionModel.findOne({ "documents._id": id }).lean();
      if (!submission) return { status: 0, message: "Document not found" };
      if (!isAdmin && String(submission.employeeId) !== requesterId) {
        return { status: 0, message: "You are not allowed to view this document" };
      }
      const document = (submission.documents || []).find((item: any) => String(item._id) === documentId);
      return document ? { status: 1, document } : { status: 0, message: "Document not found" };
    } catch (error: any) {
      return { status: 0, message: "Unable to retrieve document", error: error.message };
    }
  }
}
