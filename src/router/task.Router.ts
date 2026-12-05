import express from "express";
import { TaskController } from "../controller/task.controller.js";
import { AuthClass } from "../middleware/auth.middleware.js";
import { requireTaskAdmin, requireTaskEmployee, requireTaskAccount } from "../middleware/task.middleware.js";
import { uploadTaskDocuments } from "../config/taskUpload.js";
import mongoose from "mongoose";
import { taskDatabaseInitialized } from "../db/taskDatabase.js";

const taskRouter = express.Router();
const taskController = new TaskController();
const authClass = new AuthClass();

taskRouter.use((_req, res, next) => {
  if (mongoose.connection.readyState !== 1 || !taskDatabaseInitialized) {
    return res.status(503).json({
      status: 0,
      message: "Task service is temporarily unavailable because its database is not connected",
      data: [],
    });
  }
  next();
});

// Admin task management

taskRouter.post(
  "/admin/user-options",
  /* #swagger.tags = ['Task Admin'] */
  /* #swagger.summary = 'Search users available for task assignment' */
  /* #swagger.security = [{ "BearerAuth": [] }] */
  /* #swagger.parameters['body'] = { in: 'body', required: false, schema: { search: 'Karthi', cursor: null } } */
  authClass.authMiddelware,
  requireTaskAdmin,
  taskController.getEmployeeOptions
);

taskRouter.post(
  "/admin/users/profile",
  /* #swagger.tags = ['Task Admin'] */
  /* #swagger.summary = 'Get employee profile, task summary and filtered tasks' */
  /* #swagger.description = 'Returns the selected employee profile, aggregate task summary and the profile-page task list in one response. The profile page supports only the visible status dropdown: All, Today, Completed, Upcoming, Re-assign and Rejected. Cursor pagination is available. No search or date-range filters are used on this screen.' */
  /* #swagger.security = [{ "BearerAuth": [] }] */
  /* #swagger.parameters['body'] = { in: 'body', required: true, schema: { employeeId: '64f000000000000000000001', status: 'All', cursor: null } } */
  authClass.authMiddelware,
  requireTaskAdmin,
  taskController.getAdminEmployeeProfile
);

taskRouter.post(
  "/admin/users/tasks",
  /* #swagger.tags = ['Task Admin'] */
  /* #swagger.summary = 'List one selected employee’s tasks for a calendar date' */
  /* #swagger.description = 'Returns only the selected employee’s task assignments that cover the selected calendar date. This is the Employee tab View Tasks screen. The request accepts employeeId, dateKey, limit and cursor only; any other request field, including status, search or date-range fields, is rejected. Pass pagination.nextCursor unchanged to load the next page.' */
  /* #swagger.security = [{ "BearerAuth": [] }] */
  /* #swagger.parameters['body'] = { in: 'body', required: true, schema: { employeeId: '64f000000000000000000001', dateKey: '2026-12-05', limit: 10, cursor: null } } */
  authClass.authMiddelware,
  requireTaskAdmin,
  taskController.listAdminEmployeeTasks
);

taskRouter.post(
  "/admin/tasks",
  /* #swagger.tags = ['Task Admin'] */
  /* #swagger.summary = 'Create a task and assign it to users' */
  /* #swagger.security = [{ "BearerAuth": [] }] */
  /* #swagger.consumes = ['multipart/form-data'] */
  /* #swagger.parameters['title'] = { in: 'formData', type: 'string', required: true, default: 'Repair damaged road' } */
  /* #swagger.parameters['description'] = { in: 'formData', type: 'string', required: true, default: 'Inspect and repair the damaged road near the government school.' } */
  /* #swagger.parameters['startDate'] = { in: 'formData', type: 'string', required: true, default: '2026-12-03' } */
  /* #swagger.parameters['endDate'] = { in: 'formData', type: 'string', required: true, default: '2026-12-10' } */
  /* #swagger.parameters['primaryEmployeeId'] = { in: 'formData', type: 'string', required: true, default: '64f000000000000000000001' } */
  /* #swagger.parameters['additionalEmployeeIds'] = { in: 'formData', type: 'string', required: false, default: '["64f000000000000000000002"]' } */
  /* #swagger.parameters['documents'] = { in: 'formData', type: 'file', required: false, description: 'Optional original task documents. Repeat this field for each PDF, JPEG or PNG file.' } */
  authClass.authMiddelware,
  requireTaskAdmin,
  uploadTaskDocuments,
  taskController.createTask
);

