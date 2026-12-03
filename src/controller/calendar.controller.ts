import type { RequestHandler } from "express";
import { CalendarService } from "../service/calendar.service.js";

export class CalendarController {
  private calendarService = new CalendarService();

  month: RequestHandler = async (req, res) => {
    const result = await this.calendarService.getMonth(req.user!.id, req.body || {});
    return res.status(result.status ? 200 : 400).json(result);
  };
}
