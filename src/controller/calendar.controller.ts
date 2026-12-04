import type { RequestHandler } from "express";
import { CalendarService } from "../service/calendar.service.js";

export class CalendarController {
  private calendarService = new CalendarService();

  month: RequestHandler = async (req, res) => {
    const result = await this.calendarService.getMonth(req.user!.id, req.body || {});
    return res.status(result.status ? 200 : 400).json(result);
  };

  dayDetails: RequestHandler = async (req, res) => {
    const result = await this.calendarService.getDayDetails(
      req.user!.id,
      req.body?.dateKey ?? req.body?.date,
    );
    return res.status(result.status ? 200 : 400).json(result);
  };
}
