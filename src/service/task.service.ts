import fs from "node:fs";
import path from "node:path";
import mongoose from "mongoose";
import { UserSchema } from "../model/user.schema.js";
import { TaskModel } from "../model/task.schema.js";
import { TaskAssignmentModel } from "../model/taskAssignment.schema.js";
import { TaskSubmissionModel } from "../model/taskSubmission.schema.js";
import { TaskAssignmentHistoryModel } from "../model/taskAssignmentHistory.schema.js";
import { TaskNotificationModel } from "../model/taskNotification.schema.js";
import { AttendanceModel } from "../model/attendance.schema.js";
import panjayathSchema from "../model/panjayath.schema.js";
import constituencySchema from "../model/constituency.schema.js";
import districtSchema from "../model/district.schema.js";
import { isValidDateKey, taskDateToIstDateKey } from "../helper/istDate.js";
import { getApiBaseUrl } from "../helper/apiBaseUrl.js";
import { decodeListCursor, encodeListCursor } from "../helper/cursorPagination.js";
import { reconcileTaskAssignmentCutoffs } from "./taskAssignmentCutoff.service.js";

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

const recordAssignmentHistoryEvent = async (input: {
  taskId: any;
  assignmentId?: any;
  employeeId?: any;
  status: "Task Created" | "Task Updated" | "Assigned" | "In Progress" | "Pending" | "Submitted" | "Rejected" | "Reassigned" | "Transferred" | "Completed" | "Task Completed";
  timestamp?: Date;
  startDate?: Date;
  endDate?: Date;
  assignedTo?: Array<{
    employeeId: any;
    assignmentId: any;
    name?: string | null;
    assignmentType: "Primary" | "Additional";
    startDate: Date;
    endDate: Date;
  }>;
  employees?: Array<{ employeeId: any; assignmentId: any; name?: string | null; assignmentType: "Primary" | "Additional" }>;
  reassignedTo?: Array<{
    employeeId: any;
    assignmentId: any;
    name?: string | null;
    assignmentType: "Primary" | "Additional";
    startDate: Date;
    endDate: Date;
  }>;
  reason?: string | null;
  performedBy?: any;
  actorType?: "Admin" | "Employee" | "System";
  details?: Record<string, unknown>;
  sourceId?: any;
  eventKey?: string;
}): Promise<any> => {
  const eventKey = input.eventKey || `${input.status.toLowerCase().replace(/\s+/g, "-")}:${String(input.assignmentId || input.taskId)}:${new mongoose.Types.ObjectId().toString()}`;
  const update: Record<string, any> = {
    $setOnInsert: {
      taskId: input.taskId,
      ...(input.assignmentId ? { assignmentId: input.assignmentId } : {}),
      ...(input.employeeId ? { employeeId: input.employeeId } : {}),
      status: input.status,
      timestamp: input.timestamp || new Date(),
      ...(input.startDate ? { startDate: input.startDate } : {}),
      ...(input.endDate ? { endDate: input.endDate } : {}),
      ...(input.reason ? { reason: String(input.reason).trim().slice(0, 1000) } : {}),
      ...(input.performedBy ? { performedBy: input.performedBy } : {}),
      ...(input.actorType ? { actorType: input.actorType } : {}),
      ...(input.details ? { details: input.details } : {}),
      ...(input.sourceId ? { sourceId: input.sourceId } : {}),
      eventKey,
    },
  };

  // Recipient snapshots are authoritative data from the reassignment operation.
  // Unlike the rest of the event's initial fields, they must also repair an
  // existing event created earlier without reassignedTo.
  if (input.assignedTo !== undefined || input.reassignedTo !== undefined || input.employees !== undefined) {
    update.$set = {
      ...(input.assignedTo !== undefined ? { assignedTo: input.assignedTo } : {}),
      ...(input.reassignedTo !== undefined ? { reassignedTo: input.reassignedTo } : {}),
      ...(input.employees !== undefined ? { employees: input.employees } : {}),
    };
  }

  await TaskAssignmentHistoryModel.updateOne({ eventKey }, update, { upsert: true });
  return eventKey;
};

/**
 * Reconstruct the employee roster that followed an older Reassigned/Transferred
 * event. This is a best-effort backfill from assignment records: it includes
 * employees active at that time, employees removed only by a later transfer,
 * and assignment rows created in the same admin operation.
 */
const buildReassignmentRecipientSnapshots = (
  sourceAssignment: any,
  taskAssignments: any[],
  task: any,
  transferTimestampOverride?: Date | string,
): Array<{
  employeeId: any;
  assignmentId: any;
  name?: string | null;
  assignmentType: "Primary" | "Additional";
  startDate: Date;
  endDate: Date;
}> => {
  const transferAtValue = transferTimestampOverride || sourceAssignment.reassignedAt || sourceAssignment.updated_at;
  const transferAt = transferAtValue ? new Date(transferAtValue).getTime() : NaN;
  if (!Number.isFinite(transferAt)) return [];

  const adminId = sourceAssignment.reassignedBy ? String(sourceAssignment.reassignedBy) : "";
  const toSnapshot = (recipient: any) => {
    const startValue = recipient.assignedStartDate || task?.startDate;
    const endValue = recipient.assignedEndDate || task?.endDate;
    if (!startValue || !endValue) return null;
    const startDate = new Date(startValue);
    const endDate = new Date(endValue);
    if (Number.isNaN(startDate.getTime()) || Number.isNaN(endDate.getTime())) return null;
    return {
      employeeId: recipient.employeeId,
      assignmentId: recipient._id,
      assignmentType: recipient.assignmentType as "Primary" | "Additional",
      startDate,
      endDate,
    };
  };

  // Rebuild the roster that existed immediately after this action. Include
  // assignments already active at that time, employees removed only by a later
  // transfer, and assignments inserted in the same reassignment request.
  // The source employee is included for a same-employee Reassigned event, but
  // excluded for a Transferred event.
  const roster = taskAssignments.filter((candidate: any) => {
    if (String(candidate.taskId) !== String(sourceAssignment.taskId)) return false;
    const createdAt = candidate.created_at ? new Date(candidate.created_at).getTime() : NaN;
    if (!Number.isFinite(createdAt) || createdAt > transferAt + 5000) return false;

    const isSource = String(candidate._id) === String(sourceAssignment._id);
    if (isSource) {
      return sourceAssignment.status === "Reassigned" && sourceAssignment.isActive === true;
    }

    if (candidate.isActive === true) return true;

    const laterRemovalAt = candidate.reassignedAt ? new Date(candidate.reassignedAt).getTime() : NaN;
    if (Number.isFinite(laterRemovalAt) && laterRemovalAt > transferAt) return true;

    // New recipient assignment rows are created by the same admin in the
    // transfer operation immediately after the source assignment is updated.
    return Boolean(
      adminId && candidate.assignedBy && String(candidate.assignedBy) === adminId &&
      createdAt >= transferAt - 5000 && createdAt <= transferAt + 5000
    );
  });

  const unique = new Map<string, any>();
  for (const recipient of roster) unique.set(String(recipient._id), recipient);
  return [...unique.values()]
    .sort((left: any, right: any) => {
      if (left.assignmentType !== right.assignmentType) return left.assignmentType === "Primary" ? -1 : 1;
      return new Date(left.created_at || 0).getTime() - new Date(right.created_at || 0).getTime();
    })
    .map(toSnapshot)
    .filter(Boolean) as Array<{
      employeeId: any;
      assignmentId: any;
      assignmentType: "Primary" | "Additional";
      startDate: Date;
      endDate: Date;
    }>;
};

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

const buildAssignmentSnapshots = async (
  assignmentRows: any[],
  task?: any,
): Promise<Array<{
  employeeId: any;
  assignmentId: any;
  name: string | null;
  assignmentType: "Primary" | "Additional";
  startDate: Date;
  endDate: Date;
}>> => {
  if (!assignmentRows.length) return [];
  const users = await getUsersByIds(assignmentRows.map((row: any) => row.employeeId));
  return assignmentRows
    .slice()
    .sort((left: any, right: any) => {
      if (left.assignmentType !== right.assignmentType) return left.assignmentType === "Primary" ? -1 : 1;
      return String(left.employeeId).localeCompare(String(right.employeeId));
    })
    .map((row: any) => ({
      employeeId: row.employeeId,
      assignmentId: row._id,
      name: users.get(String(row.employeeId))?.name || null,
      assignmentType: row.assignmentType as "Primary" | "Additional",
      startDate: new Date(row.assignedStartDate || task?.startDate),
      endDate: new Date(row.assignedEndDate || task?.endDate),
    }))
    .filter((row: any) =>
      !Number.isNaN(row.startDate.getTime()) && !Number.isNaN(row.endDate.getTime())
    );
};

const transitionStartedAssignments = async (startedRows: any[]): Promise<void> => {
  for (const row of startedRows) {
    if (row.status !== "Upcoming") continue;
    const startDate = row.assignedStartDate || row.startedTask?.startDate;
    const startDateKey = row.assignedStartDateKey || row.startedTask?.startDateKey || (startDate ? taskDateToIstDateKey(new Date(startDate)) : null);
    if (!startDateKey) continue;
    const attendanceRows = await AttendanceModel.find({
      employeeId: row.employeeId,
      dateKey: { $gte: startDateKey, $lte: currentTaskDateKey() },
    }).select("dateKey sessions").sort({ dateKey: 1 }).lean() as any[];
    const firstClockInAt = attendanceRows
      .flatMap((attendance: any) => (attendance.sessions || []).map((session: any) => Number(session.clockInAt) || 0))
      .filter((value: number) => value > 0 && (!row.created_at || value >= new Date(row.created_at).getTime()))
      .sort((a: number, b: number) => a - b)[0];
    if (!firstClockInAt) continue;
    const assignment = await TaskAssignmentModel.findOneAndUpdate(
      { _id: row._id, status: "Upcoming", isActive: true },
      { $set: { status: "In Progress" } },
      { new: true },
    ).lean();
    if (!assignment) continue;
    const start = assignment.assignedStartDate || row.startedTask?.startDate || undefined;
    const end = assignment.assignedEndDate || row.startedTask?.endDate || undefined;
    await recordAssignmentHistoryEvent({
      taskId: assignment.taskId,
      assignmentId: assignment._id,
      employeeId: assignment.employeeId,
      status: "In Progress",
      timestamp: new Date(firstClockInAt),
      ...(start ? { startDate: new Date(start) } : {}),
      ...(end ? { endDate: new Date(end) } : {}),
      actorType: "System",
      details: { previousStatus: "Upcoming", currentStatus: "In Progress", trigger: "first_clock_in", clockInAt: firstClockInAt },
      eventKey: `assignment:${String(assignment._id)}:started`,
    });
    const taskAssignments = await TaskAssignmentModel.find({ taskId: assignment.taskId, isActive: true, status: "In Progress" }).lean();
    const users = await getUsersByIds(taskAssignments.map((item: any) => item.employeeId));
    await recordAssignmentHistoryEvent({
      taskId: assignment.taskId,
      status: "In Progress",
      timestamp: new Date(firstClockInAt),
      employees: taskAssignments.map((item: any) => ({ employeeId: item.employeeId, assignmentId: item._id, name: users.get(String(item.employeeId))?.name || null, assignmentType: item.assignmentType })),
      actorType: "System",
      details: { employeeCount: taskAssignments.length, trigger: "first_clock_in" },
      eventKey: `task:${String(assignment.taskId)}:in-progress`,
    });
  }
};

