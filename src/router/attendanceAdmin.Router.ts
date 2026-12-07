import express from "express";
import mongoose from "mongoose";
import { AuthClass } from "../middleware/auth.middleware.js";
import { requireTaskAdmin } from "../middleware/task.middleware.js";
import { userModulesDatabaseInitialized } from "../db/userModulesDatabase.js";
import { AttendanceAdminController } from "../controller/attendanceAdmin.controller.js";

const router = express.Router();
const authClass = new AuthClass();
const controller = new AttendanceAdminController();

router.use((_req, res, next) => {
  if (mongoose.connection.readyState !== 1 || !userModulesDatabaseInitialized) {
    return res.status(503).json({ status: 0, message: "Attendance service is temporarily unavailable", data: [] });
  }
  next();
});

router.post(
  "/list",
  /* #swagger.tags = ['Attendance Admin'] */
  /* #swagger.summary = 'List employee attendance for an admin-selected date using cursor pagination' */
  /* #swagger.security = [{ "BearerAuth": [] }] */
  /* #swagger.parameters['body'] = { in: 'body', required: true, schema: { dateKey: '2026-12-05', status: 'all', limit: 20, cursor: null, search: '' } } */
  authClass.authMiddelware,
  requireTaskAdmin,
  controller.list
);

router.post(
  "/month-summary",
  /* #swagger.tags = ['Attendance Admin'] */
  /* #swagger.summary = 'Get the selected employee monthly attendance calendar and summary' */
  /* #swagger.security = [{ "BearerAuth": [] }] */
  /* #swagger.parameters['body'] = { in: 'body', required: true, schema: { employeeId: '64f000000000000000000001', year: 2026, month: 12 } } */
  authClass.authMiddelware,
  requireTaskAdmin,
  controller.monthSummary
);

router.post(
  "/day-details",
  /* #swagger.tags = ['Attendance Admin'] */
  /* #swagger.summary = 'Get the selected employee attendance details for a date' */
  /* #swagger.security = [{ "BearerAuth": [] }] */
  /* #swagger.parameters['body'] = { in: 'body', required: true, schema: { employeeId: '64f000000000000000000001', dateKey: '2026-12-05' } } */
  authClass.authMiddelware,
  requireTaskAdmin,
  controller.dayDetails
);

router.post(
  "/reports/preview",
  /* #swagger.tags = ['Attendance Admin'] */
  /* #swagger.summary = 'Generate an attendance PDF and return absolute preview and download URLs' */
  /* #swagger.security = [{ "BearerAuth": [] }] */
  /* #swagger.parameters['body'] = { in: 'body', required: true, schema: { employeeId: '64f000000000000000000001', reportType: 'monthly', month: 12, year: 2026 } } */
  authClass.authMiddelware,
  requireTaskAdmin,
  controller.previewReport
);

router.get(
  "/reports/:reportId/preview",
  /* #swagger.tags = ['Attendance Admin'] */
  /* #swagger.summary = 'Open the generated PDF inline using its signed URL' */
  /* #swagger.parameters['reportId'] = { in: 'path', required: true, type: 'string' } */
  /* #swagger.parameters['expires'] = { in: 'query', required: true, type: 'integer', description: 'Signed URL expiration time in Unix seconds' } */
  /* #swagger.parameters['token'] = { in: 'query', required: true, type: 'string', description: 'HMAC signature returned by the report generation API' } */
  /* #swagger.produces = ['application/pdf'] */
  controller.previewFile
);

router.get(
  "/reports/:reportId/download",
  /* #swagger.tags = ['Attendance Admin'] */
  /* #swagger.summary = 'Download the generated PDF using its signed URL' */
  /* #swagger.parameters['reportId'] = { in: 'path', required: true, type: 'string' } */
  /* #swagger.parameters['expires'] = { in: 'query', required: true, type: 'integer', description: 'Signed URL expiration time in Unix seconds' } */
  /* #swagger.parameters['token'] = { in: 'query', required: true, type: 'string', description: 'HMAC signature returned by the report generation API' } */
  /* #swagger.produces = ['application/pdf'] */
  controller.downloadReport
);

export default router;
