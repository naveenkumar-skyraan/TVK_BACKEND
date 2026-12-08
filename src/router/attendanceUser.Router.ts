import express from "express";
import mongoose from "mongoose";
import { AuthClass } from "../middleware/auth.middleware.js";
import { requireTaskEmployee } from "../middleware/task.middleware.js";
import { userModulesDatabaseInitialized } from "../db/userModulesDatabase.js";
import { attendanceTrackingDatabaseInitialized } from "../db/attendanceTrackingDatabase.js";
import { AttendanceController } from "../controller/attendance.controller.js";
import { AttendanceTrackingController } from "../controller/attendanceTracking.controller.js";

const router = express.Router();
const authClass = new AuthClass();
const controller = new AttendanceController();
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
  "/status",
  /* #swagger.tags = ['Attendance User'] */
  /* #swagger.summary = 'Get the authenticated employee attendance status' */
  /* #swagger.security = [{ "BearerAuth": [] }] */
  authClass.authMiddelware,
  requireTaskEmployee,
  controller.status
);

router.post(
  "/timings",
  /* #swagger.tags = ['Attendance User'] */
  /* #swagger.summary = 'Record employee clock-in or clock-out with GPS coordinates' */
  /* #swagger.security = [{ "BearerAuth": [] }] */
  /* #swagger.parameters['body'] = { in: 'body', required: true, schema: { action: 'CLOCK_IN', latitude: 10.7905, longitude: 78.7047 } } */
  authClass.authMiddelware,
  requireTaskEmployee,
  controller.timings
);

router.post(
  "/month-summary",
  /* #swagger.tags = ['Attendance User'] */
  /* #swagger.summary = 'Get the authenticated employee monthly attendance calendar and summary' */
  /* #swagger.security = [{ "BearerAuth": [] }] */
  /* #swagger.parameters['body'] = { in: 'body', required: true, schema: { year: 2026, month: 12 } } */
  authClass.authMiddelware,
  requireTaskEmployee,
  controller.monthSummary
);

router.post(
  "/day-details",
  /* #swagger.tags = ['Attendance User'] */
  /* #swagger.summary = 'Get the authenticated employee attendance details for a date' */
  /* #swagger.security = [{ "BearerAuth": [] }] */
  /* #swagger.parameters['body'] = { in: 'body', required: true, schema: { dateKey: '2026-12-05' } } */
  authClass.authMiddelware,
  requireTaskEmployee,
  controller.dayDetails
);


router.post(
  "/tracking/session/start",
  /* #swagger.tags = ['Tracking Ingestion'] */
  /* #swagger.summary = 'Start or resume the authenticated employee tracking session for the active attendance session' */
  /* #swagger.security = [{ "BearerAuth": [] }] */
  trackingDatabaseReady,
  authClass.authMiddelware,
  requireTaskEmployee,
  trackingController.startSession
);

router.post(
  "/tracking/session/stop",
  /* #swagger.tags = ['Tracking Ingestion'] */
  /* #swagger.summary = 'Stop the authenticated employee tracking session' */
  /* #swagger.security = [{ "BearerAuth": [] }] */
  /* #swagger.parameters['body'] = { in: 'body', required: true, schema: { trackingSessionId: '64f000000000000000000001' } } */
  trackingDatabaseReady,
  authClass.authMiddelware,
  requireTaskEmployee,
  trackingController.stopSession
);

router.post(
  "/tracking/points/batch",
  /* #swagger.tags = ['Tracking Ingestion'] */
  /* #swagger.summary = 'Upload a batch of raw GPS location points for historical route storage' */
  /* #swagger.security = [{ "BearerAuth": [] }] */
  /* #swagger.parameters['body'] = { in: 'body', required: true, schema: { trackingSessionId: '64f000000000000000000001', points: [{ pointId: 'point-001', sequence: 1, capturedAt: 1796634030000, latitude: 10.7905, longitude: 78.7047, accuracyMeters: 8.5, speedMps: 2.4, headingDegrees: 120 }] } } */
  trackingDatabaseReady,
  authClass.authMiddelware,
  requireTaskEmployee,
  trackingController.locationPoints
);

router.post(
  "/tracking/events/batch",
  /* #swagger.tags = ['Tracking Ingestion'] */
  /* #swagger.summary = 'Upload visit, spot, trip and heartbeat tracking events' */
  /* #swagger.security = [{ "BearerAuth": [] }] */
  /* #swagger.parameters['body'] = { in: 'body', required: true, schema: { trackingSessionId: '64f000000000000000000001', events: [{ eventId: 'event-001', eventType: 'trip', action: 'start', occurredAt: 1796634030000, tripId: 'trip-001', latitude: 10.7905, longitude: 78.7047 }] } } */
  trackingDatabaseReady,
  authClass.authMiddelware,
  requireTaskEmployee,
  trackingController.trackingEvents
);

export default router;
