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
      const requestedStatus = String(filters.status || "All").trim();
      if (["All", "Upcoming", "In Progress"].includes(requestedStatus)) {
        await refreshAllStartedAssignments();
      }
      const page = Math.max(1, Number(filters.page) || 1);
      const limit = Math.min(100, Math.max(1, Number(filters.limit) || 20));
      const query: any = {};

      if (filters.search) {
        const safeSearch = escapeRegex(String(filters.search).trim());
        query.$or = [
          { title: { $regex: safeSearch, $options: "i" } },
          { description: { $regex: safeSearch, $options: "i" } },
        ];
      }
      if (filters.fromDate) {
        const fromDateKey = normalizeTaskDateFilter(String(filters.fromDate));
        if (!fromDateKey) return failure("fromDate must use YYYY-MM-DD format");
        query.endDateKey = { $gte: fromDateKey };
      }
      if (filters.toDate) {
        const toDateKey = normalizeTaskDateFilter(String(filters.toDate));
        if (!toDateKey) return failure("toDate must use YYYY-MM-DD format");
        query.startDateKey = { ...(query.startDateKey || {}), $lte: toDateKey };
      }

      if (filters.fromDate && filters.toDate && String(filters.fromDate) > String(filters.toDate)) {
        return failure("fromDate cannot be after toDate");
      }

      if (filters.status && filters.status !== "All") {
        const matchingTaskIds = await TaskAssignmentModel.distinct("taskId", {
          status: filters.status,
          isActive: true,
        });
        query._id = { $in: matchingTaskIds };
      }

      const [tasks, total] = await Promise.all([
        TaskModel.find(query)
          .sort({ startDateKey: -1, created_at: -1 })
          .skip((page - 1) * limit)
          .limit(limit)
          .lean(),
        TaskModel.countDocuments(query),
      ]);

      const taskIds = tasks.map((task: any) => task._id);
      const assignments = taskIds.length
        ? await TaskAssignmentModel.find({ taskId: { $in: taskIds } }).sort({ created_at: 1 }).lean()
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
        const taskAssignments = assignmentGroups.get(String(task._id)) || [];
        const activeAssignments = taskAssignments.filter((item: any) => item.isActive === true);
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
        return {
          ...sanitizeTask(task),
          createdByUser: users.get(String(task.createdBy)) || null,
          assignments: taskAssignments,
          employeeCount: activeAssignments.length,
          completedCount: statusCounts.Completed,
          statusCounts,
        };
      });

      return success("Tasks fetched successfully", {
        tasks: result,
        pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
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
        assignments: enrichedAssignments,
        employeeCount: activeAssignments.length,
        completedCount: statusCounts.Completed,
        statusCounts,
      });
    } catch (error: any) {
      return failure("Unable to fetch task details", [error.message]);
    }
  }

  async updateTask(taskId: string, data: any, adminId: string, files: Express.Multer.File[] = []): Promise<any> {
    let taskSaved = false;
    try {
      if (!isValidId(taskId)) return failure("Invalid task ID");
      const task = await TaskModel.findById(taskId);
      if (!task) return failure("Task not found");

      const updates: any = {};
      if (data.title !== undefined) {
        const title = String(data.title).trim();
        if (!title || title.length > 200) return failure("Task title is required and must not exceed 200 characters");
        updates.title = title;
      }
      if (data.description !== undefined) {
        const description = String(data.description).trim();
        if (!description || description.length > 10000) return failure("Task description is required and must not exceed 10000 characters");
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
      const assignmentDatesChanged = data.startDate !== undefined || data.endDate !== undefined;

      if (files.length) {
        task.documents.push(...mapUploadedFiles(files, adminId));
      }
      Object.assign(task, updates);
      await task.save();
      taskSaved = true;

      // Keep every active assignment's date snapshot aligned with the task.
      // Otherwise, a later reassignment could preserve a stale date range in
      // the removed employee's History card. Completed/submitted/rejected
      // statuses remain unchanged; only Upcoming/In Progress are recalculated.
      let assignmentSyncWarning: string | undefined;
      if (assignmentDatesChanged) {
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
            }
          );
          await TaskAssignmentModel.updateMany(
            {
              taskId: objectId(taskId),
              isActive: true,
              status: { $in: ["Upcoming", "In Progress"] },
            },
            { $set: { status: hasTaskStarted(nextStart) ? "In Progress" : "Upcoming" } }
          );
        } catch (_assignmentSyncError) {
          // The task has been persisted, so return its success response and a
          // retryable warning rather than asking the controller to delete files
          // now referenced by the saved task.
          assignmentSyncWarning = "Task details were saved, but active assignment dates could not be synchronized. Retry the same date update.";
        }
      }
      return success("Task updated successfully", {
        ...sanitizeTask(task),
        ...(assignmentSyncWarning ? { assignmentSyncWarning } : {}),
      });
    } catch (error: any) {
      // Once the task has been saved, uploaded files are referenced by the
      // task record and must not be deleted even if assignment sync fails.
      if (!taskSaved) removeUploadedFiles(files);
      return failure("Unable to update task", [error.message]);
    }
  }

  async addAssignments(taskId: string, employeeIdsInput: any, adminId: string): Promise<any> {
    try {
      if (!isValidId(taskId)) return failure("Invalid task ID");
      const task = await TaskModel.findById(taskId);
      if (!task) return failure("Task not found");

      const employeeIds = parseIdArray(employeeIdsInput);
      if (!employeeIds.length) return failure("At least one employee ID is required");
      if (new Set(employeeIds).size !== employeeIds.length) return failure("Duplicate employee IDs are not allowed");
      await getActiveEmployees(employeeIds);

      const existing = await TaskAssignmentModel.find({
        taskId: objectId(taskId),
        employeeId: { $in: employeeIds.map(objectId) },
        isActive: true,
      }).select("employeeId").lean();
      if (existing.length) return failure("One or more employees are already assigned to this task");

      const hasPrimary = await TaskAssignmentModel.exists({ taskId: objectId(taskId), assignmentType: "Primary", isActive: true });
      const startStatus = hasTaskStarted(task.startDate) ? "In Progress" : "Upcoming";
      const assignments = await TaskAssignmentModel.insertMany(employeeIds.map((employeeId, index) => ({
        taskId: objectId(taskId),
        employeeId: objectId(employeeId),
        assignmentType: !hasPrimary && index === 0 ? "Primary" : "Additional",
        assignedBy: objectId(adminId),
        status: startStatus,
        assignedStartDate: task.startDate,
        assignedEndDate: task.endDate,
        assignedStartDateKey: task.startDateKey,
        assignedEndDateKey: task.endDateKey,
      })));

      return success("Employees assigned successfully", assignments);
    } catch (error: any) {
      return failure("Unable to assign employees", [error.message]);
    }
  }

  async reassignTask(taskId: string, data: any, adminId: string): Promise<any> {
    try {
      if (!isValidId(taskId)) return failure("Invalid task ID");
      const task = await TaskModel.findById(taskId);
      if (!task) return failure("Task not found");

      if (!data.startDate || !data.endDate || !String(data.primaryEmployeeId || "").trim()) {
        return failure("Start date, end date and primary employee are required for task reassignment");
      }
      if (!Array.isArray(data.additionalEmployeeIds)) {
        return failure("additionalEmployeeIds must be an array. Send an empty array when no additional employees are selected");
      }
      const startDateKeyInput = normalizeTaskDateFilter(String(data.startDate));
      const endDateKeyInput = normalizeTaskDateFilter(String(data.endDate));
      if (!startDateKeyInput || !endDateKeyInput) {
        return failure("Start date and end date must use the YYYY-MM-DD format");
      }
      const nextStartDate = new Date(`${startDateKeyInput}T00:00:00.000Z`);
      const nextEndDate = new Date(`${endDateKeyInput}T00:00:00.000Z`);
      if (nextEndDate < nextStartDate) {
        return failure("End date cannot be before start date");
      }

      const primaryEmployeeId = String(data.primaryEmployeeId).trim();
      const additionalEmployeeIds = parseIdArray(data.additionalEmployeeIds);
      const requestedEmployeeIds = [primaryEmployeeId, ...additionalEmployeeIds];
      if (new Set(requestedEmployeeIds).size !== requestedEmployeeIds.length) {
        return failure("The same employee cannot be selected more than once");
      }

      await getActiveEmployees(requestedEmployeeIds);
      const currentAssignments = await TaskAssignmentModel.find({
        taskId: objectId(taskId),
        isActive: true,
      }).lean();
      const currentByEmployee = new Map(currentAssignments.map((assignment: any) => [String(assignment.employeeId), assignment]));
      const requestedSet = new Set(requestedEmployeeIds);
      const removedAssignments = currentAssignments.filter((assignment: any) => !requestedSet.has(String(assignment.employeeId)));
      const retainedAssignments = currentAssignments.filter((assignment: any) => requestedSet.has(String(assignment.employeeId)));
      const newEmployeeIds = requestedEmployeeIds.filter((employeeId) => !currentByEmployee.has(employeeId));

      const nextStartDateKey = taskDateToIstDateKey(nextStartDate);
      const nextEndDateKey = taskDateToIstDateKey(nextEndDate);
      const nextActiveStatus = hasTaskStarted(nextStartDate) ? "In Progress" : "Upcoming";
      const reassignedAt = new Date();
      // Retain old records for history. Removed employees become inactive and
      // cannot submit because submission still requires isActive=true.
      for (const assignment of removedAssignments as any[]) {
        const oldStartDate = assignment.assignedStartDate || task.startDate;
        const oldEndDate = assignment.assignedEndDate || task.endDate;
        await TaskAssignmentModel.updateOne(
          { _id: assignment._id, isActive: true },
          {
            $set: {
              isActive: false,
              status: "Reassigned",
              statusBeforeReassignment: assignment.status,
              assignedStartDate: oldStartDate,
              assignedEndDate: oldEndDate,
              assignedStartDateKey: assignment.assignedStartDateKey || task.startDateKey,
              assignedEndDateKey: assignment.assignedEndDateKey || task.endDateKey,
              reassignedAt,
              reassignedBy: objectId(adminId),
              reassignmentMessage: TASK_TRANSFERRED_MESSAGE,
            },
          }
        );
      }

      // Demote the current active primary before promoting the selected primary,
      // respecting the partial unique index on one active Primary per task.
      await TaskAssignmentModel.updateMany(
        { taskId: objectId(taskId), isActive: true },
        { $set: { assignmentType: "Additional" } }
      );

      for (const assignment of retainedAssignments as any[]) {
        const shouldResetStatus = ["Upcoming", "In Progress"].includes(assignment.status);
        await TaskAssignmentModel.updateOne(
          { _id: assignment._id, isActive: true },
          {
            $set: {
              assignmentType: "Additional",
              assignedStartDate: nextStartDate,
              assignedEndDate: nextEndDate,
              assignedStartDateKey: nextStartDateKey,
              assignedEndDateKey: nextEndDateKey,
              ...(shouldResetStatus ? { status: nextActiveStatus } : {}),
            },
          }
        );
      }

      const createdAssignments = newEmployeeIds.length
        ? await TaskAssignmentModel.insertMany(newEmployeeIds.map((employeeId) => ({
            taskId: objectId(taskId),
            employeeId: objectId(employeeId),
            assignmentType: "Additional",
            assignedBy: objectId(adminId),
            status: nextActiveStatus,
            assignedStartDate: nextStartDate,
            assignedEndDate: nextEndDate,
            assignedStartDateKey: nextStartDateKey,
            assignedEndDateKey: nextEndDateKey,
          })))
        : [];

      const primaryAssignment = await TaskAssignmentModel.findOneAndUpdate(
        { taskId: objectId(taskId), employeeId: objectId(primaryEmployeeId), isActive: true },
        { $set: { assignmentType: "Primary" } },
        { new: true }
      );
      if (!primaryAssignment) {
        return failure("Unable to set the selected primary employee for this task");
      }

      task.startDate = nextStartDate;
      task.endDate = nextEndDate;
      task.startDateKey = nextStartDateKey;
      task.endDateKey = nextEndDateKey;
      await task.save();

      let notificationsCreated = 0;
      let notificationWarning: string | undefined;
      if (removedAssignments.length) {
        try {
          await TaskNotificationModel.insertMany((removedAssignments as any[]).map((assignment: any) => ({
            recipientId: assignment.employeeId,
            taskId: objectId(taskId),
            assignmentId: assignment._id,
            type: "TASK_TRANSFERRED",
            title: "Task transferred",
            message: TASK_TRANSFERRED_MESSAGE,
            metadata: {},
          })));
          notificationsCreated = removedAssignments.length;
        } catch (notificationError: any) {
          notificationWarning = "Task reassignment was saved, but one or more in-app notifications could not be created";
          
        }
      }

      const finalAssignments = await TaskAssignmentModel.find({ taskId: objectId(taskId) }).sort({ created_at: 1 }).lean();
      const users = await getUsersByIds(finalAssignments.map((item: any) => item.employeeId));
      return success("Task reassigned successfully", {
        task: sanitizeTask(task),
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
      });
    } catch (error: any) {
      return failure("Unable to reassign task", [error.message]);
    }
  }

  async reassignEmployee(assignmentId: string, adminId: string, revisionReason = ""): Promise<any> {
    try {
      if (!isValidId(assignmentId)) return failure("Invalid assignment ID");

      const assignment = await TaskAssignmentModel.findOne({
        _id: objectId(assignmentId),
        isActive: true,
      });
      if (!assignment) return failure("Active task assignment not found");
      if (assignment.status !== "Submitted" || !assignment.latestSubmissionId) {
        return failure("Only a submitted task can be reassigned for revision");
      }

      const task = await TaskModel.findById(assignment.taskId).select("_id");
      if (!task) return failure("Task not found");

      const submission = await TaskSubmissionModel.findOne({
        _id: assignment.latestSubmissionId,
        assignmentId: assignment._id,
        employeeId: assignment.employeeId,
        status: "Submitted",
      });
      if (!submission) return failure("The latest submitted work is no longer awaiting review");

      const updatedAssignment = await TaskAssignmentModel.findOneAndUpdate(
        {
          _id: assignment._id,
          employeeId: assignment.employeeId,
          isActive: true,
          status: "Submitted",
          latestSubmissionId: submission._id,
        },
        { $set: { status: "In Progress" } },
        { new: true }
      );
      if (!updatedAssignment) {
        return failure("This assignment has already changed and cannot be reassigned now");
      }

      const updatedSubmission = await TaskSubmissionModel.findOneAndUpdate(
        {
          _id: submission._id,
          assignmentId: assignment._id,
          employeeId: assignment.employeeId,
          status: "Submitted",
        },
        {
          $set: {
            status: "Revision Requested",
            revisionReason: String(revisionReason || "").trim(),
            reviewedBy: objectId(adminId),
            reviewedAt: new Date(),
          },
        },
        { new: true, runValidators: true }
      );

      if (!updatedSubmission) {
        await TaskAssignmentModel.updateOne(
          {
            _id: assignment._id,
            employeeId: assignment.employeeId,
            isActive: true,
            status: "In Progress",
            latestSubmissionId: submission._id,
          },
          { $set: { status: "Submitted" } }
        );
        return failure("This submission has already been reviewed");
      }

      return success("Task sent back to the same employee for revision", {
        assignment: updatedAssignment,
        submission: sanitizeSubmission(updatedSubmission),
      });
    } catch (error: any) {
      return failure("Unable to reassign task for revision", [error.message]);
    }
  }

  async getAdminEmployeeProfile(employeeId: string): Promise<any> {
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
      }).select("status latestSubmissionId").lean();
      const latestSubmissionIds = assignments.map((item: any) => item.latestSubmissionId).filter(Boolean);
      const revisionRequestedCount = latestSubmissionIds.length
        ? await TaskSubmissionModel.countDocuments({
            _id: { $in: latestSubmissionIds },
            employeeId: objectId(employeeId),
            status: "Revision Requested",
          })
        : 0;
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
          revisionRequestedCount,
          statusCounts,
        },
        profileDataAvailability: {
          emailAvailable: Boolean(employee.email),
          employeeCodeAvailable: Boolean(employee.employeeCode),
          districtAvailable: districtNames.length > 0,
        },
      });
    } catch (error: any) {
      return failure("Unable to fetch employee profile", [error.message]);
    }
  }

  async listAdminEmployeeTasks(employeeId: string, filters: any = {}): Promise<any> {
    try {
      if (!isValidId(employeeId)) return failure("Invalid employee ID");
      const employee = await UserSchema.findOne({
        _id: objectId(employeeId), role: "User", s_delete: { $ne: 1 },
      }).select("_id name mobile userRole image employeeCode").lean();
      if (!employee) return failure("Active employee not found");

      const result = await this.listEmployeeTasks(employeeId, filters, true);
      if (result?.status !== 1) return result;
      const payload = Array.isArray(result.data) ? result.data[0] : result.data;
      return success("Employee tasks fetched successfully", {
        ...payload,
        status: String(filters.status || "All"),
        employee: {
          _id: employee._id,
          employeeCode: employee.employeeCode || null,
          name: employee.name,
          designation: employee.userRole || null,
          mobile: employee.mobile !== undefined && employee.mobile !== null ? String(employee.mobile) : null,
          image: employee.image || null,
        },
      });
    } catch (error: any) {
      return failure("Unable to fetch employee tasks", [error.message]);
    }
  }

  async listEmployeeTasks(employeeId: string, filters: any = {}, includeLatestSubmission = false): Promise<any> {
    try {
      if (!isValidId(employeeId)) return failure("Invalid employee ID");
      const limit = 10;
      const status = String(filters.status || "All").trim();
      const allowedStatuses = ["All", "Today", "Upcoming", "In Progress", "Submitted", "Completed", "Rejected", "Re-assign", "Reassign", "History", "Reassigned"];
      if (!allowedStatuses.includes(status)) return failure("Unsupported task status filter");
      if (["All", "Today", "Upcoming", "In Progress"].includes(status)) await refreshStartedAssignments(employeeId);

      const isReassignedHistory = status === "History" || status === "Reassigned";
      const assignmentMatch: any = { employeeId: objectId(employeeId), isActive: isReassignedHistory ? false : true };
      if (isReassignedHistory) assignmentMatch.status = "Reassigned";
      else if (["Upcoming", "In Progress", "Submitted", "Completed", "Rejected"].includes(status)) assignmentMatch.status = status;
      if (status === "Re-assign" || status === "Reassign") {
        assignmentMatch.status = "In Progress";
        const revisionRows = await TaskSubmissionModel.find({ employeeId: objectId(employeeId), status: "Revision Requested" }).select("_id").lean();
        const revisionIds = revisionRows.map((item: any) => item._id);
        if (!revisionIds.length) return success("Your tasks fetched successfully", { tasks: [], pagination: { limit, nextCursor: null, hasNextPage: false } });
        assignmentMatch.latestSubmissionId = { $in: revisionIds };
      }

      const pipeline: any[] = [
        { $match: assignmentMatch },
        { $lookup: { from: "tasks", localField: "taskId", foreignField: "_id", as: "task" } },
        { $unwind: "$task" },
      ];
      const taskMatch: any = {};
      const sortDateField = isReassignedHistory ? "assignedStartDateKey" : "task.startDateKey";
      if (status === "Today") {
        const todayKey = currentTaskDateKey();
        taskMatch["task.startDateKey"] = { $lte: todayKey };
        taskMatch["task.endDateKey"] = { $gte: todayKey };
      }
      if (filters.fromDate) {
        const fromDateKey = normalizeTaskDateFilter(String(filters.fromDate));
        if (!fromDateKey) return failure("fromDate must use YYYY-MM-DD format");
        const existingEndRange = taskMatch[isReassignedHistory ? "assignedEndDateKey" : "task.endDateKey"] || {};
        taskMatch[isReassignedHistory ? "assignedEndDateKey" : "task.endDateKey"] = { ...existingEndRange, $gte: existingEndRange.$gte && existingEndRange.$gte > fromDateKey ? existingEndRange.$gte : fromDateKey };
      }
      if (filters.toDate) {
        const toDateKey = normalizeTaskDateFilter(String(filters.toDate));
        if (!toDateKey) return failure("toDate must use YYYY-MM-DD format");
        const existingStartRange = taskMatch[isReassignedHistory ? "assignedStartDateKey" : "task.startDateKey"] || {};
        taskMatch[isReassignedHistory ? "assignedStartDateKey" : "task.startDateKey"] = { ...existingStartRange, $lte: existingStartRange.$lte && existingStartRange.$lte < toDateKey ? existingStartRange.$lte : toDateKey };
      }
      const search = String(filters.search || "").trim();
      if (search) {
        const safeRegex = new RegExp(escapeRegex(search), "i");
        taskMatch.$or = [{ "task.title": safeRegex }, { "task.description": safeRegex }];
      }
      if (filters.fromDate && filters.toDate && String(filters.fromDate) > String(filters.toDate)) return failure("fromDate cannot be after toDate");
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
      const lastSortDate = isReassignedHistory ? lastRow?.assignment?.assignedStartDateKey : lastTask?.startDateKey;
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
      if (!isValidId(assignmentId) || !isValidId(submissionId)) return failure("Invalid assignment or submission ID");
      const normalizedAction = String(action || "").trim().toLowerCase();
      if (!["approve", "approved", "reject", "rejected"].includes(normalizedAction)) {
        return failure("Action must be approve or reject");
      }
      const isReject = normalizedAction === "reject" || normalizedAction === "rejected";
      if (isReject && !String(rejectionReason || "").trim()) {
        return failure("Rejection reason is required");
      }

      const assignment = await TaskAssignmentModel.findOne({ _id: objectId(assignmentId), isActive: true });
      if (!assignment) return failure("Active task assignment not found");
      if (String(assignment.latestSubmissionId || "") !== submissionId) {
        return failure("Only the latest submission can be reviewed");
      }
      if (assignment.status !== "Submitted") return failure("This task assignment is not awaiting review");

      const submission = await TaskSubmissionModel.findOne({
        _id: objectId(submissionId),
        assignmentId: assignment._id,
      });
      if (!submission || submission.status !== "Submitted") return failure("Submission not found or already reviewed");

      const nextAssignmentStatus = isReject ? "Rejected" : "Completed";
      const updatedAssignment = await TaskAssignmentModel.findOneAndUpdate(
        {
          _id: assignment._id,
          status: "Submitted",
          latestSubmissionId: objectId(submissionId),
        },
        { $set: { status: nextAssignmentStatus } },
        { new: true }
      );
      if (!updatedAssignment) return failure("This assignment has already been reviewed");

      const reviewedSubmission = await TaskSubmissionModel.findOneAndUpdate(
        {
          _id: objectId(submissionId),
          assignmentId: assignment._id,
          status: "Submitted",
        },
        {
          $set: {
            status: isReject ? "Rejected" : "Approved",
            rejectionReason: isReject ? String(rejectionReason).trim() : "",
            reviewedBy: objectId(adminId),
            reviewedAt: new Date(),
          },
        },
        { new: true, runValidators: true }
      );
      if (!reviewedSubmission) {
        await TaskAssignmentModel.updateOne(
          { _id: assignment._id, status: nextAssignmentStatus, latestSubmissionId: objectId(submissionId) },
          { $set: { status: "Submitted" } }
        );
        return failure("This submission has already been reviewed");
      }

      return success(isReject ? "Submission rejected successfully" : "Task approved and completed successfully", {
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
