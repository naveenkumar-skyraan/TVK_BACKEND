import express from "express";
import mongoose from "mongoose";
import { AuthClass } from "../middleware/auth.middleware.js";
import { requireTaskAdmin } from "../middleware/task.middleware.js";
import { holidayDatabaseInitialized } from "../db/holidayDatabase.js";
import { HolidayAdminController } from "../controller/holidayAdmin.controller.js";

const router = express.Router();
const authClass = new AuthClass();
const controller = new HolidayAdminController();

router.use((_req, res, next) => {
  if (mongoose.connection.readyState !== 1 || !holidayDatabaseInitialized) {
    return res.status(503).json({
      status: 0,
      message: "Holiday Admin is temporarily unavailable because its database is not ready",
      data: [],
    });
  }
  next();
});

router.post(
  "/admin/list",
  /* #swagger.tags = ['Holiday Admin'] */
  /* #swagger.summary = 'Fetch monthly or yearly holiday entries with database-driven year options' */
  /* #swagger.security = [{ "BearerAuth": [] }] */
  /* #swagger.parameters['body'] = { in: 'body', required: false, schema: { year: 2026, month: 4, limit: 10, cursor: null } } */
  authClass.authMiddelware,
  requireTaskAdmin,
  controller.list,
);

router.post(
  "/admin/save",
  /* #swagger.tags = ['Holiday Admin'] */
  /* #swagger.summary = 'Add a holiday or working-day entry; every request creates a new record, including for an existing date'  */
  /* #swagger.security = [{ "BearerAuth": [] }] */
  /* #swagger.parameters['body'] = { in: 'body', required: true, schema: { dateKey: '2026-04-16', holidayName: 'Pongal Leave', isHoliday: true } } */
  authClass.authMiddelware,
  requireTaskAdmin,
  controller.save,
);

export default router;
