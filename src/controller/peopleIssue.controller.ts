import type { RequestHandler } from "express";
import path from "node:path";
import { PeopleIssueService, removePeopleIssueUploads } from "../service/peopleIssue.service.js";

const getUploadedFiles = (req: any): Record<string, Express.Multer.File[]> => {
  if (!Array.isArray(req.files)) return req.files || {};
  return req.files.reduce((groups: Record<string, Express.Multer.File[]>, file: Express.Multer.File) => {
    (groups[file.fieldname] ||= []).push(file);
    return groups;
  }, {});
};

export class PeopleIssueController {
  private peopleIssueService = new PeopleIssueService();

  problemTypes: RequestHandler = async (req, res) => {
    const result = await this.peopleIssueService.problemTypes(req.body?.cursor ? String(req.body.cursor) : undefined);
    return res.status(result.status ? 200 : 400).json(result);
  };

  adminCreateProblemType: RequestHandler = async (req, res) => {
    const result = await this.peopleIssueService.adminCreateProblemType(req.user!.id, req.body || {});
    return res.status(result.status ? 200 : 400).json(result);
  };

  adminListProblemTypes: RequestHandler = async (req, res) => {
    const result = await this.peopleIssueService.adminListProblemTypes(req.body || {});
    return res.status(result.status ? 200 : 400).json(result);
  };

  adminUpdateProblemType: RequestHandler = async (req, res) => {
    const result = await this.peopleIssueService.adminUpdateProblemType(req.user!.id, req.body || {});
    return res.status(result.status ? 200 : 400).json(result);
  };

  adminDeleteProblemType: RequestHandler = async (req, res) => {
    const result = await this.peopleIssueService.adminDeleteProblemType(req.user!.id, req.body || {});
    return res.status(result.status ? 200 : 400).json(result);
  };

  memberSearch: RequestHandler = async (req, res) => {
    const result = await this.peopleIssueService.memberSearch(req.user!.id, req.body || {});
    return res.status(result.status ? 200 : 400).json(result);
  };

  geographyOptions: RequestHandler = async (req, res) => {
    const result = await this.peopleIssueService.geographyOptions(req.user!.id, req.body || {});
    return res.status(result.status ? 200 : 400).json(result);
  };

  create: RequestHandler = async (req, res) => {
    const files = getUploadedFiles(req);
    try {
      const result = await this.peopleIssueService.create(req.user!.id, req.body || {}, files);
      if (!result.status) removePeopleIssueUploads(files);
      return res.status(result.status ? 200 : 400).json(result);
    } catch (error: any) {
      removePeopleIssueUploads(files);
      return res.status(500).json({ status: 0, message: "Unable to submit People Issue", data: [error.message] });
    }
  };

  list: RequestHandler = async (req, res) => {
    const result = await this.peopleIssueService.list(req.user!.id, req.body || {});
    return res.status(result.status ? 200 : 400).json(result);
  };

  adminEmployees: RequestHandler = async (req, res) => {
    const result = await this.peopleIssueService.adminEmployees(req.body || {});
    return res.status(result.status ? 200 : 400).json(result);
  };

  adminList: RequestHandler = async (req, res) => {
    const result = await this.peopleIssueService.adminList(req.body || {});
    return res.status(result.status ? 200 : 400).json(result);
  };

  adminDetail: RequestHandler = async (req, res) => {
    const result = await this.peopleIssueService.adminDetail(
      String(req.body?.employeeId || ""),
      String(req.body?.issueId || "")
    );
    return res.status(result.status ? 200 : 404).json(result);
  };

  detail: RequestHandler = async (req, res) => {
    const result = await this.peopleIssueService.detail(req.user!.id, String(req.body?.issueId || ""));
    return res.status(result.status ? 200 : 404).json(result);
  };

  getMedia: RequestHandler = async (req, res) => {
    const result = await this.peopleIssueService.getMedia(
      req.user!.id,
      String(req.params.mediaId || ""),
      false
    );
    return this.streamMedia(result, res);
  };

  adminGetMedia: RequestHandler = async (req, res) => {
    const result = await this.peopleIssueService.getMedia(
      req.user!.id,
      String(req.params.mediaId || ""),
      true
    );
    return this.streamMedia(result, res);
  };

  private streamMedia = (result: any, res: any) => {
    const media = result.data?.[0];
    if (!result.status || !media?.filePath) {
      return res.status(404).json({ status: 0, message: result.message || "Media not found", data: [] });
    }

    const privateRoot = path.resolve(process.cwd(), "private_uploads", "people_issues");
    const filePath = path.resolve(media.filePath);
    if (!filePath.startsWith(`${privateRoot}${path.sep}`)) {
      return res.status(403).json({ status: 0, message: "Media path is not permitted", data: [] });
    }

    res.setHeader("Content-Type", media.mimeType || "application/octet-stream");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("Accept-Ranges", "bytes");
    const filename = encodeURIComponent(media.originalName || "people-issue-media");
    res.setHeader("Content-Disposition", `inline; filename*=UTF-8''${filename}`);

    return res.sendFile(filePath, (error) => {
      if (error && !res.headersSent) {
        res.status(404).json({ status: 0, message: "Media file is unavailable", data: [] });
      }
    });
  };
}
