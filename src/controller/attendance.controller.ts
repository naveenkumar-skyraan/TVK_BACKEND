import type { RequestHandler } from "express";
import { AttendanceService } from "../service/attendance.service.js";
import { normalizeAttendanceResponse } from "../helper/attendanceResponse.js";

export class AttendanceController {
  private attendanceService = new AttendanceService();

  status: RequestHandler = async (req, res) => {
    const result = await this.attendanceService.getCurrentStatus(req.user!.id);
    return res.status(result.status ? 200 : 500).json(normalizeAttendanceResponse(result));
  };

  timings: RequestHandler = async (req, res) => {
    const result = await this.attendanceService.recordTiming(
      req.user!.id,
      String(req.body?.action || ""),
      req.body?.latitude,
      req.body?.longitude,
    );
    if (!result.status) {
      const message = String(result.message || "");
      const httpStatus = message.includes("already clocked in") || message.includes("not currently clocked in") ||
        message.includes("already been closed") || message.includes("active attendance session") ? 409 : 400;
      return res.status(httpStatus).json(normalizeAttendanceResponse(result));
    }
    return res.status(200).json(normalizeAttendanceResponse(result));
  };

  monthSummary: RequestHandler = async (req, res) => {
    const result = await this.attendanceService.getMonthSummary(
      req.user!.id,
      req.body?.year,
      req.body?.month
    );
    return res.status(result.status ? 200 : 400).json(normalizeAttendanceResponse(result));
  };

  dayDetails: RequestHandler = async (req, res) => {
    const result = await this.attendanceService.getDayDetails(
      req.user!.id,
      req.body?.dateKey ?? req.body?.date
    );
    return res.status(result.status ? 200 : 400).json(normalizeAttendanceResponse(result));
  };
}
