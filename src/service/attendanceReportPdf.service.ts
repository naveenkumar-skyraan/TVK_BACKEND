import puppeteer from "puppeteer";
import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { AttendanceAdminService } from "./attendanceAdmin.service.js";
import { getApiBaseUrl } from "../helper/apiBaseUrl.js";
import { buildAttendanceReportHtml } from "./attendanceReportTemplates.js";

const serviceDirectory = path.dirname(fileURLToPath(import.meta.url));
const reportDirectory = path.resolve(serviceDirectory, "../../private/attendance-reports");
const REPORT_LINK_TTL_SECONDS = 30 * 60;

const getReportLinkSecret = () => {
  const secret = process.env.ATTENDANCE_REPORT_URL_SECRET || process.env.JWT_SECRET;
  if (!secret) throw new Error("Set ATTENDANCE_REPORT_URL_SECRET or JWT_SECRET to sign attendance report URLs");
  return secret;
};

const signReportToken = (reportId: string, expiresAt: number) => createHmac("sha256", getReportLinkSecret()).update(`${reportId}.${expiresAt}`).digest("base64url");

const verifyReportToken = (reportId: string, expiresAtInput: unknown, signatureInput: unknown) => {
  const expiresAt = Number(expiresAtInput);
  const signature = String(signatureInput || "");
  if (!Number.isInteger(expiresAt) || expiresAt <= Math.floor(Date.now() / 1000) || !/^[A-Za-z0-9_-]{40,50}$/.test(signature)) return false;
  const expected = Buffer.from(signReportToken(reportId, expiresAt));
  const actual = Buffer.from(signature);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
};


export class AttendanceReportPdfService {
  private admin = new AttendanceAdminService();

  async generate(input: any): Promise<Buffer> {
    const report = await this.admin.reportData(input);
    const browser = await puppeteer.launch({ headless: true, args: ["--no-sandbox", "--disable-setuid-sandbox"] });
    try {
      const page = await browser.newPage();
      await page.setContent(buildAttendanceReportHtml(report), { waitUntil: "load" });
      return Buffer.from(await page.pdf({ format: "A4", printBackground: true, preferCSSPageSize: true, displayHeaderFooter: false }));
    } finally { await browser.close(); }
  }

  /** Generate once, persist the PDF, and return absolute, short-lived mobile URLs. */
  async createReportLinks(input: any) {
    const pdf = await this.generate(input);
    const reportId = randomUUID();
    const expiresAt = Math.floor(Date.now() / 1000) + REPORT_LINK_TTL_SECONDS;
    const token = signReportToken(reportId, expiresAt);
    await mkdir(reportDirectory, { recursive: true });
    await writeFile(path.join(reportDirectory, `${reportId}.pdf`), pdf, { flag: "wx" });

    const baseUrl = getApiBaseUrl();
    const resourcePath = `/attendance/admin/reports/${reportId}/file`;
    const query = `expires=${expiresAt}&token=${encodeURIComponent(token)}`;
    return {
      reportId,
      fileUrl: `${baseUrl}${resourcePath}?${query}`,
      expiresAt,
      expiresInSeconds: REPORT_LINK_TTL_SECONDS,
      mimeType: "application/pdf",
    };
  }

  async readReport(reportIdInput: unknown, expiresAt: unknown, token: unknown): Promise<Buffer> {
    const reportId = String(reportIdInput || "");
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(reportId)) {
      throw new Error("Invalid reportId");
    }
    if (!verifyReportToken(reportId, expiresAt, token)) throw new Error("Report URL is invalid or expired");
    return readFile(path.join(reportDirectory, `${reportId}.pdf`));
  }
}