const refreshStartedAssignments = async (employeeId: string): Promise<void> => {
  await reconcileTaskAssignmentCutoffs();
  const todayKey = currentTaskDateKey();
  const startedRows = await TaskAssignmentModel.aggregate([
    { $match: { employeeId: objectId(employeeId), isActive: true, status: { $in: ["Upcoming", "In Progress"] } } },
    {
      $lookup: {
        from: "tasks",
        let: { assignedTaskId: "$taskId", assignmentStartDateKey: "$assignedStartDateKey" },
        pipeline: [
          { $match: { $expr: { $eq: ["$_id", "$$assignedTaskId"] } } },
          { $match: { $expr: { $lte: [{ $ifNull: ["$$assignmentStartDateKey", "$startDateKey"] }, todayKey] } } },
          { $project: { _id: 1, startDate: 1, endDate: 1, startDateKey: 1, endDateKey: 1 } },
        ],
        as: "startedTask",
      },
    },
    { $match: { "startedTask.0": { $exists: true } } },
    { $project: { _id: 1, taskId: 1, employeeId: 1, status: 1, created_at: 1, assignedStartDate: 1, assignedEndDate: 1, assignedStartDateKey: 1, startedTask: { $arrayElemAt: ["$startedTask", 0] } } },
  ]);
  await transitionStartedAssignments(startedRows);
};

