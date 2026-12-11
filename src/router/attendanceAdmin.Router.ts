import express from "express";
import mongoose from "mongoose";
import { AuthClass } from "../middleware/auth.middleware.js";
import { requireTaskAdmin } from "../middleware/task.middleware.js";
import { userModulesDatabaseInitialized } from "../db/userModulesDatabase.js";
import { attendanceTrackingDatabaseInitialized } from "../db/attendanceTrackingDatabase.js";
import { AttendanceAdminController } from "../controller/attendanceAdmin.controller.js";
import { AttendanceTrackingController } from "../controller/attendanceTracking.controller.js";

const router = express.Router();
const authClass = new AuthClass();
const controller = new AttendanceAdminController();
const trackingController = new AttendanceTrackingController();
const trackingDatabaseReady = (_req: any, res: any, next: any) => {
  if (mongoose.connection.readyState !== 1 || !attendanceTrackingDatabaseInitialized) {
    return res.status(503).json({ status: 0, message: "Location tracking service is temporarily unavailable", data: [] });
  }
  next();
};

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
  /* #swagger.summary = 'Generate an attendance PDF and return one signed file URL' */
  /* #swagger.security = [{ "BearerAuth": [] }] */
  /* #swagger.description = 'daily: dateKey. monthly: month and year. yearly: year. custom: startDate and endDate. Current month/year reports stop at today (Asia/Kolkata); future dates are rejected.' */
  /* #swagger.parameters['body'] = { in: 'body', required: true, schema: { employeeId: '64f000000000000000000001', reportType: 'daily', dateKey: '2026-12-07' } } */
  authClass.authMiddelware,
  requireTaskAdmin,
  controller.previewReport
);

router.get(
  "/reports/:reportId/file",
  /* #swagger.tags = ['Attendance Admin'] */
  /* #swagger.summary = 'Preview or download the generated attendance PDF' */
  /* #swagger.parameters['reportId'] = { in: 'path', required: true, type: 'string' } */
  /* #swagger.parameters['expires'] = { in: 'query', required: true, type: 'integer' } */
  /* #swagger.parameters['token'] = { in: 'query', required: true, type: 'string' } */
  /* #swagger.parameters['download'] = { in: 'query', required: false, type: 'boolean', default: false, description: 'Set true to download; omit or set false to preview inline.' } */
  /* #swagger.produces = ['application/pdf'] */
  /* #swagger.security = [] */
  controller.reportFile
);


router.post(
  "/tracking/day-history",
  /* #swagger.tags = ['Tracking Admin'] */
  /* #swagger.summary = 'Get one employee tracking day summary, current status and timeline cards' */
  /* #swagger.security = [{ "BearerAuth": [] }] */
  /* #swagger.parameters['body'] = { in: 'body', required: true, schema: { employeeId: '64f000000000000000000001', dateKey: '2026-12-07' } } */
  trackingDatabaseReady,
  authClass.authMiddelware,
  requireTaskAdmin,
  trackingController.adminDayHistory
);

// Temporarily disabled: route points are included in /tracking/day-history cards.
// router.post(
//   "/tracking/route-points",
//   /* #swagger.tags = ['Tracking Admin'] */
//   /* #swagger.summary = 'Get cursor-paginated GPS route points for a tracking session or one trip' */
//   /* #swagger.security = [{ "BearerAuth": [] }] */
//   /* #swagger.parameters['body'] = { in: 'body', required: true, schema: { trackingSessionId: '64f000000000000000000001', tripId: 'trip-001', limit: 500, cursor: null } } */
//   trackingDatabaseReady,
//   authClass.authMiddelware,
//   requireTaskAdmin,
//   trackingController.adminRoutePoints
// );

export default router;
