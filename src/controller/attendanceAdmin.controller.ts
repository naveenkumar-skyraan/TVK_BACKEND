import type { RequestHandler } from "express";
import { AttendanceAdminService } from "../service/attendanceAdmin.service.js";
import { AttendanceReportPdfService } from "../service/attendanceReportPdf.service.js";
import { normalizeAttendanceResponse } from "../helper/attendanceResponse.js";

export class AttendanceAdminController {
  private service = new AttendanceAdminService();
  private pdfService = new AttendanceReportPdfService();

  list: RequestHandler = async (req, res) => {
    const result = await this.service.list(req.body?.dateKey, req.body?.status, req.body?.limit, req.body?.cursor, req.body?.search);
    return res.status(result.status ? 200 : 400).json(normalizeAttendanceResponse(result));
  };

  monthSummary: RequestHandler = async (req, res) => {
    const result = await this.service.monthSummary(req.body?.employeeId, req.body?.year, req.body?.month);
    return res.status(result.status ? 200 : 400).json(normalizeAttendanceResponse(result));
  };

  dayDetails: RequestHandler = async (req, res) => {
    const result = await this.service.dayDetails(req.body?.employeeId, req.body?.dateKey ?? req.body?.date);
    return res.status(result.status ? 200 : 400).json(normalizeAttendanceResponse(result));
  };

  previewReport: RequestHandler = async (req, res) => {
    try {
      const links = await this.pdfService.createReportLinks(req.body);
      return res.status(200).json({ status: 1, message: "Attendance report generated successfully", data: [links] });
    } catch (error: any) {
      return res.status(400).json({ status: 0, message: error.message || "Unable to generate attendance report", data: [] });
    }
  };

  downloadReport: RequestHandler = async (req, res) => {
    try {
      const pdf = await this.pdfService.readReport(req.params.reportId, req.query.expires, req.query.token);
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Content-Disposition", 'attachment; filename="attendance-report.pdf"');
      res.setHeader("Content-Length", String(pdf.length));
      res.setHeader("Cache-Control", "private, no-store");
      return res.status(200).send(pdf);
    } catch (error: any) {
      const status = /expired|invalid reportId|invalid or expired/i.test(error.message || "") ? 403 : 404;
      return res.status(status).json({ status: 0, message: error.message || "Unable to download attendance report", data: [] });
    }
  };

  previewFile: RequestHandler = async (req, res) => {
    try {
      const pdf = await this.pdfService.readReport(req.params.reportId, req.query.expires, req.query.token);
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Content-Disposition", 'inline; filename="attendance-report.pdf"');
      res.setHeader("Content-Length", String(pdf.length));
      res.setHeader("Cache-Control", "private, no-store");
      return res.status(200).send(pdf);
    } catch (error: any) {
      const status = /expired|invalid reportId|invalid or expired/i.test(error.message || "") ? 403 : 404;
      return res.status(status).json({ status: 0, message: error.message || "Unable to preview attendance report", data: [] });
    }
  };
}
