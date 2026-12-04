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
  /* #swagger.summary = 'Get an individual user profile for the admin task module' */
  /* #swagger.security = [{ "BearerAuth": [] }] */
  /* #swagger.parameters['body'] = { in: 'body', required: true, schema: { employeeId: '64f000000000000000000001' } } */
  authClass.authMiddelware,
  requireTaskAdmin,
  taskController.getAdminEmployeeProfile
);

taskRouter.post(
  "/admin/users/tasks",
  /* #swagger.tags = ['Task Admin'] */
  /* #swagger.summary = 'List tasks assigned to one user for admin viewing with cursor pagination' */
  /* #swagger.security = [{ "BearerAuth": [] }] */
  /* #swagger.parameters['body'] = { in: 'body', required: true, schema: { employeeId: '64f000000000000000000001', status: 'All', search: '', fromDate: '2026-12-01', toDate: '2026-12-31', cursor: null } } */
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
  /* #swagger.summary = 'List all tasks for admin' */
  /* #swagger.parameters['page'] = { in: 'query', required: false, type: 'integer', default: 1 } */
  /* #swagger.parameters['limit'] = { in: 'query', required: false, type: 'integer', default: 20 } */
  /* #swagger.parameters['status'] = { in: 'query', required: false, type: 'string', default: 'All', enum: ['All', 'Upcoming', 'In Progress', 'Submitted', 'Rejected', 'Completed'] } */
  /* #swagger.parameters['search'] = { in: 'query', required: false, type: 'string', default: 'road' } */
  /* #swagger.parameters['fromDate'] = { in: 'query', required: false, type: 'string', default: '2026-12-01' } */
  /* #swagger.parameters['toDate'] = { in: 'query', required: false, type: 'string', default: '2026-12-31' } */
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
  "/admin/tasks/:taskId/reassign",
  /* #swagger.tags = ['Task Admin'] */
  /* #swagger.summary = 'Reassign a task by changing dates, primary employee and additional employees' */
  /* #swagger.security = [{ "BearerAuth": [] }] */
  /* #swagger.parameters['taskId'] = { in: 'path', required: true, type: 'string', default: '64f000000000000000000010' } */
  /* #swagger.parameters['body'] = { in: 'body', required: true, schema: { required: ['startDate', 'endDate', 'primaryEmployeeId', 'additionalEmployeeIds'], startDate: '2026-12-04', endDate: '2026-12-12', primaryEmployeeId: '64f000000000000000000001', additionalEmployeeIds: ['64f000000000000000000002', '64f000000000000000000003'] } } */
  /* #swagger.responses[200] = { description: 'Task assignment roster and dates updated. Removed employees are retained as Reassigned history and receive in-app transfer notifications.', schema: { type: 'object', example: { status: 1, message: 'Task reassigned successfully', data: [{ task: { _id: '64f000000000000000000010', title: 'Repair damaged road', startDateKey: '2026-12-04', endDateKey: '2026-12-12' }, assignments: [], reassignedEmployees: [], newAssignments: [], notificationsCreated: 1 }] } } } */
  /* #swagger.responses[400] = { description: 'Invalid task, dates, employee IDs or assignment selection.' } */
  /* #swagger.responses[401] = { description: 'Authentication required.' } */
  /* #swagger.responses[403] = { description: 'Active admin access is required.' } */
  authClass.authMiddelware,
  requireTaskAdmin,
  taskController.reassignTask
);

taskRouter.put(
  "/admin/tasks/:taskId",
  /* #swagger.tags = ['Task Admin'] */
  /* #swagger.summary = 'Update task details, dates and/or attach more original documents; date changes sync active assignment snapshots' */
  /* #swagger.security = [{ "BearerAuth": [] }] */
  /* #swagger.consumes = ['multipart/form-data'] */
  /* #swagger.parameters['taskId'] = { in: 'path', required: true, type: 'string', default: '64f000000000000000000010' } */
  /* #swagger.parameters['title'] = { in: 'formData', type: 'string', required: false, default: 'Updated task title' } */
  /* #swagger.parameters['description'] = { in: 'formData', type: 'string', required: false, default: 'Inspect the repaired road again.' } */
  /* #swagger.parameters['startDate'] = { in: 'formData', type: 'string', required: false, default: '2026-12-04' } */
  /* #swagger.parameters['endDate'] = { in: 'formData', type: 'string', required: false, default: '2026-12-12' } */
  /* #swagger.parameters['documents'] = { in: 'formData', type: 'file', required: false } */
  authClass.authMiddelware,
  requireTaskAdmin,
  uploadTaskDocuments,
  taskController.updateTask
);

taskRouter.post(
  "/admin/tasks/:taskId/assignments",
  /* #swagger.tags = ['Task Admin'] */
  /* #swagger.summary = 'Assign an existing task to additional users' */
  /* #swagger.security = [{ "BearerAuth": [] }] */
  /* #swagger.parameters['taskId'] = { in: 'path', required: true, type: 'string', default: '64f000000000000000000010' } */
  /* #swagger.parameters['body'] = { in: 'body', required: true, schema: { employeeIds: ['64f000000000000000000002', '64f000000000000000000003'] } } */
  /* #swagger.responses[200] = { description: 'Employees assigned successfully.', schema: { type: 'object', example: { status: 1, message: 'Employees assigned successfully', data: [{ _id: '64f000000000000000000011', taskId: '64f000000000000000000020', employeeId: '64f000000000000000000002', assignmentType: 'Additional', status: 'In Progress', isActive: true }] } } } */
  authClass.authMiddelware,
  requireTaskAdmin,
  taskController.addAssignments
);

taskRouter.put(
  "/admin/assignments/:assignmentId/reassign",
  /* #swagger.tags = ['Task Admin'] */
  /* #swagger.summary = 'Send a submitted task back to the same employee for revision' */
  /* #swagger.security = [{ "BearerAuth": [] }] */
  /* #swagger.parameters['assignmentId'] = { in: 'path', required: true, type: 'string', default: '64f000000000000000000020' } */
  /* #swagger.parameters['body'] = { in: 'body', required: false, schema: { revisionReason: 'Please attach a clearer photograph.' } } */
  authClass.authMiddelware,
  requireTaskAdmin,
  taskController.reassignEmployee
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
  /* #swagger.summary = 'Approve or reject the latest user task submission' */
  /* #swagger.security = [{ "BearerAuth": [] }] */
  /* #swagger.parameters['assignmentId'] = { in: 'path', required: true, type: 'string', default: '64f000000000000000000020' } */
  /* #swagger.parameters['body'] = { in: 'body', required: true, schema: { submissionId: '64f000000000000000000030', action: 'reject', rejectionReason: 'The submitted proof is unclear.' } } */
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
