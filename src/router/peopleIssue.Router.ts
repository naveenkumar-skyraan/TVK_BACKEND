import express from "express";
import mongoose from "mongoose";
import { AuthClass } from "../middleware/auth.middleware.js";
import { requireTaskAdmin, requireTaskEmployee } from "../middleware/task.middleware.js";
import { peopleIssuesDatabaseInitialized } from "../db/peopleIssuesDatabase.js";
import { uploadPeopleIssueMedia } from "../config/peopleIssueUpload.js";
import { PeopleIssueController } from "../controller/peopleIssue.controller.js";
import { removePeopleIssueUploads } from "../service/peopleIssue.service.js";

const peopleIssueRouter = express.Router();
const authClass = new AuthClass();
const controller = new PeopleIssueController();

peopleIssueRouter.use((_req, res, next) => {
  if (mongoose.connection.readyState !== 1 || !peopleIssuesDatabaseInitialized) {
    return res.status(503).json({ status: 0, message: "People Issues service is temporarily unavailable", data: [] });
  }
  next();
});

peopleIssueRouter.post(
  "/member-search",
  /* #swagger.tags = ['People Issues'] */
  /* #swagger.summary = 'Search active members by Voter ID within the authenticated user assigned Panchayaths' */
  /* #swagger.security = [{ "BearerAuth": [] }] */
  /* #swagger.parameters['body'] = { in: 'body', required: true, schema: { voterId: 'UYU123', cursor: null } } */
  /* #swagger.responses[400] = { description: 'Invalid Voter ID search or pagination values.' } */
  /* #swagger.responses[401] = { description: 'Authentication required.' } */
  /* #swagger.responses[403] = { description: 'An active user account is required.' } */
  /* #swagger.responses[503] = { description: 'People Issues service is temporarily unavailable.' } */
  /* #swagger.responses[200] = { description: 'Matching members with limited profile and geographical information.', schema: { type: 'object', example: { status: 1, message: 'Matching members fetched successfully', data: [{ members: [{ _id: '64f000000000000000000001', voterId: 'UYU1234567', fullName: 'Aradhana', fatherName: 'Rathinam', age: 28, gender: 'Female', profilepic: 'member.jpg', district: 'Thiruvannamalai', constituency: 'Cheyyar', panjayth: 'Cheyyar', village: 'Alappudhur', ward: 'Ward 1' }], pagination: { limit: 10, nextCursor: null, hasNextPage: false } }] } } } */
  authClass.authMiddelware,
  requireTaskEmployee,
  controller.memberSearch
);

peopleIssueRouter.post(
  "/geography-options",
  /* #swagger.tags = ['People Issues'] */
  /* #swagger.summary = 'Get assigned Panchayat, Village or Ward options with parent validation' */
  /* #swagger.security = [{ "BearerAuth": [] }] */
  /* #swagger.parameters['body'] = { in: 'body', required: false, schema: { panjaythId: '64f000000000000000000010', villageId: '64f000000000000000000011', search: 'Aala', cursor: null } } */
  /* #swagger.responses[400] = { description: 'Invalid or inaccessible geographical IDs or pagination values.' } */
  /* #swagger.responses[401] = { description: 'Authentication required.' } */
  /* #swagger.responses[403] = { description: 'An active user account is required.' } */
  /* #swagger.responses[503] = { description: 'People Issues service is temporarily unavailable.' } */
  /* #swagger.responses[200] = { description: 'Returns Panchayats when no IDs are supplied, Villages when panjaythId is supplied, and Wards when both panjaythId and villageId are supplied.', schema: { type: 'object', example: { status: 1, message: 'Village options fetched successfully', data: [{ level: 'Village', options: [{ _id: '64f000000000000000000011', name: 'Alappudhur' }], pagination: { limit: 10, nextCursor: null, hasNextPage: false } }] } } } */
  authClass.authMiddelware,
  requireTaskEmployee,
  controller.geographyOptions
);

