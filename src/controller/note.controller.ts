import type { RequestHandler } from "express";
import { NoteService } from "../service/note.service.js";

export class NoteController {
  private noteService = new NoteService();

  create: RequestHandler = async (req, res) => {
    const result = await this.noteService.create(req.user!.id, req.body || {});
    return res.status(result.status ? 201 : 400).json(result);
  };

  list: RequestHandler = async (req, res) => {
    const result = await this.noteService.list(req.user!.id, req.body || {});
    return res.status(result.status ? 200 : 400).json(result);
  };

  detail: RequestHandler = async (req, res) => {
    const result = await this.noteService.detail(req.user!.id, String(req.body?.noteId || ""));
    return res.status(result.status ? 200 : 404).json(result);
  };

  update: RequestHandler = async (req, res) => {
    const result = await this.noteService.update(req.user!.id, String(req.body?.noteId || ""), req.body || {});
    return res.status(result.status ? 200 : 400).json(result);
  };

  delete: RequestHandler = async (req, res) => {
    const result = await this.noteService.delete(req.user!.id, String(req.body?.noteId || ""));
    return res.status(result.status ? 200 : 404).json(result);
  };
}
