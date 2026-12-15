import type { RequestHandler } from "express";
import path from "node:path";
import { TaskService, removeUploadedFiles } from "../service/task.service.js";

const getFiles = (req: any): Express.Multer.File[] =>
  Array.isArray(req.files) ? req.files as Express.Multer.File[] : [];

export class TaskController {
  private taskService = new TaskService();

  getEmployeeOptions: RequestHandler = async (req, res) => {
    const result = await this.taskService.getEmployeeOptions(
      String(req.body?.search || ""),
      req.body?.cursor ? String(req.body.cursor) : undefined
    );
    return res.status(result.status ? 200 : 400).json(result);
  };

  createTask: RequestHandler = async (req, res) => {
    const files = getFiles(req);
    try {
      const result = await this.taskService.createTask(req.body, req.user!.id, files);
      if (!result.status) removeUploadedFiles(files);
      return res.status(result.status ? 200 : 400).json(result);
    } catch (error: any) {
      removeUploadedFiles(files);
      return res.status(500).json({ status: 0, message: "Unable to create task", data: [error.message] });
    }
  };

  getAdminEmployeeProfile: RequestHandler = async (req, res) => {
    const result = await this.taskService.getAdminEmployeeProfile(
      String(req.body?.employeeId || ""),
      req.body || {},
    );
    return res.status(result.status ? 200 : 404).json(result);
  };

  listAdminEmployeeTasks: RequestHandler = async (req, res) => {
    // This calendar endpoint accepts only employeeId, dateKey and cursor pagination.
    // Reject profile-page status/search/date-range filters instead of silently applying them.
    const allowedFields = new Set(["employeeId", "dateKey", "limit", "cursor"]);
    const unsupportedFields = Object.keys(req.body || {}).filter((field) => !allowedFields.has(field));
    if (unsupportedFields.length) {
      return res.status(400).json({
        status: 0,
        message: `Unsupported request field(s): ${unsupportedFields.join(", ")}. Allowed fields: employeeId, dateKey, limit, cursor.`,
        data: [],
      });
    }

    const result = await this.taskService.listAdminEmployeeTasks(
      String(req.body?.employeeId || ""),
      {
        dateKey: req.body?.dateKey,
        limit: req.body?.limit,
        cursor: req.body?.cursor,
      },
    );
    return res.status(result.status ? 200 : 400).json(result);
  };

  // Existing calendar endpoint: preserve the required dateKey-based behaviour.
  listAdminTasks: RequestHandler = async (req, res) => {
    const result = await this.taskService.listAdminTasks(req.query);
    return res.status(result.status ? 200 : 400).json(result);
  };

  // Separate All Task screen: search + optional month/year + cursor pagination.
  listAllAdminTasks: RequestHandler = async (req, res) => {
    const allowedFields = new Set(["search", "month", "year", "limit", "cursor"]);
    const unsupportedFields = Object.keys(req.query || {}).filter((field) => !allowedFields.has(field));
    if (unsupportedFields.length) {
      return res.status(400).json({
        status: 0,
        message: `Unsupported query parameter(s): ${unsupportedFields.join(", ")}. Allowed parameters: search, month, year, limit, cursor.`,
        data: [],
      });
    }

    const nonStringFields = Object.entries(req.query || {})
      .filter(([, value]) => value !== undefined && typeof value !== "string")
      .map(([field]) => field);
    if (nonStringFields.length) {
      return res.status(400).json({
        status: 0,
        message: `Each query parameter must be supplied once as a single value: ${nonStringFields.join(", ")}.`,
        data: [],
      });
    }

    const result = await this.taskService.listAllAdminTasks(req.query);
    return res.status(result.status ? 200 : 400).json(result);
  };

  getAdminTaskHistory: RequestHandler = async (req, res) => {
    const result = await this.taskService.listAdminTaskHistory(
      req.params.taskId,
      req.query.cursor ? String(req.query.cursor) : undefined,
      req.query.limit,
    );
    return res.status(result.status ? 200 : 400).json(result);
  };

  getAdminTask: RequestHandler = async (req, res) => {
    const result = await this.taskService.getAdminTask(req.params.taskId);
    return res.status(result.status ? 200 : 404).json(result);
  };

  updateTask: RequestHandler = async (req, res) => {
    const files = getFiles(req);
    const result = await this.taskService.updateTask(req.params.taskId, req.body, req.user!.id, files);
    if (!result.status) removeUploadedFiles(files);
    return res.status(result.status ? 200 : 400).json(result);
  };