peopleIssueRouter.post(
  "/create",
  /* #swagger.tags = ['People Issues'] */
  /* #swagger.summary = 'Submit a People Issue with optional images, video and audio attachments' */
  /* #swagger.security = [{ "BearerAuth": [] }] */
  /* #swagger.consumes = ['multipart/form-data'] */
  /* #swagger.parameters['dateKey'] = { in: 'formData', type: 'string', required: true, default: '2026-12-02' } */
  /* #swagger.parameters['problemType'] = { in: 'formData', type: 'string', required: true, default: 'Road' } */
  /* #swagger.parameters['description'] = { in: 'formData', type: 'string', required: true, default: 'Road damaged near the school, causing problems for students and public.' } */
  /* #swagger.parameters['problemFor'] = { in: 'formData', type: 'string', required: true, default: 'Ward', enum: ['Panchayat', 'Village', 'Ward', 'By People'] } */
  /* #swagger.parameters['panjaythId'] = { in: 'formData', type: 'string', required: false, default: '64f000000000000000000010' } */
  /* #swagger.parameters['villageId'] = { in: 'formData', type: 'string', required: false, default: '64f000000000000000000011' } */
  /* #swagger.parameters['wardId'] = { in: 'formData', type: 'string', required: false, default: '64f000000000000000000012' } */
  /* #swagger.parameters['memberId'] = { in: 'formData', type: 'string', required: false, default: '64f000000000000000000013' } */
  /* #swagger.parameters['images'] = { in: 'formData', type: 'file', required: false, description: 'Repeat this multipart field for every image. Multiple images are supported.' } */
  /* #swagger.parameters['video'] = { in: 'formData', type: 'file', required: false, description: 'Repeat this multipart field for every video. Multiple videos are supported.' } */
  /* #swagger.parameters['audio'] = { in: 'formData', type: 'file', required: false, description: 'Repeat this multipart field for every audio file. Multiple audio files are supported.' } */
  /* #swagger.responses[400] = { description: 'Invalid issue fields, target references or attachment restrictions.' } */
  /* #swagger.responses[401] = { description: 'Authentication required.' } */
  /* #swagger.responses[403] = { description: 'An active user account is required.' } */
  /* #swagger.responses[503] = { description: 'People Issues service is temporarily unavailable.' } */
  /* #swagger.responses[200] = { description: 'People Issue created successfully.', schema: { type: 'object', example: { status: 1, message: 'People Issue submitted successfully', data: [{ _id: '64f000000000000000000020', dateKey: '2026-12-02', problemType: 'Road', description: 'Road damaged near the school, causing problems for students and public.', problemFor: 'Ward', panjaythId: '64f000000000000000000010', villageId: '64f000000000000000000011', wardId: '64f000000000000000000012', images: [{ mediaId: 'IMAGE_MEDIA_ID', originalName: 'road-photo.jpg', mimeType: 'image/jpeg', sizeBytes: 245000, mediaUrl: 'https://your-domain.com/backend/people-issues/media/IMAGE_MEDIA_ID' }], video: [], audio: [] }] } } } */
  authClass.authMiddelware,
  requireTaskEmployee,
  uploadPeopleIssueMedia,
  controller.create
);

peopleIssueRouter.post(
  "/list",
  /* #swagger.tags = ['People Issues'] */
  /* #swagger.summary = 'List People Issues submitted by the authenticated user' */
  /* #swagger.security = [{ "BearerAuth": [] }] */
  /* #swagger.parameters['body'] = { in: 'body', required: false, schema: { filter: 'All', problemType: '', page: 1, limit: 20 } } */
  /* #swagger.responses[400] = { description: 'Invalid filter or pagination values.' } */
  /* #swagger.responses[401] = { description: 'Authentication required.' } */
  /* #swagger.responses[403] = { description: 'An active user account is required.' } */
  /* #swagger.responses[503] = { description: 'People Issues service is temporarily unavailable.' } */
  /* #swagger.responses[200] = { description: 'Paginated issue cards belonging to the authenticated user.', schema: { type: 'object', example: { status: 1, message: 'People Issues fetched successfully', data: [{ issues: [{ _id: '64f000000000000000000020', dateKey: '2026-12-02', problemType: 'Road', description: 'Road damaged near the school, causing problems...', problemFor: 'Ward', targetName: 'Ward 1', imageThumbnail: 'https://your-domain.com/backend/people-issues/media/IMAGE_MEDIA_ID', mediaCounts: { images: 1, video: 1, audio: 1 } }], pagination: { limit: 10, nextCursor: null, hasNextPage: false } }] } } } */
  authClass.authMiddelware,
  requireTaskEmployee,
  controller.list
);

