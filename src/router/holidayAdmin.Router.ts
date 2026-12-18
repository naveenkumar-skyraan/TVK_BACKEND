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
  /* #swagger.summary = 'Fetch monthly or yearly holiday dates with their nested holiday descriptions' */
  /* #swagger.security = [{ "BearerAuth": [] }] */
  /* #swagger.parameters['body'] = { in: 'body', required: false, schema: { year: 2027, month: 1, limit: 10, cursor: null } } */
  authClass.authMiddelware,
  requireTaskAdmin,
  controller.list,
);

router.post(
  "/admin/save",
  /* #swagger.tags = ['Holiday Admin'] */
  /* #swagger.summary = 'Append or update a holiday description for a date, or mark the date as a working day' */
  /* #swagger.security = [{ "BearerAuth": [] }] */
  /* #swagger.parameters['body'] = { in: 'body', required: true, schema: { dateKey: '2027-01-14', isHoliday: true, name: 'Pongal', holidayId: null } } */
  authClass.authMiddelware,
  requireTaskAdmin,
  controller.save,
);

export default router;
