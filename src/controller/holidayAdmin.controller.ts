import type { RequestHandler } from "express";
import { HolidayAdminService } from "../service/holidayAdmin.service.js";

export class HolidayAdminController {
  private service = new HolidayAdminService();

  list: RequestHandler = async (req, res) => {
    const result = await this.service.list(req.body || {});
    return res.status(result.status ? 200 : 400).json(result);
  };

  save: RequestHandler = async (req, res) => {
    const result = await this.service.save(req.body || {}, String(req.user?.id || ""));
    return res.status(result.status ? 200 : 400).json(result);
  };
}