peopleIssueRouter.post(
  "/detail",
  /* #swagger.tags = ['People Issues'] */
  /* #swagger.summary = 'Get the complete details of one People Issue submitted by the authenticated user' */
  /* #swagger.security = [{ "BearerAuth": [] }] */
  /* #swagger.parameters['body'] = { in: 'body', required: true, schema: { issueId: '64f000000000000000000020' } } */
  /* #swagger.responses[400] = { description: 'Invalid issue ID.' } */
  /* #swagger.responses[401] = { description: 'Authentication required.' } */
  /* #swagger.responses[403] = { description: 'An active user account is required.' } */
  /* #swagger.responses[404] = { description: 'Issue not found or not owned by the authenticated user.' } */
  /* #swagger.responses[503] = { description: 'People Issues service is temporarily unavailable.' } */
  /* #swagger.responses[200] = { description: 'Complete issue details and private attachment URLs.', schema: { type: 'object', example: { status: 1, message: 'People Issue details fetched successfully', data: [{ _id: '64f000000000000000000020', dateKey: '2026-12-02', problemType: 'Road', description: 'Road damaged near the school, causing problems for students and public.', problemFor: 'Ward', panjaythSnapshot: 'Cheyyar', villageSnapshot: 'Alappudhur', wardSnapshot: 'Ward 1', images: [{ mediaId: 'IMAGE_MEDIA_ID', originalName: 'road-photo.jpg', mimeType: 'image/jpeg', sizeBytes: 245000, mediaUrl: 'https://your-domain.com/backend/people-issues/media/IMAGE_MEDIA_ID' }], video: [{ mediaId: 'VIDEO_MEDIA_ID', originalName: 'road-video.mp4', mimeType: 'video/mp4', sizeBytes: 5000000, mediaUrl: 'https://your-domain.com/backend/people-issues/media/VIDEO_MEDIA_ID' }], audio: [{ mediaId: 'AUDIO_MEDIA_ID', originalName: 'complaint.mp3', mimeType: 'audio/mpeg', sizeBytes: 800000, mediaUrl: 'https://your-domain.com/backend/people-issues/media/AUDIO_MEDIA_ID' }] }] } } } */
  authClass.authMiddelware,
  requireTaskEmployee,
  controller.detail
);

peopleIssueRouter.post(
  "/problem-types",
  /* #swagger.tags = ['People Issues'] */
  /* #swagger.summary = 'List active People Issue problem types for the mobile create-form dropdown using cursor pagination' */
  /* #swagger.parameters['body'] = { in: 'body', required: false, schema: { cursor: null } } */
  /* #swagger.security = [{ "BearerAuth": [] }] */
  /* #swagger.responses[200] = { description: 'Problem type options for the People Issues dropdown.', schema: { type: 'object', example: { status: 1, message: 'People Issue problem types fetched successfully', data: [{ options: [{ _id: '64f000000000000000000030', value: 'Electricity', label: 'Electricity' }, { _id: '64f000000000000000000031', value: 'Road', label: 'Road' }], pagination: { limit: 10, nextCursor: null, hasNextPage: false } }] } } } */
  authClass.authMiddelware,
  requireTaskEmployee,
  controller.problemTypes
);

peopleIssueRouter.get(
  "/media/:mediaId",
  /* #swagger.tags = ['People Issues'] */
  /* #swagger.summary = 'Preview or stream a People Issue attachment owned by the authenticated user' */
  /* #swagger.security = [{ "BearerAuth": [] }] */
  /* #swagger.parameters['mediaId'] = { in: 'path', required: true, type: 'string', default: '0e2e8a35-4b23-4d18-8d61-2d2e8a2f1b31' } */
  /* #swagger.responses[401] = { description: 'Authentication required.' } */
  /* #swagger.responses[403] = { description: 'An active user account is required.' } */
  /* #swagger.responses[404] = { description: 'Media not found, not owned by the authenticated user, or unavailable.' } */
  /* #swagger.responses[503] = { description: 'People Issues service is temporarily unavailable.' } */
  authClass.authMiddelware,
  requireTaskEmployee,
  controller.getMedia
);


