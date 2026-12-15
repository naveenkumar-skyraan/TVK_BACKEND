import express from "express";
import mongoose from "mongoose";
import { AuthClass } from "../middleware/auth.middleware.js";
import { requireTaskEmployee } from "../middleware/task.middleware.js";
import { userModulesDatabaseInitialized } from "../db/userModulesDatabase.js";
import { NoteController } from "../controller/note.controller.js";

const noteRouter = express.Router();
const authClass = new AuthClass();
const controller = new NoteController();

noteRouter.use((_req, res, next) => {
  if (mongoose.connection.readyState !== 1 || !userModulesDatabaseInitialized) {
    return res.status(503).json({ status: 0, message: "Notes service is temporarily unavailable", data: [] });
  }
  next();
});

noteRouter.post(
  "/create",
  /* #swagger.tags = ['Notes'] */
  /* #swagger.summary = 'Create a personal note for the authenticated employee' */
  /* #swagger.responses[200] = { description: 'Created note object.', schema: { type: 'object', example: { status: 1, message: 'Note created successfully', data: [{ _id: '64f000000000000000000001', dateKey: '2026-12-01', title: 'Electricity Problem', description: 'Road damaged near school causing problems for students.' }] } } } */
  /* #swagger.security = [{ "BearerAuth": [] }] */
  /* #swagger.parameters['body'] = { in: 'body', required: true, schema: { dateKey: '2026-12-01', title: 'Electricity Problem', description: 'Road damaged near school causing problems for students.' } } */
  authClass.authMiddelware,
  requireTaskEmployee,
  controller.create
);

noteRouter.post(
  "/list",
  /* #swagger.tags = ['Notes'] */
  /* #swagger.summary = 'List the authenticated employee personal notes using cursor pagination' */
  /* #swagger.responses[200] = { description: 'Paginated notes owned by the authenticated employee.', schema: { type: 'object', example: { status: 1, message: 'Notes fetched successfully', data: [{ notes: [{ _id: '64f000000000000000000001', dateKey: '2026-12-01', title: 'Electricity Problem', description: 'Road damaged near school.' }], pagination: { limit: 10, nextCursor: null, hasNextPage: false } }] } } } */
  /* #swagger.security = [{ "BearerAuth": [] }] */
  /* #swagger.parameters['body'] = { in: 'body', required: false, schema: { dateKey: '2026-12-01', year: 2026, month: 12, search: 'electricity', cursor: null } } */
  authClass.authMiddelware,
  requireTaskEmployee,
  controller.list
);

noteRouter.post(
  "/detail",
  /* #swagger.tags = ['Notes'] */
  /* #swagger.summary = 'Get one personal note' */
  /* #swagger.responses[200] = { description: 'One note owned by the authenticated employee.', schema: { type: 'object', example: { status: 1, message: 'Note details fetched successfully', data: [{ _id: '64f000000000000000000001', dateKey: '2026-12-01', title: 'Electricity Problem', description: 'Road damaged near school.' }] } } } */
  /* #swagger.security = [{ "BearerAuth": [] }] */
  /* #swagger.parameters['body'] = { in: 'body', required: true, schema: { noteId: '64f000000000000000000001' } } */
  authClass.authMiddelware,
  requireTaskEmployee,
  controller.detail
);

noteRouter.post(
  "/update",
  /* #swagger.tags = ['Notes'] */
  /* #swagger.summary = 'Update a personal note' */
  /* #swagger.responses[200] = { description: 'Updated note object.', schema: { type: 'object', example: { status: 1, message: 'Note updated successfully', data: [{ _id: '64f000000000000000000001', dateKey: '2026-12-02', title: 'Updated title', description: 'Updated description.' }] } } } */
  /* #swagger.security = [{ "BearerAuth": [] }] */
  /* #swagger.parameters['body'] = { in: 'body', required: true, schema: { noteId: '64f000000000000000000001', dateKey: '2026-12-02', title: 'Updated title', description: 'Updated description' } } */
  authClass.authMiddelware,
  requireTaskEmployee,
  controller.update
);

noteRouter.post(
  "/delete",
  /* #swagger.tags = ['Notes'] */
  /* #swagger.summary = 'Delete a personal note owned by the authenticated employee' */
  /* #swagger.responses[200] = { description: 'Deletion confirmation.', schema: { type: 'object', example: { status: 1, message: 'Note deleted successfully', data: [{ noteId: '64f000000000000000000001', deleted: true }] } } } */
  /* #swagger.security = [{ "BearerAuth": [] }] */
  /* #swagger.parameters['body'] = { in: 'body', required: true, schema: { noteId: '64f000000000000000000001' } } */
  authClass.authMiddelware,
  requireTaskEmployee,
  controller.delete
);

export default noteRouter;