  listEmployeeTasks: RequestHandler = async (req, res) => {
    // Task User list is calendar-driven: one selected date plus cursor pagination.
    // Reject legacy feed filters so clients cannot accidentally use date ranges.
    const allowedFields = new Set(["dateKey", "limit", "cursor"]);
    const unsupportedFields = Object.keys(req.query || {}).filter((field) => !allowedFields.has(field));
    if (unsupportedFields.length) {
      return res.status(400).json({
        status: 0,
        message: `Unsupported query parameter(s): ${unsupportedFields.join(", ")}. Allowed parameters: dateKey, limit, cursor.`,
        data: [],
      });
    }

    const dateKey = req.query.dateKey;
    if (typeof dateKey !== "string") {
      return res.status(400).json({
        status: 0,
        message: "dateKey is required and must use YYYY-MM-DD format",
        data: [],
      });
    }

    const rawLimit = req.query.limit;
    if (rawLimit !== undefined && (typeof rawLimit !== "string" || !/^\d+$/.test(rawLimit) || Number(rawLimit) < 1)) {
      return res.status(400).json({ status: 0, message: "limit must be a positive integer", data: [] });
    }

    const cursor = req.query.cursor;
    if (cursor !== undefined && typeof cursor !== "string") {
      return res.status(400).json({ status: 0, message: "cursor must be a string", data: [] });
    }

    const result = await this.taskService.listEmployeeTasksForDate(req.user!.id, {
      dateKey,
      limit: rawLimit === undefined ? undefined : Number(rawLimit),
      cursor,
    });
    return res.status(result.status ? 200 : 400).json(result);
  };

  getEmployeeTask: RequestHandler = async (req, res) => {
    const result = await this.taskService.getEmployeeTask(req.params.assignmentId, req.user!.id);
    return res.status(result.status ? 200 : 404).json(result);
  };

  submitTask: RequestHandler = async (req, res) => {
    const files = getFiles(req);
    const result = await this.taskService.submitTask(
      req.params.assignmentId,
      req.user!.id,
      req.body.completionDescription,
      files
    );
    if (!result.status) removeUploadedFiles(files);
    return res.status(result.status ? 200 : 400).json(result);
  };

  listAssignmentHistory: RequestHandler = async (req, res) => {
    const result = await this.taskService.listAssignmentHistory(
      req.params.assignmentId,
      req.user!.id,
      req.query.cursor ? String(req.query.cursor) : undefined,
      req.query.limit,
    );
    return res.status(result.status ? 200 : 404).json(result);
  };

  listAssignmentSubmissions: RequestHandler = async (req, res) => {
    const isAdmin = req.user?.role === "Admin";
    const result = await this.taskService.listAssignmentSubmissions(
      req.params.assignmentId,
      req.user!.id,
      isAdmin,
      req.query.cursor ? String(req.query.cursor) : undefined
    );
    return res.status(result.status ? 200 : 403).json(result);
  };

  listTaskNotifications: RequestHandler = async (req, res) => {
    const result = await this.taskService.listTaskNotifications(req.user!.id, req.query);
    return res.status(result.status ? 200 : 400).json(result);
  };

  markTaskNotificationRead: RequestHandler = async (req, res) => {
    const result = await this.taskService.markTaskNotificationRead(req.user!.id, req.params.notificationId);
    return res.status(result.status ? 200 : 404).json(result);
  };

  reviewSubmission: RequestHandler = async (req, res) => {
    const body = req.body && typeof req.body === "object" && !Array.isArray(req.body)
      ? req.body
      : {};
    const allowedFields = new Set(["submissionId", "action", "rejectionReason"]);
    const unsupportedFields = Object.keys(body).filter((field) => !allowedFields.has(field));
    if (unsupportedFields.length) {
      return res.status(400).json({
        status: 0,
        message: `Unsupported request field(s): ${unsupportedFields.join(", ")}. Allowed fields: submissionId, action, rejectionReason.`,
        data: [],
      });
    }

    const submissionId = String(body.submissionId || "").trim();
    const action = String(body.action || "").trim();
    const rejectionReason = String(body.rejectionReason || "").trim();

    if (!submissionId) {
      return res.status(400).json({
        status: 0,
        message: "submissionId is required. Send the _id of the latest submission being reviewed.",
        data: [],
      });
    }
    if (!action) {
      return res.status(400).json({
        status: 0,
        message: "action is required. Use completed to approve or rejected to reject the submission.",
        data: [],
      });
    }

    const result = await this.taskService.reviewSubmission(
      String(req.params.assignmentId || "").trim(),
      submissionId,
      action,
      rejectionReason,
      req.user!.id
    );
    return res.status(result.status ? 200 : 400).json(result);
  };

  getDocument: RequestHandler = async (req, res) => {
    const result = await this.taskService.getDocument(
      req.params.documentId,
      req.user!.id,
      req.user?.role === "Admin"
    );

    if (!result.status || !result.document) {
      return res.status(404).json({ status: 0, message: result.message || "Document not found", data: [] });
    }

    const privateRoot = path.resolve(process.cwd(), "private_uploads", "tasks");
    const filePath = path.resolve(result.document.storagePath);
    if (!filePath.startsWith(`${privateRoot}${path.sep}`)) {
      return res.status(403).json({ status: 0, message: "Document path is not permitted", data: [] });
    }

    res.setHeader("Content-Type", result.document.mimeType);
    res.setHeader("X-Content-Type-Options", "nosniff");
    const disposition = String(req.query.download || "") === "true" ? "attachment" : "inline";
    const filename = encodeURIComponent(result.document.originalName || "document");
    res.setHeader("Content-Disposition", `${disposition}; filename*=UTF-8''${filename}`);

    return res.sendFile(filePath, (error) => {
      if (error && !res.headersSent) {
        res.status(404).json({ status: 0, message: "Document file is unavailable", data: [] });
      }
    });
  };
}
