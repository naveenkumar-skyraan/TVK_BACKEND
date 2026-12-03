import express from "express";
import mongoose from "mongoose";
import { AuthClass } from "../middleware/auth.middleware.js";
import { requireTaskEmployee } from "../middleware/task.middleware.js";
import { userModulesDatabaseInitialized } from "../db/userModulesDatabase.js";
import { CalendarController } from "../controller/calendar.controller.js";

const calendarRouter = express.Router();
const authClass = new AuthClass();
const controller = new CalendarController();

calendarRouter.use((_req, res, next) => {
  if (mongoose.connection.readyState !== 1 || mongoose.connection.name !== "tvk" || !userModulesDatabaseInitialized) {
    return res.status(503).json({ status: 0, message: "Calendar service is temporarily unavailable", data: [] });
  }
  next();
});

calendarRouter.post(
  "/month",
  /* #swagger.tags = ['Calendar'] */
  /* #swagger.summary = 'Get monthly calendar markers for attendance, assigned tasks and personal notes' */
  /* #swagger.responses[200] = { description: 'Monthly calendar markers with optional selected-date details. Includes attendance, task and note markers.', schema: { type: 'object', example: { status: 1, message: 'Calendar data fetched successfully', data: [{ year: 2026, month: 12, timezone: 'Asia/Kolkata', days: [{ dateKey: '2026-12-01', attendanceStatus: 'PRESENT', dayType: 'WORKING_DAY', hasAttendance: true, assignedTaskCount: 1, noteCount: 1, markers: ['ATTENDANCE', 'ASSIGNED_TASK', 'MY_NOTES'] }] }] } } } */
  /* #swagger.security = [{ "BearerAuth": [] }] */
  /* #swagger.parameters['body'] = { in: 'body', required: true, schema: { year: 2026, month: 12, selectedDate: '2026-12-01' } } */
  authClass.authMiddelware,
  requireTaskEmployee,
  controller.month
);

export default calendarRouter;
