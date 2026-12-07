import puppeteer from "puppeteer";
import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { AttendanceAdminService } from "./attendanceAdmin.service.js";
import { getApiBaseUrl } from "../helper/apiBaseUrl.js";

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

const esc = (v: unknown) => String(v ?? "").replace(/[&<>"']/g, (c) => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]!));
const dateLabel = (v: string) => new Date(`${v}T00:00:00+05:30`).toLocaleDateString("en-IN", { day:"2-digit", month:"short", year:"numeric", timeZone:"Asia/Kolkata" });
const timeLabel = (v: unknown) => v ? new Date(Number(v)).toLocaleTimeString("en-IN", { hour:"2-digit", minute:"2-digit", hour12:true, timeZone:"Asia/Kolkata" }) : "—";

const reportHtml = (r: any) => {
  const attendancePct = r.totalDays ? Math.round((r.presentDays / r.totalDays) * 100) : 0;
  const bars = r.days.map((d: any) => `<div class="bar-col"><div class="bar" style="height:${Math.max(3,Math.round((d.workingMilliseconds||0)/36000000*10))}px"></div><small>${esc(d.dateKey.slice(-2))}</small></div>`).join("");
  const rows = r.days.map((d: any) => {
    const sessions = (d.sessions || []).map((s: any) => `${timeLabel(s.clockInAt)} – ${timeLabel(s.clockOutAt)}`).join("<br>") || "—";
    return `<tr><td>${esc(dateLabel(d.dateKey))}<small>${esc(d.dayOfWeek)}</small></td><td><span class="pill ${d.attendanceStatus==='PRESENT'||d.attendanceStatus==='CLOCKED_IN'?'green':d.attendanceStatus==='ABSENT'?'red':'gold'}">${esc(d.attendanceStatus.replace('_',' '))}</span></td><td>${sessions}</td><td>${esc(d.workingDuration)}</td><td>${esc(d.breakDuration)}</td></tr>`;
  }).join("");
  const daily = r.reportType === "daily";
  const yearly = r.reportType === "yearly";
  const subtitle = `${dateLabel(r.startDate)}${r.startDate !== r.endDate ? ` – ${dateLabel(r.endDate)}` : ""}`;
  const chartTitle = daily ? "Work session timeline" : yearly ? "Monthly attendance overview" : "Daily working hours";
  const chart = daily
    ? `<div class="timeline">${(r.days[0]?.sessions||[]).map((s:any,i:number)=>`<div class="event"><b>${i%2===0?'CLOCK IN':'CLOCK OUT'}</b><strong>${timeLabel(i%2===0?s.clockInAt:s.clockOutAt)}</strong></div>`).join('') || '<p class="muted">No punch records for this date</p>'}</div>`
    : `<div class="bars">${bars || '<p class="muted">No attendance data</p>'}</div>`;
  const cards = `<div class="metrics"><div><small>TOTAL DAYS</small><b>${r.totalDays}</b></div><div><small>PRESENT</small><b class="green-text">${r.presentDays}</b></div><div><small>ABSENT</small><b class="red-text">${r.absentDays}</b></div><div><small>HOLIDAYS</small><b class="gold-text">${r.holidayDays}</b></div></div>`;
  const extra = daily ? `<div class="metrics two"><div><small>WORKING HOURS</small><b>${esc(r.totalWorkingDuration)}</b></div><div><small>BREAK HOURS</small><b>${esc(r.totalBreakDuration)}</b></div></div>` : `<div class="summary-row"><div class="donut" style="--pct:${attendancePct}"><span>${attendancePct}%<small>Attendance</small></span></div><div class="summary-copy"><h3>Attendance Activity Report</h3><p>${r.presentDays} present days recorded from ${r.totalDays} calendar days in the selected period.</p><p><b>${esc(r.totalWorkingDuration)}</b> total working time &nbsp; <b>${esc(r.totalBreakDuration)}</b> total break time</p></div></div>`;
  return `<!doctype html><html><head><meta charset="utf-8"><style>
  @page{size:A4;margin:18mm 14mm 17mm}*{box-sizing:border-box}body{font-family:Arial,Helvetica,sans-serif;color:#252525;margin:0;font-size:10px;background:#fff}.top{display:flex;justify-content:space-between;align-items:center;border-bottom:2px solid #a40000;padding:0 0 12px}.brand{font-size:10px;color:#a40000;font-weight:700;letter-spacing:1.4px}.doc-title{font-size:19px;color:#a40000;font-weight:700;margin:17px 0 4px}.sub{color:#777;font-size:10px}.person{background:#fffaf0;border-radius:8px;padding:12px;margin:15px 0;display:flex;justify-content:space-between}.person b{font-size:13px}.muted{color:#777}.section-title{font-size:12px;color:#a40000;font-weight:700;margin:17px 0 9px}.metrics{display:grid;grid-template-columns:repeat(4,1fr);gap:8px}.metrics>div{border:1px solid #eee;border-radius:7px;padding:10px;background:#fffdf8}.metrics small{display:block;color:#777;font-size:8px;letter-spacing:.5px;margin-bottom:6px}.metrics b{font-size:17px}.metrics.two{grid-template-columns:repeat(2,1fr);margin-top:9px}.green-text{color:#16864a}.red-text{color:#b00000}.gold-text{color:#b68a00}.summary-row{display:flex;align-items:center;gap:20px;background:#fffaf0;padding:14px;border-radius:8px}.donut{width:92px;height:92px;border-radius:50%;background:conic-gradient(#16864a calc(var(--pct)*1%),#eee 0);display:grid;place-items:center;flex-shrink:0}.donut:before{content:"";position:absolute;width:68px;height:68px;border-radius:50%;background:white}.donut span{z-index:1;font-size:17px;font-weight:bold;text-align:center}.donut small{display:block;font-size:8px;color:#777;font-weight:normal}.summary-copy h3{margin:0 0 6px;color:#a40000;font-size:12px}.summary-copy p{margin:4px 0;color:#555;line-height:1.45}.chartbox{border:1px solid #eee;border-radius:7px;padding:12px}.bars{height:120px;display:flex;align-items:flex-end;gap:4px;border-bottom:1px solid #ddd;padding:5px 0}.bar-col{flex:1;display:flex;flex-direction:column;align-items:center;justify-content:flex-end;height:100%;gap:4px}.bar{background:#a40000;width:65%;border-radius:3px 3px 0 0;min-height:3px}.bar-col small{font-size:7px;color:#777}.timeline{display:flex;flex-wrap:wrap;gap:9px}.event{border-left:3px solid #a40000;background:#fffaf0;padding:8px 12px;min-width:90px}.event b{display:block;font-size:8px;color:#777}.event strong{font-size:12px}.legend{display:flex;gap:14px;margin-top:9px;color:#666;font-size:8px}.dot{display:inline-block;width:7px;height:7px;border-radius:50%;margin-right:4px}.table{width:100%;border-collapse:collapse;margin-top:8px;font-size:8px}.table th{background:#fff4e8;color:#8e0000;text-align:left;padding:8px 6px}.table td{border-bottom:1px solid #eee;padding:7px 6px;vertical-align:top}.table td small{display:block;color:#888;margin-top:3px}.pill{display:inline-block;border-radius:10px;padding:3px 6px;font-size:7px}.pill.green{background:#e3f5e9;color:#16753e}.pill.red{background:#fde8e8;color:#a40000}.pill.gold{background:#fff4cc;color:#8a6a00}.foot{position:fixed;bottom:-9mm;left:0;right:0;border-top:1px solid #ddd;padding-top:6px;color:#888;font-size:8px;display:flex;justify-content:space-between}.page-break{page-break-before:always}
  </style></head><body><div class="top"><div class="brand">TVK · ATTENDANCE MANAGEMENT</div><div class="muted">CONFIDENTIAL EMPLOYEE REPORT</div></div><div class="doc-title">Attendance Activity Report</div><div class="sub">${esc(r.reportType.toUpperCase())} REPORT · ${esc(subtitle)}</div><div class="person"><div><small class="muted">EMPLOYEE</small><br><b>${esc(r.employee.name)}</b><br><span class="muted">Employee Code: ${esc(r.employee.employeeCode||'—')}</span></div><div style="text-align:right"><small class="muted">REPORT GENERATED</small><br><b>${esc(new Date(r.generatedAt).toLocaleString('en-IN',{timeZone:'Asia/Kolkata'}))}</b><br><span class="muted">Timezone: Asia/Kolkata</span></div></div><div class="section-title">Attendance Summary</div>${cards}${extra}<div class="section-title">${esc(chartTitle)}</div><div class="chartbox">${chart}<div class="legend"><span><i class="dot" style="background:#16864a"></i>Present</span><span><i class="dot" style="background:#b00000"></i>Absent</span><span><i class="dot" style="background:#d6b23a"></i>Holiday</span></div></div><div class="section-title">Detailed Attendance Records</div><table class="table"><thead><tr><th>DATE</th><th>STATUS</th><th>ATTENDANCE SESSIONS</th><th>WORKING</th><th>BREAK</th></tr></thead><tbody>${rows}</tbody></table><div class="foot"><span>TVK Attendance Activity Report</span><span>Generated in Asia/Kolkata timezone</span></div></body></html>`;
};

export class AttendanceReportPdfService {
  private admin = new AttendanceAdminService();

  async generate(input: any): Promise<Buffer> {
    const report = await this.admin.reportData(input);
    const browser = await puppeteer.launch({ headless: true, args: ["--no-sandbox", "--disable-setuid-sandbox"] });
    try {
      const page = await browser.newPage();
      await page.setContent(reportHtml(report), { waitUntil: "networkidle0" });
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
    const resourcePath = `/attendance/admin/reports/${reportId}`;
    const query = `expires=${expiresAt}&token=${encodeURIComponent(token)}`;
    return {
      reportId,
      previewUrl: `${baseUrl}${resourcePath}/preview?${query}`,
      downloadUrl: `${baseUrl}${resourcePath}/download?${query}`,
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