// Admin-side People Issues navigation: employee directory first, then the
// selected employee's issues. User-owned routes remain unchanged.
peopleIssueRouter.post(
  "/admin/employees",
  /* #swagger.tags = ['People Issues Admin'] */
  /* #swagger.summary = 'List all active employees for the People Issues employee-selection screen' */
  /* #swagger.security = [{ "BearerAuth": [] }] */
  /* #swagger.parameters['body'] = { in: 'body', required: false, schema: { search: 'Arun', cursor: null } } */
  /* #swagger.responses[200] = { description: 'Cursor-paginated employee list with issue counts and latest issue date. All active employees are returned, including employees with zero People Issues.', schema: { type: 'object', example: { status: 1, message: 'Employees fetched successfully', data: [{ employees: [{ _id: '64f000000000000000000001', name: 'Arun Kumar', employeeCode: 'TVK001', mobile: '9876543210', designation: 'Union Secretary', image: 'profile.jpg', issueCount: 4, latestIssueDate: '2026-12-02' }], pagination: { limit: 10, nextCursor: null, hasNextPage: false } }] } } } */
  authClass.authMiddelware,
  requireTaskAdmin,
  controller.adminEmployees
);

peopleIssueRouter.post(
  "/admin/list",
  /* #swagger.tags = ['People Issues Admin'] */
  /* #swagger.summary = 'List People Issues submitted by the selected employee only; employeeId is required' */
  /* #swagger.security = [{ "BearerAuth": [] }] */
  /* #swagger.parameters['body'] = { in: 'body', required: true, schema: { employeeId: '64f000000000000000000001', filter: 'All', problemType: '', search: '', fromDate: '2026-12-01', toDate: '2026-12-31', cursor: null } } */
  /* #swagger.responses[200] = { description: 'Cursor-paginated People Issues for the supplied employeeId only, with admin media URLs.', schema: { type: 'object', example: { status: 1, message: 'People Issues fetched successfully', data: [{ issues: [{ _id: '64f000000000000000000020', dateKey: '2026-12-02', problemType: 'Road', description: 'Road damaged near the school...', problemFor: 'Ward', targetName: 'Ward 1', imageThumbnail: 'https://your-domain.com/backend/people-issues/admin/media/IMAGE_MEDIA_ID', mediaCounts: { images: 1, video: 1, audio: 1 }, submittedBy: { _id: '64f000000000000000000001', name: 'Arun Kumar', employeeCode: 'TVK001', mobile: '9876543210' } }], pagination: { limit: 10, nextCursor: null, hasNextPage: false } }] } } } */
  authClass.authMiddelware,
  requireTaskAdmin,
  controller.adminList
);

peopleIssueRouter.post(
  "/admin/detail",
  /* #swagger.tags = ['People Issues Admin'] */
  /* #swagger.summary = 'Get one People Issue detail belonging to the selected employee' */
  /* #swagger.security = [{ "BearerAuth": [] }] */
  /* #swagger.parameters['body'] = { in: 'body', required: true, schema: { required: ['employeeId', 'issueId'], employeeId: '64f000000000000000000001', issueId: '64f000000000000000000020' } } */
  /* #swagger.responses[200] = { description: 'Complete People Issue details for the selected employee and admin media URLs.', schema: { type: 'object', example: { status: 1, message: 'People Issue details fetched successfully', data: [{ _id: '64f000000000000000000020', dateKey: '2026-12-02', problemType: 'Road', description: 'Road damaged near the school...', problemFor: 'Ward', panjaythSnapshot: 'Cheyyar', villageSnapshot: 'Alappudhur', wardSnapshot: 'Ward 1', images: [], video: [], audio: [], submittedBy: { _id: '64f000000000000000000001', name: 'Arun Kumar', employeeCode: 'TVK001', mobile: '9876543210' } }] } } } */
  authClass.authMiddelware,
  requireTaskAdmin,
  controller.adminDetail
);

