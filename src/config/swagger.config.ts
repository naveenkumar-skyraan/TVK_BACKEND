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


  // Task Update uses the same form field names as Task Create. The assignment
  // roster is replaced only when primaryEmployeeId is supplied; additional IDs
  // are then interpreted as the complete optional Additional roster.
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
    ensureUpdateFormParameter("primaryEmployeeId", {
      name: "primaryEmployeeId", in: "formData", type: "string", required: false,
      description: "When supplied, this employee becomes the required Primary assignee. Omit this field to keep the existing employee roster.",
      example: "64f000000000000000000001",
    });
    ensureUpdateFormParameter("additionalEmployeeIds", {
      name: "additionalEmployeeIds", in: "formData", type: "string", required: false,
      description: "Optional JSON array of Additional employee IDs. Send [] to keep only the Primary employee. Do not send this field without primaryEmployeeId.",
      example: '["64f000000000000000000002"]',
    });
    ensureUpdateFormParameter("documents", {
      name: "documents", in: "formData", type: "file", required: false,
      description: "Upload additional original task documents. Repeat this field for each PDF, JPEG or PNG file. Existing documents are retained.",
    });
    const formOrder = ["title", "description", "startDate", "endDate", "primaryEmployeeId", "additionalEmployeeIds", "documents"];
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
      example: {
        submissionId: "64f000000000000000000030",
        action: "approved",
      },
      properties: {
        submissionId: { type: "string", example: "64f000000000000000000030" },
        action: {
          type: "string",
          enum: ["approved", "rejected", "request_revision"],
          example: "approved",
          description: "Use approved to approve, rejected to reject, or request_revision to send the work back to the same employee.",
        },
        rejectionReason: {
          type: "string",
          description: "Send only when action is rejected. Required for rejection.",
          example: "The submitted proof is unclear.",
        },
        revisionReason: {
          type: "string",
          description: "Send only when action is request_revision. Required for revision requests.",
          example: "Please attach a clearer photograph.",
        },
      },
    },
    "For approved, send only submissionId and action. For rejected, also send rejectionReason. For request_revision, also send revisionReason.",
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
          enum: ["All", "Today", "Completed", "Upcoming", "Re-assign", "Rejected"],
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
    "POST /task/admin/users/profile": { method: "post", code: 200, description: "Employee profile, geographical assignments and task summary.", example: { status: 1, message: "Employee profile fetched successfully", data: [{ employee: { _id: "64f000000000000000000001", employeeCode: "TVK001", name: "Arun Kumar", designation: "Volunteer", mobile: "9876543210", panjayths: [], constituencies: [], districts: [] }, taskSummary: { employeeCount: 2, completedCount: 1, revisionRequestedCount: 0, statusCounts: { Upcoming: 0, "In Progress": 1, Submitted: 0, Rejected: 0, Completed: 1 } }, profileDataAvailability: { emailAvailable: true, employeeCodeAvailable: true, districtAvailable: true } }] } },
    "POST /task/admin/users/tasks": { method: "post", code: 200, description: "Tasks assigned to the selected employee that cover the selected calendar date, using cursor pagination. No status, search or date-range filters.", example: { status: 1, message: "Employee tasks fetched successfully", data: [{ dateKey: "2026-12-05", tasks: [], pagination: { limit: 10, nextCursor: null, hasNextPage: false } }] } },
    "POST /task/admin/tasks": { method: "post", code: 200, description: "Task created with its primary and additional employee assignments.", example: { status: 1, message: "Task created and assigned successfully", data: [{ task: { _id: "64f000000000000000000010", title: "Repair damaged road", description: "Inspect and repair the damaged road.", startDateKey: "2026-12-03", endDateKey: "2026-12-10", documents: [{ _id: "64f000000000000000000040", originalName: "site-photo.jpg", mimeType: "image/jpeg", size: 245000, previewUrl: "https://your-domain.com/backend/task/documents/64f000000000000000000040" }] }, assignments: [{ _id: "64f000000000000000000020", employeeId: "64f000000000000000000001", assignmentType: "Primary", status: "Upcoming", isActive: true }, { _id: "64f000000000000000000021", employeeId: "64f000000000000000000002", assignmentType: "Additional", status: "Upcoming", isActive: true }] }] } },
    "GET /task/admin/tasks": { method: "get", code: 200, description: "Admin task list for the selected calendar date, with active employee counts, admin-approved completion counts and cursor pagination.", example: { status: 1, message: "Tasks fetched successfully", data: [{ dateKey: "2026-12-05", tasks: [], pagination: { limit: 20, nextCursor: null, hasNextPage: false } }] } },
    "GET /task/admin/tasks/{taskId}": { method: "get", code: 200, description: "Complete task data for the admin detail/edit page, including the current Primary and Additional employee selection, all assignment statuses, historical transfers, documents and status counts.", example: { status: 1, message: "Task details fetched successfully", data: [{ _id: "64f000000000000000000010", title: "Repair damaged road", description: "Inspect and repair the damaged road.", startDate: "2026-12-04T00:00:00.000Z", endDate: "2026-12-12T00:00:00.000Z", startDateKey: "2026-12-04", endDateKey: "2026-12-12", documents: [{ _id: "64f000000000000000000040", originalName: "site-photo.pdf", mimeType: "application/pdf", size: 96000, previewUrl: "https://your-domain.com/backend/task/documents/64f000000000000000000040" }], createdByUser: { _id: "64f000000000000000000005", name: "Admin User", role: "Admin" }, assignmentConfig: { primaryEmployeeId: "64f000000000000000000001", additionalEmployeeIds: ["64f000000000000000000002"] }, assignments: [{ _id: "64f000000000000000000020", employeeId: "64f000000000000000000001", assignmentType: "Primary", status: "In Progress", isActive: true, employee: { _id: "64f000000000000000000001", name: "Arun Kumar", employeeCode: "TVK001", userRole: "Volunteer" } }, { _id: "64f000000000000000000021", employeeId: "64f000000000000000000002", assignmentType: "Additional", status: "Completed", isActive: true, employee: { _id: "64f000000000000000000002", name: "Karthi S", employeeCode: "TVK003", userRole: "Volunteer" } }], employeeCount: 2, completedCount: 1, statusCounts: { Upcoming: 0, "In Progress": 1, Submitted: 0, Rejected: 0, Completed: 1 } }] } },
    "PUT /task/admin/tasks/{taskId}": { method: "put", code: 200, description: "Updated task fields and, when primaryEmployeeId is supplied, the complete primary/additional assignment roster. Removed employees are retained as Reassigned history and receive neutral in-app transfer notifications.", example: { status: 1, message: "Task updated successfully", data: [{ _id: "64f000000000000000000010", title: "Updated task title", description: "Updated description.", startDateKey: "2026-12-04", endDateKey: "2026-12-12", documents: [], assignmentUpdate: { assignments: [], reassignedEmployees: [], newAssignments: [], notificationsCreated: 1 } }] } },
    "GET /task/admin/assignments/{assignmentId}/submissions": { method: "get", code: 200, description: "Cursor-paginated submission versions for the selected assignment, oldest first.", example: { status: 1, message: "Submission history fetched successfully", data: [{ submissions: [{ _id: "64f000000000000000000030", assignmentId: "64f000000000000000000020", version: 1, completionDescription: "Work completed.", documents: [], status: "Approved", reviewedBy: "64f000000000000000000002", reviewedAt: "2026-12-04T09:00:00.000Z" }], pagination: { limit: 10, nextCursor: null, hasNextPage: false } }] } },
    "POST /task/admin/assignments/{assignmentId}/review": { method: "post", code: 200, description: "The latest submission can be approved, rejected or returned to the same employee for revision. Rejection requires rejectionReason; request_revision requires revisionReason.", example: { status: 1, message: "Task approved and completed successfully", data: [{ assignment: { _id: "64f000000000000000000020", status: "Completed", isActive: true }, submission: { _id: "64f000000000000000000030", status: "Approved" } }] } },
    "GET /task/user/tasks": { method: "get", code: 200, description: "Authenticated user's task feed with status filters and pagination. Reassigned history cards omit original descriptions and documents.", example: { status: 1, message: "Your tasks fetched successfully", data: [{ tasks: [], pagination: { limit: 10, nextCursor: null, hasNextPage: false } }] } },
    "GET /task/user/tasks/{assignmentId}": { method: "get", code: 200, description: "Task assignment details. Reassigned records return a history summary without original task description or documents.", example: { status: 1, message: "Task details fetched successfully", data: [{ assignment: { _id: "64f000000000000000000020", status: "In Progress", isActive: true }, task: { _id: "64f000000000000000000010", title: "Repair damaged road", description: "Inspect and repair the damaged road.", documents: [] }, canSubmit: true, isHistory: false, reassignmentMessage: null, latestSubmission: null }] } },
    "GET /task/user/tasks/{assignmentId}/submissions": { method: "get", code: 200, description: "Cursor-paginated submission history for the authenticated user's own assignment.", example: { status: 1, message: "Submission history fetched successfully", data: [{ submissions: [], pagination: { limit: 10, nextCursor: null, hasNextPage: false } }] } },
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

  const dayDetails = generated.paths?.["/attendance/day-details"]?.post;
  if (dayDetails && !dayDetails.responses?.["200"]) {
    dayDetails.responses ||= {};
    dayDetails.responses["200"] = {
      description: "Attendance sessions, classification, shift policy and duration totals for the selected IST date.",
      schema: { type: "object", example: { status: 1, message: "Attendance day details fetched successfully", data: [{ dateKey: "2026-12-01", timezone: "Asia/Kolkata", currentStatus: "CLOCKED_OUT", attendanceStatus: "PRESENT", dayType: "WORKING_DAY", hasAttendance: true, isHoliday: false, shiftStartTime: "09:00", shiftEndTime: "18:00", scheduledAutoClockOutAt: 1796128200000, sessions: [{ clockInAt: 1796115600000, clockOutAt: 1796148000000, autoClockedOut: false }], sessionCount: 1, workingMilliseconds: 28800000, breakMilliseconds: 0 }] } },
    };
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
      description: "Returns both lists for the selected date. Transferred task history is summary-only and cannot be submitted.",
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
  ensureQueryParameter("/task/user/notifications", "get", "cursor", "Opaque cursor returned as pagination.nextCursor. Omit on the first request.");
  ensureQueryParameter("/task/user/tasks/{assignmentId}/submissions", "get", "cursor", "Opaque cursor returned as pagination.nextCursor. Omit on the first request.");
  ensureQueryParameter("/task/admin/assignments/{assignmentId}/submissions", "get", "cursor", "Opaque cursor returned as pagination.nextCursor. Omit on the first request.");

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

  // Keep the Task Admin review action guidance visible at the operation level
  // in Swagger so mobile developers can see which conditional fields to send.
  const taskReviewOperation =
    generated.paths?.["/task/admin/assignments/{assignmentId}/review"]?.post;
  if (taskReviewOperation) {
    taskReviewOperation.description = [
      "Action values and request fields:",
      "- approved: approve the submission. Send submissionId and action only.",
      "- rejected: reject the submission. Send submissionId, action and rejectionReason.",
      "- request_revision: return the work to the same employee for correction. Send submissionId, action and revisionReason.",
    ].join("\n");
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
