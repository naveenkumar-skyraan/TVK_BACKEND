const NAVY = "#18263D";
const BLUE = "#397BEE";
const BLUE_DARK = "#386FE8";
const GOLD = "#BD7C20";
const RED = "#A00000";
const TEXT = "#18263D";
const MUTED = "#66758C";
const BORDER = "#D4DDE9";
const PALE = "#F5F7FB";
const PROFILE_BG = "#F5F7FB";
const AVATAR_BG = "#FFFBED";
const DATE_BG = "#FFE7E7";
const HYPHEN = "#91A0B3";
const ABSENT = "#CB5B54";
const ORANGE = "#E4A347";
const GOLD_DARK = "#B77716";

const esc = (value: unknown) => String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]!));
const dateObject = (key: string) => new Date(`${key}T00:00:00.000Z`);
const dateLabel = (key: string, includeYear = true) => dateObject(key).toLocaleDateString("en-IN", { day: "2-digit", month: "short", ...(includeYear ? { year: "numeric" } : {}), timeZone: "UTC" });
const dateLong = (key: string) => dateObject(key).toLocaleDateString("en-IN", { weekday: "short", day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" });
const dateFull = (key: string) => dateObject(key).toLocaleDateString("en-GB", { day: "2-digit", month: "long", year: "numeric", timeZone: "UTC" });
const reportDateRangeLabel = (r: any) => r.startDate === r.endDate ? dateFull(r.startDate) : `${dateFull(r.startDate)} – ${dateFull(r.endDate)}`;
const timeLabel = (value: unknown) => {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return "—";
  return new Date(Number(value)).toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", hour12: true, timeZone: "Asia/Kolkata" });
};
const durationLabel = (ms: number) => {
  const minutes = Math.max(0, Math.floor((Number(ms) || 0) / 60000));
  return `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, "0")}m`;
};
const initials = (name: string) => name.trim().split(/\s+/).slice(0, 2).map((part) => part[0] || "").join("").toUpperCase() || "—";
const periodLabel = (r: any) => `${dateLabel(r.startDate)}${r.startDate === r.endDate ? "" : ` – ${dateLabel(r.endDate)}`}`;
const exportLabel = (value: number) => {
  const date = new Date(value);
  const datePart = date.toLocaleDateString("en-US", { month: "short", day: "2-digit", year: "numeric", timeZone: "Asia/Kolkata" });
  const timePart = date.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", hour12: true, timeZone: "Asia/Kolkata" });
  return `${datePart} · ${timePart}`;
};
const clockSpanLabel = (day: any, generatedAt: number) => {
  const sessions = Array.isArray(day?.sessions) ? day.sessions : [];
  if (!sessions.length) return "0h 00m clock span";
  const first = Number(sessions[0].clockInAt);
  const lastSession = sessions[sessions.length - 1];
  const last = lastSession?.clockOutAt === undefined ? generatedAt : Number(lastSession.clockOutAt);
  return `${durationLabel(Math.max(0, last - first))} clock span`;
};

const svgDonut = (segments: Array<{ label: string; value: number; color: string }>, centerTop: string, centerBottom: string, size = 148) => {
  const total = segments.reduce((sum, item) => sum + Math.max(0, item.value), 0);
  const radius = 48, circumference = 2 * Math.PI * radius;
  let offset = 0;
  const rings = total > 0 ? segments.filter((item) => item.value > 0).map((item) => {
    const length = circumference * (item.value / total);
    const circle = `<circle cx="64" cy="64" r="${radius}" fill="none" stroke="${item.color}" stroke-width="17" stroke-dasharray="${length} ${circumference - length}" stroke-dashoffset="${-offset}" transform="rotate(-90 64 64)"/>`;
    offset += length;
    return circle;
  }).join("") : `<circle cx="64" cy="64" r="${radius}" fill="none" stroke="${BORDER}" stroke-width="17"/>`;
  return `<svg width="${size}" height="${size}" viewBox="0 0 128 128" role="img" aria-label="${esc(centerBottom)}">${rings}<text x="64" y="60" text-anchor="middle" font-size="21" font-weight="700" fill="${NAVY}">${esc(centerTop)}</text><text x="64" y="76" text-anchor="middle" font-size="8" fill="${MUTED}">${esc(centerBottom)}</text></svg>`;
};

const legend = (items: Array<{ label: string; color: string }>) => `<div class="legend">${items.map((item) => `<span><i style="background:${item.color}"></i>${esc(item.label)}</span>`).join("")}</div>`;
const metric = (label: string, value: string, accent = BLUE) => `<div class="metric"><div class="metric-heading"><span class="metric-accent" style="background:${accent}"></span><div class="metric-label">${esc(label)}</div></div><div class="metric-value">${esc(value)}</div></div>`;

const workBreakDonut = (r: any) => {
  const worked = Math.max(0, r.totalWorkingMilliseconds || 0);
  const breaks = Math.max(0, r.totalBreakMilliseconds || 0);
  const total = worked + breaks;
  const workedPct = total ? Math.round((worked / total) * 1000) / 10 : 0;
  const breakPct = total ? Math.round((breaks / total) * 1000) / 10 : 0;
  const day = Array.isArray(r.days) ? r.days[0] : null;
  return `<div class="donut-panel"><div class="panel-title">Work &amp; break distribution</div><div class="panel-subtitle">${esc(clockSpanLabel(day, r.generatedAt))}</div><div class="donut-content"><div class="donut-wrap">${svgDonut([{ label: "Worked", value: worked, color: BLUE }, { label: "Break", value: breaks, color: GOLD }], `${workedPct}%`, "working", 144)}</div><div class="donut-copy"><div class="worked-key"><i></i><span>Worked</span></div><div class="big-stat">${durationLabel(worked)}</div><div class="break-key"><i></i><span>Break · ${breakPct}%</span></div><div class="break-stat">${durationLabel(breaks)}</div></div></div></div>`;
};

const dailyTimelineSvg = (day: any, generatedAt: number) => {
  const sessions = day?.sessions || [];
  const width = 660, left = 36, right = 632, y = 44;
  const all = sessions.flatMap((session: any) => [Number(session.clockInAt), session.clockOutAt === undefined ? null : Number(session.clockOutAt)]).filter((x: any) => x !== null && Number.isFinite(x));
  const policyStart = day?.shiftStartTime || "09:00";
  const policyEnd = day?.shiftEndTime || "21:00";
  const toMinutes = (value: number) => { const d = new Date(value + 330 * 60000); return d.getUTCHours() * 60 + d.getUTCMinutes(); };
  const parseTime = (value: string) => { const [h, m] = value.split(":").map(Number); return h * 60 + m; };
  let min = Math.min(parseTime(policyStart), ...(all.length ? all.map(toMinutes) : []));
  let max = Math.max(parseTime(policyEnd), ...(all.length ? all.map(toMinutes) : []));
  min = Math.max(0, Math.floor(min / 60) * 60 - 30);
  max = Math.min(1440, Math.ceil(max / 60) * 60 + 30);
  if (max <= min) max = min + 60;
  const x = (minutes: number) => left + ((minutes - min) / (max - min)) * (right - left);
  const fallbackTicks = Array.from({ length: 5 }, (_, i) => min + ((max - min) * i / 4));
  const eventTicks = [...new Set(sessions.flatMap((session: any) => [
    Number(session.clockInAt),
    session.clockOutAt === undefined ? null : Number(session.clockOutAt),
  ]).filter((value: any) => value !== null && Number.isFinite(value)).map(toMinutes))].sort((a, b) => a - b);
  const ticks = eventTicks.length ? eventTicks : fallbackTicks;
  const grid = ticks.map((minutes, index) => {
    const label = `${String(Math.floor(minutes / 60)).padStart(2,"0")}:${String(Math.round(minutes % 60)).padStart(2,"0")}`;
    const anchor = index === 0 ? "start" : index === ticks.length - 1 ? "end" : "middle";
    return `<line x1="${x(minutes)}" y1="24" x2="${x(minutes)}" y2="69" stroke="${BORDER}" stroke-dasharray="2 3"/><text x="${x(minutes)}" y="88" text-anchor="${anchor}" font-size="9" fill="${MUTED}">${label}</text>`;
  }).join("");
  const tracks = sessions.map((session: any) => {
    const start = x(toMinutes(Number(session.clockInAt)));
    const endVal = session.clockOutAt === undefined ? generatedAt : Number(session.clockOutAt);
    const end = x(toMinutes(endVal));
    return `<line x1="${start}" y1="${y}" x2="${Math.max(start + 2, end)}" y2="${y}" stroke="${BLUE}" stroke-width="9" stroke-linecap="round"/><circle cx="${start}" cy="${y}" r="5" fill="${BLUE}"/><circle cx="${Math.max(start + 2, end)}" cy="${y}" r="5" fill="${session.clockOutAt === undefined ? GOLD : BLUE_DARK}"/>`;
  }).join("");
  const breaks = sessions.slice(0, -1).map((session: any, index: number) => {
    const next = sessions[index + 1];
    if (session.clockOutAt === undefined) return "";
    const a = x(toMinutes(Number(session.clockOutAt))), b = x(toMinutes(Number(next.clockInAt)));
    return b > a ? `<line x1="${a}" y1="${y}" x2="${b}" y2="${y}" stroke="${GOLD}" stroke-width="7" stroke-linecap="round"/>` : "";
  }).join("");
  const first = sessions.length ? timeLabel(sessions[0].clockInAt) : "—";
  const lastSession = sessions[sessions.length - 1];
  const last = lastSession?.clockOutAt ? timeLabel(lastSession.clockOutAt) : (lastSession ? "In progress" : "—");
  return `<div class="timeline-panel"><div class="timeline-head"><div><span class="panel-kicker">CLOCK-IN / CLOCK-OUT</span><strong>${esc(first)}</strong><small>First clock-in</small></div><div class="align-right"><strong>${esc(last)}</strong><small>Last clock-out</small></div></div><svg viewBox="0 0 ${width} 100" width="100%" height="100" role="img">${grid}<line x1="${left}" y1="${y}" x2="${right}" y2="${y}" stroke="${BORDER}" stroke-width="2"/>${breaks}${tracks}</svg>${legend([{label:"Clock in / worked",color:BLUE},{label:"Break",color:GOLD}])}</div>`;
};

const eventRows = (day: any) => {
  const events: any[] = [];
  for (const session of (day?.sessions || [])) {
    events.push({ timestamp: Number(session.clockInAt), activity: "Clock In" });
    if (session.clockOutAt !== undefined) events.push({ timestamp: Number(session.clockOutAt), activity: session.autoClockedOut ? "Clock Out (Automatic)" : "Clock Out" });
  }
  events.sort((a, b) => a.timestamp - b.timestamp);
  return events.length ? events.map((event) => `<tr><td>${esc(timeLabel(event.timestamp))}</td><td>${esc(event.activity)}</td></tr>`).join("") : `<tr><td colspan="2" class="empty-cell">No attendance events recorded for this date</td></tr>`;
};

const clockPatternSvg = (days: any[]) => {
  const width = 720, height = 176, left = 48, right = 704, top = 12, bottom = 137;
  const timeMinute = (value: number) => { const d = new Date(value + 330 * 60000); return d.getUTCHours() * 60 + d.getUTCMinutes(); };
  const min = 6 * 60, max = 22 * 60;
  const y = (v: number) => bottom - ((v - min) / (max - min)) * (bottom - top);
  const x = (i: number) => days.length <= 1 ? (left + right) / 2 : left + (i / (days.length - 1)) * (right - left);
  const grid = [6,9,12,15,18,21].map((hour) => `<line x1="${left}" y1="${y(hour*60)}" x2="${right}" y2="${y(hour*60)}" stroke="${BORDER}"/><text x="${left-9}" y="${y(hour*60)+3}" text-anchor="end" font-size="8" fill="${MUTED}">${String(hour).padStart(2,"0")}:00</text>`).join("");
  const marks = days.map((day, index) => {
    if (!day.firstClockInAt) return "";
    const xx = x(index), firstY = y(timeMinute(day.firstClockInAt));
    const lastY = day.lastClockOutAt ? y(timeMinute(day.lastClockOutAt)) : null;
    const out = lastY === null ? "" : `<line x1="${xx}" y1="${firstY}" x2="${xx}" y2="${lastY}" stroke="${GOLD_DARK}" stroke-width="2.5"/><circle cx="${xx}" cy="${lastY}" r="4" fill="${GOLD_DARK}"/>`;
    return `<circle cx="${xx}" cy="${firstY}" r="4" fill="${BLUE}"/>${out}`;
  }).join("");
  const step = days.length > 20 ? Math.ceil(days.length / 15) : 1;
  const labels = days.map((day, index) => index % step === 0 || index === days.length - 1 ? `<text x="${x(index)}" y="157" text-anchor="middle" font-size="8" fill="${MUTED}">${esc(day.dateKey.slice(-2))}</text>` : "").join("");
  return `<svg viewBox="0 0 ${width} ${height}" width="100%" height="176" role="img" aria-label="Daily clock-in and clock-out pattern">${grid}${marks}${labels}</svg>`;
};

const barChartSvg = (items: any[], series: Array<{ key: string; label: string; color: string }>, unit = "") => {
  const width = 340, height = 185, left = 30, right = 330, top = 15, bottom = 145;
  const stackedValues = items.map((item) => series.reduce((sum, current) => sum + Math.max(0, Number(item[current.key]) || 0), 0));
  const maxValue = Math.max(1, ...stackedValues);
  const step = items.length ? (right - left) / items.length : 0;
  const barWidth = Math.max(4, Math.min(22, step * 0.56));
  const grid = [0, 0.25, 0.5, 0.75, 1].map((ratio) => {
    const val = maxValue * ratio, yy = bottom - ratio * (bottom - top);
    return `<line x1="${left}" y1="${yy}" x2="${right}" y2="${yy}" stroke="${BORDER}"/><text x="${left-5}" y="${yy+3}" text-anchor="end" font-size="7" fill="${MUTED}">${Math.round(val)}${esc(unit)}</text>`;
  }).join("");
  const bars = items.map((item, index) => {
    let offset = 0;
    const rects = series.map((s) => {
      const value = Math.max(0, Number(item[s.key]) || 0);
      const h = value / maxValue * (bottom - top);
      const x0 = left + index * step + (step - barWidth) / 2;
      const y0 = bottom - offset - h;
      offset += h;
      return `<rect x="${x0}" y="${y0}" width="${barWidth}" height="${Math.max(0,h)}" rx="2" fill="${s.color}"/>`;
    }).join("");
    const label = String(item.label || item.monthLabel || item.dateLabel || "");
    return `${rects}<text x="${left + index * step + step / 2}" y="160" text-anchor="middle" font-size="${items.length > 16 ? 6 : 8}" fill="${MUTED}">${esc(label)}</text>`;
  }).join("");
  return `<svg viewBox="0 0 ${width} ${height}" width="100%" height="185" role="img">${grid}${bars}</svg>`;
};

const dailyHoursSvg = (days: any[], key: "workingMilliseconds" | "breakMilliseconds", color: string, suffix: string) => {
  const isBreak = key === "breakMilliseconds";
  const divisor = isBreak ? 60000 : 3600000;
  const unit = isBreak ? "m" : "h";
  const items = days.map((day) => ({ label: `${day.dayOfWeekShort || ""} ${day.dateKey.slice(-2)}`.trim(), value: Math.round((day[key] || 0) / divisor * 10) / 10 }));
  return barChartSvg(items, [{ key: "value", label: suffix, color }], unit);
};

const table = (headers: string[], rows: string, extraClass = "") => `<table class="data-table ${extraClass}"><thead><tr>${headers.map((h) => `<th>${esc(h)}</th>`).join("")}</tr></thead><tbody>${rows || `<tr><td colspan="${headers.length}" class="empty-cell">No attendance records</td></tr>`}</tbody></table>`;
const employeeHeader = (r: any) => {
  const userRoleLabel = r.employee.userRole === undefined || r.employee.userRole === null ? "undefined" : String(r.employee.userRole);
  return `<div class="employee-card"><div class="avatar">${esc(initials(r.employee.name))}</div><div class="employee-main"><div class="employee-name">${esc(r.employee.name)}${r.employee.employeeCode ? ` <span class="employee-code">(${esc(r.employee.employeeCode)})</span>` : ""}</div><div class="employee-meta">${esc(userRoleLabel)}</div></div><div class="export-meta"><span>EXPORTED TIMESTAMP</span><strong>${esc(exportLabel(r.generatedAt))}</strong></div></div>`;
};
const reportBadgeLabel = (r: any) => {
  if (r.reportType === "monthly") return dateObject(r.startDate).toLocaleDateString("en-IN", { month: "long", year: "numeric", timeZone: "UTC" });
  if (r.reportType === "yearly") return r.startDate.slice(0, 4);
  return reportDateRangeLabel(r);
};
const reportHead = (r: any) => `<div class="brand-row"><div class="brand-mark"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5.5" y="4.8" width="13" height="16" rx="2" fill="none" stroke="#FFFFFF" stroke-width="1.8"/><rect x="9" y="2.7" width="6" height="4.2" rx="1.5" fill="${RED}" stroke="#FFFFFF" stroke-width="1.6"/><path d="M8.5 12.3l2.1 2.1 4.8-5M8.5 17.2h7" fill="none" stroke="#FFFFFF" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg></div><div class="brand-text">WORKFORCE <span>/</span> ATTENDANCE</div><div class="date-chip">${esc(reportBadgeLabel(r))}</div></div><h1>Attendance Activity Report</h1><div class="subtitle">Employee Time Logs &amp; Verification Audit</div><div class="rule"></div>${employeeHeader(r)}`;
const summaryCards = (r: any) => `<div class="summary-metrics">${metric("TOTAL WORKED", r.totalWorkingDuration, BLUE)}${metric("BREAK DURATION", r.totalBreakDuration, GOLD)}</div>`;
const dashValue = () => `<span class="dash-value">—</span>`;
const timeCell = (value: unknown) => value === null || value === undefined ? dashValue() : esc(timeLabel(value));
const dayTableRows = (days: any[]) => days.map((day) => {
  const first = timeCell(day.firstClockInAt);
  const last = timeCell(day.lastClockOutAt);
  return `<tr><td><strong>${esc(dateLong(day.dateKey))}</strong></td><td>${first}</td><td>${last}</td><td>${esc(day.breakDuration)}</td><td><strong>${esc(day.workingDuration)}</strong></td></tr>`;
}).join("");
const monthTableRows = (months: any[]) => months.map((month) => `<tr><td><strong>${esc(month.monthLabel)}</strong></td><td>${month.presentDays}</td><td>${month.absentDays}</td><td>${esc(month.workingDuration)}</td></tr>`).join("");
const monthlyDistributionPanel = (r: any) => {
  const current = Math.max(0, r.currentDays || 0);
  const weeklyOff = Math.max(0, r.weeklyOffDays || 0);
  const segments = [
    { label: "Present", value: r.presentDays, color: BLUE },
    { label: "Absent", value: r.absentDays, color: ABSENT },
    { label: "Weekly off", value: weeklyOff, color: BORDER },
    { label: "In progress", value: current, color: ORANGE },
  ];
  const donut = svgDonut(segments, String(r.totalDays), "CALENDAR DAYS", 150);
  return `<div class="panel"><div class="panel-title">Attendance distribution</div><div class="distribution"><div>${donut}</div><div class="distribution-stats">${segments.map((item) => `<div class="distribution-item"><i style="background:${item.color}"></i><span>${esc(item.label)}</span><strong>${String(item.value).padStart(2,"0")}</strong></div>`).join("")}</div></div></div>`;
};
const monthlyHoursPanel = (r: any) => {
  const average = r.presentDays ? durationLabel(r.averageWorkingMilliseconds) : "0h 00m";
  return `<div class="panel"><div class="panel-title">Hours from detail rows</div><div class="hours-big">${esc(r.totalWorkingDuration)}</div><div class="hours-caption">Total worked</div><div class="hours-split"><div><strong>${esc(r.totalBreakDuration)}</strong><span>Total breaks</span></div><div><strong>${esc(average)}</strong><span>Average / present day</span></div></div><div class="small-note">${r.presentDays} days with attendance records out of ${r.totalDays} calendar days.</div></div>`;
};
const monthChartItems = (months: any[]) => months.map((month) => ({ label: month.monthLabel.split(" ")[0], presentDays: month.presentDays, absentDays: month.absentDays, hours: Math.round(month.workingMilliseconds / 3600000 * 10) / 10 }));

const dailyTemplate = (r: any) => {
  const day = r.days[0];
  const logs = table(["EVENT TIME", "ACTIVITY"], eventRows(day), "event-table");
  return `${reportHead(r)}<section class="section"><div class="daily-section-heading"><div class="section-heading">Daily Attendance Overview</div><div class="section-subtitle">${esc(dateFull(day.dateKey))} · calculated from the clock-in / clock-out events above</div></div><div class="daily-overview"><div class="panel">${workBreakDonut(r)}</div><div class="panel">${dailyTimelineSvg(day, r.generatedAt)}</div></div><div class="summary-metrics daily-summary">${metric("TOTAL WORKED", r.totalWorkingDuration, BLUE)}${metric("BREAK DURATION", r.totalBreakDuration, GOLD)}</div></section><section class="section"><div class="section-heading">Detailed Clock In / Clock Out Logs</div>${logs}</section>`;
};
const monthlyTemplate = (r: any) => {
  const tableRows = dayTableRows(r.days);
  return `${reportHead(r)}<section class="section">${summaryCards(r)}<div class="section-heading">Monthly Attendance Overview <span>${esc(periodLabel(r))}</span></div><div class="two-panels">${monthlyDistributionPanel(r)}${monthlyHoursPanel(r)}</div><div class="panel chart-panel"><div class="panel-title">Clock-in / clock-out pattern</div><div class="chart-key">${legend([{label:"Clock in",color:BLUE},{label:"Clock out",color:GOLD_DARK}])}</div>${clockPatternSvg(r.days)}<div class="small-note">Each date plots the first clock-in and final clock-out recorded for that day.</div></div></section><section class="section"><div class="section-heading">Detailed Clock In / Clock Out Logs</div>${table(["DAY / DATE", "CLOCK IN", "CLOCK OUT", "BREAK", "TOTAL HOURS"], tableRows)}</section>`;
};
const yearlyTemplate = (r: any) => {
  const months = r.months || [];
  const attendanceChart = barChartSvg(monthChartItems(months), [{key:"presentDays",label:"Present",color:BLUE},{key:"absentDays",label:"Absent",color:ORANGE}]);
  const hoursChart = barChartSvg(monthChartItems(months), [{key:"hours",label:"Hours worked",color:BLUE}]);
  return `${reportHead(r)}<section class="section">${summaryCards(r)}<div class="section-heading">Attendance at a glance <span>${esc(periodLabel(r))}</span></div><div class="two-panels"><div class="panel"><div class="panel-title">Attendance by record</div>${attendanceChart}${legend([{label:"Present",color:BLUE},{label:"Absent",color:ORANGE}])}</div><div class="panel"><div class="panel-title">Hours worked by record</div>${hoursChart}<div class="chart-foot">Monthly worked hours</div></div></div></section><section class="section"><div class="section-heading">Detailed Attendance Summary</div>${table(["MONTH", "PRESENT", "ABSENT", "HOURS WORKED"], monthTableRows(months))}</section>`;
};
const customTemplate = (r: any) => {
  const workChart = dailyHoursSvg(r.days, "workingMilliseconds", BLUE, "Hours worked");
  const breakChart = dailyHoursSvg(r.days, "breakMilliseconds", GOLD, "Break duration");
  return `${reportHead(r)}<section class="section">${summaryCards(r)}<div class="section-heading">Attendance at a glance <span>${esc(periodLabel(r))}</span></div><div class="two-panels"><div class="panel"><div class="panel-title">Daily hours worked</div>${workChart}</div><div class="panel"><div class="panel-title">Daily break duration</div>${breakChart}</div></div></section><section class="section"><div class="section-heading">Detailed Clock In / Clock Out Logs</div>${table(["DAY / DATE", "CLOCK IN", "CLOCK OUT", "BREAK", "TOTAL HOURS"], dayTableRows(r.days))}</section>`;
};

const css = `
@page{size:A4;margin:13mm 13mm 14mm}*{box-sizing:border-box}html,body{margin:0;padding:0;background:#fff;color:${TEXT};font-family:Inter,Arial,Helvetica,sans-serif;font-size:9px;font-synthesis:none;-webkit-print-color-adjust:exact;print-color-adjust:exact}body{line-height:1.35}.brand-row{height:24px;display:flex;align-items:center;gap:7px}.brand-mark{width:24px;height:24px;background:${RED};color:#fff;border-radius:5px;display:grid;place-items:center}.brand-mark svg{width:16px;height:16px;display:block}.brand-text{font-size:8px;letter-spacing:.45px;font-weight:700;color:${RED}}.brand-text span{color:${RED}}.date-chip{margin-left:auto;color:${RED};background:${DATE_BG};padding:4px 8px;border-radius:4px;font-size:8px;font-weight:700}h1{font-size:21px;line-height:1.15;letter-spacing:-.45px;color:${NAVY};margin:8px 0 2px}.subtitle{color:${MUTED};font-size:8px}.rule{height:1px;background:${RED};margin:12px 0 10px}.employee-card{display:flex;align-items:center;gap:10px;background:${PROFILE_BG};border:1px solid ${BORDER};border-radius:7px;padding:10px 12px;min-height:49px}.avatar{width:32px;height:32px;flex:0 0 32px;border-radius:6px;display:grid;place-items:center;background:${AVATAR_BG};color:${RED};font-size:9px;font-weight:700}.employee-main{flex:1}.employee-name{font-size:11px;font-weight:700;color:${NAVY}}.employee-code{font-size:8px;font-weight:500;color:${MUTED}}.employee-meta{font-size:7px;color:${MUTED};margin-top:2px}.export-meta{text-align:right}.export-meta span{display:block;font-size:6px;letter-spacing:.45px;color:${MUTED}}.export-meta strong{display:block;color:${NAVY};font-size:8px}.section{margin-top:11px;page-break-inside:auto}.section-heading{font-size:11px;font-weight:700;color:${NAVY};margin:0 0 8px;display:flex;align-items:center;justify-content:space-between}.section-heading span{font-size:7px;color:${MUTED};font-weight:400}.daily-section-heading{margin:0 0 10px}.daily-section-heading .section-heading{margin:0 0 3px}.section-subtitle{font-size:8px;color:${MUTED}}.summary-metrics{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:14px}.metric{position:relative;border:1px solid ${BORDER};border-radius:6px;padding:9px 10px;min-height:54px;background:#FFFFFF;overflow:hidden}.metric-heading{display:flex;align-items:center;gap:6px}.metric-accent{display:inline-block;width:3px;height:13px;flex:0 0 3px;border-radius:2px}.metric-label{font-size:7px;letter-spacing:.4px;color:${MUTED};font-weight:700}.metric-value{font-size:17px;color:${NAVY};font-weight:700;margin-top:5px}.daily-overview{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:9px}.daily-overview>.panel{min-width:0;overflow:hidden}.donut-wrap{min-width:0}.donut-wrap svg{max-width:100%;height:auto}.timeline-panel{min-width:0}.timeline-panel svg{display:block;max-width:100%;width:100%;height:auto}.panel{border:1px solid ${BORDER};border-radius:7px;background:#FFFFFF;padding:10px;page-break-inside:avoid}.panel-title{font-size:9px;color:${NAVY};font-weight:700;margin-bottom:8px}.panel-kicker{font-size:7px;color:${MUTED};font-weight:700;letter-spacing:.35px}.donut-panel{display:block;min-height:178px}.panel-subtitle{font-size:7px;color:${MUTED};margin-top:-5px;margin-bottom:5px}.donut-content{display:flex;align-items:center;gap:8px}.donut-wrap{width:48%;display:flex;align-items:center;justify-content:center}.donut-copy{flex:1}.worked-key,.break-key{display:flex;align-items:center;gap:5px;font-size:7px;color:${MUTED}}.worked-key i,.break-key i{display:inline-block;width:7px;height:7px;border-radius:1px;background:${BLUE}}.break-key i{background:${GOLD}}.break-stat{font-size:11px;color:${GOLD};font-weight:700;margin-top:2px}.big-stat{font-size:18px;color:${NAVY};font-weight:700;margin-top:9px}.stat-label{font-size:7px;color:${MUTED}}.secondary-stat{font-size:11px;color:${GOLD};font-weight:700;margin-top:10px}.secondary-stat span{font-size:7px;color:${MUTED};font-weight:400}.legend{display:flex;flex-wrap:wrap;gap:9px;margin-top:8px}.legend span{display:inline-flex;align-items:center;gap:4px;font-size:7px;color:${MUTED}}.legend i{display:inline-block;width:7px;height:7px;border-radius:50%}.timeline-panel{min-height:178px}.timeline-head{display:flex;justify-content:space-between;align-items:flex-start;margin:6px 0 9px}.timeline-head strong{display:block;font-size:14px;color:${NAVY};margin-top:3px}.timeline-head small{display:block;font-size:7px;color:${MUTED}}.align-right{text-align:right}.daily-summary{margin-top:9px;margin-bottom:0}.data-table{width:100%;border-collapse:collapse;font-size:8px;margin-top:5px}.data-table thead{display:table-header-group}.data-table th{padding:8px 7px;text-align:left;color:${MUTED};background:${PALE};font-size:7px;font-weight:700;letter-spacing:.25px;border-bottom:1px solid ${BORDER}}.data-table td{padding:8px 7px;border-bottom:1px solid ${BORDER};color:${TEXT};vertical-align:middle}.data-table tbody tr:nth-child(even){background:${PALE}}.data-table tr{break-inside:avoid;page-break-inside:avoid}.data-table td strong{color:${NAVY}}.empty-cell{text-align:center;color:${MUTED};padding:18px!important}.dash-value,.dash-cell{color:${HYPHEN}!important}.dash-cell{padding-left:7px!important}.two-panels{display:grid;grid-template-columns:1fr 1fr;gap:9px}.distribution{display:flex;align-items:center;gap:8px}.distribution>div:first-child{width:52%;display:grid;place-items:center}.distribution-stats{flex:1}.distribution-item{display:grid;grid-template-columns:8px 1fr 20px;align-items:center;gap:5px;margin:7px 0;font-size:7px;color:${MUTED}}.distribution-item i{width:7px;height:7px;border-radius:50%}.distribution-item strong{font-size:9px;color:${NAVY};text-align:right}.hours-big{font-size:24px;font-weight:700;color:${NAVY};margin:12px 0 0}.hours-caption{font-size:7px;color:${MUTED}}.hours-split{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:14px;padding-top:10px;border-top:1px solid ${BORDER}}.hours-split strong{display:block;color:${NAVY};font-size:12px}.hours-split span{display:block;color:${MUTED};font-size:7px;margin-top:3px}.small-note,.chart-foot{font-size:7px;color:${MUTED};margin-top:6px}.chart-panel{margin-top:9px}.chart-panel svg{display:block;max-width:100%;height:auto}.chart-key{display:flex;justify-content:flex-end;margin-top:-5px}.chart-key .legend{margin:0}.chart-foot{margin-top:-3px}.event-table{width:100%;max-width:100%;}.event-table td:first-child{width:35%;font-weight:700;color:${NAVY}}.daily-overview .panel{min-height:190px;background:#FFFFFF}.data-table.event-table td{padding:9px 8px}.data-table.event-table th{padding:9px 8px}
`;

export const buildAttendanceReportHtml = (report: any): string => {
  const templates: Record<string, (value: any) => string> = {
    daily: dailyTemplate,
    monthly: monthlyTemplate,
    yearly: yearlyTemplate,
    custom: customTemplate,
  };
  const template = templates[String(report?.reportType || "").toLowerCase()];
  if (!template) throw new Error("Unsupported attendance report template");
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Attendance Activity Report</title><style>${css}</style></head><body>${template(report)}</body></html>`;
};