const refreshAllStartedAssignments = async (): Promise<void> => {
  await reconcileTaskAssignmentCutoffs();
  const todayKey = currentTaskDateKey();
  const startedRows = await TaskAssignmentModel.aggregate([
    { $match: { isActive: true, status: { $in: ["Upcoming", "In Progress"] } } },
    {
      $lookup: {
        from: "tasks",
        let: { assignedTaskId: "$taskId", assignmentStartDateKey: "$assignedStartDateKey" },
        pipeline: [
          { $match: { $expr: { $eq: ["$_id", "$$assignedTaskId"] } } },
          { $match: { $expr: { $lte: [{ $ifNull: ["$$assignmentStartDateKey", "$startDateKey"] }, todayKey] } } },
          { $project: { _id: 1, startDate: 1, endDate: 1, startDateKey: 1, endDateKey: 1 } },
        ],
        as: "startedTask",
      },
    },
    { $match: { "startedTask.0": { $exists: true } } },
    { $project: { _id: 1, taskId: 1, employeeId: 1, status: 1, created_at: 1, assignedStartDate: 1, assignedEndDate: 1, assignedStartDateKey: 1, startedTask: { $arrayElemAt: ["$startedTask", 0] } } },
  ]);
  await transitionStartedAssignments(startedRows);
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
      // Task creation and its initial assignment are one operation. Use one
      // timestamp so the Assigned history event does not appear later than
      // Task Created because assignment rows were inserted afterward.
      const taskCreatedAt = task.created_at ? new Date(task.created_at) : new Date();

      const createdAssignments = await TaskAssignmentModel.insertMany([
        {
          taskId: task._id,
          employeeId: objectId(primaryEmployeeId),
          assignmentType: "Primary",
          assignedBy: objectId(adminId),
          status: "Upcoming",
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
          status: "Upcoming",
          assignedStartDate: startDate,
          assignedEndDate: endDate,
          assignedStartDateKey: taskDateToIstDateKey(startDate),
          assignedEndDateKey: taskDateToIstDateKey(endDate),
        })),
      ]);

      await recordAssignmentHistoryEvent({
        taskId: task._id,
        status: "Task Created",
        timestamp: taskCreatedAt,
        performedBy: objectId(adminId),
        actorType: "Admin",
        details: {
          title,
          startDate: startDate.getTime(),
          endDate: endDate.getTime(),
          employeeCount: createdAssignments.length,
        },
        eventKey: `task:${String(task._id)}:created`,
      });

      // The admin timeline gets one task-level Assigned card containing the
      // complete initial roster. Individual assignment events are still stored
      // below for each employee's assignment-specific history.
      const initialAssignedTo = await buildAssignmentSnapshots(createdAssignments, task);
      await recordAssignmentHistoryEvent({
        taskId: task._id,
        status: "Assigned",
        timestamp: taskCreatedAt,
        startDate,
        endDate,
        assignedTo: initialAssignedTo,
        performedBy: objectId(adminId),
        actorType: "Admin",
        details: { employeeCount: initialAssignedTo.length },
        eventKey: `task:${String(task._id)}:initial-assigned`,
      });

      await Promise.all(createdAssignments.flatMap((assignment: any) => {
        const initialEvents = [recordAssignmentHistoryEvent({
          taskId: task._id,
          assignmentId: assignment._id,
          employeeId: assignment.employeeId,
          status: "Assigned",
          timestamp: taskCreatedAt,
          startDate: assignment.assignedStartDate,
          endDate: assignment.assignedEndDate,
          performedBy: objectId(adminId),
          actorType: "Admin",
          details: { assignmentType: assignment.assignmentType, currentStatus: assignment.status },
          eventKey: `assignment:${String(assignment._id)}:assigned`,
        })];
        return initialEvents;
      }));

      return success("Task created and assigned successfully", {
        task: sanitizeTask(task),
        assignments: await TaskAssignmentModel.find({ taskId: task._id }).lean(),
      });
    } catch (error: any) {
      if (createdTaskId) {
        await TaskAssignmentHistoryModel.deleteMany({ taskId: createdTaskId }).catch(() => undefined);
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

  async listAllAdminTasks(filters: any = {}): Promise<any> {
    try {
      await refreshAllStartedAssignments();

      const hasMonth = filters.month !== undefined && filters.month !== null && String(filters.month).trim() !== "";
      const hasYear = filters.year !== undefined && filters.year !== null && String(filters.year).trim() !== "";
      if (hasMonth !== hasYear) return failure("month and year must be provided together");

      let month: number | null = null;
      let year: number | null = null;
      if (hasMonth && hasYear) {
        month = Number(filters.month);
        year = Number(filters.year);
        if (!Number.isInteger(month) || month < 1 || month > 12 || !Number.isInteger(year) || year < 2000 || year > 2100) {
          return failure("Provide a valid year and month (month must be 1-12)");
        }
      }

      const rawLimit = filters.limit === undefined ? 20 : Number(filters.limit);
      if (!Number.isInteger(rawLimit) || rawLimit < 1) return failure("limit must be a positive integer");
      const limit = Math.min(100, rawLimit);
      const search = String(filters.search || "").trim();
      if (search.length > 100) return failure("search must not exceed 100 characters");

      const query: any = {};
      if (month !== null && year !== null) {
        const monthStart = `${year}-${String(month).padStart(2, "0")}-01`;
        const monthEndDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
        const monthEnd = `${year}-${String(month).padStart(2, "0")}-${String(monthEndDay).padStart(2, "0")}`;
        // The All Task screen filters by the task start date shown on each task card.
        query.startDateKey = { $gte: monthStart, $lte: monthEnd };
      }

      const queryClauses: any[] = [];
      if (search) {
        const escapedSearch = escapeRegex(search);
        queryClauses.push({ $or: [
          { title: { $regex: escapedSearch, $options: "i" } },
          { description: { $regex: escapedSearch, $options: "i" } },
        ] });
      }

      if (filters.cursor) {
        const decoded = decodeListCursor(filters.cursor);
        const createdAt = decoded?.createdAt ? new Date(decoded.createdAt) : null;
        if (
          !decoded || typeof decoded.startDateKey !== "string" ||
          !isValidDateKey(decoded.startDateKey) || !createdAt ||
          Number.isNaN(createdAt.getTime()) || !isValidId(String(decoded._id)) ||
          decoded.month !== month || decoded.year !== year || decoded.search !== search
        ) {
          return failure("Invalid or mismatched task cursor. Start a new search/filter request.");
        }
        queryClauses.push({ $or: [
          { startDateKey: { $lt: decoded.startDateKey } },
          { startDateKey: decoded.startDateKey, created_at: { $lt: createdAt } },
          { startDateKey: decoded.startDateKey, created_at: createdAt, _id: { $lt: objectId(String(decoded._id)) } },
        ] });
      }
      if (queryClauses.length) query.$and = queryClauses;

      // This is the separate All Task screen. It is independent of the calendar list.
      // Completed tasks and tasks with no currently active assignment remain visible.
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
            month,
            year,
            search,
          })
        : null;

      return success("All tasks fetched successfully", {
        month,
        year,
        search,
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
        TaskAssignmentModel.find({ taskId: objectId(taskId), isActive: true }).sort({ created_at: 1 }).lean(),
      ]);
      if (!task) return failure("Task not found");
      const users = await getUsersByIds([
        ...assignments.map((item: any) => item.employeeId),
        task.createdBy,
      ]);
      const assignmentDateKeys = [...new Set(assignments.map((assignment: any) =>
        assignment.assignedStartDateKey || (assignment.assignedStartDate ? taskDateToIstDateKey(new Date(assignment.assignedStartDate)) : task.startDateKey)
      ).filter(Boolean))] as string[];
      const attendanceRows = assignmentDateKeys.length ? await AttendanceModel.find({
        employeeId: { $in: assignments.map((assignment: any) => assignment.employeeId) },
        dateKey: { $in: assignmentDateKeys },
      }).select("employeeId dateKey currentStatus sessions").lean() as any[] : [];
      const attendanceByEmployeeDate = new Map(attendanceRows.map((row: any) => [`${String(row.employeeId)}:${row.dateKey}`, row]));
      const enrichedAssignments = assignments.map((assignment: any) => {
        const dateKey = assignment.assignedStartDateKey || (assignment.assignedStartDate ? taskDateToIstDateKey(new Date(assignment.assignedStartDate)) : task.startDateKey);
        const attendance = attendanceByEmployeeDate.get(`${String(assignment.employeeId)}:${dateKey}`);
        const hasClockedIn = Boolean(attendance?.sessions?.some((session: any) => Number(session.clockInAt) > 0));
        return {
          ...assignment,
          employee: users.get(String(assignment.employeeId)) || null,
          attendanceStatus: hasClockedIn ? "Present" : "Absent",
        };
      });
      const activeAssignments = enrichedAssignments.filter((item: any) => item.isActive === true);
      const primaryAssignment = activeAssignments.find((item: any) => item.assignmentType === "Primary") || null;
      const additionalAssignments = activeAssignments.filter((item: any) => item.assignmentType === "Additional");
      const statusCounts: Record<string, number> = {
        Upcoming: 0,
        Pending: 0,
        "In Progress": 0,
        Submitted: 0,
        Rejected: 0,
        Completed: 0,
        Reassigned: 0,
        Transferred: 0,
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

  async listAdminTaskHistory(taskId: string, cursor?: string, requestedLimit?: unknown): Promise<any> {
    try {
      if (!isValidId(taskId)) return failure("Invalid task ID");
      await refreshAllStartedAssignments();
      const task = await TaskModel.findById(taskId).lean();
      if (!task) return failure("Task not found");

      const taskObjectId = objectId(taskId);
      const assignments = await TaskAssignmentModel.find({ taskId: taskObjectId }).sort({ created_at: 1 }).lean();
      const submissions = await TaskSubmissionModel.find({ taskId: taskObjectId }).sort({ submittedAt: 1, _id: 1 }).lean();

      // Backfill stable lifecycle events for older tasks created before the full
      // admin timeline was added. Deterministic event keys prevent duplicates.
      await recordAssignmentHistoryEvent({
        taskId: taskObjectId,
        status: "Task Created",
        timestamp: task.created_at || new Date(),
        performedBy: task.createdBy,
        actorType: "Admin",
        details: {
          title: task.title,
          startDate: task.startDate ? new Date(task.startDate).getTime() : null,
          endDate: task.endDate ? new Date(task.endDate).getTime() : null,
          reconstructed: true,
        },
        eventKey: `task:${String(task._id)}:created`,
      });

      // Backfill one grouped assignment card for legacy tasks. The initial
      // assignment batch is the earliest batch created by the task creator;
      // per-employee Assigned rows remain in the collection for user history.
      const initialAssignedEventKey = `task:${String(task._id)}:initial-assigned`;
      const existingInitialAssigned = await TaskAssignmentHistoryModel.findOne({
        eventKey: initialAssignedEventKey,
      }).lean();
      if (!existingInitialAssigned?.assignedTo?.length && assignments.length) {
        const creatorAssignments = assignments.filter((assignment: any) =>
          !task.createdBy || !assignment.assignedBy || String(assignment.assignedBy) === String(task.createdBy)
        );
        const initialPool = creatorAssignments.length ? creatorAssignments : assignments;
        const earliestAssignmentAt = Math.min(...initialPool.map((assignment: any) =>
          new Date(assignment.created_at || task.created_at || new Date()).getTime()
        ));
        const initialAssignments = initialPool.filter((assignment: any) =>
          new Date(assignment.created_at || task.created_at || new Date()).getTime() - earliestAssignmentAt <= 1500
        );
        const assignedTo = await buildAssignmentSnapshots(initialAssignments, task);
        if (assignedTo.length) {
          await recordAssignmentHistoryEvent({
            taskId: taskObjectId,
            status: "Assigned",
            timestamp: task.created_at ? new Date(task.created_at) : new Date(earliestAssignmentAt),
            startDate: task.startDate ? new Date(task.startDate) : undefined,
            endDate: task.endDate ? new Date(task.endDate) : undefined,
            assignedTo,
            performedBy: task.createdBy,
            actorType: "Admin",
            details: { employeeCount: assignedTo.length, reconstructed: true },
            eventKey: initialAssignedEventKey,
          });
        }
      }
      if (task.created_at) {
        // Keep the grouped Assigned card at the exact task-creation time,
        // including for cards reconstructed from older task records.
        await TaskAssignmentHistoryModel.updateOne(
          { eventKey: initialAssignedEventKey },
          { $set: { timestamp: task.created_at } },
        );
      }

      for (const assignment of assignments as any[]) {
        const assignmentCreatedAt = new Date(task.created_at || assignment.created_at || new Date());
        const initialStartDate = assignment.assignedStartDate || task.startDate;
        // Assignment creation never starts work. Only the employee's first
        // recorded clock-in may move Upcoming to In Progress.
        const initialStatus = "Upcoming";
        await recordAssignmentHistoryEvent({
          taskId: taskObjectId,
          assignmentId: assignment._id,
          employeeId: assignment.employeeId,
          status: "Assigned",
          timestamp: assignmentCreatedAt,
          startDate: initialStartDate,
          endDate: assignment.assignedEndDate || task.endDate,
          performedBy: assignment.assignedBy,
          actorType: "Admin",
          details: { assignmentType: assignment.assignmentType, currentStatus: initialStatus, reconstructed: true },
          eventKey: `assignment:${String(assignment._id)}:assigned`,
        });
        if (task.created_at && (!assignment.reassignedAt || new Date(assignment.created_at).getTime() <= new Date(task.created_at).getTime() + 5000)) {
          await TaskAssignmentHistoryModel.updateOne(
            { eventKey: `assignment:${String(assignment._id)}:assigned` },
            { $set: { timestamp: task.created_at } },
          );
        }

        const statusBeforeReassignment = assignment.statusBeforeReassignment;
        const assignmentHadStarted = ["In Progress", "Pending", "Submitted", "Rejected", "Completed"].includes(assignment.status) ||
          (["Reassigned", "Transferred"].includes(assignment.status) && statusBeforeReassignment !== "Upcoming");
        if (assignmentHadStarted) {
          const startKey = assignment.assignedStartDateKey || (assignment.assignedStartDate ? taskDateToIstDateKey(new Date(assignment.assignedStartDate)) : task.startDateKey);
          const attendanceRows = await AttendanceModel.find({
            employeeId: assignment.employeeId,
            dateKey: { $gte: startKey, $lte: currentTaskDateKey() },
          }).select("sessions").lean() as any[];
          const firstClockInAt = attendanceRows
            .flatMap((attendance: any) => (attendance.sessions || []).map((session: any) => Number(session.clockInAt) || 0))
            .filter((value: number) => value > 0 && (!assignment.created_at || value >= new Date(assignment.created_at).getTime()))
            .sort((a: number, b: number) => a - b)[0];
          if (firstClockInAt) {
            await recordAssignmentHistoryEvent({
              taskId: taskObjectId, assignmentId: assignment._id, employeeId: assignment.employeeId,
              status: "In Progress", timestamp: new Date(firstClockInAt),
              ...(assignment.assignedStartDate || task.startDate ? { startDate: new Date(assignment.assignedStartDate || task.startDate) } : {}),
              ...(assignment.assignedEndDate || task.endDate ? { endDate: new Date(assignment.assignedEndDate || task.endDate) } : {}),
              actorType: "System", details: { previousStatus: "Upcoming", currentStatus: "In Progress", trigger: "first_clock_in", reconstructed: true },
              eventKey: `assignment:${String(assignment._id)}:started`,
            });
          }
        }

        if (["Reassigned", "Transferred"].includes(assignment.status)) {
          const matchingHistoryEvents = await TaskAssignmentHistoryModel.find({
            assignmentId: assignment._id,
            status: assignment.status,
          }).lean();
          const latestKnownHistoryEvent = matchingHistoryEvents
            .slice()
            .sort((left: any, right: any) =>
              new Date(right.timestamp).getTime() - new Date(left.timestamp).getTime()
            )[0];
          const reassignmentTimestamp = assignment.reassignedAt || latestKnownHistoryEvent?.timestamp || assignment.updated_at || new Date();
          const matchingHistoryEvent = matchingHistoryEvents
            .slice()
            .sort((left: any, right: any) =>
              Math.abs(new Date(left.timestamp).getTime() - new Date(reassignmentTimestamp).getTime()) -
              Math.abs(new Date(right.timestamp).getTime() - new Date(reassignmentTimestamp).getTime())
            )[0];
          const reassignedTo = buildReassignmentRecipientSnapshots(
            assignment,
            assignments as any[],
            task,
            reassignmentTimestamp,
          );

          if (matchingHistoryEvent) {
            if (reassignedTo.length) {
              // A transferred assignment has one terminal transfer event, so
              // repair every duplicate copy for that source assignment. A
              // same-employee Reassigned assignment can be reassigned more than
              // once, so repair only the event nearest its reassignment time.
              if (assignment.status === "Transferred") {
                await TaskAssignmentHistoryModel.updateMany(
                  {
                    taskId: taskObjectId,
                    assignmentId: assignment._id,
                    employeeId: assignment.employeeId,
                    status: "Transferred",
                  },
                  { $set: { reassignedTo } },
                );
              } else {
                await TaskAssignmentHistoryModel.updateOne(
                  { _id: matchingHistoryEvent._id },
                  { $set: { reassignedTo } },
                );
              }
            }
          } else {
            await recordAssignmentHistoryEvent({
              taskId: taskObjectId,
              assignmentId: assignment._id,
              employeeId: assignment.employeeId,
              status: assignment.status as "Reassigned" | "Transferred",
              timestamp: reassignmentTimestamp,
              startDate: assignment.assignedStartDate || task.startDate,
              endDate: assignment.assignedEndDate || task.endDate,
              ...(reassignedTo.length ? { reassignedTo } : {}),
              performedBy: assignment.reassignedBy,
              actorType: "Admin",
              details: { reconstructed: true, currentStatus: assignment.status },
              eventKey: assignment.status === "Transferred"
                ? `assignment:${String(assignment._id)}:transferred`
                : `assignment:${String(assignment._id)}:legacy-reassigned`,
            });
          }
        }
      }

      for (const submission of submissions as any[]) {
        await recordAssignmentHistoryEvent({
          taskId: taskObjectId,
          assignmentId: submission.assignmentId,
          employeeId: submission.employeeId,
          status: "Submitted",
          timestamp: submission.submittedAt || submission.created_at || new Date(),
          performedBy: submission.employeeId,
          actorType: "Employee",
          sourceId: submission._id,
          details: {
            submissionId: String(submission._id),
            version: submission.version,
            completionDescription: submission.completionDescription,
            reconstructed: true,
          },
          eventKey: `submission:${String(submission._id)}:submitted`,
        });

        if (["Approved", "Rejected"].includes(submission.status)) {
          const reviewedStatus = submission.status === "Approved" ? "Completed" : "Rejected";
          await recordAssignmentHistoryEvent({
            taskId: taskObjectId,
            assignmentId: submission.assignmentId,
            employeeId: submission.employeeId,
            status: reviewedStatus,
            timestamp: submission.reviewedAt || submission.updated_at || new Date(),
            ...(submission.rejectionReason ? { reason: submission.rejectionReason } : {}),
            performedBy: submission.reviewedBy,
            actorType: "Admin",
            sourceId: submission._id,
            details: {
              submissionId: String(submission._id),
              version: submission.version,
              reviewAction: submission.status,
              reconstructed: true,
            },
            eventKey: `submission:${String(submission._id)}:${reviewedStatus.toLowerCase()}`,
          });
        }
      }

      const activeAssignments = assignments.filter((assignment: any) => assignment.isActive === true);
      if (activeAssignments.length > 0 && activeAssignments.every((assignment: any) => assignment.status === "Completed")) {
        const activeAssignmentIds = new Set(activeAssignments.map((assignment: any) => String(assignment._id)));
        const finalApproval = submissions
          .filter((submission: any) =>
            activeAssignmentIds.has(String(submission.assignmentId)) && submission.status === "Approved"
          )
          .sort((left: any, right: any) =>
            new Date(right.reviewedAt || right.updated_at || right.submittedAt || 0).getTime() -
            new Date(left.reviewedAt || left.updated_at || left.submittedAt || 0).getTime()
          )[0];
        const latestCompletion = activeAssignments
          .map((assignment: any) => assignment.updated_at || assignment.created_at)
          .filter(Boolean)
          .map((value: any) => new Date(value).getTime())
          .sort((a: number, b: number) => b - a)[0];
        await recordAssignmentHistoryEvent({
          taskId: taskObjectId,
          status: "Task Completed",
          timestamp: finalApproval?.reviewedAt
            ? new Date(finalApproval.reviewedAt)
            : latestCompletion ? new Date(latestCompletion) : new Date(),
          ...(finalApproval?.reviewedBy ? { performedBy: finalApproval.reviewedBy, actorType: "Admin" as const } : { actorType: "System" as const }),
          details: {
            employeeCount: activeAssignments.length,
            completedCount: activeAssignments.length,
            ...(finalApproval ? { finalSubmissionId: String(finalApproval._id) } : {}),
            reconstructed: true,
          },
          eventKey: `task:${String(task._id)}:completed`,
        });
      }

      // Rebuild one grouped Admin In Progress card from real attendance clock-ins.
      // Upcoming assignments without a clock-in are deliberately excluded.
      const inProgressHistoryEmployees: any[] = [];
      const inProgressTimestamps: number[] = [];
      for (const assignment of assignments as any[]) {
        const assignmentStartKey = assignment.assignedStartDateKey ||
          (assignment.assignedStartDate ? taskDateToIstDateKey(new Date(assignment.assignedStartDate)) : task.startDateKey);
        if (!assignmentStartKey) continue;
        const attendanceRows = await AttendanceModel.find({
          employeeId: assignment.employeeId,
          dateKey: { $gte: assignmentStartKey, $lte: currentTaskDateKey() },
        }).select("sessions").lean() as any[];
        const firstClockInAt = attendanceRows
          .flatMap((attendance: any) => (attendance.sessions || []).map((session: any) => Number(session.clockInAt) || 0))
          .filter((value: number) => value > 0 && (!assignment.created_at || value >= new Date(assignment.created_at).getTime()))
          .sort((a: number, b: number) => a - b)[0];
        if (!firstClockInAt) continue;
        inProgressTimestamps.push(firstClockInAt);
        inProgressHistoryEmployees.push({
          employeeId: assignment.employeeId,
          assignmentId: assignment._id,
          name: null,
          assignmentType: assignment.assignmentType,
        });
      }
      if (inProgressHistoryEmployees.length) {
        const inProgressUsers = await getUsersByIds(inProgressHistoryEmployees.map((item: any) => item.employeeId));
        await recordAssignmentHistoryEvent({
          taskId: taskObjectId,
          status: "In Progress",
          timestamp: new Date(Math.min(...inProgressTimestamps)),
          employees: inProgressHistoryEmployees.map((item: any) => ({
            ...item, name: inProgressUsers.get(String(item.employeeId))?.name || null,
          })),
          actorType: "System",
          details: { employeeCount: inProgressHistoryEmployees.length, trigger: "first_clock_in", reconstructed: true },
          eventKey: `task:${String(task._id)}:in-progress`,
        });
      }

      const parsedLimit = Number(requestedLimit);
      const limit = requestedLimit === undefined || requestedLimit === null || requestedLimit === ""
        ? 10
        : Number.isInteger(parsedLimit) && parsedLimit > 0
          ? Math.min(100, parsedLimit)
          : 0;
      if (!limit) return failure("limit must be a positive integer");

      const query: any = {
        taskId: taskObjectId,
        // Hide the per-assignment Assigned records from the admin timeline.
        // Their user-side history remains intact; the admin sees one grouped
        // Assigned event with assignedTo[].
        $and: [{ $or: [
          { status: { $ne: "Assigned" } }, { assignedTo: { $exists: true } },
        ] }, { $or: [
          { status: { $ne: "In Progress" } }, { employees: { $exists: true } },
        ] }],
      };
      if (cursor) {
        const decoded = decodeListCursor(cursor);
        const cursorTimestamp = decoded?.timestamp ? new Date(decoded.timestamp) : null;
        if (
          !decoded || decoded.taskId !== String(taskId) || !cursorTimestamp ||
          Number.isNaN(cursorTimestamp.getTime()) || !isValidId(String(decoded._id))
        ) {
          return failure("Invalid task history cursor");
        }
        query.$and.push({
          $or: [
            { timestamp: { $lt: cursorTimestamp } },
            { timestamp: cursorTimestamp, _id: { $lt: objectId(String(decoded._id)) } },
          ],
        });
      }

      const rows = await TaskAssignmentHistoryModel.find(query)
        .sort({ timestamp: -1, _id: -1 })
        .limit(limit + 1)
        .lean();
      const hasNextPage = rows.length > limit;
      const historyRows = hasNextPage ? rows.slice(0, limit) : rows;
      const last: any = historyRows[historyRows.length - 1];
      const nextCursor = hasNextPage && last
        ? encodeListCursor({ taskId: String(taskId), timestamp: new Date(last.timestamp).toISOString(), _id: String(last._id) })
        : null;

      const assignmentMap = new Map<string, any>(assignments.map((item: any) => [String(item._id), item]));
      const submissionMap = new Map<string, any>(submissions.map((item: any) => [String(item._id), item]));
      const userIds = [
        task.createdBy,
        ...historyRows.flatMap((item: any) => [item.employeeId, item.performedBy]),
        ...historyRows.flatMap((item: any) => [
          ...(item.employees || []).map((person: any) => person.employeeId),
          ...(item.reassignedTo || []).map((recipient: any) => recipient.employeeId),
          ...(item.assignedTo || []).map((recipient: any) => recipient.employeeId),
        ]),
      ];
      const users = await getUsersByIds(userIds);

      const history = historyRows.map((item: any) => {
        const assignment = item.assignmentId ? assignmentMap.get(String(item.assignmentId)) : null;
        const sourceSubmission = item.sourceId ? submissionMap.get(String(item.sourceId)) : null;
        const actorId = item.performedBy || (item.status === "Submitted" ? item.employeeId : null);
        const actorUser = actorId ? users.get(String(actorId)) || null : null;
        const actorType = item.actorType || (actorUser?.role === "Admin" ? "Admin" : actorUser?.role === "User" ? "Employee" : "System");
        const assignmentStartDate = assignment?.assignedStartDate || null;
        const assignmentEndDate = assignment?.assignedEndDate || null;
        const inferredInitialStatus = "Upcoming";
        const eventDetails = item.details || (item.status === "Assigned" && assignment
          ? { assignmentType: assignment.assignmentType, currentStatus: inferredInitialStatus, reconstructed: true }
          : sourceSubmission
            ? {
                submissionId: String(sourceSubmission._id),
                version: sourceSubmission.version,
                ...(sourceSubmission.completionDescription ? { completionDescription: sourceSubmission.completionDescription } : {}),
                ...(item.status === "Rejected" || item.status === "Completed"
                  ? { reviewAction: sourceSubmission.status }
                  : {}),
                reconstructed: true,
              }
            : null);
        const eventReason = item.reason || (item.status === "Rejected" ? sourceSubmission?.rejectionReason : null);
        const effectiveStartDate = item.startDate || (assignment && ["Assigned", "In Progress", "Pending", "Reassigned", "Transferred"].includes(item.status) ? assignmentStartDate : null);
        const effectiveEndDate = item.endDate || (assignment && ["Assigned", "In Progress", "Pending", "Reassigned", "Transferred"].includes(item.status) ? assignmentEndDate : null);
        return {
          _id: String(item._id),
          status: item.status,
          timestamp: new Date(item.timestamp).getTime(),
          assignmentId: item.assignmentId ? String(item.assignmentId) : null,
          employeeId: item.employeeId ? String(item.employeeId) : null,
          employee: item.employeeId ? {
            employeeId: String(item.employeeId),
            name: users.get(String(item.employeeId))?.name || null,
            assignmentType: assignment?.assignmentType || null,
          } : null,
          actorType,
          performedBy: actorType === "System" && !actorUser
            ? { userId: null, name: "System", role: "System" }
            : actorUser ? {
                userId: String(actorId),
                name: actorUser.name || null,
                role: actorUser.role || null,
                userRole: actorUser.userRole || null,
              } : null,
          ...(effectiveStartDate ? { startDate: new Date(effectiveStartDate).getTime() } : {}),
          ...(effectiveEndDate ? { endDate: new Date(effectiveEndDate).getTime() } : {}),
          ...(eventReason ? { reason: eventReason } : {}),
          ...(eventDetails ? { details: eventDetails } : {}),
          ...(item.employees ? {
            employees: (item.employees || []).map((person: any) => ({
              employeeId: String(person.employeeId),
              assignmentId: String(person.assignmentId),
              name: person.name || users.get(String(person.employeeId))?.name || null,
              assignmentType: person.assignmentType,
            })),
          } : {}),
          ...(item.assignedTo ? {
            assignedTo: (item.assignedTo || []).map((recipient: any) => ({
              employeeId: String(recipient.employeeId),
              assignmentId: String(recipient.assignmentId),
              name: recipient.name || users.get(String(recipient.employeeId))?.name || null,
              assignmentType: recipient.assignmentType,
              startDate: recipient.startDate ? new Date(recipient.startDate).getTime() : null,
              endDate: recipient.endDate ? new Date(recipient.endDate).getTime() : null,
            })),
          } : {}),
          ...(["Reassigned", "Transferred"].includes(item.status) ? {
            reassignedTo: (item.reassignedTo || []).map((recipient: any) => ({
              employeeId: String(recipient.employeeId),
              assignmentId: String(recipient.assignmentId),
              name: recipient.name || users.get(String(recipient.employeeId))?.name || null,
              assignmentType: recipient.assignmentType,
              startDate: recipient.startDate ? new Date(recipient.startDate).getTime() : null,
              endDate: recipient.endDate ? new Date(recipient.endDate).getTime() : null,
            })),
          } : {}),
        };
      });

      return success("Task history fetched successfully", {
        task: {
          taskId: String(task._id),
          title: task.title,
          description: task.description,
          startDate: task.startDate ? new Date(task.startDate).getTime() : null,
          endDate: task.endDate ? new Date(task.endDate).getTime() : null,
          startDateKey: task.startDateKey || null,
          endDateKey: task.endDateKey || null,
          createdBy: task.createdBy ? {
            userId: String(task.createdBy),
            name: users.get(String(task.createdBy))?.name || null,
          } : null,
        },
        history,
        pagination: { limit, nextCursor, hasNextPage },
      });
    } catch (error: any) {
      return failure("Unable to fetch task history", [error.message]);
    }
  }

  private async reassignSelectedEmployee(
    taskId: string,
    data: any,
    adminId: string,
    files: Express.Multer.File[] = [],
  ): Promise<any> {
    if (files.length) {
      return failure("Reassign does not upload or replace task documents. Use the task document operation separately.");
    }

    const selectedAssignmentId = String(data.reassign_assignment_id || "").trim();
    if (!isValidId(selectedAssignmentId)) {
      return failure("reassign_assignment_id is required and must be the selected employee's assignment ID.");
    }
    if (!Object.prototype.hasOwnProperty.call(data, "primaryEmployeeId") ||
        !Object.prototype.hasOwnProperty.call(data, "additionalEmployeeIds")) {
      return failure("Reassign requires the final primaryEmployeeId and additionalEmployeeIds roster. Send [] when there are no additional employees.");
    }

    let reassignReason: string | null = null;
    if (Object.prototype.hasOwnProperty.call(data, "reassign_reason") &&
        data.reassign_reason !== null && String(data.reassign_reason).trim().toLowerCase() !== "null") {
      if (typeof data.reassign_reason !== "string") {
        return failure("reassign_reason must be a string or null.");
      }
      reassignReason = data.reassign_reason.trim();
      if (reassignReason.length > 1000) return failure("reassign_reason must not exceed 1000 characters.");
      if (!reassignReason) reassignReason = null;
    }

    const primaryEmployeeId = String(data.primaryEmployeeId || "").trim();
    const additionalEmployeeIds = parseIdArray(data.additionalEmployeeIds);
    if (!primaryEmployeeId) return failure("primaryEmployeeId is required during reassignment.");
    const requestedEmployeeIds = [primaryEmployeeId, ...additionalEmployeeIds];
    if (requestedEmployeeIds.some((id) => !isValidId(id))) return failure("One or more employee IDs are invalid.");
    if (new Set(requestedEmployeeIds).size !== requestedEmployeeIds.length) {
      return failure("The same employee cannot be selected more than once.");
    }

    const task = await TaskModel.findById(objectId(taskId)).lean();
    if (!task) return failure("Task not found.");

    const selectedAssignment = await TaskAssignmentModel.findOne({
      _id: objectId(selectedAssignmentId),
      taskId: objectId(taskId),
      isActive: true,
    }).lean();
    if (!selectedAssignment) {
      return failure("The selected assignment is not active for this task. Refresh task details and select an active assignment.");
    }

    // Reassign may change only this employee's assignment date range. Task-level
    // startDate/endDate and all non-selected employees' dates remain untouched.
    if (data.title !== undefined || data.description !== undefined || data.startDate !== undefined || data.endDate !== undefined) {
      return failure("Reassign cannot change task details or task-level dates. Use assignedStartDate and assignedEndDate to change only the selected employee's dates.");
    }
    const hasAssignedStartDate = Object.prototype.hasOwnProperty.call(data, "assignedStartDate");
    const hasAssignedEndDate = Object.prototype.hasOwnProperty.call(data, "assignedEndDate");
    if (hasAssignedStartDate !== hasAssignedEndDate) {
      return failure("Send both assignedStartDate and assignedEndDate when changing an employee's assignment dates.");
    }
    const existingAssignmentStart = selectedAssignment.assignedStartDate || task.startDate;
    const existingAssignmentEnd = selectedAssignment.assignedEndDate || task.endDate;
    const assignedStartDate = hasAssignedStartDate ? new Date(data.assignedStartDate) : new Date(existingAssignmentStart);
    const assignedEndDate = hasAssignedEndDate ? new Date(data.assignedEndDate) : new Date(existingAssignmentEnd);
    if (Number.isNaN(assignedStartDate.getTime()) || Number.isNaN(assignedEndDate.getTime())) {
      return failure("Please provide valid assignedStartDate and assignedEndDate values.");
    }
    if (assignedEndDate < assignedStartDate) {
      return failure("Employee assignment end date cannot be before its start date.");
    }
    const assignedStartDateKey = taskDateToIstDateKey(assignedStartDate);
    const assignedEndDateKey = taskDateToIstDateKey(assignedEndDate);
    if (!assignedStartDateKey || !assignedEndDateKey) {
      return failure("Unable to resolve the selected employee's assignment date range.");
    }

    const currentAssignments = await TaskAssignmentModel.find({
      taskId: objectId(taskId),
      isActive: true,
    }).lean();
    const currentPrimary = currentAssignments.find((item: any) => item.assignmentType === "Primary");
    if (!currentPrimary) return failure("The task does not have a valid active primary employee.");
    if (currentAssignments.filter((item: any) => item.assignmentType === "Primary").length !== 1) {
      return failure("The task must have exactly one active primary employee before reassignment.");
    }

    const selectedEmployeeId = String(selectedAssignment.employeeId);
    const currentByEmployee = new Map(currentAssignments.map((item: any) => [String(item.employeeId), item]));
    const selectedIsPrimary = selectedAssignment.assignmentType === "Primary";
    const selectedIsRetained = selectedIsPrimary
      ? primaryEmployeeId === selectedEmployeeId
      : additionalEmployeeIds.includes(selectedEmployeeId);

    // Every non-selected employee must remain in the same role. Reassign is
    // deliberately limited to the one assignment identified by the admin.
    for (const existing of currentAssignments as any[]) {
      if (String(existing._id) === String(selectedAssignment._id)) continue;
      if (existing.assignmentType === "Primary" && primaryEmployeeId !== String(existing.employeeId)) {
        return failure("The existing primary employee cannot be changed during this reassignment.");
      }
      if (existing.assignmentType === "Additional" && !additionalEmployeeIds.includes(String(existing.employeeId))) {
        return failure("Existing additional employees cannot be removed or changed during this reassignment.");
      }
    }

    if (selectedIsPrimary && !selectedIsRetained && additionalEmployeeIds.includes(selectedEmployeeId)) {
      return failure("A selected Primary employee cannot be changed to Additional during reassignment. Remove the selected employee and choose a new Primary employee.");
    }
    if (selectedIsPrimary && !selectedIsRetained && currentByEmployee.has(primaryEmployeeId)) {
      return failure("When replacing the selected primary employee, choose a new employee. Existing additional employees cannot be promoted.");
    }
    if (!selectedIsPrimary && primaryEmployeeId !== String(currentPrimary.employeeId)) {
      return failure("The primary employee cannot be changed when reassigning an additional employee.");
    }

    try {
      await getActiveEmployees(requestedEmployeeIds);
    } catch (error: any) {
      return failure(error.message || "One or more selected employees are unavailable.");
    }

    const newEmployeeIds = requestedEmployeeIds.filter((employeeId) => !currentByEmployee.has(employeeId));
    const now = new Date();
    const oldAssignmentSnapshot: any = selectedAssignment;
    let selectedAssignmentChanged = false;
    let createdAssignments: any[] = [];
    const createdHistoryKeys: string[] = [];

    try {
      if (selectedIsRetained) {
        // Reassigning the same employee keeps the same assignment ID and all
        // submission versions. Only the selected assignment is reset for a
        // fresh review cycle; other assignees remain untouched.
        const updateResult = await TaskAssignmentModel.updateOne(
          { _id: selectedAssignment._id, isActive: true, employeeId: selectedAssignment.employeeId },
          {
            $set: {
              statusBeforeReassignment: selectedAssignment.status === "Reassigned"
                ? (selectedAssignment.statusBeforeReassignment || "In Progress")
                : selectedAssignment.status,
              status: "Reassigned",
              assignedStartDate,
              assignedEndDate,
              assignedStartDateKey,
              assignedEndDateKey,
              // Keep latestSubmissionId unchanged. All submission versions
              // remain attached to this same assignment ID across reassignments.
              reassignedAt: now,
              reassignedBy: objectId(adminId),
              reassignmentMessage: "The task was reassigned to you.",
            },
          },
        );
        if (updateResult.modifiedCount !== 1) throw new Error("The selected assignment changed during reassignment. Refresh and try again.");
        selectedAssignmentChanged = true;
      } else {
        const updateResult = await TaskAssignmentModel.updateOne(
          { _id: selectedAssignment._id, isActive: true, employeeId: selectedAssignment.employeeId },
          {
            $set: {
              isActive: false,
              status: "Transferred",
              statusBeforeReassignment: selectedAssignment.status === "Reassigned"
                ? (selectedAssignment.statusBeforeReassignment || "In Progress")
                : selectedAssignment.status,
              reassignedAt: now,
              reassignedBy: objectId(adminId),
              reassignmentMessage: TASK_TRANSFERRED_MESSAGE,
            },
          },
        );
        if (updateResult.modifiedCount !== 1) throw new Error("The selected assignment changed during transfer. Refresh and try again.");
        selectedAssignmentChanged = true;
      }

      if (newEmployeeIds.length) {
        createdAssignments = await TaskAssignmentModel.insertMany(
          newEmployeeIds.map((employeeId) => ({
            taskId: objectId(taskId),
            employeeId: objectId(employeeId),
            assignmentType: employeeId === primaryEmployeeId ? "Primary" : "Additional",
            assignedBy: objectId(adminId),
            status: "Upcoming",
            assignedStartDate,
            assignedEndDate,
            assignedStartDateKey,
            assignedEndDateKey,
          })),
        );
      }

      const selectedHistoryStatus = selectedIsRetained ? "Reassigned" : "Transferred";
      // Store the complete resulting active roster on this one Reassigned or
      // Transferred card. This includes employees who remained assigned as well
      // as any newly inserted employees; it is not limited to newEmployeeIds.
      const recipientAssignmentRows = await TaskAssignmentModel.find({
        taskId: objectId(taskId),
        isActive: true,
      }).lean();
      if (!recipientAssignmentRows.length) {
        throw new Error("The reassignment could not be completed because the task has no active employee assignments.");
      }
      const reassignedTo = await buildAssignmentSnapshots(recipientAssignmentRows, task);
      if (!reassignedTo.length) {
        throw new Error("The reassignment could not be completed because recipient details could not be prepared.");
      }
      const selectedEventStartDate = selectedIsRetained
        ? assignedStartDate
        : new Date(oldAssignmentSnapshot.assignedStartDate || task.startDate);
      const selectedEventEndDate = selectedIsRetained
        ? assignedEndDate
        : new Date(oldAssignmentSnapshot.assignedEndDate || task.endDate);

      const transferHistoryEventKey = selectedIsRetained
        ? `assignment:${String(selectedAssignment._id)}:reassigned:${now.getTime()}`
        : `assignment:${String(selectedAssignment._id)}:transferred`;

      createdHistoryKeys.push(await recordAssignmentHistoryEvent({
        taskId: objectId(taskId),
        assignmentId: selectedAssignment._id,
        employeeId: selectedAssignment.employeeId,
        status: selectedHistoryStatus,
        timestamp: now,
        startDate: selectedEventStartDate,
        endDate: selectedEventEndDate,
        reassignedTo,
        reason: reassignReason,
        performedBy: objectId(adminId),
        actorType: "Admin",
        details: {
          assignmentType: selectedAssignment.assignmentType,
          sameEmployeeRetained: selectedIsRetained,
          previousStatus: oldAssignmentSnapshot.status,
          currentStatus: selectedHistoryStatus,
        },
        eventKey: transferHistoryEventKey,
      }));

      // Older deployments may already have inserted a Transferred event for
      // this assignment without the recipient array. A given assignment can
      // only be transferred once, so update every matching event for this
      // source assignment with the exact recipient list from this operation.
      if (!selectedIsRetained) {
        await TaskAssignmentHistoryModel.updateMany(
          {
            taskId: objectId(taskId),
            assignmentId: selectedAssignment._id,
            employeeId: selectedAssignment.employeeId,
            status: "Transferred",
          },
          { $set: { reassignedTo } },
        );
      }

      for (const assignment of createdAssignments) {
        createdHistoryKeys.push(await recordAssignmentHistoryEvent({
          taskId: objectId(taskId),
          assignmentId: assignment._id,
          employeeId: assignment.employeeId,
          status: "Assigned",
          timestamp: assignment.created_at || now,
          startDate: assignment.assignedStartDate || assignedStartDate,
          endDate: assignment.assignedEndDate || assignedEndDate,
          performedBy: objectId(adminId),
          actorType: "Admin",
          details: { assignmentType: assignment.assignmentType, currentStatus: assignment.status },
          eventKey: `assignment:${String(assignment._id)}:assigned`,
        }));

      }
    } catch (error: any) {
      if (createdHistoryKeys.length) {
        await TaskAssignmentHistoryModel.deleteMany({ eventKey: { $in: createdHistoryKeys } }).catch(() => undefined);
      }
      if (createdAssignments.length) {
        await TaskAssignmentModel.deleteMany({ _id: { $in: createdAssignments.map((item: any) => item._id) } }).catch(() => undefined);
      }
      if (selectedAssignmentChanged) {
        const restoreSet: any = {
          isActive: oldAssignmentSnapshot.isActive,
          status: oldAssignmentSnapshot.status,
        };
        const restoreUnset: any = {};
        for (const field of ["statusBeforeReassignment", "reassignedAt", "reassignedBy", "reassignmentMessage", "assignedStartDate", "assignedEndDate", "assignedStartDateKey", "assignedEndDateKey"]) {
          if (oldAssignmentSnapshot[field] !== undefined && oldAssignmentSnapshot[field] !== null) {
            restoreSet[field] = oldAssignmentSnapshot[field];
          } else {
            restoreUnset[field] = "";
          }
        }
        await TaskAssignmentModel.updateOne(
          { _id: selectedAssignment._id },
          { $set: restoreSet, ...(Object.keys(restoreUnset).length ? { $unset: restoreUnset } : {}) },
        ).catch(() => undefined);
      }
      throw error;
    }

    let notificationsCreated = 0;
    let notificationWarning: string | undefined;
    if (!selectedIsRetained) {
      try {
        await TaskNotificationModel.create({
          recipientId: selectedAssignment.employeeId,
          taskId: objectId(taskId),
          assignmentId: selectedAssignment._id,
          type: "TASK_TRANSFERRED",
          title: "Task transferred",
          message: TASK_TRANSFERRED_MESSAGE,
          metadata: {},
        });
        notificationsCreated = 1;
      } catch (_notificationError) {
        notificationWarning = "The assignment was transferred, but the in-app notification could not be created.";
      }
    }

    const [finalAssignments, users, refreshedSelectedAssignment] = await Promise.all([
      TaskAssignmentModel.find({ taskId: objectId(taskId), isActive: true }).sort({ created_at: 1 }).lean(),
      getUsersByIds(requestedEmployeeIds),
      TaskAssignmentModel.findById(selectedAssignment._id).lean(),
    ]);

    return success("Task reassignment processed successfully", {
      taskId: objectId(taskId),
      selectedAssignment: refreshedSelectedAssignment ? {
        _id: refreshedSelectedAssignment._id,
        employeeId: refreshedSelectedAssignment.employeeId,
        assignmentType: refreshedSelectedAssignment.assignmentType,
        status: refreshedSelectedAssignment.status,
        isActive: refreshedSelectedAssignment.isActive === true,
        assignedStartDate: refreshedSelectedAssignment.assignedStartDate || null,
        assignedEndDate: refreshedSelectedAssignment.assignedEndDate || null,
        assignedStartDateKey: refreshedSelectedAssignment.assignedStartDateKey || null,
        assignedEndDateKey: refreshedSelectedAssignment.assignedEndDateKey || null,
      } : null,
      selectedEmployeeStatus: selectedIsRetained ? "Reassigned" : "Transferred",
      sameAssignmentIdRetained: selectedIsRetained,
      assignments: finalAssignments.map((assignment: any) => ({
        ...assignment,
        employee: users.get(String(assignment.employeeId)) || null,
      })),
      newAssignments: createdAssignments.map((assignment: any) => ({
        ...assignment.toObject(),
        employee: users.get(String(assignment.employeeId)) || null,
      })),
      notificationsCreated,
      ...(notificationWarning ? { notificationWarning } : {}),
    });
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
      const clickAction = String(data.click_action || "").trim().toLowerCase();
      if (!["edit", "reassign"].includes(clickAction)) {
        return failure("click_action is required. Use edit or reassign.");
      }
      if (clickAction === "reassign") {
        return this.reassignSelectedEmployee(taskId, data, adminId, files);
      }
      if (Object.prototype.hasOwnProperty.call(data, "reassign_assignment_id") ||
          Object.prototype.hasOwnProperty.call(data, "reassign_reason") ||
          Object.prototype.hasOwnProperty.call(data, "assignedStartDate") ||
          Object.prototype.hasOwnProperty.call(data, "assignedEndDate")) {
        return failure("reassign_assignment_id, reassign_reason, assignedStartDate and assignedEndDate are only supported when click_action is reassign.");
      }

      const task = await TaskModel.findById(taskId);
      if (!task) return failure("Task not found");

      // Edit is allowed only while the task's IST start date is still in the future.
      // Once the start date is reached (including any time on that date), task-level
      // edits are blocked. Reassign follows its own employee-level date rules.
      const todayDateKey = currentTaskDateKey();
      const existingStartDateKey = task.startDateKey || taskDateToIstDateKey(task.startDate);
      if (!existingStartDateKey || existingStartDateKey <= todayDateKey) {
        return failure("Only upcoming tasks can be edited. Editing is not allowed once the task start date is reached.");
      }

      const previousTaskValues = {
        title: task.title,
        description: task.description,
        startDate: task.startDate ? new Date(task.startDate).getTime() : null,
        endDate: task.endDate ? new Date(task.endDate).getTime() : null,
      };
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
      if (!updates.startDateKey || updates.startDateKey <= todayDateKey) {
        return failure("The updated task start date must be after today. Tasks cannot be edited to start today or in the past.");
      }

      const primaryEmployeeProvided = Object.prototype.hasOwnProperty.call(data, "primaryEmployeeId");
      const additionalEmployeesProvided = Object.prototype.hasOwnProperty.call(data, "additionalEmployeeIds");
      if (primaryEmployeeProvided || additionalEmployeesProvided) {
        if (!primaryEmployeeProvided || !additionalEmployeesProvided) {
          return failure("For edit, send both primaryEmployeeId and additionalEmployeeIds as the unchanged current roster. Use click_action=reassign to change employees.");
        }
        const currentAssignments = await TaskAssignmentModel.find({ taskId: objectId(taskId), isActive: true }).lean();
        const currentPrimary = currentAssignments.find((item: any) => item.assignmentType === "Primary");
        const requestedPrimary = String(data.primaryEmployeeId || "").trim();
        const requestedAdditional = parseIdArray(data.additionalEmployeeIds).sort();
        const currentAdditional = currentAssignments
          .filter((item: any) => item.assignmentType === "Additional")
          .map((item: any) => String(item.employeeId)).sort();
        if (!currentPrimary || requestedPrimary !== String(currentPrimary.employeeId) ||
            JSON.stringify(requestedAdditional) !== JSON.stringify(currentAdditional)) {
          return failure("Edit cannot change the employee roster. Use click_action=reassign with reassign_assignment_id to change one selected employee.");
        }
      }

      if (files.length) {
        task.documents.push(...mapUploadedFiles(files, adminId));
      }
      Object.assign(task, updates);
      await task.save();
      taskSaved = true;

      const changedFields = Object.keys(updates).filter((field) => !["startDateKey", "endDateKey"].includes(field));
      if (files.length) changedFields.push("documents");
      const changes: Record<string, any> = {};
      for (const field of changedFields) {
        if (field === "documents") {
          changes.documents = { addedCount: files.length };
        } else if (field === "startDate" || field === "endDate") {
          const before = previousTaskValues[field];
          const after = new Date((task as any)[field]).getTime();
          changes[field] = { from: before, to: after };
        } else {
          changes[field] = { from: (previousTaskValues as any)[field], to: (task as any)[field] };
        }
      }
      let taskHistoryWarning: string | undefined;
      try {
        await recordAssignmentHistoryEvent({
          taskId: task._id,
          status: "Task Updated",
          timestamp: new Date(),
          performedBy: objectId(adminId),
          actorType: "Admin",
          details: { changedFields, changes },
        });
      } catch (_historyError) {
        taskHistoryWarning = "Task details were saved, but the admin history event could not be recorded.";
      }

      const assignmentDatesChanged = data.startDate !== undefined || data.endDate !== undefined;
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
            },
          );
// Editing task dates must not manufacture a task lifecycle transition.
          // Upcoming/In Progress/Pending are changed only by attendance, cutoff,
          // submission, review, or the existing reassignment workflow.
        } catch (_assignmentSyncError) {
          assignmentSyncWarning =
            "Task details were saved, but active assignment dates could not be synchronized. Retry the same date update.";
        }
      }

      return success("Task updated successfully", {
        ...sanitizeTask(task),
        click_action: "edit",
        ...(assignmentSyncWarning ? { assignmentSyncWarning } : {}),
        ...(taskHistoryWarning ? { taskHistoryWarning } : {}),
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
        Pending: 0,
        "In Progress": 0,
        Submitted: 0,
        Rejected: 0,
        Completed: 0,
      };
      for (const assignment of assignments as any[]) {
        statusCounts[assignment.status] = (statusCounts[assignment.status] || 0) + 1;
      }

      const profileTaskStatus = String(filters.status || "All").trim();
      const profileTaskStatuses = ["All", "Today", "Completed", "Upcoming", "Pending", "In Progress", "Submitted", "Rejected", "Reassigned", "Transferred", "History"];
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

      const profileTasks = profileTasksPayload?.tasks || [];
      const taskDateKeys = [...new Set(profileTasks.map((item: any) => item.startDateKey || (item.startDate ? taskDateToIstDateKey(new Date(item.startDate)) : null)).filter(Boolean))] as string[];
      const attendanceRows = taskDateKeys.length ? await AttendanceModel.find({ employeeId: objectId(employeeId), dateKey: { $in: taskDateKeys } }).select("dateKey currentStatus sessions").lean() as any[] : [];
      const attendanceByDate = new Map(attendanceRows.map((row: any) => [row.dateKey, row]));
      const tasksWithAttendance = profileTasks.map((item: any) => {
        const key = item.startDateKey || (item.startDate ? taskDateToIstDateKey(new Date(item.startDate)) : null);
        const attendance = key ? attendanceByDate.get(key) : null;
        const present = Boolean(attendance?.sessions?.some((session: any) => Number(session.clockInAt) > 0));
        return { ...item, attendanceStatus: present ? "Present" : "Absent" };
      });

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
        tasks: tasksWithAttendance,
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
      const allowedStatuses = ["All", "Today", "Upcoming", "Pending", "In Progress", "Submitted", "Completed", "Rejected", "History", "Reassigned", "Transferred"];
      if (!useAssignedDateFilter && !allowedStatuses.includes(status as string)) {
        return failure("Unsupported task status filter");
      }
      if (useAssignedDateFilter || ["All", "Today", "Upcoming", "Pending", "In Progress"].includes(status as string)) {
        // Keep assignment lifecycle statuses current even though this calendar list
        // deliberately does not filter by status.
        await refreshStartedAssignments(employeeId);
      }

      const isHistoryFilter = !useAssignedDateFilter && status === "History";
      const isTransferredFilter = !useAssignedDateFilter && status === "Transferred";
      const assignmentMatch: any = { employeeId: objectId(employeeId) };
      if (useAssignedDateFilter || ["All", "Today", "Upcoming", "Pending", "In Progress"].includes(status as string)) {
        // The calendar task list includes the employee's active tasks and
        // transferred assignments as read-only task cards. Transferred tasks
        // remain visible to the former assignee for their own task history.
        assignmentMatch.$or = [
          { isActive: true },
          { isActive: false, status: { $in: ["Transferred", "Reassigned"] } },
        ];
      } else if (isHistoryFilter) {
        assignmentMatch.isActive = false;
        assignmentMatch.status = { $in: ["Transferred", "Reassigned"] };
      } else if (isTransferredFilter) {
        assignmentMatch.isActive = false;
        assignmentMatch.status = "Transferred";
      } else if (status === "Reassigned") {
        assignmentMatch.isActive = true;
        assignmentMatch.status = "Reassigned";
      } else if (["Upcoming", "Pending", "In Progress", "Submitted", "Completed", "Rejected"].includes(status as string)) {
        assignmentMatch.isActive = true;
        assignmentMatch.status = status;
      } else {
        assignmentMatch.isActive = true;
      }
      const pipeline: any[] = [
        { $match: assignmentMatch },
        { $lookup: { from: "tasks", localField: "taskId", foreignField: "_id", as: "task" } },
        { $unwind: "$task" },
      ];
      const taskMatch: any = {};
      const sortDateField = useAssignedDateFilter || isHistoryFilter || isTransferredFilter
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
        const isHistory = row.assignment.isActive === false && ["Transferred", "Reassigned"].includes(row.assignment.status);
        const taskData = sanitizeTask(row.task);
        // Employee-specific assignment dates override the parent task dates for
        // both active and historical assignment cards.
        taskData.startDate = row.assignment.assignedStartDate || taskData.startDate;
        taskData.endDate = row.assignment.assignedEndDate || taskData.endDate;
        taskData.startDateKey = row.assignment.assignedStartDateKey || taskData.startDateKey;
        taskData.endDateKey = row.assignment.assignedEndDateKey || taskData.endDateKey;
        const assignmentHasStarted = hasTaskStarted(taskData.startDate);
        return {
          assignmentId: row.assignment._id, employeeId: row.assignment.employeeId,
          assignmentType: row.assignment.assignmentType, status: row.assignment.status,
          isActive: row.assignment.isActive === true, isHistory,
          canSubmit: row.assignment.isActive === true && assignmentHasStarted && ["In Progress", "Rejected", "Reassigned"].includes(row.assignment.status),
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
      const lastSortDate = useAssignedDateFilter || isHistoryFilter || isTransferredFilter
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
          { isActive: false, status: { $in: ["Reassigned", "Transferred"] } },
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
      const isHistory = assignment.isActive !== true && ["Reassigned", "Transferred"].includes(assignment.status);
      // Never include the new roster IDs or any previously stored transfer text
      // in an employee-facing assignment object (including legacy records).
      const employeeAssignment: any = { ...(assignment as any) };
      delete employeeAssignment.reassignedToEmployeeIds;
      delete employeeAssignment.reassignmentMessage;
      const taskData = sanitizeTask(task);
      taskData.startDate = assignment.assignedStartDate || taskData.startDate;
      taskData.endDate = assignment.assignedEndDate || taskData.endDate;
      taskData.startDateKey = assignment.assignedStartDateKey || taskData.startDateKey;
      taskData.endDateKey = assignment.assignedEndDateKey || taskData.endDateKey;
      const assignmentHasStarted = hasTaskStarted(taskData.startDate);
      return success("Task details fetched successfully", {
        assignment: employeeAssignment,
        task: taskData,
        assignedBy,
        createdBy,
        isHistory,
        canSubmit: !isHistory && assignmentHasStarted && ["In Progress", "Rejected", "Reassigned"].includes(assignment.status),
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
      if (assignment.isActive !== true || assignment.status === "Transferred") {
        return failure(TASK_TRANSFERRED_MESSAGE);
      }
      if (!["In Progress", "Rejected", "Reassigned"].includes(assignment.status)) {
        return failure("Only in-progress, rejected or reassigned tasks can be submitted");
      }

      const task = await TaskModel.findById(assignment.taskId);
      if (!task) return failure("Task not found");
      const employeeAssignmentStartDate = assignment.assignedStartDate || task.startDate;
      if (!hasTaskStarted(employeeAssignmentStartDate)) return failure("This task has not started for your assignment yet");

      const previousCount = await TaskSubmissionModel.countDocuments({ assignmentId: assignment._id });
      const submittedAt = new Date();
      const previousAssignmentStatus = assignment.status;
      const previousLatestSubmissionId = assignment.latestSubmissionId;
      const submission = await TaskSubmissionModel.create({
        taskId: assignment.taskId,
        assignmentId: assignment._id,
        employeeId: objectId(employeeId),
        version: previousCount + 1,
        completionDescription,
        documents: mapUploadedFiles(files, employeeId),
        status: "Submitted",
        submittedAt,
      });
      createdSubmissionId = submission._id;

      assignment.status = "Submitted";
      assignment.latestSubmissionId = submission._id;
      await assignment.save();
      try {
        await recordAssignmentHistoryEvent({
          taskId: assignment.taskId,
          assignmentId: assignment._id,
          employeeId: assignment.employeeId,
          status: "Submitted",
          timestamp: submittedAt,
          performedBy: objectId(employeeId),
          actorType: "Employee",
          sourceId: submission._id,
          details: {
            submissionId: String(submission._id),
            version: submission.version,
            completionDescription: submission.completionDescription,
          },
          eventKey: `submission:${String(submission._id)}:submitted`,
        });
      } catch (historyError) {
        assignment.status = previousAssignmentStatus;
        assignment.latestSubmissionId = previousLatestSubmissionId;
        await assignment.save().catch(() => undefined);
        throw historyError;
      }

      return success("Task submitted successfully", sanitizeSubmission(submission));
    } catch (error: any) {
      if (createdSubmissionId) {
        await TaskSubmissionModel.deleteOne({ _id: createdSubmissionId }).catch(() => undefined);
      }
      removeUploadedFiles(files);
      return failure("Unable to submit task", [error.message]);
    }
  }

  async listAssignmentHistory(
    assignmentId: string,
    requesterId: string,
    cursor?: string,
    requestedLimit?: unknown,
  ): Promise<any> {
    try {
      if (!isValidId(assignmentId)) return failure("Invalid assignment ID");
      await refreshStartedAssignments(requesterId);
      const assignment = await TaskAssignmentModel.findOne({
        _id: objectId(assignmentId),
        employeeId: objectId(requesterId),
      }).lean();
      if (!assignment) return failure("Task assignment not found or does not belong to the authenticated employee");

      const task = await TaskModel.findById(assignment.taskId)
        .select("title description startDateKey")
        .lean();
      if (!task) return failure("Task not found");

      // Ensure legacy assignments have at least their initial Assigned event.
      const assignedEventExists = await TaskAssignmentHistoryModel.exists({
        assignmentId: assignment._id,
        status: "Assigned",
      });
      if (!assignedEventExists) {
        await recordAssignmentHistoryEvent({
          taskId: assignment.taskId,
          assignmentId: assignment._id,
          employeeId: assignment.employeeId,
          status: "Assigned",
          timestamp: assignment.created_at || new Date(),
          startDate: assignment.assignedStartDate,
          endDate: assignment.assignedEndDate,
          performedBy: assignment.assignedBy,
          actorType: "Admin",
          details: { assignmentType: assignment.assignmentType, currentStatus: assignment.status, reconstructed: true },
          eventKey: `assignment:${String(assignment._id)}:assigned`,
        });
      }

      const parsedLimit = Number(requestedLimit);
      const limit = Number.isFinite(parsedLimit) && parsedLimit > 0
        ? Math.min(100, Math.floor(parsedLimit))
        : 10;
      const query: any = { assignmentId: assignment._id, employeeId: objectId(requesterId) };
      if (cursor) {
        const decoded = decodeListCursor(cursor);
        const cursorTimestamp = decoded?.timestamp ? new Date(decoded.timestamp) : null;
        if (!decoded || !cursorTimestamp || Number.isNaN(cursorTimestamp.getTime()) || !isValidId(String(decoded._id))) {
          return failure("Invalid task history cursor");
        }
        query.$or = [
          { timestamp: { $lt: cursorTimestamp } },
          { timestamp: cursorTimestamp, _id: { $lt: objectId(String(decoded._id)) } },
        ];
      }

      const rows = await TaskAssignmentHistoryModel.find(query)
        .sort({ timestamp: -1, _id: -1 })
        .limit(limit + 1)
        .select("_id status timestamp startDate endDate reassignedTo")
        .lean();
      const hasNextPage = rows.length > limit;
      const historyRows = hasNextPage ? rows.slice(0, limit) : rows;
      const last: any = historyRows[historyRows.length - 1];
      const nextCursor = hasNextPage && last
        ? encodeListCursor({ timestamp: new Date(last.timestamp).toISOString(), _id: String(last._id) })
        : null;

      return success("Task history fetched successfully", {
        taskId: String(assignment.taskId),
        assignmentId: String(assignment._id),
        taskTitle: task.title,
        assignedDate: assignment.assignedStartDateKey || task.startDateKey,
        description: task.description,
        history: historyRows.map((item: any) => ({
          status: item.status,
          timestamp: new Date(item.timestamp).getTime(),
          ...(item.startDate ? { startDate: new Date(item.startDate).getTime() } : {}),
          ...(item.endDate ? { endDate: new Date(item.endDate).getTime() } : {}),
          ...(["Reassigned", "Transferred"].includes(item.status) ? {
            reassignedTo: (item.reassignedTo || []).map((recipient: any) => ({
              employeeId: String(recipient.employeeId),
              assignmentId: String(recipient.assignmentId),
              name: recipient.name || null,
              assignmentType: recipient.assignmentType,
              startDate: recipient.startDate ? new Date(recipient.startDate).getTime() : null,
              endDate: recipient.endDate ? new Date(recipient.endDate).getTime() : null,
            })),
          } : {}),
        })),
        pagination: { limit, nextCursor, hasNextPage },
      });
    } catch (error: any) {
      return failure("Unable to fetch task history", [error.message]);
    }
  }

  async listAssignmentSubmissions(assignmentId: string, requesterId: string, isAdmin: boolean, cursor?: string): Promise<any> {
    try {
      if (!isValidId(assignmentId)) return failure("Invalid assignment ID");
      const assignment = await TaskAssignmentModel.findById(assignmentId).lean();
      if (!assignment) return failure("Task assignment not found");
      // A former assignee may still read their own submission versions after
      // transfer. Ownership is the authorization boundary, not active status.
      if (!isAdmin && String(assignment.employeeId) !== requesterId) {
        return failure("You are not allowed to view these submissions");
      }
      if (isAdmin && assignment.isActive !== true) {
        return failure("This assignment is no longer active. The admin submission view is limited to currently assigned employees.");
      }
      if (isAdmin) {
        // Admins need only the latest submission for the active assignment.
        // The employee endpoint below continues to expose all submission versions.
        const latest = assignment.latestSubmissionId
          ? await TaskSubmissionModel.findOne({
              _id: assignment.latestSubmissionId,
              assignmentId: assignment._id,
              taskId: assignment.taskId,
              employeeId: assignment.employeeId,
            }).lean()
          : null;
        const reviewer = latest?.reviewedBy ? await getUsersByIds([latest.reviewedBy]) : new Map();
        return success("Latest submission fetched successfully", {
          submissions: latest ? [{
            ...sanitizeSubmission(latest),
            reviewer: latest.reviewedBy ? reviewer.get(String(latest.reviewedBy)) || null : null,
          }] : [],
          pagination: { limit: 1, nextCursor: null, hasNextPage: false },
        });
      }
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
      if (assignment.isActive !== true || assignment.status === "Transferred") {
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

      try {
        const historyStatus = isReject ? "Rejected" : "Completed";
        await recordAssignmentHistoryEvent({
          taskId: assignment.taskId,
          assignmentId: assignment._id,
          employeeId: assignment.employeeId,
          status: historyStatus,
          timestamp: reviewedSubmission.reviewedAt || new Date(),
          reason: isReject ? normalizedRejectionReason : null,
          performedBy: objectId(adminId),
          actorType: "Admin",
          sourceId: reviewedSubmission._id,
          details: {
            submissionId: String(reviewedSubmission._id),
            version: reviewedSubmission.version,
            reviewAction: isReject ? "Rejected" : "Approved",
          },
          eventKey: `submission:${String(reviewedSubmission._id)}:${historyStatus.toLowerCase()}`,
        });
      } catch (historyError: any) {
        await TaskSubmissionModel.updateOne(
          { _id: reviewedSubmission._id, assignmentId: assignment._id },
          { $set: { status: "Submitted", rejectionReason: "" }, $unset: { reviewedBy: "", reviewedAt: "" } },
        ).catch(() => undefined);
        await TaskAssignmentModel.updateOne(
          { _id: assignment._id, latestSubmissionId: submissionObjectId },
          { $set: { status: "Submitted" } },
        ).catch(() => undefined);
        return failure("The review was saved but its task history could not be recorded. The review was reverted; please try again.", [historyError.message]);
      }

      let taskCompletionHistoryWarning: string | undefined;
      if (!isReject) {
        const activeAssignments = await TaskAssignmentModel.find({ taskId: assignment.taskId, isActive: true })
          .select("_id employeeId status")
          .lean();
        if (activeAssignments.length > 0 && activeAssignments.every((item: any) => item.status === "Completed")) {
          try {
            await recordAssignmentHistoryEvent({
              taskId: assignment.taskId,
              status: "Task Completed",
              timestamp: reviewedSubmission.reviewedAt || new Date(),
              performedBy: objectId(adminId),
              actorType: "Admin",
              details: {
                employeeCount: activeAssignments.length,
                completedCount: activeAssignments.length,
              },
              eventKey: `task:${String(assignment.taskId)}:completed`,
            });
          } catch (_taskCompletionHistoryError) {
            taskCompletionHistoryWarning = "All employee assignments are completed, but the final task-completion history event could not be recorded.";
          }
        }
      }

      const successMessage = isReject
        ? "Submission rejected successfully"
        : "Task approved and completed successfully";

      return success(successMessage, {
        assignment: updatedAssignment,
        submission: sanitizeSubmission(reviewedSubmission),
        ...(taskCompletionHistoryWarning ? { taskCompletionHistoryWarning } : {}),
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
            $or: [
              { isActive: true },
              { isActive: false, status: { $in: ["Transferred", "Reassigned"] } },
            ],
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
