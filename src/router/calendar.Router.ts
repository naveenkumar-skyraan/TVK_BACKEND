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
  if (mongoose.connection.readyState !== 1 || !userModulesDatabaseInitialized) {
    return res.status(503).json({ status: 0, message: "Calendar service is temporarily unavailable", data: [] });
  }
  next();
});

calendarRouter.post(
  "/month",
  /* #swagger.tags = ['Calendar'] */
  /* #swagger.summary = 'Get date-wise assigned-task and personal-note counts for a month' */
  /* #swagger.responses[200] = { description: 'One count object per date. The mobile application creates the calendar grid. Dates without records return zero counts. Attendance is not included.', schema: { type: 'object', example: { status: 1, message: 'Calendar data fetched successfully', data: [{ year: 2026, month: 12, timezone: 'Asia/Kolkata', days: [{ dateKey: '2026-12-01', assignedTaskCount: 2, noteCount: 1 }, { dateKey: '2026-12-02', assignedTaskCount: 0, noteCount: 0 }] }] } } } */
  /* #swagger.security = [{ "BearerAuth": [] }] */
  /* #swagger.parameters['body'] = { in: 'body', required: true, schema: { year: 2026, month: 12 } } */
  authClass.authMiddelware,
  requireTaskEmployee,
  controller.month
);

calendarRouter.post(
  "/day-details",
  /* #swagger.tags = ['Calendar'] */
  /* #swagger.summary = 'Get assigned tasks and personal notes for one selected date' */
  /* #swagger.responses[200] = { description: 'Returns both lists for the selected date. Transferred task assignments remain visible to their former owner as read-only items and cannot be submitted.', schema: { type: 'object', example: { status: 1, message: 'Calendar day details fetched successfully', data: [{ dateKey: '2026-12-01', assignedTaskCount: 1, noteCount: 1, assignedTasks: [{ assignmentId: '64f000000000000000000020', assignmentType: 'Primary', status: 'In Progress', isActive: true, isHistory: false, canSubmit: true, title: 'Field Visit', description: 'Visit the assigned area and submit the field report.', startDateKey: '2026-12-01', endDateKey: '2026-12-03', documentCount: 1 }], notes: [{ _id: '64f000000000000000000040', dateKey: '2026-12-01', title: 'Meeting Notes', description: 'Discussed the field visit.' }] }] } } } */
  /* #swagger.security = [{ "BearerAuth": [] }] */
  /* #swagger.parameters['body'] = { in: 'body', required: true, schema: { dateKey: '2026-12-01' } } */
  authClass.authMiddelware,
  requireTaskEmployee,
  controller.dayDetails
);

export default calendarRouter;
