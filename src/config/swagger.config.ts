import "dotenv/config";
import swaggerAutogen from "swagger-autogen";
import { readFile, writeFile } from "node:fs/promises";

const apiBaseUrl = String(
  process.env.BASE_API_URL || process.env.BASE_API || `http://localhost:${process.env.PORT || 5067}`,
).trim();
const apiUrl = new URL(apiBaseUrl);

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
  ];

  for (const [path, methods] of Object.entries(
    (generated.paths || {}) as Record<string, any>,
  )) {
    if (!managedPrefixes.some((prefix) => path.startsWith(prefix))) continue;

    for (const operation of Object.values(methods || {}) as any[]) {
      if (!operation || typeof operation !== "object") continue;

      if (path.startsWith("/task/admin/")) operation.tags = ["Task Admin"];
      else if (path.startsWith("/task/")) operation.tags = ["Task User"];
      else if (path.startsWith("/people-issues/admin/"))
        operation.tags = ["People Issues Admin"];
      else if (path.startsWith("/people-issues/"))
        operation.tags = ["People Issues"];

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

        if (isStatusFilter && path.startsWith("/task/")) {
          parameter.description = path.startsWith("/task/user/")
            ? "Status values: All, Today, Upcoming, In Progress, Submitted, Completed, Rejected, Re-assign, History."
            : "Status values: All, Upcoming, In Progress, Submitted, Rejected, Completed.";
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
        "/task/admin/tasks/{taskId}/assignments",
        "/task/user/tasks/{assignmentId}/submissions",
        "/people-issues/create",
      ];

      if (
        postCreationPaths.includes(path) &&
        Object.prototype.hasOwnProperty.call(methods, "post")
      ) {
        delete methods.post.responses?.["200"];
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

  // Swagger 2 represents repeated multipart uploads as array[file] with
  // collectionFormat=multi. The backend accepts repeated values for these
  // field names through multer.any().
  const multiFileParameters = [
    { path: "/task/admin/tasks", method: "post", name: "documents", required: false, description: "Optional original task documents. Omit this field when no documents are attached; repeat it for each PDF, JPEG or PNG file." },
    { path: "/task/admin/tasks/{taskId}", method: "put", name: "documents", required: false, description: "Optional additional original task documents. Repeat this field for each PDF, JPEG or PNG file." },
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
      properties: {
        submissionId: { type: "string", example: "64f000000000000000000030" },
        action: { type: "string", enum: ["approve", "reject"], example: "reject" },
        rejectionReason: { type: "string", example: "The submitted proof is unclear. Required when action is reject." },
      },
    },
    "submissionId and action are required. rejectionReason is required only when action is reject.",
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
    { type: "object", required: ["year", "month"], properties: { year: { type: "integer", example: 2026 }, month: { type: "integer", minimum: 1, maximum: 12, example: 12 }, selectedDate: { type: "string", example: "2026-12-01" } } },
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
    { type: "object", properties: { dateKey: { type: "string", example: "2026-12-01" }, date: { type: "string", example: "2026-12-01" }, year: { type: "integer", example: 2026 }, month: { type: "integer", example: 12 }, search: { type: "string", example: "electricity" }, page: { type: "integer", example: 1 }, limit: { type: "integer", example: 20 } } },
    "Filter by dateKey/date, or by year and month. search, page and limit are optional.",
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

  // Successful response examples for every newer Task API operation. Older
  // unrelated Member/Admin APIs are deliberately left untouched.
  const taskResponseExamples: Record<string, { method: string; code: number; description: string; example?: any; produces?: string[] }> = {
    "POST /task/admin/user-options": { method: "post", code: 200, description: "Employee options include employeeCode for display beneath the employee name.", example: { status: 1, message: "Employees fetched successfully", data: [{ employees: [{ _id: "64f000000000000000000001", name: "Arun Kumar", employeeCode: "TVK001", mobile: "9876543210", role: "User", userRole: "Volunteer", image: null }], pagination: { page: 1, limit: 20, total: 1, totalPages: 1 } }] } },
    "POST /task/admin/users/profile": { method: "post", code: 200, description: "Employee profile, geographical assignments and task summary.", example: { status: 1, message: "Employee profile fetched successfully", data: [{ employee: { _id: "64f000000000000000000001", employeeCode: "TVK001", name: "Arun Kumar", designation: "Volunteer", mobile: "9876543210", panjayths: [], constituencies: [], districts: [] }, taskSummary: { employeeCount: 2, completedCount: 1, revisionRequestedCount: 0, statusCounts: { Upcoming: 0, "In Progress": 1, Submitted: 0, Rejected: 0, Completed: 1 } }, profileDataAvailability: { emailAvailable: true, employeeCodeAvailable: true, districtAvailable: true } }] } },
    "POST /task/admin/users/tasks": { method: "post", code: 200, description: "Selected employee task history with pagination and employee details.", example: { status: 1, message: "Employee tasks fetched successfully", data: [{ tasks: [], pagination: { page: 1, limit: 20, total: 0, totalPages: 0 }, status: "All", employee: { _id: "64f000000000000000000001", employeeCode: "TVK001", name: "Arun Kumar", designation: "Volunteer", mobile: "9876543210", image: null } }] } },
    "POST /task/admin/tasks": { method: "post", code: 201, description: "Task created with its primary and additional employee assignments.", example: { status: 1, message: "Task created and assigned successfully", data: [{ task: { _id: "64f000000000000000000010", title: "Repair damaged road", description: "Inspect and repair the damaged road.", startDateKey: "2026-12-03", endDateKey: "2026-12-10", documents: [{ _id: "64f000000000000000000040", originalName: "site-photo.jpg", mimeType: "image/jpeg", size: 245000, previewUrl: "https://your-domain.com/backend/task/documents/64f000000000000000000040" }] }, assignments: [{ _id: "64f000000000000000000020", employeeId: "64f000000000000000000001", assignmentType: "Primary", status: "Upcoming", isActive: true }, { _id: "64f000000000000000000021", employeeId: "64f000000000000000000002", assignmentType: "Additional", status: "Upcoming", isActive: true }] }] } },
    "GET /task/admin/tasks": { method: "get", code: 200, description: "Task list with active employee counts, per-status counts and pagination.", example: { status: 1, message: "Tasks fetched successfully", data: [{ tasks: [], pagination: { page: 1, limit: 20, total: 0, totalPages: 0 } }] } },
    "GET /task/admin/tasks/{taskId}": { method: "get", code: 200, description: "Task, assignment roster and status counts.", example: { status: 1, message: "Task details fetched successfully", data: [{ _id: "64f000000000000000000010", title: "Repair damaged road", description: "Inspect and repair the damaged road.", documents: [], assignments: [], employeeCount: 2, completedCount: 1, statusCounts: { Upcoming: 0, "In Progress": 1, Submitted: 0, Rejected: 0, Completed: 1 } }] } },
    "PUT /task/admin/tasks/{taskId}": { method: "put", code: 200, description: "Updated task data and its stored original documents.", example: { status: 1, message: "Task updated successfully", data: [{ _id: "64f000000000000000000010", title: "Updated task title", description: "Updated description.", documents: [] }] } },
    "PUT /task/admin/assignments/{assignmentId}/reassign": { method: "put", code: 200, description: "The latest submitted work is returned to the same employee for revision.", example: { status: 1, message: "Task sent back to the same employee for revision", data: [{ assignment: { _id: "64f000000000000000000020", status: "In Progress", isActive: true }, submission: { _id: "64f000000000000000000030", status: "Revision Requested", revisionReason: "Please attach a clearer photograph." } }] } },
    "GET /task/admin/assignments/{assignmentId}/submissions": { method: "get", code: 200, description: "All submission versions for the selected assignment, oldest first.", example: { status: 1, message: "Submission history fetched successfully", data: [{ _id: "64f000000000000000000030", assignmentId: "64f000000000000000000020", version: 1, completionDescription: "Work completed.", documents: [], status: "Approved", reviewedBy: "64f000000000000000000002", reviewedAt: "2026-12-04T09:00:00.000Z" }] } },
    "POST /task/admin/assignments/{assignmentId}/review": { method: "post", code: 200, description: "The latest submission is approved or rejected; rejection requires a reason.", example: { status: 1, message: "Task approved and completed successfully", data: [{ assignment: { _id: "64f000000000000000000020", status: "Completed", isActive: true }, submission: { _id: "64f000000000000000000030", status: "Approved", rejectionReason: "" } }] } },
    "GET /task/user/tasks": { method: "get", code: 200, description: "Authenticated user's task feed with status filters and pagination. Reassigned history cards omit original descriptions and documents.", example: { status: 1, message: "Your tasks fetched successfully", data: [{ tasks: [], pagination: { page: 1, limit: 20, total: 0, totalPages: 0 } }] } },
    "GET /task/user/tasks/{assignmentId}": { method: "get", code: 200, description: "Task assignment details. Reassigned records return a history summary without original task description or documents.", example: { status: 1, message: "Task details fetched successfully", data: [{ assignment: { _id: "64f000000000000000000020", status: "In Progress", isActive: true }, task: { _id: "64f000000000000000000010", title: "Repair damaged road", description: "Inspect and repair the damaged road.", documents: [] }, canSubmit: true, isHistory: false, reassignmentMessage: null, latestSubmission: null }] } },
    "GET /task/user/tasks/{assignmentId}/submissions": { method: "get", code: 200, description: "Submission history for the authenticated user's own assignment.", example: { status: 1, message: "Submission history fetched successfully", data: [] } },
    "GET /task/user/notifications": { method: "get", code: 200, description: "Paginated task notifications and unread count.", example: { status: 1, message: "Task notifications fetched successfully", data: [{ notifications: [{ _id: "64f000000000000000000050", taskId: "64f000000000000000000010", assignmentId: "64f000000000000000000020", type: "TASK_TRANSFERRED", title: "Task transferred", message: "The task is transferred; you cannot continue or submit this task anymore.", isRead: false, readAt: null }], unreadCount: 1, pagination: { page: 1, limit: 20, total: 1, totalPages: 1 } }] } },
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
    if (!operation.responses[code]) {
      operation.responses[code] = { description: specification.description };
      if (specification.example !== undefined) {
        operation.responses[code].schema = { type: "object", example: specification.example };
      }
    }
  }

  const dayDetails = generated.paths?.["/attendance/day-details"]?.post;
  if (dayDetails && !dayDetails.responses?.["200"]) {
    dayDetails.responses ||= {};
    dayDetails.responses["200"] = {
      description: "Attendance sessions, classification, shift policy and duration totals for the selected IST date.",
      schema: { type: "object", example: { status: 1, message: "Attendance day details fetched successfully", data: [{ dateKey: "2026-12-01", timezone: "Asia/Kolkata", currentStatus: "CLOCKED_OUT", attendanceStatus: "PRESENT", dayType: "WORKING_DAY", hasAttendance: true, isHoliday: false, shiftStartTime: "09:00", shiftEndTime: "18:00", scheduledAutoClockOutAt: 1796128200000, sessions: [{ clockInAt: 1796115600000, clockOutAt: 1796148000000, autoClockedOut: false }], sessionCount: 1, workingMilliseconds: 28800000, breakMilliseconds: 0 }] } },
    };
  }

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

  // Keep the established Swagger section order. The new People Issues
  // dropdown endpoint belongs with the existing People Issues user APIs,
  // immediately before People Issues Admin; it must never jump above Member.
  const generatedPaths = generated.paths || {};
  const problemTypesPath = "/people-issues/problem-types";
  if (Object.prototype.hasOwnProperty.call(generatedPaths, problemTypesPath)) {
    const pathEntries = Object.entries(generatedPaths).filter(
      ([path]) => path !== problemTypesPath,
    );
    const adminIndex = pathEntries.findIndex(([path]) =>
      path.startsWith("/people-issues/admin/"),
    );
    const insertAt = adminIndex >= 0 ? adminIndex : pathEntries.length;
    pathEntries.splice(insertAt, 0, [problemTypesPath, generatedPaths[problemTypesPath]]);
    generated.paths = Object.fromEntries(pathEntries);
  }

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
