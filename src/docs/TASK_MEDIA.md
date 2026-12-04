# Task Attachments

Task attachment metadata is returned for both original task documents and employee task-submission documents.

- `originalName`: original uploaded filename; use this value as the visible label in the Flutter UI.
- `_id`: MongoDB document identifier used internally by `previewUrl`; do not display it as the filename.
- `previewUrl`: absolute authenticated URL built from `BASE_API_URL` or the existing `BASE_API` alias and the `/task/documents/:documentId` route. Use it directly with the user's/admin's Bearer token to preview or download the attachment.

The same response mapping is applied to task details/lists and task submission details/review responses. The download response also sets `Content-Disposition` to the original filename.


## Task reassignment and previous assignee history

- `PUT /task/admin/tasks/:taskId/reassign` updates the task date range and replaces the complete active assignment roster. The request must contain `startDate`, `endDate`, `primaryEmployeeId`, and `additionalEmployeeIds` (required; send an empty array when there are no additional employees). This is a full-roster replacement: every currently active assignee omitted from the submitted roster is transferred out.
- Existing employees retained in the new roster keep their assignment history; their Primary/Additional designation and assignment date snapshot are updated. Newly selected employees receive new active assignment records.
- Previously assigned employees omitted from the new roster are not deleted. Their assignment record becomes `isActive: false` and `status: "Reassigned"`; the previous date range, previous status and reassignment time/admin are retained. The admin task detail response continues to expose both active and historical assignment records, with `isActive` distinguishing them.
- A reassigned employee can retain the assignment in the `History` filter (`GET /task/user/tasks?status=History`) and open a minimal history summary. The history list/detail response omits the original task description and original task document links. The employee cannot preview/download original task documents after reassignment. The response provides `canSubmit: false` and the neutral message: **"The task is transferred; you cannot continue or submit this task anymore."** The employee is not told which employee(s) received the task. Employee-facing task and notification APIs do not expose the new roster IDs or names. The submission API rejects inactive reassigned assignments with the same neutral message. Previously submitted proof documents remain part of the employee's own submission history.
- Each removed employee receives a persistent in-app notification stored in the `task_notifications` collection in the existing `tvk` database. Its title is `Task transferred` and its message is **"The task is transferred; you cannot continue or submit this task anymore."** No new assignee identity is included in the message or employee-facing notification response. Employees can retrieve notifications from `GET /task/user/notifications` and mark one as read using `PUT /task/user/notifications/:notificationId/read`. These endpoints provide in-app notification records; they do not send an FCM/APNs push notification by themselves.
- The older `PUT /task/admin/assignments/:assignmentId/reassign` endpoint remains the separate same-employee revision workflow for a submitted task; it is not the full-roster transfer endpoint.


## Creating a task with additional employees

`POST /task/admin/tasks` uses `multipart/form-data`. Send `primaryEmployeeId` as one employee MongoDB ID. Send `additionalEmployeeIds` as an optional JSON-encoded string array, for example `[\"64f000000000000000000002\",\"64f000000000000000000003\"]`; send `[]` or omit the field when no additional employees are selected. At least one `documents` file is required. The Task Admin employee dropdown options come from `POST /task/admin/user-options`; each employee entry includes `name` and `employeeCode` so the UI can show the code under the name.


When `PUT /task/admin/tasks/:taskId` changes the task date range, the backend updates the date snapshots on all active assignments and recalculates only `Upcoming`/`In Progress` statuses. Submitted, Rejected and Completed statuses are preserved. Use `PUT /task/admin/tasks/:taskId/reassign` when the assignment roster itself must also change.
