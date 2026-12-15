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
  /* #swagger.description = 'Returns the selected employee profile, aggregate task summary and the profile-page task list in one response. The profile page supports only the visible status dropdown: All, Today, Completed, Upcoming and Rejected. Cursor pagination is available. No search or date-range filters are used on this screen.' */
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
  "/admin/tasks/all",
  /* #swagger.tags = ['Task Admin'] */
  /* #swagger.summary = 'Get all tasks with search, month/year filters and cursor pagination' */
  /* #swagger.parameters['search'] = { in: 'query', required: false, type: 'string', example: 'road' } */
  /* #swagger.parameters['month'] = { in: 'query', required: false, type: 'integer', example: 12, description: 'Month number from 1 to 12. Send together with year.' } */
  /* #swagger.parameters['year'] = { in: 'query', required: false, type: 'integer', example: 2026, description: 'Four-digit year. Send together with month.' } */
  /* #swagger.parameters['limit'] = { in: 'query', required: false, type: 'integer', example: 20 } */
  /* #swagger.parameters['cursor'] = { in: 'query', required: false, type: 'string', description: 'Opaque cursor returned by pagination.nextCursor. Omit on the first request.' } */
  /* #swagger.security = [{ "BearerAuth": [] }] */
  authClass.authMiddelware,
  requireTaskAdmin,
  taskController.listAllAdminTasks
);

taskRouter.get(
  "/admin/tasks/:taskId",
  /* #swagger.tags = ['Task Admin'] */
  /* #swagger.summary = 'Get task details with primary/additional employee IDs and names' */
  /* #swagger.description = 'assignmentConfig contains primaryEmployee: { employeeId, name } and additionalEmployees: [{ employeeId, name }]. Each employee ID is paired with its name once; use assignments for assignment status and transfer history.' */
  /* #swagger.security = [{ "BearerAuth": [] }] */
  /* #swagger.parameters['taskId'] = { in: 'path', required: true, type: 'string', default: '64f000000000000000000010' } */
  authClass.authMiddelware,
  requireTaskAdmin,
  taskController.getAdminTask
);

taskRouter.get(
  "/admin/tasks/:taskId/history",
  /* #swagger.tags = ['Task Admin'] */
  /* #swagger.summary = 'Get the complete task lifecycle history for all employees and admins' */
  /* #swagger.parameters['taskId'] = { in: 'path', required: true, type: 'string', default: '64f000000000000000000010' } */
  /* #swagger.parameters['limit'] = { in: 'query', required: false, type: 'integer', default: 10 } */
  /* #swagger.parameters['cursor'] = { in: 'query', required: false, type: 'string' } */
  /* #swagger.security = [{ "BearerAuth": [] }] */
  authClass.authMiddelware,
  requireTaskAdmin,
  taskController.getAdminTaskHistory
);

taskRouter.put(
  "/admin/tasks/:taskId",
  /* #swagger.tags = ['Task Admin'] */
  /* #swagger.summary = 'Edit task details or reassign one selected employee' */
  /* #swagger.security = [{ "BearerAuth": [] }] */
  /* #swagger.consumes = ['multipart/form-data'] */
  /* #swagger.parameters['taskId'] = { in: 'path', required: true, type: 'string', default: '64f000000000000000000010' } */
  /* #swagger.parameters['click_action'] = { in: 'formData', type: 'string', required: true, enum: ['edit', 'reassign'], default: 'edit' } */
  /* #swagger.parameters['reassign_assignment_id'] = { in: 'formData', type: 'string', required: false, default: 'COPY_SELECTED_ASSIGNMENT_ID', description: 'Required only when click_action is reassign. Identifies the one employee assignment being changed.' } */
  /* #swagger.parameters['reassign_reason'] = { in: 'formData', type: 'string', required: false, description: 'Optional and nullable. Accepted only when click_action is reassign.' } */
  /* #swagger.parameters['title'] = { in: 'formData', type: 'string', required: false, default: 'Updated task title' } */
  /* #swagger.parameters['description'] = { in: 'formData', type: 'string', required: false, default: 'Inspect the repaired road again.' } */
  /* #swagger.parameters['startDate'] = { in: 'formData', type: 'string', required: false, default: '2026-12-04' } */
  /* #swagger.parameters['endDate'] = { in: 'formData', type: 'string', required: false, default: '2026-12-12' } */
  /* #swagger.parameters['primaryEmployeeId'] = { in: 'formData', type: 'string', required: false, default: '64f000000000000000000001', description: 'For reassign, send the final Primary employee. Replacing a selected Primary requires a new employee ID; all non-selected employees retain their roles.' } */
  /* #swagger.parameters['additionalEmployeeIds'] = { in: 'formData', type: 'string', required: false, default: '["64f000000000000000000002"]', description: 'For edit, send the unchanged existing Additional roster when sending primaryEmployeeId. For reassign, send the complete final Additional roster; send [] when none remain.' } */
  /* #swagger.parameters['documents'] = { in: 'formData', type: 'file', required: false, description: 'Upload additional original task documents. Repeat this field for each PDF, JPEG or PNG file. Existing documents are retained.' } */
  authClass.authMiddelware,
  requireTaskAdmin,
  uploadTaskDocuments,
  taskController.updateTask
);

