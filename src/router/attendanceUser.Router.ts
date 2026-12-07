import express from "express";
import mongoose from "mongoose";
import { AuthClass } from "../middleware/auth.middleware.js";
import { requireTaskEmployee } from "../middleware/task.middleware.js";
import { userModulesDatabaseInitialized } from "../db/userModulesDatabase.js";
import { AttendanceController } from "../controller/attendance.controller.js";

const router = express.Router();
const authClass = new AuthClass();
const controller = new AttendanceController();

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
  /* #swagger.summary = 'Record employee clock-in or clock-out' */
  /* #swagger.security = [{ "BearerAuth": [] }] */
  /* #swagger.parameters['body'] = { in: 'body', required: true, schema: { action: 'CLOCK_IN' } } */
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

export default router;
