import type { RequestHandler } from "express";
import { AttendanceTrackingService } from "../service/attendanceTracking.service.js";
import { normalizeAttendanceResponse } from "../helper/attendanceResponse.js";

export class AttendanceTrackingController {
  private service = new AttendanceTrackingService();

  private send = (res: any, result: any) => {
    const { httpStatus, ...body } = result;
    return res.status(result.status ? 200 : Number(httpStatus || 400))
      .json(normalizeAttendanceResponse(body));
  };

  startSession: RequestHandler = async (req, res) => {
    const result = await this.service.startSession(req.user!.id);
    return this.send(res, result);
  };

  stopSession: RequestHandler = async (req, res) => {
    const result = await this.service.stopSession(req.user!.id, req.body?.trackingSessionId);
    return this.send(res, result);
  };

  locationPoints: RequestHandler = async (req, res) => {
    const result = await this.service.ingestLocationPoints(req.user!.id, {
      sessionId: req.body?.trackingSessionId,
      points: req.body?.points,
    });
    return this.send(res, result);
  };

  trackingEvents: RequestHandler = async (req, res) => {
    const result = await this.service.ingestTrackingEvents(req.user!.id, {
      sessionId: req.body?.trackingSessionId,
      events: req.body?.events,
    });
    return this.send(res, result);
  };

  adminDayHistory: RequestHandler = async (req, res) => {
    const result = await this.service.getAdminDayHistory(req.body?.employeeId, req.body?.dateKey);
    return this.send(res, result);
  };

  adminRoutePoints: RequestHandler = async (req, res) => {
    const result = await this.service.getAdminRoutePoints(
      req.body?.trackingSessionId,
      req.body?.tripId,
      req.body?.limit,
      req.body?.cursor
    );
    return this.send(res, result);
  };
}