taskRouter.get(
  "/admin/assignments/:assignmentId/submissions",
  /* #swagger.tags = ['Task Admin'] */
  /* #swagger.summary = 'Get the latest submission for a currently assigned employee' */
  /* #swagger.security = [{ "BearerAuth": [] }] */
  /* #swagger.parameters['assignmentId'] = { in: 'path', required: true, type: 'string', default: '64f000000000000000000020' } */
  authClass.authMiddelware,
  requireTaskAdmin,
  taskController.listAssignmentSubmissions
);

taskRouter.post(
  "/admin/assignments/:assignmentId/review",
  /* #swagger.tags = ['Task Admin'] */
  /* #swagger.summary = 'Approve or reject the latest user task submission' */
  /* #swagger.security = [{ "BearerAuth": [] }] */
  /* #swagger.parameters['assignmentId'] = { in: 'path', required: true, type: 'string', default: 'COPY_ASSIGNMENT_ID_FROM_TASK_DETAILS' } */
  /* #swagger.parameters['body'] = { in: 'body', required: true, schema: { submissionId: 'COPY_LATEST_SUBMISSION_ID_FROM_SUBMISSION_RESPONSE', action: 'rejected', rejectionReason: 'The submitted proof does not match the assigned work.' } } */
  authClass.authMiddelware,
  requireTaskAdmin,
  taskController.reviewSubmission
);

// User task management

taskRouter.get(
  "/user/tasks",
  /* #swagger.tags = ['Task User'] */
  /* #swagger.summary = 'List the authenticated user’s tasks for one selected calendar date' */
  /* #swagger.description = 'Returns tasks assigned to the authenticated employee whose assignment period covers dateKey. Transferred assignments remain visible to their former owner as read-only task cards. This is a calendar-based list, not a date-range feed. Only dateKey, limit and cursor are accepted. status, search, fromDate and toDate are not supported.' */
  /* #swagger.parameters['dateKey'] = { in: 'query', required: true, type: 'string', example: '2026-12-07', description: 'Required selected calendar date in IST (YYYY-MM-DD). No default date is applied.' } */
  /* #swagger.parameters['limit'] = { in: 'query', required: false, type: 'integer', example: 10, description: 'Number of tasks per page; defaults to 10 and is capped at 100.' } */
  /* #swagger.parameters['cursor'] = { in: 'query', required: false, type: 'string', example: '', description: 'Opaque cursor from pagination.nextCursor. Omit on the first request.' } */
  /* #swagger.responses[200] = { description: 'Tasks assigned to the authenticated employee that cover the selected date, using cursor pagination.', schema: { type: 'object', example: { status: 1, message: 'Your tasks fetched successfully', data: [{ dateKey: '2026-12-07', tasks: [], pagination: { limit: 10, nextCursor: null, hasNextPage: false } }] } } } */
  /* #swagger.responses[400] = { description: 'dateKey is missing/invalid or an unsupported query parameter was supplied.' } */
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

taskRouter.get(
  "/user/tasks/:assignmentId/history",
  /* #swagger.tags = ['Task User'] */
  /* #swagger.summary = 'Get the complete lifecycle history for one assigned task' */
  /* #swagger.description = 'Returns task title, assigned date, description and lifecycle events newest first. Each event includes status and timestamp (Unix milliseconds). Assigned events include startDate/endDate (Unix milliseconds). Reassigned and Transferred events also include reassignedTo as an array of recipient employees with employeeId, assignmentId, name, assignmentType, startDate and endDate. The authenticated owner can view history after transfer.' */
  /* #swagger.security = [{ "BearerAuth": [] }] */
  /* #swagger.parameters['assignmentId'] = { in: 'path', required: true, type: 'string', default: '64f000000000000000000020' } */
  /* #swagger.parameters['limit'] = { in: 'query', required: false, type: 'integer', default: 10 } */
  /* #swagger.parameters['cursor'] = { in: 'query', required: false, type: 'string' } */
  authClass.authMiddelware,
  requireTaskEmployee,
  taskController.listAssignmentHistory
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
  /* #swagger.summary = 'Get all submission versions for the authenticated employee task using cursor pagination' */
  /* #swagger.description = 'Returns all submission versions and proof documents for the authenticated employee-owned assignment, including after transfer. This is separate from the task lifecycle history endpoint.' */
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