taskRouter.get(
  "/admin/tasks",
  /* #swagger.tags = ['Task Admin'] */
  /* #swagger.summary = 'List tasks for the selected calendar date with cursor pagination' */
  /* #swagger.description = 'Returns task details and an overall Completed/Incomplete progress summary for the selected date. This screen has no status or search filters.' */
  /* #swagger.parameters['dateKey'] = { in: 'query', required: true, type: 'string', description: 'Required selected calendar date in IST (YYYY-MM-DD). Tasks spanning this date are returned.' } */
  /* #swagger.parameters['cursor'] = { in: 'query', required: false, type: 'string', description: 'Opaque cursor returned by the previous response.' } */
  /* #swagger.parameters['limit'] = { in: 'query', required: false, type: 'integer', description: 'Number of tasks per page; defaults to 20.' } */
  /* #swagger.security = [{ "BearerAuth": [] }] */
  authClass.authMiddelware,
  requireTaskAdmin,
  taskController.listAdminTasks
);

taskRouter.get(
  "/admin/tasks/:taskId",
  /* #swagger.tags = ['Task Admin'] */
  /* #swagger.summary = 'Get task details, assignments and submission status for admin' */
  /* #swagger.security = [{ "BearerAuth": [] }] */
  /* #swagger.parameters['taskId'] = { in: 'path', required: true, type: 'string', default: '64f000000000000000000010' } */
  authClass.authMiddelware,
  requireTaskAdmin,
  taskController.getAdminTask
);

taskRouter.put(
  "/admin/tasks/:taskId",
  /* #swagger.tags = ['Task Admin'] */
  /* #swagger.summary = 'Update task details and, when supplied, replace the primary/additional employee roster' */
  /* #swagger.security = [{ "BearerAuth": [] }] */
  /* #swagger.consumes = ['multipart/form-data'] */
  /* #swagger.parameters['taskId'] = { in: 'path', required: true, type: 'string', default: '64f000000000000000000010' } */
  /* #swagger.parameters['title'] = { in: 'formData', type: 'string', required: false, default: 'Updated task title' } */
  /* #swagger.parameters['description'] = { in: 'formData', type: 'string', required: false, default: 'Inspect the repaired road again.' } */
  /* #swagger.parameters['startDate'] = { in: 'formData', type: 'string', required: false, default: '2026-12-04' } */
  /* #swagger.parameters['endDate'] = { in: 'formData', type: 'string', required: false, default: '2026-12-12' } */
  /* #swagger.parameters['primaryEmployeeId'] = { in: 'formData', type: 'string', required: false, default: '64f000000000000000000001', description: 'When supplied, this employee becomes the required Primary assignee and the submitted additionalEmployeeIds list becomes the complete Additional roster.' } */
  /* #swagger.parameters['additionalEmployeeIds'] = { in: 'formData', type: 'string', required: false, default: '["64f000000000000000000002"]', description: 'Optional JSON array of Additional employee IDs. Send [] to keep only the Primary employee. Do not send this field without primaryEmployeeId.' } */
  /* #swagger.parameters['documents'] = { in: 'formData', type: 'file', required: false, description: 'Upload additional original task documents. Repeat this field for each PDF, JPEG or PNG file. Existing documents are retained.' } */
  authClass.authMiddelware,
  requireTaskAdmin,
  uploadTaskDocuments,
  taskController.updateTask
);

taskRouter.get(
  "/admin/assignments/:assignmentId/submissions",
  /* #swagger.tags = ['Task Admin'] */
  /* #swagger.summary = 'Get submission versions for an assignment using cursor pagination' */
  /* #swagger.parameters['cursor'] = { in: 'query', required: false, type: 'string', default: '' } */
  /* #swagger.security = [{ "BearerAuth": [] }] */
  /* #swagger.parameters['assignmentId'] = { in: 'path', required: true, type: 'string', default: '64f000000000000000000020' } */
  authClass.authMiddelware,
  requireTaskAdmin,
  taskController.listAssignmentSubmissions
);

taskRouter.post(
  "/admin/assignments/:assignmentId/review",
  /* #swagger.tags = ['Task Admin'] */
  /* #swagger.summary = 'Approve, reject or request revision for the latest user task submission' */
  /* #swagger.security = [{ "BearerAuth": [] }] */
  /* #swagger.parameters['assignmentId'] = { in: 'path', required: true, type: 'string', default: '64f000000000000000000020' } */
  /* #swagger.parameters['body'] = { in: 'body', required: true, schema: { submissionId: '64f000000000000000000030', action: 'completed' } } */
  authClass.authMiddelware,
  requireTaskAdmin,
  taskController.reviewSubmission
);

// User task management

