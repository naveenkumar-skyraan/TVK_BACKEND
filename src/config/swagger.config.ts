import "dotenv/config";
import swaggerAutogen from "swagger-autogen";
import { readFile, writeFile } from "node:fs/promises";
import { getApiBaseUrl } from "../helper/apiBaseUrl.js";

const apiUrl = new URL(getApiBaseUrl());

const doc = {
  info: {
    title: "TVK Backend API",
  },

  host: apiUrl.host,
  basePath: apiUrl.pathname.replace(/\/+$/, "") || "/",
  schemes: [apiUrl.protocol.replace(":", "")],

  securityDefinitions: {
    BearerAuth: {
      type: "apiKey",
      name: "Authorization",
      in: "header",
      description:
        "Enter JWT token like: Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...",
    },
  },

  security: [
    {
      BearerAuth: [],
    },
  ],
};

const outputFile = "./src/config/swagger-output.json";
const routes = ["./src/app.ts"];

/* NOTE: If you are using the Express Router, pass only the root file
   where the routes start, such as index.js, app.js, routes.js, etc. */

async function generateSwagger() {
  await swaggerAutogen()(outputFile, routes, doc);

  const generated = JSON.parse(await readFile(outputFile, "utf8"));
  const managedPrefixes = [
    "/task/",
    "/attendance/",
    "/notes/",
    "/calendar/",
    "/people-issues/",
    "/holiday/",
  ];

  for (const [path, methods] of Object.entries(
    (generated.paths || {}) as Record<string, any>,
  )) {
    if (!managedPrefixes.some((prefix) => path.startsWith(prefix))) continue;

    for (const operation of Object.values(methods || {}) as any[]) {
      if (!operation || typeof operation !== "object") continue;

      if (path.startsWith("/task/admin/")) operation.tags = ["Task Admin"];
      else if (path.startsWith("/task/")) operation.tags = ["Task User"];
      else if (path.startsWith("/attendance/admin/tracking/")) operation.tags = ["Tracking Admin"];
      else if (path.startsWith("/attendance/user/tracking/")) operation.tags = ["Tracking Ingestion"];
      else if (path.startsWith("/attendance/admin/")) operation.tags = ["Attendance Admin"];
      else if (path.startsWith("/attendance/user/")) operation.tags = ["Attendance User"];
      else if (path.startsWith("/people-issues/admin/"))
        operation.tags = ["People Issues Admin"];
      else if (path.startsWith("/people-issues/"))
        operation.tags = ["People Issues"];
      else if (path.startsWith("/holiday/admin/")) operation.tags = ["Holiday Admin"];

      delete operation.description;

      for (const parameter of operation.parameters || []) {
        if (!parameter || typeof parameter !== "object") continue;

        const parameterName = String(parameter.name || "").toLowerCase();
        const isStatusFilter = parameterName === "status";
        const suppliedExample = Object.prototype.hasOwnProperty.call(
          parameter,
          "x-example",
        )
          ? parameter["x-example"]
          : parameter.default;

        if (parameter.in === "formData" && parameter.type === "file") {
          delete parameter.default;
          delete parameter.example;
          delete parameter["x-example"];
        } else {
          delete parameter.default;
          delete parameter["x-example"];
          if (suppliedExample !== undefined)
            parameter.example = suppliedExample;
        }

        delete parameter.description;

        if (
          path === "/people-issues/create" &&
          ["images", "video", "audio"].includes(parameterName)
        ) {
          parameter.description =
            "Repeat this multipart field for each attachment. Multiple files are supported; no application-level file-count or file-size limit is configured.";
        }

        if (path === "/attendance/admin/reports/{reportId}/file" && parameterName === "download") {
          parameter.description = "Set true to download; omit or set false to preview inline.";
        }

        if (isStatusFilter && path.startsWith("/task/")) {
          parameter.description = path.startsWith("/task/user/")
            ? "Status values: All, Today, Upcoming, Pending, In Progress, Submitted, Completed, Rejected, History, Reassigned, Transferred."
            : "Status values: All, Upcoming, Pending, In Progress, Submitted, Rejected, Completed.";
        }

        if (
          parameterName === "filter" &&
          ["/people-issues/list", "/people-issues/admin/list"].includes(path)
        ) {
          parameter.description =
            "Values: All, By People, Panchayat, Village, Ward, Others.";
        }
      }

      const postCreationPaths = [
        "/task/admin/tasks",
        "/task/user/tasks/{assignmentId}/submissions",
        "/people-issues/create",
      ];

      if (
        postCreationPaths.includes(path) &&
        Object.prototype.hasOwnProperty.call(methods, "post")
      ) {
        delete methods.post.responses?.["201"];
      }

      if (path.startsWith("/people-issues/admin/")) {
        for (const status of Object.keys(operation.responses || {})) {
          if (!String(status).startsWith("2"))
            delete operation.responses[status];
        }
      }

      for (const [status, response] of Object.entries(
        (operation.responses || {}) as Record<string, any>,
      )) {
        if (
          !String(status).startsWith("2") &&
          response &&
          typeof response === "object"
        ) {
          delete response.schema;
          delete response.examples;
          delete response.content;
        }
      }
    }
  }

  // Guarantee every attendance endpoint is documented and explicitly tagged.
  // This also keeps the generated Swagger UI out of the implicit "default" group.
  const ensureAttendanceOperation = (
    path: string,
    method: "post" | "get",
    tag: "Attendance User" | "Attendance Admin" | "Tracking Ingestion" | "Tracking Admin",
    summary: string,
    parameters: any[] = [],
    produces?: string[],
  ) => {
    generated.paths ||= {};
    generated.paths[path] ||= {};
    generated.paths[path][method] ||= {
      tags: [tag],
      summary,
      parameters,
      responses: { "200": { description: "Successful response" } },
    };
    const operation = generated.paths[path][method];
    operation.tags = [tag];
    operation.summary ||= summary;
    if (parameters.length && !operation.parameters?.length) operation.parameters = parameters;
    if (produces) operation.produces = produces;
  };
  const body = (schema: any) => [{ name: "body", in: "body", required: true, schema }];
  const stringPath = [{ name: "reportId", in: "path", required: true, type: "string" }];
  const signedQuery = [
    ...stringPath,
    { name: "expires", in: "query", required: true, type: "integer" },
    { name: "token", in: "query", required: true, type: "string" },
  ];
  ensureAttendanceOperation("/attendance/user/status", "post", "Attendance User", "Get the authenticated employee attendance status");
  ensureAttendanceOperation("/attendance/user/timings", "post", "Attendance User", "Record employee clock-in or clock-out with the action location", body({
    type: "object",
    properties: {
      action: { type: "string", enum: ["CLOCK_IN", "CLOCK_OUT"], example: "CLOCK_IN" },
      latitude: { type: "number", minimum: -90, maximum: 90, example: 10.7905 },
      longitude: { type: "number", minimum: -180, maximum: 180, example: 78.7047 },
    },
    required: ["action", "latitude", "longitude"],
  }));
  ensureAttendanceOperation("/attendance/user/month-summary", "post", "Attendance User", "Get the authenticated employee monthly attendance calendar and summary", body({ type: "object", properties: { year: { type: "integer", example: 2026 }, month: { type: "integer", example: 12 } }, required: ["year", "month"] }));
  ensureAttendanceOperation("/attendance/user/day-details", "post", "Attendance User", "Get the authenticated employee attendance details for a date", body({ type: "object", properties: { dateKey: { type: "string", example: "2026-12-05" } }, required: ["dateKey"] }));
  ensureAttendanceOperation("/attendance/admin/list", "post", "Attendance Admin", "List employee attendance for an admin-selected date using cursor pagination", body({ type: "object", properties: { dateKey: { type: "string", example: "2026-12-05" }, status: { type: "string", enum: ["all", "present", "absent"], example: "all", description: "all = employees with a meaningful working-day status; present = employees with at least one clock-in session; absent = past scheduled working days with no attendance after shift end. Employees with no attendance on a configured weekly holiday are omitted." }, limit: { type: "integer", example: 20 }, cursor: { type: "string", nullable: true }, search: { type: "string" } } }));
  ensureAttendanceOperation("/attendance/admin/month-summary", "post", "Attendance Admin", "Get the selected employee monthly attendance calendar and summary", body({ type: "object", properties: { employeeId: { type: "string" }, year: { type: "integer", example: 2026 }, month: { type: "integer", example: 12 } }, required: ["employeeId", "year", "month"] }));
  ensureAttendanceOperation("/attendance/admin/day-details", "post", "Attendance Admin", "Get the selected employee attendance details for a date", body({ type: "object", properties: { employeeId: { type: "string" }, dateKey: { type: "string", example: "2026-12-05" } }, required: ["employeeId", "dateKey"] }));
  ensureAttendanceOperation("/attendance/admin/reports/preview", "post", "Attendance Admin", "Generate an attendance PDF and return one signed file URL", body({ type: "object", properties: { employeeId: { type: "string" }, reportType: { type: "string", enum: ["daily", "monthly", "yearly", "custom"] }, dateKey: { type: "string" }, month: { type: "integer" }, year: { type: "integer" }, startDate: { type: "string" }, endDate: { type: "string" } }, required: ["employeeId", "reportType"] }));
  ensureAttendanceOperation("/attendance/admin/reports/{reportId}/file", "get", "Attendance Admin", "Preview or download the generated PDF", [...signedQuery, { name: "download", in: "query", required: false, type: "boolean", default: false }], ["application/pdf"]);

  ensureAttendanceOperation(
    "/attendance/user/tracking/session/start",
    "post",
    "Tracking Ingestion",
    "Start or resume location tracking for the employee's active attendance session"
  );
  ensureAttendanceOperation(
    "/attendance/user/tracking/session/stop",
    "post",
    "Tracking Ingestion",
    "Stop the employee's location tracking session",
    body({ type: "object", properties: { trackingSessionId: { type: "string", example: "64f000000000000000000001" } }, required: ["trackingSessionId"] })
  );
  ensureAttendanceOperation(
    "/attendance/user/tracking/points/batch",
    "post",
    "Tracking Ingestion",
    "Upload raw GPS samples for historical route storage",
    body({
      type: "object",
      properties: {
        trackingSessionId: { type: "string" },
        points: {
          type: "array",
          minItems: 1,
          maxItems: 500,
          items: {
            type: "object",
            properties: {
              pointId: { type: "string", example: "point-001", description: "Generate once and reuse unchanged for every retry of this GPS point." },
              sequence: { type: "integer", example: 1 },
              capturedAt: { type: "integer", example: 1796634030000, description: "Original device capture time in Unix milliseconds, not the upload time. For completed sessions, it must not be later than endedAt. The backend allows a 2-minute clock-skew tolerance before startedAt. Uploads may arrive hours or days after endedAt as long as the original capture time is within the session window." },
              latitude: { type: "number", example: 10.7905 },
              longitude: { type: "number", example: 78.7047 },
              accuracyMeters: { type: "number", example: 8.5 },
              speedMps: { type: "number", example: 2.4 },
              headingDegrees: { type: "number", example: 120 }
            },
            required: ["pointId", "capturedAt", "latitude", "longitude"]
          }
        }
      },
      required: ["trackingSessionId", "points"]
    })
  );
  ensureAttendanceOperation(
    "/attendance/user/tracking/events/batch",
    "post",
    "Tracking Ingestion",
    "Upload visit, spot, trip and heartbeat events",
    body({
      type: "object",
      properties: {
        trackingSessionId: { type: "string" },
        events: {
          type: "array",
          minItems: 1,
          maxItems: 500,
          items: {
            type: "object",
            properties: {
              eventId: { type: "string", example: "event-001", description: "Generate once and reuse unchanged for every retry of this event." },
              eventType: { type: "string", enum: ["visit", "spot", "trip", "heartbeat"] },
              action: { type: "string", enum: ["arrive", "depart", "mark", "start", "end", "ping"] },
              occurredAt: { type: "integer", example: 1796634030000, description: "Original event occurrence time in Unix milliseconds, not the upload time. For completed sessions, it must not be later than endedAt. The backend allows a 2-minute clock-skew tolerance before startedAt. Uploads may arrive hours or days after endedAt as long as the original capture time is within the session window." },
              tripId: { type: "string" },
              visitId: { type: "string" },
              placeId: { type: "string" },
              placeName: { type: "string" },
              label: { type: "string" },
              latitude: { type: "number" },
              longitude: { type: "number" },
              batteryPercent: { type: "number" },
              networkType: { type: "string" }
            },
            required: ["eventId", "eventType", "occurredAt"]
          }
        }
      },
      required: ["trackingSessionId", "events"]
    })
  );
  ensureAttendanceOperation(
    "/attendance/admin/tracking/day-history",
    "post",
    "Tracking Admin",
    "Get an employee tracking day summary, current status and timeline cards",
    body({ type: "object", properties: { employeeId: { type: "string" }, dateKey: { type: "string", example: "2026-12-07" } }, required: ["employeeId", "dateKey"] })
  );

  const attendanceReportFileOperation = generated.paths?.["/attendance/admin/reports/{reportId}/file"]?.get;
  if (attendanceReportFileOperation) attendanceReportFileOperation.security = [];

  // Attendance API response examples and status documentation.
  // Kept here (rather than only in swagger-output.json) so every Swagger
  // regeneration preserves the documented 200 responses.
  const setAttendance200 = (
    path: string,
    method: "post" | "get",
    description: string,
    example?: any,
    binary = false,
  ) => {
    const operation = generated.paths?.[path]?.[method];
    if (!operation) return;
    operation.responses ||= {};
    operation.responses["200"] = binary
      ? {
          description,
          schema: { type: "file" },
        }
      : {
          description,
          schema: {
            type: "object",
            example,
          },
        };
  };

  // Holiday Admin request/response examples are maintained here so they are
  // preserved whenever swagger-output.json is regenerated.
  const holidayListOperation = generated.paths?.["/holiday/admin/list"]?.post;
  if (holidayListOperation) {
    holidayListOperation.tags = ["Holiday Admin"];
    holidayListOperation.summary = "Fetch monthly or yearly holiday dates with their nested holiday descriptions";
    holidayListOperation.parameters = [{
      name: "body",
      in: "body",
      required: false,
      schema: {
        type: "object",
        properties: {
          year: { type: "integer", example: 2027 },
          month: { type: "integer", minimum: 1, maximum: 12, example: 1 },
          limit: { type: "integer", minimum: 1, maximum: 100, example: 10 },
          cursor: { type: "string", nullable: true, example: null },
        },
        example: { year: 2027, month: 1 },
        "x-annual-example": { year: 2027, limit: 10, cursor: null },
      },
    }];
    holidayListOperation.responses ||= {};
    holidayListOperation.responses["200"] = {
      description: "One item represents one date. Multiple holiday descriptions for the date are nested in items[].list. MongoDB's outer _id is not exposed; Flutter uses dateKey and items[].list[].holidayId. Monthly results are returned together; annual results use dateKey cursor pagination.",
      schema: {
        type: "object",
        example: {
          status: 1,
          message: "Holiday list fetched successfully",
          data: [{
            year: 2027,
            month: 1,
            monthName: "January",
            currentYear: 2026,
            availableYears: [2027],
            totalRecords: 2,
            totalHolidays: 2,
            totalWorkingDayOverrides: 0,
            items: [
              {
                dateKey: "2027-01-14",
                dayOfWeek: "Thursday",
                isHoliday: true,
                list: [
                  { holidayId: "64f000000000000000000101", name: "Pongal" },
                  { holidayId: "64f000000000000000000102", name: "Tamil Festival" },
                ],
              },
              {
                dateKey: "2027-01-26",
                dayOfWeek: "Tuesday",
                isHoliday: true,
                list: [
                  { holidayId: "64f000000000000000000103", name: "Republic Day" },
                ],
              },
            ],
          }],
        },
      },
      "x-annual-example": {
        status: 1,
        message: "Holiday list fetched successfully",
        data: [{
          year: 2027,
          currentYear: 2026,
          availableYears: [2027],
          totalRecords: 2,
          totalHolidays: 1,
          totalWorkingDayOverrides: 1,
          items: [
            {
              dateKey: "2027-01-14",
              dayOfWeek: "Thursday",
              isHoliday: true,
              list: [
                { holidayId: "64f000000000000000000111", name: "Pongal" },
                { holidayId: "64f000000000000000000112", name: "Tamil Festival" },
              ],
            },
            {
              dateKey: "2027-01-20",
              dayOfWeek: "Wednesday",
              isHoliday: false,
              list: [],
            },
          ],
          pagination: {
            limit: 10,
            nextCursor: null,
            hasNextPage: false,
          },
        }],
      },
    };
    // Swagger 2.0 success payload example for the primary monthly request.
    holidayListOperation.responses["200"].examples = {
      "application/json": holidayListOperation.responses["200"].schema.example,
    };
    holidayListOperation.responses["200"]["x-monthly-request"] = { year: 2027, month: 1 };
    holidayListOperation.responses["200"]["x-annual-request"] = { year: 2027, limit: 10, cursor: null };
    holidayListOperation.responses["200"]["x-annual-success-example"] = holidayListOperation.responses["200"]["x-annual-example"];
    holidayListOperation.responses["400"] = { description: "Invalid year, month, limit or cursor" };
  }

  const holidaySaveOperation = generated.paths?.["/holiday/admin/save"]?.post;
  if (holidaySaveOperation) {
    holidaySaveOperation.tags = ["Holiday Admin"];
    holidaySaveOperation.summary = "Append or update a holiday description for a date, or mark the date as a working day";
    holidaySaveOperation.parameters = [{
      name: "body",
      in: "body",
      required: true,
      schema: {
        type: "object",
        required: ["dateKey", "isHoliday"],
        properties: {
          dateKey: { type: "string", example: "2027-01-14" },
          isHoliday: { type: "boolean", example: true },
          name: { type: "string", example: "Pongal" },
          holidayId: { type: "string", nullable: true, example: null },
          holidayName: { type: "string", example: "Legacy alias; use name" },
        },
        example: { dateKey: "2027-01-14", isHoliday: true, name: "Pongal" },
        "x-update-example": { dateKey: "2027-01-14", isHoliday: true, holidayId: "64f000000000000000000101", name: "Thai Pongal" },
        "x-working-day-example": { dateKey: "2027-01-20", isHoliday: false },
      },
    }];
    holidaySaveOperation.responses ||= {};
    holidaySaveOperation.responses["200"] = {
      description: "Without holidayId, a new description is appended to the date's list. With holidayId, only that description is updated. isHoliday=false marks the date as a working day and clears the date's holiday list. MongoDB's outer _id is not returned; holidayId identifies each nested description.",
      schema: {
        type: "object",
        example: {
          status: 1,
          message: "Holiday details saved successfully",
          data: [{
            dateKey: "2027-01-14",
            dayOfWeek: "Thursday",
            isHoliday: true,
            list: [
              { holidayId: "64f000000000000000000101", name: "Pongal" },
            ],
            year: 2027,
            month: 1,
            created_at: "2026-12-18T10:00:00.000Z",
            updated_at: "2026-12-18T10:00:00.000Z",
          }],
        },
      },
      "x-second-holiday-same-date-example": {
        status: 1,
        message: "Holiday details saved successfully",
        data: [{
          dateKey: "2027-01-14",
          dayOfWeek: "Thursday",
          isHoliday: true,
          list: [
            { holidayId: "64f000000000000000000101", name: "Pongal" },
            { holidayId: "64f000000000000000000102", name: "Tamil Festival" },
          ],
          year: 2027,
          month: 1,
        }],
      },
      "x-working-day-example": {
        status: 1,
        message: "Working day saved successfully",
        data: [{
          dateKey: "2027-01-20",
          dayOfWeek: "Wednesday",
          isHoliday: false,
          list: [],
          year: 2027,
          month: 1,
        }],
      },
    };
    holidaySaveOperation.responses["200"].examples = {
      "application/json": holidaySaveOperation.responses["200"].schema.example,
    };
    holidaySaveOperation.responses["200"]["x-add-another-holiday-request"] = {
      dateKey: "2027-01-14", isHoliday: true, name: "Tamil Festival",
    };
    holidaySaveOperation.responses["200"]["x-update-holiday-request"] = {
      dateKey: "2027-01-14", isHoliday: true,
      holidayId: "64f000000000000000000101", name: "Thai Pongal",
    };
    holidaySaveOperation.responses["200"]["x-working-day-request"] = {
      dateKey: "2027-01-20", isHoliday: false,
    };
    holidaySaveOperation.responses["400"] = { description: "Invalid holiday details or holidayId not found under the supplied date" };
  }

  // Offline batches may arrive after a tracking session is COMPLETED. The
  // capture timestamp must still fall inside the original session window.
  // Each array item is validated independently so one bad item does not block
  // valid queued records. Flutter must inspect rejected[] before clearing its queue.
  setAttendance200(
    "/attendance/user/tracking/points/batch",
    "post",
    "Accepts GPS points for active or completed tracking sessions. A completed session accepts delayed offline points even hours or days after endedAt, provided capturedAt is not later than endedAt and is not earlier than startedAt minus the 2-minute clock-skew tolerance. Upload time does not determine eligibility. The batch is partially accepted: inspect rejected[] and retry only rejected records after correction. pointId must remain stable across retries.",
    {
      status: 1,
      message: "Location points batch processed with rejected items",
      data: [{
        trackingSessionId: "675abc123456789012345678",
        sessionStatus: "completed",
        lateUpload: true,
        sessionEndedAt: 1796963400000,
        receivedCount: 3,
        acceptedCount: 2,
        insertedCount: 2,
        duplicateCount: 0,
        rejectedCount: 1,
        rejected: [{ index: 2, pointId: "point-003", reason: "points[2] was captured after the tracking session ended" }],
        latestCapturedAt: 1796963300000,
      }],
    },
  );
  setAttendance200(
    "/attendance/user/tracking/events/batch",
    "post",
    "Accepts tracking events for active or completed tracking sessions. A completed session accepts delayed offline events even hours or days after endedAt, provided occurredAt is not later than endedAt and is not earlier than startedAt minus the 2-minute clock-skew tolerance. Upload time does not determine eligibility. The batch is partially accepted: inspect rejected[] and retry only rejected records after correction. eventId and visitId/tripId must remain stable across retries.",
    {
      status: 1,
      message: "Tracking events batch processed with rejected items",
      data: [{
        trackingSessionId: "675abc123456789012345678",
        sessionStatus: "completed",
        lateUpload: true,
        sessionEndedAt: 1796963400000,
        receivedCount: 3,
        acceptedCount: 2,
        insertedCount: 2,
        duplicateCount: 0,
        rejectedCount: 1,
        rejected: [{ index: 2, eventId: "event-003", reason: "events[2] occurred after the tracking session ended" }],
        latestOccurredAt: 1796963300000,
      }],
    },
  );

  // The tracking session ID is generated by the backend. The start endpoint
  // intentionally has no request body; Flutter stores this ID from the 200
  // response and sends it to stop/points/events endpoints.
  const trackingSessionStartOperation =
    generated.paths?.["/attendance/user/tracking/session/start"]?.post;
  if (trackingSessionStartOperation) {
    trackingSessionStartOperation.description =
      "No request body is required. The backend creates the tracking session and returns trackingSessionId. If the same attendance clock-in already has an active tracking session, the existing ID is returned with resumed=true.";
    trackingSessionStartOperation.responses ||= {};
    trackingSessionStartOperation.responses["200"] = {
      description:
        "Tracking session created or the existing active session returned. For a new session, resumed=false. If the same attendance session is already being tracked, the same trackingSessionId is returned with resumed=true and message 'Location tracking session is already active'.",
      schema: {
        type: "object",
        required: ["status", "message", "data"],
        properties: {
          status: { type: "integer", example: 1 },
          message: {
            type: "string",
            example: "Location tracking session started successfully",
          },
          data: {
            type: "array",
            items: {
              type: "object",
              required: [
                "trackingSessionId",
                "attendanceDateKey",
                "startedAt",
                "status",
                "resumed",
              ],
              properties: {
                trackingSessionId: {
                  type: "string",
                  example: "675abc123456789012345678",
                  description: "Generated by the backend; use this ID for stop, points/batch and events/batch.",
                },
                attendanceDateKey: {
                  type: "string",
                  format: "date",
                  example: "2026-12-09",
                },
                startedAt: {
                  type: "integer",
                  format: "int64",
                  example: 1796790600000,
                  description: "Unix timestamp in milliseconds.",
                },
                status: {
                  type: "string",
                  enum: ["active"],
                  example: "active",
                  description: "The HTTP response normalizes this value to lowercase.",
                },
                resumed: {
                  type: "boolean",
                  example: false,
                  description: "false for a newly created session; true when an already-active session for the same attendance clock-in is returned.",
                },
              },
            },
          },
        },
        example: {
          status: 1,
          message: "Location tracking session started successfully",
          data: [
            {
              trackingSessionId: "675abc123456789012345678",
              attendanceDateKey: "2026-12-09",
              startedAt: 1796790600000,
              status: "active",
              resumed: false,
            },
          ],
        },
      },
      examples: {
        "application/json": {
          status: 1,
          message: "Location tracking session started successfully",
          data: [
            {
              trackingSessionId: "675abc123456789012345678",
              attendanceDateKey: "2026-12-09",
              startedAt: 1796790600000,
              status: "active",
              resumed: false,
            },
          ],
        },
      },
      "x-examples": {
        alreadyActive: {
          status: 1,
          message: "Location tracking session is already active",
          data: [
            {
              trackingSessionId: "675abc123456789012345678",
              attendanceDateKey: "2026-12-09",
              startedAt: 1796790600000,
              status: "active",
              resumed: true,
            },
          ],
        },
      },
    };
  }

  const employeeExample = {
    employeeId: "64f000000000000000000001",
    name: "Employee A",
    image: "employee-image.jpg",
    employeeCode: "TVK001",
  };
  setAttendance200(
    "/attendance/admin/tracking/day-history",
    "post",
    "Employee tracking day history with current status, summary and chronological clock-in, clock-out, spot, visit and trip cards. routePoints are embedded inside trip cards.",
    {
      status: 1,
      data: {
        date: "2026-12-11",
        emp_name: "string",
        currentStatus: {
          state: "at_visit",
          since: 1796966100000,
          lastSeenAt: 1796966460000,
          latitude: 11.0520,
          longitude: 77.0120,
          address: "14 Gandhi Road, Peelamedu",
        },
        summary: {
          totalTrackedMinutes: 115,
          totalVisitMinutes: 75,
          totalTravelMinutes: 40,
          totalDistanceMeters: 12400.5,
          visitCount: 2,
          tripCount: 1,
        },
        cards: [
          {
            cardId: "clock-in-1796959800000",
            cardType: "clock_in",
            occurredAt: 1796959800000,
            latitude: 11.0390,
            longitude: 76.9977,
          },
          {
            cardId: "card-002",
            cardType: "trip",
            tripId: "trip_1796959800000",
            title: "Main Office → House 1",
            startTime: 1796959800000,
            endTime: 1796962200000,
            durationMinutes: 40,
            distanceMeters: 12400.5,
            isOngoing: false,
            routePoints: [
              { lat: 11.0390, lng: 76.9977 },
              { lat: 11.0412, lng: 77.0015 },
              { lat: 11.0468, lng: 77.0079 },
              { lat: 11.0520, lng: 77.0120 },
            ],
          },
          {
            cardId: "spot-675abc123456789012345678",
            cardType: "spot",
            title: "Marked Location",
            occurredAt: 1796961000000,
            latitude: 11.0412,
            longitude: 77.0015,
          },
          {
            cardId: "clock-out-1796963400000",
            cardType: "clock_out",
            occurredAt: 1796963400000,
            latitude: 11.0520,
            longitude: 77.0120,
          },
          {
            cardId: "card-003",
            cardType: "visit",
            visitId: "visit_1796966100000",
            title: "Currently Here",
            arrivalTime: 1796966100000,
            departureTime: null,
            durationMinutes: 6,
            latitude: 11.0520,
            longitude: 77.0120,
            address: "14 Gandhi Road, Peelamedu",
            lastHeartbeatAt: 1796966460000,
            isOngoing: true,
          },
        ],
      },
    },
  );
  setAttendance200(
    "/attendance/user/status",
    "post",
    "Attendance status. elapsedMilliseconds is the cumulative working duration for the attendance date: completed sessions plus the current open session when clocked in. The value is in milliseconds.",
    {
      status: 1,
      message: "Current attendance status fetched successfully",
      data: [{
        isClockedIn: true,
        elapsedMilliseconds: 16200000,
        scheduledAutoClockOutAt: 1796139000000,
      }],
    },
  );
  setAttendance200(
    "/attendance/user/timings",
    "post",
    "Attendance timing recorded.",
    {
      status: 1,
      message: "Clock-in recorded successfully",
      data: [{
        timestamp: 1796115600000,
        isClockedIn: true,
        autoClockedOut: false,
      }],
    },
  );
  setAttendance200(
    "/attendance/user/month-summary",
    "post",
    "Monthly attendance summary.",
    {
      status: 1,
      message: "Monthly attendance fetched successfully",
      data: [{
        year: 2026,
        month: 12,
        timezone: "Asia/Kolkata",
        totalDays: 31,
        presentDays: 1,
        absentDays: 3,
        holidayDays: 8,
        holidayAttendanceDays: 0,
        currentDays: 0,
        upcomingDays: 19,
        totalWorkingMilliseconds: 28800000,
        totalBreakMilliseconds: 0,
        totalWorkingDuration: "8h 00m",
        totalBreakDuration: "0h 00m",
        days: [
          {
            dateKey: "2026-12-01",
            dayOfWeek: "TUESDAY",
            isCurrentDate: false,
            attendanceStatus: "present",
            dayType: "WORKING_DAY",
            hasAttendance: true,
            isClockedIn: false,
            isHoliday: false,
            holidayType: null,
            holidayName: null,
            saturdayOccurrence: null,
            shiftStartTime: "09:00",
            shiftEndTime: "21:00",
            sessionCount: 1,
            workingMilliseconds: 28800000,
            breakMilliseconds: 0,
          },
          {
            dateKey: "2026-12-05",
            dayOfWeek: "SATURDAY",
            isCurrentDate: false,
            attendanceStatus: "holiday",
            dayType: "HOLIDAY",
            hasAttendance: false,
            isClockedIn: false,
            isHoliday: true,
            holidayType: "WEEKLY_OFF",
            holidayName: "Saturday",
            saturdayOccurrence: 1,
            shiftStartTime: "09:00",
            shiftEndTime: "21:00",
            sessionCount: 0,
            workingMilliseconds: 0,
            breakMilliseconds: 0,
          },
        ],
      }],
    },
  );
  setAttendance200(
    "/attendance/user/day-details",
    "post",
    "Daily attendance details.",
    {
      status: 1,
      message: "Attendance day details fetched successfully",
      data: [{
        dateKey: "2026-12-01",
        timezone: "Asia/Kolkata",
        currentStatus: "clocked_out",
        attendanceStatus: "present",
        dayType: "WORKING_DAY",
        hasAttendance: true,
        isHoliday: false,
        holidayType: null,
        holidayName: null,
        dayOfWeek: "TUESDAY",
        saturdayOccurrence: null,
        shiftStartTime: "09:00",
        shiftEndTime: "21:00",
        scheduledAutoClockOutAt: 1796139000000,
        sessions: [{
          clockInAt: 1796115600000,
          clockOutAt: 1796144400000,
          isActive: false,
          autoClockedOut: false,
          durationMilliseconds: 28800000,
          duration: "8h 00m",
        }],
        sessionCount: 1,
        workingMilliseconds: 28800000,
        breakMilliseconds: 0,
        workingDuration: "8h 00m",
        breakDuration: "0h 00m",
      }],
    },
  );

  setAttendance200(
    "/attendance/admin/list",
    "post",
    "Employee attendance list.",
    {
      status: 1,
      message: "Admin attendance list fetched successfully",
      data: [{
        dateKey: "2026-12-04",
        status: "all",
        employees: [{
          ...employeeExample,
          attendanceStatus: "absent",
          dayType: "WORKING_DAY",
          hasAttendance: false,
          isClockedIn: false,
          sessionCount: 0,
          clockInAt: null,
          clockOutAt: null,
          workingMilliseconds: 0,
          workingDuration: "0h 00m",
        }],
        pagination: {
          limit: 20,
          hasNextPage: false,
          nextCursor: null,
        },
      }],
    },
  );
  setAttendance200(
    "/attendance/admin/month-summary",
    "post",
    "Employee monthly attendance summary.",
    {
      status: 1,
      message: "Employee monthly attendance fetched successfully",
      data: [{
        employee: employeeExample,
        year: 2026,
        month: 12,
        timezone: "Asia/Kolkata",
        totalDays: 31,
        presentDays: 1,
        absentDays: 3,
        holidayDays: 8,
        holidayAttendanceDays: 0,
        currentDays: 0,
        upcomingDays: 19,
        totalWorkingMilliseconds: 28800000,
        totalBreakMilliseconds: 0,
        totalWorkingDuration: "8h 00m",
        totalBreakDuration: "0h 00m",
        days: [{
          dateKey: "2026-12-01",
          dayOfWeek: "TUESDAY",
          attendanceStatus: "present",
          dayType: "WORKING_DAY",
          hasAttendance: true,
          sessionCount: 1,
          workingMilliseconds: 28800000,
          breakMilliseconds: 0,
        }],
      }],
    },
  );
  setAttendance200(
    "/attendance/admin/day-details",
    "post",
    "Employee daily attendance details.",
    {
      status: 1,
      message: "Employee attendance details fetched successfully",
      data: [{
        employee: employeeExample,
        dateKey: "2026-12-01",
        timezone: "Asia/Kolkata",
        currentStatus: "clocked_out",
        attendanceStatus: "present",
        dayType: "WORKING_DAY",
        hasAttendance: true,
        isHoliday: false,
        shiftStartTime: "09:00",
        shiftEndTime: "21:00",
        sessions: [{
          clockInAt: 1796115600000,
          clockOutAt: 1796144400000,
          isActive: false,
          autoClockedOut: false,
          durationMilliseconds: 28800000,
          duration: "8h 00m",
        }],
        sessionCount: 1,
        workingMilliseconds: 28800000,
        breakMilliseconds: 0,
        workingDuration: "8h 00m",
        breakDuration: "0h 00m",
      }],
    },
  );
  setAttendance200(
    "/attendance/admin/reports/preview",
    "post",
    "PDF report links.",
    {
      status: 1,
      message: "Attendance report generated successfully",
      data: [{
        reportId: "b0b2e2d0-1e7a-4a4c-a6e0-0f72eaf0b9d3",
        fileUrl: "https://api.example.com/attendance/admin/reports/b0b2e2d0-1e7a-4a4c-a6e0-0f72eaf0b9d3/file?expires=1796500000&token=SIGNED_TOKEN",
        expiresAt: 1796500000,
        expiresInSeconds: 1800,
        mimeType: "application/pdf",
      }],
    },
  );
  setAttendance200(
    "/attendance/admin/reports/{reportId}/file",
    "get",
    "Attendance PDF file.",
    undefined,
    true,
  );

  // Explain attendance request enums in Swagger's request schema as well.
  const adminListBody = generated.paths?.["/attendance/admin/list"]?.post?.parameters
    ?.find((parameter: any) => parameter?.in === "body")?.schema;
  if (adminListBody?.properties?.status) {
    adminListBody.properties.status.description =
      "Values: all, present, absent.";
    adminListBody.properties.status.example = "all";
    adminListBody.properties.status.enum = ["all", "present", "absent"];
  }
  const timingBody = generated.paths?.["/attendance/user/timings"]?.post?.parameters
    ?.find((parameter: any) => parameter?.in === "body")?.schema;
  if (timingBody?.properties?.action) {
    timingBody.properties.action.description = "CLOCK_IN or CLOCK_OUT.";
    timingBody.properties.action.enum = ["CLOCK_IN", "CLOCK_OUT"];
  }
  if (timingBody?.properties?.latitude) {
    timingBody.properties.latitude.description = "Latitude captured by the device at the clock-in or clock-out action (-90 to 90).";
    timingBody.properties.latitude.minimum = -90;
    timingBody.properties.latitude.maximum = 90;
  }
  if (timingBody?.properties?.longitude) {
    timingBody.properties.longitude.description = "Longitude captured by the device at the clock-in or clock-out action (-180 to 180).";
    timingBody.properties.longitude.minimum = -180;
    timingBody.properties.longitude.maximum = 180;
  }
  if (timingBody) timingBody.required = ["action", "latitude", "longitude"];
  const reportBody = generated.paths?.["/attendance/admin/reports/preview"]?.post?.parameters
    ?.find((parameter: any) => parameter?.in === "body")?.schema;
  if (reportBody?.properties?.reportType) {
    reportBody.properties.reportType.description =
      "Values: daily, monthly, yearly, custom.";
  }

  // Ensure the Task Create multipart form documents the complete assignment
  // payload even when swagger-autogen does not pick up every inline annotation.
  const taskCreate = generated.paths?.["/task/admin/tasks"]?.post;
  if (taskCreate) {
    const parameters = Array.isArray(taskCreate.parameters)
      ? taskCreate.parameters
      : (taskCreate.parameters = []);
    const ensureFormParameter = (name: string, parameter: Record<string, any>) => {
      const existingIndex = parameters.findIndex(
        (item: any) => item?.in === "formData" && item?.name === name,
      );
      if (existingIndex >= 0) parameters[existingIndex] = parameter;
      else parameters.push(parameter);
    };

    ensureFormParameter("additionalEmployeeIds", {
      name: "additionalEmployeeIds",
      in: "formData",
      type: "string",
      required: false,
      description:
        "Optional JSON array of additional employee MongoDB IDs. Send [] when no additional employees are selected.",
      example:
        '["64f000000000000000000002","64f000000000000000000003"]',
    });
    ensureFormParameter("documents", {
      name: "documents",
      in: "formData",
      type: "file",
      required: false,
      description:
        "Optional original task documents. Omit this field when no documents are attached. Supported formats: PDF, JPEG and PNG.",
    });

    const formOrder = [
      "title",
      "description",
      "startDate",
      "endDate",
      "primaryEmployeeId",
      "additionalEmployeeIds",
      "documents",
    ];
    parameters.sort(
      (a: any, b: any) => formOrder.indexOf(a?.name) - formOrder.indexOf(b?.name),
    );
  }


  // Task Update distinguishes editing from reassignment. Edit may change task
  // details but cannot change the employee roster. Reassign changes only the
  // selected assignment and preserves every non-selected employee.
  const taskUpdate = generated.paths?.["/task/admin/tasks/{taskId}"]?.put;
  if (taskUpdate) {
    const parameters = Array.isArray(taskUpdate.parameters)
      ? taskUpdate.parameters
      : (taskUpdate.parameters = []);
    const ensureUpdateFormParameter = (name: string, parameter: Record<string, any>) => {
      const existingIndex = parameters.findIndex(
        (item: any) => item?.in === "formData" && item?.name === name,
      );
      if (existingIndex >= 0) parameters[existingIndex] = parameter;
      else parameters.push(parameter);
    };
    ensureUpdateFormParameter("click_action", {
      name: "click_action", in: "formData", type: "string", required: true,
      enum: ["edit", "reassign"], description: "Required. Identifies whether the page was opened with Edit or Reassign.",
      example: "reassign",
    });
    ensureUpdateFormParameter("title", {
      name: "title", in: "formData", type: "string", required: false,
      description: "For click_action=edit only. Task title; Edit is allowed only before the task start date.",
      example: "Inspect street lights",
    });
    ensureUpdateFormParameter("description", {
      name: "description", in: "formData", type: "string", required: false,
      description: "For click_action=edit only. Task description; Edit is allowed only before the task start date.",
      example: "Inspect and report damaged street lights.",
    });
    ensureUpdateFormParameter("startDate", {
      name: "startDate", in: "formData", type: "string", required: false,
      description: "For click_action=edit only. Parent task start date. Must remain in the future; tasks cannot be edited once their start date is reached.",
      example: "2026-12-15",
    });
    ensureUpdateFormParameter("endDate", {
      name: "endDate", in: "formData", type: "string", required: false,
      description: "For click_action=edit only. Parent task end date. Must not be earlier than startDate.",
      example: "2026-12-20",
    });
    ensureUpdateFormParameter("reassign_assignment_id", {
      name: "reassign_assignment_id", in: "formData", type: "string", required: false,
      description: "Required only for click_action=reassign. Use the selected employee's assignment _id from GET /task/admin/tasks/{taskId}.",
      example: "64f000000000000000000021",
    });
    ensureUpdateFormParameter("reassign_reason", {
      name: "reassign_reason", in: "formData", type: "string", required: false,
      description: "Optional and nullable. Accepted only for click_action=reassign.",
      example: "Employee availability changed.",
    });
    ensureUpdateFormParameter("assignedStartDate", {
      name: "assignedStartDate", in: "formData", type: "string", required: false,
      description: "For click_action=reassign only. Optional employee-specific start date (ISO date or datetime). Send together with assignedEndDate. Does not change the parent task or other employees.",
      example: "2026-12-15",
    });
    ensureUpdateFormParameter("assignedEndDate", {
      name: "assignedEndDate", in: "formData", type: "string", required: false,
      description: "For click_action=reassign only. Optional employee-specific end date (ISO date or datetime). Send together with assignedStartDate. Does not change the parent task or other employees.",
      example: "2026-12-20",
    });
    ensureUpdateFormParameter("primaryEmployeeId", {
      name: "primaryEmployeeId", in: "formData", type: "string", required: false,
      description: "For reassign, send the final Primary employee. A selected Primary may be replaced by a new employee; all non-selected employees retain their roles.",
      example: "64f000000000000000000001",
    });
    ensureUpdateFormParameter("additionalEmployeeIds", {
      name: "additionalEmployeeIds", in: "formData", type: "string", required: false,
      description: "For reassign, send the complete final Additional roster as a JSON array. Existing non-selected Additional employees must remain. Send [] when none remain.",
      example: '["64f000000000000000000002"]',
    });
    ensureUpdateFormParameter("documents", {
      name: "documents", in: "formData", type: "file", required: false,
      description: "Upload additional original task documents. Repeat this field for each PDF, JPEG or PNG file. Existing documents are retained.",
    });
    const formOrder = ["click_action", "reassign_assignment_id", "reassign_reason", "assignedStartDate", "assignedEndDate", "title", "description", "startDate", "endDate", "primaryEmployeeId", "additionalEmployeeIds", "documents"];
    parameters.sort((a: any, b: any) => {
      const ai = formOrder.indexOf(a?.name);
      const bi = formOrder.indexOf(b?.name);
      return (ai < 0 ? Number.MAX_SAFE_INTEGER : ai) - (bi < 0 ? Number.MAX_SAFE_INTEGER : bi);
    });
  }

  // Swagger 2 represents repeated multipart uploads as array[file] with
  // collectionFormat=multi. The backend accepts repeated values for these
  // field names through multer.any().
  const multiFileParameters = [
    { path: "/task/admin/tasks", method: "post", name: "documents", required: false, description: "Optional original task documents. Omit this field when no documents are attached; repeat it for each PDF, JPEG or PNG file." },
    { path: "/task/admin/tasks/{taskId}", method: "put", name: "documents", required: false, description: "Upload additional original task documents. Repeat this field for each PDF, JPEG or PNG file. Existing documents are retained." },
    { path: "/task/user/tasks/{assignmentId}/submissions", method: "post", name: "documents", required: false, description: "Optional proof documents. Omit this field when no proof is attached; repeat it for each PDF, JPEG or PNG file." },
    { path: "/people-issues/create", method: "post", name: "images", required: false, description: "Repeat this field for every image. Multiple images are supported; there is no application-level file-count or file-size limit." },
    { path: "/people-issues/create", method: "post", name: "video", required: false, description: "Repeat this field for every video. Multiple videos are supported; there is no application-level file-count or file-size limit." },
    { path: "/people-issues/create", method: "post", name: "audio", required: false, description: "Repeat this field for every audio file. Multiple audio files are supported; there is no application-level file-count or file-size limit." },
  ];

  for (const specification of multiFileParameters) {
    const operation = generated.paths?.[specification.path]?.[specification.method];
    if (!operation) continue;
    const parameter = (operation.parameters || []).find(
      (item: any) => item?.in === "formData" && item?.name === specification.name,
    );
    if (!parameter) continue;
    parameter.type = "array";
    parameter.items = { type: "file" };
    parameter.collectionFormat = "multi";
    parameter.required = specification.required;
    parameter.description = specification.description;
    delete parameter.default;
    delete parameter.example;
    delete parameter["x-example"];
  }

  // Clarify conditional/required request-body fields that cannot be inferred
  // reliably from swagger-autogen's inline object examples.
  const setBodySchema = (path: string, method: string, schema: Record<string, any>, description?: string) => {
    const operation = generated.paths?.[path]?.[method];
    if (!operation) return;
    const body = (operation.parameters || []).find((item: any) => item?.in === "body");
    if (!body) return;
    body.schema = schema;
    if (description) body.description = description;
  };

  setBodySchema(
    "/task/admin/assignments/{assignmentId}/review",
    "post",
    {
      type: "object",
      required: ["submissionId", "action"],
      example: {
        submissionId: "COPY_LATEST_SUBMISSION_ID_FROM_SUBMISSION_RESPONSE",
        action: "rejected",
        rejectionReason: "The submitted proof does not match the assigned work.",
      },
      properties: {
        submissionId: {
          type: "string",
          description: "Required. The _id of the latest Submitted record belonging to the assignment in the URL.",
          example: "COPY_LATEST_SUBMISSION_ID_FROM_SUBMISSION_RESPONSE",
        },
        action: {
          type: "string",
          enum: ["approve", "approved", "completed", "reject", "rejected"],
          description: "Required. Use approved/completed to approve and complete the task; use rejected to reject the submission.",
          example: "rejected",
        },
        rejectionReason: {
          type: "string",
          description: "Required only when action is rejected. This is the only accepted field name for the rejection reason.",
          example: "The submitted proof is unclear.",
        },
      },
    },
    "Required: submissionId and action. The assignmentId path value must be TaskAssignment._id from the task details response, not Task._id. submissionId must be the latest Submitted TaskSubmission._id for that assignment. Approve with action='completed' (or 'approved'). Reject with action='rejected' and rejectionReason. Reassignment is handled separately by PUT /task/admin/tasks/{taskId}. Example IDs are placeholders; replace them with IDs returned by your live API responses.",
  );
  setBodySchema(
    "/attendance/timings",
    "post",
    { type: "object", required: ["action"], properties: { action: { type: "string", enum: ["CLOCK_IN", "CLOCK_OUT"], example: "CLOCK_IN" } } },
  );
  setBodySchema(
    "/attendance/month-summary",
    "post",
    { type: "object", required: ["year", "month"], properties: { year: { type: "integer", example: 2026 }, month: { type: "integer", minimum: 1, maximum: 12, example: 12 } } },
  );
  setBodySchema(
    "/attendance/day-details",
    "post",
    { type: "object", properties: { dateKey: { type: "string", example: "2026-12-01" }, date: { type: "string", example: "2026-12-01" } } },
    "Supply either dateKey or date in YYYY-MM-DD format.",
  );
  setBodySchema(
    "/calendar/month",
    "post",
    { type: "object", required: ["year", "month"], properties: { year: { type: "integer", example: 2026 }, month: { type: "integer", minimum: 1, maximum: 12, example: 12 } } },
    "Returns assigned-task and personal-note counts for each date. The mobile application creates the calendar grid.",
  );
  setBodySchema(
    "/calendar/day-details",
    "post",
    { type: "object", required: ["dateKey"], properties: { dateKey: { type: "string", example: "2026-12-01" } } },
    "Fetch the assigned tasks and personal notes associated with this dateKey.",
  );
  setBodySchema(
    "/notes/create",
    "post",
    { type: "object", required: ["description"], properties: { dateKey: { type: "string", example: "2026-12-01" }, date: { type: "string", example: "2026-12-01" }, title: { type: "string", example: "Electricity Problem" }, description: { type: "string", example: "Road damaged near school causing problems for students." } } },
    "Provide either dateKey or date in YYYY-MM-DD format. description is required; title is optional.",
  );
  setBodySchema(
    "/notes/list",
    "post",
    { type: "object", properties: { dateKey: { type: "string", example: "2026-12-01" }, date: { type: "string", example: "2026-12-01" }, year: { type: "integer", example: 2026 }, month: { type: "integer", example: 12 }, search: { type: "string", example: "electricity" }, cursor: { type: "string", nullable: true, example: null } } },
    "Filter by dateKey/date, or by year and month. Pass the returned nextCursor as cursor to load the next 10 notes.",
  );

  setBodySchema(
    "/task/admin/user-options",
    "post",
    { type: "object", properties: { search: { type: "string", example: "Karthi" }, cursor: { type: "string", nullable: true, example: null } } },
    "Search employee name, mobile, designation or employeeCode. Send the returned nextCursor unchanged to load the next 10 employees.",
  );
  setBodySchema(
    "/task/admin/users/profile",
    "post",
    {
      type: "object",
      required: ["employeeId"],
      properties: {
        employeeId: { type: "string", example: "64f000000000000000000001" },
        status: {
          type: "string",
          enum: ["All", "Today", "Completed", "Upcoming", "Pending", "In Progress", "Submitted", "Rejected", "Reassigned", "Transferred", "History"],
          example: "All",
          description: "Profile-page task dropdown filter. Defaults to All.",
        },
        cursor: { type: "string", nullable: true, example: null, description: "Pass taskPagination.nextCursor unchanged to fetch the next page." },
      },
    },
    "Returns the employee profile, aggregate task summary and the profile-page task list filtered by the selected status. This screen has no calendar, search or date-range filters.",
  );
  setBodySchema(
    "/task/admin/users/tasks",
    "post",
    {
      type: "object",
      required: ["employeeId", "dateKey"],
      additionalProperties: false,
      properties: {
        employeeId: { type: "string", example: "64f000000000000000000001" },
        dateKey: { type: "string", example: "2026-12-05", description: "Required selected calendar date in IST (YYYY-MM-DD). No default date is applied." },
        limit: { type: "integer", example: 10, description: "Number of tasks per page; defaults to 10; maximum 100." },
        cursor: { type: "string", nullable: true, example: null, description: "Pass pagination.nextCursor unchanged to fetch the next page." },
      },
    },
    "Accepts employeeId, dateKey, limit and cursor only. Any other request field, including status, search, fromDate or toDate, is rejected. Returns tasks assigned to this employee that cover the selected calendar date, using cursor pagination.",
  );
  // Calendar-driven task lists require the exact date selected by mobile.
  // Never document or implement an implicit "today" fallback.
  const adminTaskList = generated.paths?.["/task/admin/tasks"]?.get;
  const adminTaskDateParameter = (adminTaskList?.parameters || []).find(
    (parameter: any) => parameter?.in === "query" && parameter?.name === "dateKey",
  );
  if (adminTaskDateParameter) {
    adminTaskDateParameter.required = true;
    adminTaskDateParameter.description =
      "Required selected calendar date in IST (YYYY-MM-DD). Tasks spanning this date are returned; no default date is applied.";
  }

  setBodySchema(
    "/people-issues/member-search",
    "post",
    { type: "object", required: ["voterId"], properties: { voterId: { type: "string", example: "UYU123" }, cursor: { type: "string", nullable: true, example: null } } },
    "Search active members by Voter ID. Use nextCursor to load the next 10 matches.",
  );
  setBodySchema(
    "/people-issues/geography-options",
    "post",
    { type: "object", properties: { panjaythId: { type: "string", example: "64f000000000000000000010" }, villageId: { type: "string", example: "64f000000000000000000011" }, search: { type: "string", example: "Aala" }, cursor: { type: "string", nullable: true, example: null } } },
    "Returns assigned Panchayat, Village or Ward options. Each level uses its own cursor; reset cursor to null when the parent selection or search changes.",
  );
  setBodySchema(
    "/people-issues/list",
    "post",
    { type: "object", properties: { filter: { type: "string", example: "All" }, problemType: { type: "string", example: "Road" }, cursor: { type: "string", nullable: true, example: null } } },
    "User-side People Issues feed. Pass nextCursor to load the next 10 issues.",
  );
  setBodySchema(
    "/people-issues/problem-types",
    "post",
    { type: "object", properties: { cursor: { type: "string", nullable: true, example: null } } },
    "Mobile dropdown list of active problem types only. Cursor pagination returns 10 options per request.",
  );
  setBodySchema(
    "/people-issues/admin/employees",
    "post",
    { type: "object", properties: { search: { type: "string", example: "Arun" }, cursor: { type: "string", nullable: true, example: null } } },
    "Admin employee directory. Cursor pagination returns 10 employees per request, including employees with zero People Issues.",
  );
  setBodySchema(
    "/people-issues/admin/list",
    "post",
    { type: "object", required: ["employeeId"], properties: { employeeId: { type: "string", example: "64f000000000000000000001" }, filter: { type: "string", example: "All" }, problemType: { type: "string", example: "" }, search: { type: "string", example: "" }, fromDate: { type: "string", example: "2026-12-01" }, toDate: { type: "string", example: "2026-12-31" }, cursor: { type: "string", nullable: true, example: null } } },
    "Admin issue list for the selected employee. Cursor pagination returns 10 issues per request.",
  );
  setBodySchema(
    "/people-issues/admin/problem-types/list",
    "post",
    { type: "object", properties: { search: { type: "string", example: "Drainage" }, includeInactive: { type: "boolean", example: true }, page: { type: "integer", example: 1 }, limit: { type: "integer", example: 10 } } },
    "Admin dashboard management table. This endpoint intentionally uses numbered page pagination and is separate from the mobile cursor-based dropdown list.",
  );

  setBodySchema(
    "/notes/detail",
    "post",
    { type: "object", required: ["noteId"], properties: { noteId: { type: "string", example: "64f000000000000000000001" } } },
  );
  setBodySchema(
    "/notes/update",
    "post",
    { type: "object", required: ["noteId"], properties: { noteId: { type: "string", example: "64f000000000000000000001" }, dateKey: { type: "string", example: "2026-12-02" }, date: { type: "string", example: "2026-12-02" }, title: { type: "string", example: "Updated title" }, description: { type: "string", example: "Updated description." } } },
    "noteId is required. Provide at least one field to update: dateKey/date, title or description.",
  );
  setBodySchema(
    "/notes/delete",
    "post",
    { type: "object", required: ["noteId"], properties: { noteId: { type: "string", example: "64f000000000000000000001" } } },
  );

  const peopleIssueCursorExamples: Record<string, { key: string; message: string; description: string }> = {
    "/people-issues/member-search": { key: "members", message: "Matching members fetched successfully", description: "Cursor-paginated matching members within the authenticated user's assigned Panchayaths." },
    "/people-issues/geography-options": { key: "options", message: "Village options fetched successfully", description: "Cursor-paginated Panchayat, Village or Ward dropdown options. Reset cursor when the parent selection or search changes." },
  };
  for (const [path, specification] of Object.entries(peopleIssueCursorExamples)) {
    const operation = generated.paths?.[path]?.post;
    if (!operation) continue;
    operation.responses ||= {};
    operation.responses["200"] = {
      description: specification.description,
      schema: { type: "object", example: { status: 1, message: specification.message, data: [{ [specification.key]: [], pagination: { limit: 10, nextCursor: null, hasNextPage: false } }] } },
    };
  }

  // Successful response examples for every newer Task API operation. Older
  // unrelated Member/Admin APIs are deliberately left untouched.
  const taskResponseExamples: Record<string, { method: string; code: number; description: string; example?: any; produces?: string[] }> = {
    "POST /task/admin/user-options": { method: "post", code: 200, description: "Employee options include employeeCode for display beneath the employee name.", example: { status: 1, message: "Employees fetched successfully", data: [{ employees: [{ _id: "64f000000000000000000001", name: "Arun Kumar", employeeCode: "TVK001", mobile: "9876543210", role: "User", userRole: "Volunteer", image: null }], pagination: { limit: 10, nextCursor: null, hasNextPage: false } }] } },
    "POST /task/admin/users/profile": { method: "post", code: 200, description: "Employee profile, geographical assignments and task summary.", example: { status: 1, message: "Employee profile fetched successfully", data: [{ employee: { _id: "64f000000000000000000001", employeeCode: "TVK001", name: "Arun Kumar", designation: "Volunteer", mobile: "9876543210", panjayths: [], constituencies: [], districts: [] }, taskSummary: { employeeCount: 2, completedCount: 1, statusCounts: { Upcoming: 0, Pending: 0, "In Progress": 1, Submitted: 0, Rejected: 0, Completed: 1 } }, profileDataAvailability: { emailAvailable: true, employeeCodeAvailable: true, districtAvailable: true } }] } },
    "POST /task/admin/users/tasks": { method: "post", code: 200, description: "Tasks assigned to the selected employee that cover the selected calendar date, using cursor pagination. No status, search or date-range filters.", example: { status: 1, message: "Employee tasks fetched successfully", data: [{ dateKey: "2026-12-05", tasks: [], pagination: { limit: 10, nextCursor: null, hasNextPage: false } }] } },
    "POST /task/admin/tasks": { method: "post", code: 200, description: "Task created with its primary and additional employee assignments.", example: { status: 1, message: "Task created and assigned successfully", data: [{ task: { _id: "64f000000000000000000010", title: "Repair damaged road", description: "Inspect and repair the damaged road.", startDateKey: "2026-12-03", endDateKey: "2026-12-10", documents: [{ _id: "64f000000000000000000040", originalName: "site-photo.jpg", mimeType: "image/jpeg", size: 245000, previewUrl: "https://your-domain.com/backend/task/documents/64f000000000000000000040" }] }, assignments: [{ _id: "64f000000000000000000020", employeeId: "64f000000000000000000001", assignmentType: "Primary", status: "Upcoming", isActive: true }, { _id: "64f000000000000000000021", employeeId: "64f000000000000000000002", assignmentType: "Additional", status: "Upcoming", isActive: true }] }] } },
    "GET /task/admin/tasks": { method: "get", code: 200, description: "Admin task list for the selected calendar date, with active employee counts, admin-approved completion counts and cursor pagination.", example: { status: 1, message: "Tasks fetched successfully", data: [{ dateKey: "2026-12-05", tasks: [], pagination: { limit: 20, nextCursor: null, hasNextPage: false } }] } },
    "GET /task/admin/tasks/{taskId}": { method: "get", code: 200, description: "Complete task data for the admin detail/edit page, including the current active primary/additional employees, their current statuses, documents and status counts. Removed employees are not returned to the admin roster.", example: { status: 1, message: "Task details fetched successfully", data: [{ _id: "64f000000000000000000010", title: "Repair damaged road", description: "Inspect and repair the damaged road.", startDate: "2026-12-04T00:00:00.000Z", endDate: "2026-12-12T00:00:00.000Z", startDateKey: "2026-12-04", endDateKey: "2026-12-12", documents: [{ _id: "64f000000000000000000040", originalName: "site-photo.pdf", mimeType: "application/pdf", size: 96000, previewUrl: "https://your-domain.com/backend/task/documents/64f000000000000000000040" }], createdByUser: { _id: "64f000000000000000000005", name: "Admin User", role: "Admin" }, assignmentConfig: { primaryEmployee: { employeeId: "64f000000000000000000001", name: "Arun Kumar" }, additionalEmployees: [{ employeeId: "64f000000000000000000002", name: "Karthi S" }] }, assignments: [{ _id: "64f000000000000000000020", employeeId: "64f000000000000000000001", assignmentType: "Primary", status: "In Progress", isActive: true, employee: { _id: "64f000000000000000000001", name: "Arun Kumar", employeeCode: "TVK001", userRole: "Volunteer" } }, { _id: "64f000000000000000000021", employeeId: "64f000000000000000000002", assignmentType: "Additional", status: "Completed", isActive: true, employee: { _id: "64f000000000000000000002", name: "Karthi S", employeeCode: "TVK003", userRole: "Volunteer" } }], employeeCount: 2, completedCount: 1, statusCounts: { Upcoming: 0, Pending: 0, "In Progress": 1, Submitted: 0, Rejected: 0, Completed: 1 } }] } },
    "PUT /task/admin/tasks/{taskId}": { method: "put", code: 200, description: "click_action=edit is allowed only while the task start date is in the future; it updates task title, description, task dates and original task documents without changing the employee roster. Once the task start date is reached, Edit is rejected. click_action=reassign requires reassign_assignment_id and the final primaryEmployeeId/additionalEmployeeIds roster. Optional assignedStartDate and assignedEndDate must be sent together and change only the selected employee's assignment date range (and any newly added replacement assignment dates), never the parent task dates or non-selected employee dates. Retaining the selected employee keeps the same assignment ID and latestSubmissionId, records a Reassigned lifecycle event, and preserves all submission versions. Removing the selected employee records Transferred and deactivates only that assignment. New employees receive new assignments. Non-selected employee assignments remain unchanged.", example: { status: 1, message: "Task reassignment processed successfully", data: [{ taskId: "64f000000000000000000010", selectedAssignment: { _id: "64f000000000000000000021", employeeId: "64f000000000000000000002", status: "Reassigned", isActive: true, latestSubmissionId: "64f000000000000000000031" }, selectedEmployeeStatus: "Reassigned", sameAssignmentIdRetained: true, assignments: [], newAssignments: [], notificationsCreated: 0 }] } },
    "GET /task/admin/assignments/{assignmentId}/submissions": { method: "get", code: 200, description: "Latest submission only for the selected active assignment. Employee-side submission history remains separately available to the employee.", example: { status: 1, message: "Latest submission fetched successfully", data: [{ submissions: [{ _id: "64f000000000000000000030", assignmentId: "64f000000000000000000020", version: 2, completionDescription: "Work completed.", documents: [], status: "Approved", reviewedBy: "64f000000000000000000002", reviewedAt: "2026-12-04T09:00:00.000Z" }], pagination: { limit: 1, nextCursor: null, hasNextPage: false } }] } },
    "POST /task/admin/assignments/{assignmentId}/review": { method: "post", code: 200, description: "The latest submission can be approved or rejected. Rejection requires rejectionReason. Task reassignment is handled by PUT /task/admin/tasks/{taskId}.", example: { status: 1, message: "Task approved and completed successfully", data: [{ assignment: { _id: "64f000000000000000000020", status: "Completed", isActive: true }, submission: { _id: "64f000000000000000000030", status: "Approved" } }] } },
    "GET /task/user/tasks": { method: "get", code: 200, description: "Tasks for the selected calendar date, including active assignments and transferred assignments retained as read-only cards for the former assignee. Transferred cards are visible only to their former owner.", example: { status: 1, message: "Your tasks fetched successfully", data: [{ tasks: [{ assignmentId: "64f000000000000000000021", taskId: "64f000000000000000000010", status: "Transferred", isActive: false, isHistory: true, canSubmit: false, title: "Electricity Problem", description: "Inspect the electricity connection." }], pagination: { limit: 10, nextCursor: null, hasNextPage: false } }] } },
    "GET /task/user/tasks/{assignmentId}": { method: "get", code: 200, description: "Task details for the assignment owner. Transferred assignments remain readable as historical task details, including task description and original task documents, but cannot be submitted.", example: { status: 1, message: "Task details fetched successfully", data: [{ assignment: { _id: "64f000000000000000000021", status: "Transferred", isActive: false }, task: { _id: "64f000000000000000000010", title: "Electricity Problem", description: "Inspect the electricity connection.", startDateKey: "2026-12-08", documents: [] }, canSubmit: false, isHistory: true, reassignmentMessage: "The task is transferred; you cannot continue or submit this task anymore.", latestSubmission: null }] } },
    "GET /task/user/tasks/{assignmentId}/history": { method: "get", code: 200, description: "Complete lifecycle timeline for one employee's assignment. Returns task title, assigned date, description and status events newest first. Event timestamps and event startDate/endDate values are Unix milliseconds. Reassigned and Transferred events include reassignedTo as an array, with each recipient's employeeId, assignmentId, name, assignmentType and own startDate/endDate in Unix milliseconds. The assignment owner can view this timeline after transfer.", example: { status: 1, message: "Task history fetched successfully", data: [{ taskId: "64f000000000000000000010", assignmentId: "64f000000000000000000021", taskTitle: "Electricity Problem", assignedDate: "2026-12-08", description: "Inspect the electricity connection.", history: [{ status: "Transferred", timestamp: 1796803200000, startDate: 1796716800000, endDate: 1796976000000, reassignedTo: [{ employeeId: "64f000000000000000000003", assignmentId: "64f000000000000000000024", name: "Naveen", assignmentType: "Additional", startDate: 1796889600000, endDate: 1797494400000 }, { employeeId: "64f000000000000000000004", assignmentId: "64f000000000000000000025", name: "Suresh", assignmentType: "Additional", startDate: 1796889600000, endDate: 1797494400000 }] }, { status: "Reassigned", timestamp: 1796716800000, startDate: 1796716800000, endDate: 1796976000000, reassignedTo: [{ employeeId: "64f000000000000000000002", assignmentId: "64f000000000000000000021", name: "Karthi", assignmentType: "Additional", startDate: 1796716800000, endDate: 1796976000000 }] }, { status: "Rejected", timestamp: 1796630400000 }, { status: "Submitted", timestamp: 1796544000000 }, { status: "Assigned", timestamp: 1796457600000, startDate: 1796457600000, endDate: 1796716800000 }], pagination: { limit: 10, nextCursor: null, hasNextPage: false } }] } },
    "GET /task/user/tasks/{assignmentId}/submissions": { method: "get", code: 200, description: "Cursor-paginated submission versions and proof documents for the authenticated employee's own assignment, including transferred assignments. This endpoint returns the employee's full submission-version history; it is separate from the lifecycle history endpoint.", example: { status: 1, message: "Submission history fetched successfully", data: [{ submissions: [], pagination: { limit: 10, nextCursor: null, hasNextPage: false } }] } },
    "GET /task/user/notifications": { method: "get", code: 200, description: "Paginated task notifications and unread count.", example: { status: 1, message: "Task notifications fetched successfully", data: [{ notifications: [{ _id: "64f000000000000000000050", taskId: "64f000000000000000000010", assignmentId: "64f000000000000000000020", type: "TASK_TRANSFERRED", title: "Task transferred", message: "The task is transferred; you cannot continue or submit this task anymore.", isRead: false, readAt: null }], unreadCount: 1, pagination: { limit: 10, nextCursor: null, hasNextPage: false } }] } },
    "PUT /task/user/notifications/{notificationId}/read": { method: "put", code: 200, description: "Notification marked as read.", example: { status: 1, message: "Task notification marked as read", data: [{ _id: "64f000000000000000000050", isRead: true, readAt: "2026-12-04T09:00:00.000Z" }] } },
  };

  for (const [operationKey, specification] of Object.entries(taskResponseExamples)) {
    const separator = operationKey.indexOf(" ");
    const method = operationKey.slice(0, separator).toLowerCase();
    const path = operationKey.slice(separator + 1);
    const operation = generated.paths?.[path]?.[method];
    if (!operation) continue;
    operation.responses ||= {};
    const code = String(specification.code);
    operation.responses[code] ||= {};
    operation.responses[code].description = specification.description;
    if (specification.example !== undefined) {
      operation.responses[code].schema = { type: "object", example: specification.example };
    }
  }

  const calendarMonth = generated.paths?.["/calendar/month"]?.post;
  if (calendarMonth) {
    calendarMonth.summary = "Get date-wise assigned-task and personal-note counts for a month";
    calendarMonth.responses ||= {};
    calendarMonth.responses["200"] = {
      description: "One count object per date. The mobile application creates the calendar grid. Attendance is not included.",
      schema: {
        type: "object",
        example: {
          status: 1,
          message: "Calendar data fetched successfully",
          data: [{
            year: 2026,
            month: 12,
            timezone: "Asia/Kolkata",
            days: [
              { dateKey: "2026-12-01", assignedTaskCount: 2, noteCount: 1 },
              { dateKey: "2026-12-02", assignedTaskCount: 0, noteCount: 0 },
            ],
          }],
        },
      },
    };
  }

  const calendarDayDetails = generated.paths?.["/calendar/day-details"]?.post;
  if (calendarDayDetails) {
    calendarDayDetails.summary = "Get assigned tasks and personal notes for one selected date";
    calendarDayDetails.responses ||= {};
    calendarDayDetails.responses["200"] = {
      description: "Returns both lists for the selected date. Transferred task assignments remain visible to their former owner as read-only items and cannot be submitted.",
      schema: {
        type: "object",
        example: {
          status: 1,
          message: "Calendar day details fetched successfully",
          data: [{
            dateKey: "2026-12-01",
            assignedTaskCount: 1,
            noteCount: 1,
            assignedTasks: [{
              assignmentId: "64f000000000000000000020",
              assignmentType: "Primary",
              status: "In Progress",
              isActive: true,
              isHistory: false,
              canSubmit: true,
              title: "Field Visit",
              description: "Visit the assigned area and submit the field report.",
              startDateKey: "2026-12-01",
              endDateKey: "2026-12-03",
              documentCount: 1,
            }],
            notes: [{
              _id: "64f000000000000000000040",
              dateKey: "2026-12-01",
              title: "Meeting Notes",
              description: "Discussed the field visit.",
            }],
          }],
        },
      },
    };
  }

  // People Issues Admin detail is identified by the unique People Issue _id.
  // Keep employee identity in the response's submittedBy object, not in the request.
  const peopleIssueAdminDetail = generated.paths?.["/people-issues/admin/detail"]?.post;
  const peopleIssueAdminDetailBody = peopleIssueAdminDetail?.parameters?.find(
    (parameter: any) => parameter?.in === "body" && parameter?.name === "body",
  );
  if (peopleIssueAdminDetailBody) {
    peopleIssueAdminDetailBody.required = true;
    peopleIssueAdminDetailBody.schema = {
      type: "object",
      required: ["issueId"],
      properties: {
        issueId: {
          type: "string",
          example: "64f000000000000000000020",
        },
      },
    };
  }
  if (peopleIssueAdminDetail) {
    peopleIssueAdminDetail.summary = "Get one People Issue detail by its unique issueId";
    if (peopleIssueAdminDetail.responses?.["200"]) {
      peopleIssueAdminDetail.responses["200"].description =
        "Complete People Issue details, including submitter information and admin media URLs.";
    }
  }

  const ensureQueryParameter = (path: string, method: string, name: string, description: string) => {
    const operation = generated.paths?.[path]?.[method];
    if (!operation) return;
    operation.parameters ||= [];
    let parameter = operation.parameters.find((item: any) => item?.in === "query" && item?.name === name);
    if (!parameter) {
      parameter = { name, in: "query", required: false, type: "string" };
      operation.parameters.push(parameter);
    }
    parameter.description = description;
    parameter.example = "";
  };
  ensureQueryParameter("/task/user/tasks", "get", "cursor", "Opaque cursor returned as pagination.nextCursor. Omit on the first request.");
  // Task User task list is calendar-driven. Remove legacy status/search/date-range
  // query parameters from generated Swagger even if stale annotations survive.
  const taskUserCalendarList = generated.paths?.["/task/user/tasks"]?.get;
  if (taskUserCalendarList) {
    const nonQueryParameters = (taskUserCalendarList.parameters || []).filter(
      (parameter: any) => parameter?.in !== "query",
    );
    taskUserCalendarList.parameters = [
      ...nonQueryParameters,
      {
        name: "dateKey", in: "query", required: true, type: "string",
        description: "Required selected calendar date in IST (YYYY-MM-DD). No default date is applied.",
        example: "2026-12-07",
      },
      {
        name: "limit", in: "query", required: false, type: "integer",
        description: "Number of tasks per page; defaults to 10 and is capped at 100.",
        example: 10,
      },
      {
        name: "cursor", in: "query", required: false, type: "string",
        description: "Opaque cursor from pagination.nextCursor. Omit on the first request.",
        example: "",
      },
    ];
    taskUserCalendarList.summary = "List the authenticated user’s tasks for one selected calendar date";
    taskUserCalendarList.description = "Returns tasks assigned to the authenticated employee whose assignment period covers dateKey, including transferred assignments as read-only cards for their former owner. This is a calendar-based list, not a date-range feed. Only dateKey, limit and cursor are accepted. status, search, fromDate and toDate are not supported.";
    taskUserCalendarList.responses ||= {};
    taskUserCalendarList.responses["400"] ||= {
      description: "dateKey is missing/invalid or an unsupported query parameter was supplied.",
    };
  }
  ensureQueryParameter("/task/user/notifications", "get", "cursor", "Opaque cursor returned as pagination.nextCursor. Omit on the first request.");
  ensureQueryParameter("/task/user/tasks/{assignmentId}/history", "get", "limit", "Number of lifecycle events per page; defaults to 10 and is capped at 100.");
  ensureQueryParameter("/task/user/tasks/{assignmentId}/history", "get", "cursor", "Opaque cursor returned as pagination.nextCursor. Omit on the first request.");
  ensureQueryParameter("/task/user/tasks/{assignmentId}/submissions", "get", "cursor", "Opaque cursor returned as pagination.nextCursor. Omit on the first request.");

  // Admin All Tasks uses month/year and search filters, never calendar dateKey.
  const taskAdminList = generated.paths?.["/task/admin/tasks"]?.get;
  if (taskAdminList) {
    taskAdminList.tags = ["Task Admin"];
    taskAdminList.summary = "Get all tasks with search, month/year filters and cursor pagination";
    taskAdminList.parameters = [
      { name: "search", in: "query", required: false, type: "string", example: "road" },
      { name: "month", in: "query", required: false, type: "integer", example: 12 },
      { name: "year", in: "query", required: false, type: "integer", example: 2026 },
      { name: "limit", in: "query", required: false, type: "integer", example: 20 },
      { name: "cursor", in: "query", required: false, type: "string", example: "" },
    ];
    taskAdminList.responses ||= {};
    taskAdminList.responses["200"] = {
      description: "All tasks, optionally filtered by title/description search and month/year. Tasks overlapping the selected month are included. Results use cursor pagination.",
      schema: { type: "object", example: { status: 1, message: "Tasks fetched successfully", data: [{ month: 12, year: 2026, search: "road", tasks: [{ _id: "64f000000000000000000010", title: "Repair damaged road", description: "Inspect and repair the damaged road.", startDateKey: "2026-12-03", endDateKey: "2026-12-10", employeeCount: 2, completedCount: 1, progressStatus: "Incomplete" }], pagination: { limit: 20, nextCursor: null, hasNextPage: false } }] } },
    };
    taskAdminList.responses["400"] ||= { description: "Invalid month/year, limit or cursor, or unsupported query parameter." };
  }

  // Admin task history is one task-level timeline containing employee and admin events.
  const taskAdminHistoryPath = "/task/admin/tasks/{taskId}/history";
  generated.paths ||= {};
  generated.paths[taskAdminHistoryPath] ||= {};
  generated.paths[taskAdminHistoryPath].get ||= {
    tags: ["Task Admin"],
    summary: "Get the complete task lifecycle history for all employees and admins",
    parameters: [],
    responses: { "200": { description: "Task lifecycle history with cursor pagination." } },
    security: [{ BearerAuth: [] }],
  };
  const taskAdminHistory = generated.paths[taskAdminHistoryPath].get;
  taskAdminHistory.tags = ["Task Admin"];
  taskAdminHistory.summary = "Get the complete task lifecycle history for all employees and admins";
  taskAdminHistory.parameters = [
    { name: "taskId", in: "path", required: true, type: "string", example: "64f000000000000000000010" },
    { name: "limit", in: "query", required: false, type: "integer", example: 10 },
    { name: "cursor", in: "query", required: false, type: "string", example: "" },
  ];
  taskAdminHistory.responses ||= {};
  taskAdminHistory.responses["200"] = {
    description: "Complete task timeline newest first. Initial assignment is one card with assignedTo[]. Reassigned/Transferred is one card with the old employee and the complete resulting roster in reassignedTo[]. Other lifecycle events remain employee-specific. Timestamps and dates are Unix milliseconds.",
    schema: {
      type: "object",
      example: {
        status: 1,
        message: "Task history fetched successfully",
        data: [{
          task: {
            taskId: "64f000000000000000000010",
            title: "Repair damaged road",
            description: "Inspect and repair the damaged road.",
            startDate: 1796256000000,
            endDate: 1796860800000,
            startDateKey: "2026-12-03",
            endDateKey: "2026-12-10",
            createdBy: { userId: "64f000000000000000000005", name: "Admin User" },
          },
          history: [
            {
              _id: "64f000000000000000000100",
              status: "Transferred",
              timestamp: 1796428800000,
              assignmentId: "64f000000000000000000020",
              employeeId: "64f000000000000000000001",
              employee: { employeeId: "64f000000000000000000001", name: "Daveram", assignmentType: "Primary" },
              actorType: "Admin",
              performedBy: { userId: "64f000000000000000000005", name: "Admin User", role: "Admin" },
              reassignedTo: [
                { employeeId: "64f000000000000000000002", assignmentId: "64f000000000000000000021", name: "Karthi", assignmentType: "Primary", startDate: 1796428800000, endDate: 1796860800000 },
                { employeeId: "64f000000000000000000003", assignmentId: "64f000000000000000000022", name: "Anitha", assignmentType: "Additional", startDate: 1796428800000, endDate: 1796860800000 },
              ],
            },
            {
              _id: "64f000000000000000000101",
              status: "Submitted",
              timestamp: 1796774400000,
              assignmentId: "64f000000000000000000021",
              employeeId: "64f000000000000000000002",
              employee: { employeeId: "64f000000000000000000002", name: "Karthi", assignmentType: "Primary" },
              actorType: "Employee",
              performedBy: { userId: "64f000000000000000000002", name: "Karthi", role: "User" },
              details: { submissionId: "64f000000000000000000031", version: 1 },
            },
            {
              _id: "64f000000000000000000102",
              status: "Assigned",
              timestamp: 1796169600000,
              assignmentId: null,
              employeeId: null,
              employee: null,
              actorType: "Admin",
              performedBy: { userId: "64f000000000000000000005", name: "Admin User", role: "Admin" },
              assignedTo: [
                { employeeId: "64f000000000000000000001", assignmentId: "64f000000000000000000020", name: "Daveram", assignmentType: "Primary", startDate: 1796256000000, endDate: 1796860800000 },
                { employeeId: "64f000000000000000000002", assignmentId: "64f000000000000000000021", name: "Karthi", assignmentType: "Additional", startDate: 1796256000000, endDate: 1796860800000 },
              ],
              details: { employeeCount: 2 },
            },
          ],
          pagination: { limit: 10, nextCursor: null, hasNextPage: false },
        }],
      },
    },
  };
  taskAdminHistory.responses["400"] ||= { description: "Invalid task ID, limit or cursor." };

  // Media/document preview endpoints stream the binary body; they do not return JSON.
  const binaryResponses = [
    { path: "/task/documents/{documentId}", method: "get", produces: ["application/pdf", "image/jpeg", "image/png"], description: "Returns the authorized task document bytes inline by default; set download=true to request attachment download." },
    { path: "/people-issues/media/{mediaId}", method: "get", produces: ["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif", "video/mp4", "video/quicktime", "video/webm", "video/3gpp", "audio/mpeg", "audio/mp4", "audio/aac", "audio/wav", "audio/ogg", "audio/webm", "audio/amr"], description: "Streams the requested media file for the authenticated owner." },
    { path: "/people-issues/admin/media/{mediaId}", method: "get", produces: ["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif", "video/mp4", "video/quicktime", "video/webm", "video/3gpp", "audio/mpeg", "audio/mp4", "audio/aac", "audio/wav", "audio/ogg", "audio/webm", "audio/amr"], description: "Streams the requested People Issue media file for an authenticated admin." },
  ];
  for (const specification of binaryResponses) {
    const operation = generated.paths?.[specification.path]?.[specification.method];
    if (!operation) continue;
    operation.produces = specification.produces;
    operation.responses ||= {};
    operation.responses["200"] ||= { description: specification.description };
    operation.responses["200"].description = specification.description;
  }

  // Keep the established Swagger section order. Member and all existing
  // modules remain untouched. People Issues user endpoints are second-last;
  // every People Issues Admin endpoint, including problem-type CRUD, is last.
  const generatedPaths = generated.paths || {};
  const pathEntries = Object.entries(generatedPaths);
  const peopleUserEntries = pathEntries.filter(([path]) =>
    path.startsWith("/people-issues/") && !path.startsWith("/people-issues/admin/"),
  );
  const adminOrder = [
    "/people-issues/admin/employees",
    "/people-issues/admin/list",
    "/people-issues/admin/detail",
    "/people-issues/admin/media/{mediaId}",
    "/people-issues/admin/problem-types/create",
    "/people-issues/admin/problem-types/list",
    "/people-issues/admin/problem-types/update",
    "/people-issues/admin/problem-types/delete",
  ];
  const peopleAdminEntries = pathEntries
    .filter(([path]) => path.startsWith("/people-issues/admin/"))
    .sort(([a], [b]) => {
      const aRank = adminOrder.indexOf(a);
      const bRank = adminOrder.indexOf(b);
      return (aRank < 0 ? Number.MAX_SAFE_INTEGER : aRank) - (bRank < 0 ? Number.MAX_SAFE_INTEGER : bRank);
    });
  const nonPeopleEntries = pathEntries.filter(([path]) => !path.startsWith("/people-issues/"));
  generated.paths = Object.fromEntries([...nonPeopleEntries, ...peopleUserEntries, ...peopleAdminEntries]);

  // Keep the task review endpoint compact in Swagger. The parameter names,
  // required flags, enum values and examples are sufficient; avoid long
  // paragraph descriptions in this operation.
  const taskReviewOperation =
    generated.paths?.["/task/admin/assignments/{assignmentId}/review"]?.post;
  if (taskReviewOperation) {
    delete taskReviewOperation.description;
    for (const parameter of taskReviewOperation.parameters || []) {
      if (!parameter || typeof parameter !== "object") continue;
      delete parameter.description;
      if (parameter.in === "body" && parameter.schema?.properties) {
        for (const property of Object.values(parameter.schema.properties) as any[]) {
          if (property && typeof property === "object") delete property.description;
        }
      }
    }
  }

  // Let Swagger UI order tag groups by first appearance in paths (Member first).
  // Root-level tag declarations would pin Attendance groups above existing modules.
  delete generated.tags;

  // Keep the standalone route-points endpoint disabled in Swagger for now;
  // trip routePoints are returned inline by the day-history endpoint.
  if (generated.paths) delete generated.paths["/attendance/admin/tracking/route-points"];

  await writeFile(
    outputFile,
    `${JSON.stringify(generated, null, 2)}\n`,
    "utf8",
  );
}

generateSwagger().catch((error) => {
  console.error("Swagger generation failed:", error);
  process.exitCode = 1;
});