peopleIssueRouter.get(
  "/admin/media/:mediaId",
  /* #swagger.tags = ['People Issues Admin'] */
  /* #swagger.summary = 'Preview or stream any People Issue attachment for an authenticated admin' */
  /* #swagger.security = [{ "BearerAuth": [] }] */
  /* #swagger.parameters['mediaId'] = { in: 'path', required: true, type: 'string', default: '0e2e8a35-4b23-4d18-8d61-2d2e8a2f1b31' } */
  authClass.authMiddelware,
  requireTaskAdmin,
  controller.adminGetMedia
);

// Admin master-data APIs for managing People Issue problem types.
peopleIssueRouter.post(
  "/admin/problem-types/create",
  /* #swagger.tags = ['People Issues Admin'] */
  /* #swagger.summary = 'Create a problem type for the People Issues dropdown' */
  /* #swagger.security = [{ "BearerAuth": [] }] */
  /* #swagger.parameters['body'] = { in: 'body', required: true, schema: { name: 'Drainage', sortOrder: 80, isActive: true } } */
  /* #swagger.responses[200] = { description: 'Problem type created successfully.', schema: { type: 'object', example: { status: 1, message: 'People Issue problem type created successfully', data: [{ _id: '64f000000000000000000030', name: 'Drainage', isActive: true, sortOrder: 80 }] } } } */
  authClass.authMiddelware,
  requireTaskAdmin,
  controller.adminCreateProblemType
);

peopleIssueRouter.post(
  "/admin/problem-types/list",
  /* #swagger.tags = ['People Issues Admin'] */
  /* #swagger.summary = 'List and search People Issue problem types, including inactive types' */
  /* #swagger.security = [{ "BearerAuth": [] }] */
  /* #swagger.parameters['body'] = { in: 'body', required: false, schema: { search: '', includeInactive: true, page: 1, limit: 10 } } */
  /* #swagger.responses[200] = { description: 'Paginated problem type master list.', schema: { type: 'object', example: { status: 1, message: 'People Issue problem types fetched successfully', data: [{ problemTypes: [{ _id: '64f000000000000000000030', name: 'Drainage', isActive: true, sortOrder: 80 }], pagination: { page: 1, limit: 10, total: 1, totalPages: 1 } }] } } } */
  authClass.authMiddelware,
  requireTaskAdmin,
  controller.adminListProblemTypes
);

peopleIssueRouter.post(
  "/admin/problem-types/update",
  /* #swagger.tags = ['People Issues Admin'] */
  /* #swagger.summary = 'Rename, reorder, activate or deactivate a People Issue problem type' */
  /* #swagger.security = [{ "BearerAuth": [] }] */
  /* #swagger.parameters['body'] = { in: 'body', required: true, schema: { problemTypeId: '64f000000000000000000030', name: 'Drainage and Sewage', sortOrder: 80, isActive: true } } */
  /* #swagger.responses[200] = { description: 'Problem type updated successfully.', schema: { type: 'object', example: { status: 1, message: 'People Issue problem type updated successfully', data: [{ _id: '64f000000000000000000030', name: 'Drainage and Sewage', isActive: true, sortOrder: 80 }] } } } */
  authClass.authMiddelware,
  requireTaskAdmin,
  controller.adminUpdateProblemType
);

peopleIssueRouter.post(
  "/admin/problem-types/delete",
  /* #swagger.tags = ['People Issues Admin'] */
  /* #swagger.summary = 'Deactivate a problem type so it is no longer offered for new People Issues' */
  /* #swagger.security = [{ "BearerAuth": [] }] */
  /* #swagger.parameters['body'] = { in: 'body', required: true, schema: { problemTypeId: '64f000000000000000000030' } } */
  /* #swagger.responses[200] = { description: 'Problem type deactivated. Historical People Issues are not modified.', schema: { type: 'object', example: { status: 1, message: 'People Issue problem type deactivated successfully', data: [{ _id: '64f000000000000000000030', name: 'Drainage', isActive: false }] } } } */
  authClass.authMiddelware,
  requireTaskAdmin,
  controller.adminDeleteProblemType
);


// Remove files written by Multer if a downstream middleware rejects the request.
peopleIssueRouter.use((error: any, req: any, res: any, next: any) => {
  removePeopleIssueUploads(req.files || {});
  if (res.headersSent) return next(error);
  return res.status(400).json({ status: 0, message: error?.message || "People Issues request failed", data: [] });
});

export default peopleIssueRouter;