taskRouter.get(
  "/user/tasks",
  /* #swagger.tags = ['Task User'] */
  /* #swagger.summary = 'List tasks assigned to the authenticated user with cursor pagination' */
  /* #swagger.parameters['status'] = { in: 'query', required: false, type: 'string', default: 'All', enum: ['All', 'Today', 'Upcoming', 'In Progress', 'Submitted', 'Completed', 'Rejected', 'Re-assign', 'History'] } */
  /* #swagger.parameters['cursor'] = { in: 'query', required: false, type: 'string', default: '' } */
  /* #swagger.parameters['search'] = { in: 'query', required: false, type: 'string', default: 'road' } */
  /* #swagger.parameters['fromDate'] = { in: 'query', required: false, type: 'string', default: '2026-12-01' } */
  /* #swagger.parameters['toDate'] = { in: 'query', required: false, type: 'string', default: '2026-12-31' } */
  /* #swagger.security = [{ "BearerAuth": [] }] */
  authClass.authMiddelware,
  requireTaskEmployee,
  taskController.listEmployeeTasks
);

taskRouter.get(
  "/user/tasks/:assignmentId",
  /* #swagger.tags = ['Task User'] */
  /* #swagger.summary = 'Get one task assigned to the authenticated user' */
  /* #swagger.security = [{ "BearerAuth": [] }] */
  /* #swagger.parameters['assignmentId'] = { in: 'path', required: true, type: 'string', default: '64f000000000000000000020' } */
  authClass.authMiddelware,
  requireTaskEmployee,
  taskController.getEmployeeTask
);

taskRouter.post(
  "/user/tasks/:assignmentId/submissions",
  /* #swagger.tags = ['Task User'] */
  /* #swagger.summary = 'Submit task completion details and optional proof files' */
  /* #swagger.security = [{ "BearerAuth": [] }] */
  /* #swagger.consumes = ['multipart/form-data'] */
  /* #swagger.parameters['assignmentId'] = { in: 'path', required: true, type: 'string', default: '64f000000000000000000020' } */
  /* #swagger.parameters['completionDescription'] = { in: 'formData', type: 'string', required: true, default: 'The road inspection and repair work has been completed.' } */
  /* #swagger.parameters['documents'] = { in: 'formData', type: 'file', required: false } */
  /* #swagger.responses[200] = { description: 'Task submitted successfully.', schema: { type: 'object', example: { status: 1, message: 'Task submitted successfully', data: [{ _id: '64f000000000000000000030', taskId: '64f000000000000000000020', assignmentId: '64f000000000000000000010', version: 1, completionDescription: 'The road inspection and repair work has been completed.', documents: [], status: 'Submitted', submittedAt: '2026-12-02T10:00:00.000Z' }] } } } */
  authClass.authMiddelware,
  requireTaskEmployee,
  uploadTaskDocuments,
  taskController.submitTask
);

taskRouter.get(
  "/user/tasks/:assignmentId/submissions",
  /* #swagger.tags = ['Task User'] */
  /* #swagger.summary = 'Get submission history for the authenticated user task using cursor pagination' */
  /* #swagger.parameters['cursor'] = { in: 'query', required: false, type: 'string', default: '' } */
  /* #swagger.security = [{ "BearerAuth": [] }] */
  /* #swagger.parameters['assignmentId'] = { in: 'path', required: true, type: 'string', default: '64f000000000000000000020' } */
  authClass.authMiddelware,
  requireTaskEmployee,
  taskController.listAssignmentSubmissions
);

taskRouter.get(
  "/user/notifications",
  /* #swagger.tags = ['Task User'] */
  /* #swagger.summary = 'List task notifications for the authenticated employee with cursor pagination' */
  /* #swagger.security = [{ "BearerAuth": [] }] */
  /* #swagger.parameters['cursor'] = { in: 'query', required: false, type: 'string', default: '' } */
  /* #swagger.parameters['unreadOnly'] = { in: 'query', required: false, type: 'boolean', default: false } */
  authClass.authMiddelware,
  requireTaskEmployee,
  taskController.listTaskNotifications
);

taskRouter.put(
  "/user/notifications/:notificationId/read",
  /* #swagger.tags = ['Task User'] */
  /* #swagger.summary = 'Mark one task notification as read' */
  /* #swagger.security = [{ "BearerAuth": [] }] */
  /* #swagger.parameters['notificationId'] = { in: 'path', required: true, type: 'string', default: '64f000000000000000000050' } */
  authClass.authMiddelware,
  requireTaskEmployee,
  taskController.markTaskNotificationRead
);

// Authenticated document preview/download for an assigned user or admin.
taskRouter.get(
  "/documents/:documentId",
  /* #swagger.tags = ['Task User'] */
  /* #swagger.summary = 'Preview or download an authorized task document' */
  /* #swagger.security = [{ "BearerAuth": [] }] */
  /* #swagger.parameters['documentId'] = { in: 'path', required: true, type: 'string', default: '64f000000000000000000040' } */
  /* #swagger.parameters['download'] = { in: 'query', required: false, type: 'boolean', default: false } */
  authClass.authMiddelware,
  requireTaskAccount,
  taskController.getDocument
);

export default taskRouter;
