# TVK API Functional Audit

Reviewed against the current `src` routes, controllers, services, schemas, middleware and generated Swagger output. This is a source review; runtime integration tests require the full project manifest, dependencies, environment and MongoDB deployment.

## APIs reviewed

- **Task Admin:** employee options, employee profile, selected employee task list, task create/list/detail/update, full-roster reassignment, add assignment, same-employee revision, submission history and submission review.
- **Task User:** task feed/detail, task completion submission, submission history, notifications/read state and authenticated document preview/download.
- **Attendance:** current status, clock timing, month summary and day details.
- **Notes:** create, list, detail, update and delete.
- **Calendar:** month view combining attendance, assigned tasks and personal notes.
- **People Issues User:** member search, panchayat/village/ward options, problem-type dropdown, issue create/list/detail and private media streaming.
- **People Issues Admin:** employee directory, selected employee issue list/detail, media streaming and problem-type master CRUD.

## Corrections included

1. Reassigned employees keep a history summary but no longer receive the original task description or original task-document links. Original task-document download now requires an active assignment. Their own previous submission/proof history remains accessible.
2. Task document `previewUrl` and People Issues `mediaUrl` values are absolute URLs. URL generation and Swagger host generation use `BASE_API_URL`. Set it to the externally reachable API base including any `/backend` prefix.
3. Updating task dates now synchronizes the date snapshots for all active assignments and recalculates only `Upcoming`/`In Progress` states. Submitted, Rejected and Completed states are preserved. A retryable warning is returned if assignment synchronization fails after the task record is saved.
4. Employee options and admin assignment rosters include `employeeCode`, enabling the UI to show it below the employee name. The Additional Employees picker uses the same `POST /task/admin/user-options` API as the Primary Employee picker; `additionalEmployeeIds` is submitted to task create as a JSON-encoded array string in multipart form data.
5. Swagger includes the required request fields and successful response examples for the reviewed new-module APIs. Repeatable Task document and People Issues media fields are represented as multipart arrays. Existing section order is preserved: Member first, People Issues second-last, People Issues Admin last.

## Explicitly deferred / not represented as current APIs

- Admin Attendance viewing/reporting and admin policy-management endpoints are deferred to the later Admin Attendance phase. The current user-side attendance APIs read the effective-dated policy collection and use the seeded global baseline.
- Public/national/special holiday management is not implemented; current holiday classification uses configured Sunday/Saturday policy.
- Task transfer notifications are stored as in-app notifications; this module does not send FCM/APNs push notifications.
- People Issues status/review/update/delete workflow is not included because it is not present in the supplied V1 People Issues screens.

## Operational considerations

- “Unlimited” media/document uploads means no application-level file-count or file-size limit is configured in these Multer handlers. Reverse proxies, hosting platforms, disk capacity and filesystem permissions can still impose operational limits.
- Task documents support PDF/JPEG/PNG. People Issues images, videos and audio are restricted to the allowed MIME/extension sets in `peopleIssueUpload.ts`.
- Media/document preview URLs are authenticated. Flutter must attach the applicable user's or admin's Bearer token when requesting them.


## Pagination contract update

Cursor pagination is applied only to the newer Task, Notes and People Issues scrollable lists. These endpoints follow the existing Member cursor response envelope: `pagination.limit`, `pagination.nextCursor`, and `pagination.hasNextPage`. Pass the returned `nextCursor` unchanged as `cursor` on the next request.

The separate People Issues Admin problem-type management table uses numbered page pagination because it is a dashboard table. The mobile problem-type dropdown is a separate active-only cursor list.

Existing APIs and modules that predate the Task module retain their previous request and pagination contracts; they were not changed as part of this update. Dashboard APIs within the newer modules retain numbered pagination where their UI uses numbered page controls, including the main Task Admin dashboard list and People Issues Admin problem-type management list.
