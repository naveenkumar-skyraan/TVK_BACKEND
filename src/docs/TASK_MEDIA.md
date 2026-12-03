# Task Attachments

Task attachment metadata is returned for both original task documents and employee task-submission documents.

- `originalName`: original uploaded filename; use this value as the visible label in the Flutter UI.
- `_id`: MongoDB document identifier used internally by `previewUrl`; do not display it as the filename.
- `previewUrl`: authenticated route used to preview or download the attachment.

The same response mapping is applied to task details/lists and task submission details/review responses. The download response also sets `Content-Disposition` to the original filename.


## Task reassignment and previous assignee history

- `PUT /task/admin/tasks/:taskId/reassign` updates the task date range and replaces the complete active assignment roster. The request must contain `startDate`, `endDate`, `primaryEmployeeId`, and `additionalEmployeeIds` (required; send an empty array when there are no additional employees). This is a full-roster replacement: every currently active assignee omitted from the submitted roster is transferred out.
- Existing employees retained in the new roster keep their assignment history; their Primary/Additional designation and assignment date snapshot are updated. Newly selected employees receive new active assignment records.
- Previously assigned employees omitted from the new roster are not deleted. Their assignment record becomes `isActive: false` and `status: "Reassigned"`; the previous date range, previous status and reassignment time/admin are retained. The admin task detail response continues to expose both active and historical assignment records, with `isActive` distinguishing them.
- A reassigned employee can still open the same task detail screen and view the task and their previous submission history in the `History` filter (`GET /task/user/tasks?status=History`). The submit action must be hidden. The detail response provides `canSubmit: false` and the neutral message: **"This task has been transferred. You can no longer continue or submit this task."** The employee is not told which employee(s) received the task. Employee-facing task and notification APIs do not expose the new roster IDs or names. The submission API rejects inactive reassigned assignments with the same neutral message.
- Each removed employee receives a persistent in-app notification stored in the `task_notifications` collection in the existing `tvk` database. Its title is `Task transferred` and its message is **"This task has been transferred. You can no longer continue or submit this task."** No new assignee identity is included in the message or employee-facing notification response. Employees can retrieve notifications from `GET /task/user/notifications` and mark one as read using `PUT /task/user/notifications/:notificationId/read`. These endpoints provide in-app notification records; they do not send an FCM/APNs push notification by themselves.
- The older `PUT /task/admin/assignments/:assignmentId/reassign` endpoint remains the separate same-employee revision workflow for a submitted task; it is not the full-roster transfer endpoint.
