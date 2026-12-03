import multer from "multer";
import path from "node:path";
import fs from "node:fs";
import { randomUUID } from "node:crypto";
import type { RequestHandler } from "express";

const uploadRoot = path.resolve(process.cwd(), "private_uploads", "people_issues");
const directories = {
  images: path.join(uploadRoot, "images"),
  video: path.join(uploadRoot, "videos"),
  audio: path.join(uploadRoot, "audio"),
};

for (const directory of Object.values(directories)) {
  fs.mkdirSync(directory, { recursive: true });
}

const allowedByField: Record<string, { mimeTypes: Set<string>; extensions: Set<string> }> = {
  images: {
    mimeTypes: new Set(["image/jpeg", "image/jpg", "image/png", "image/webp", "image/heic", "image/heif"]),
    extensions: new Set([".jpg", ".jpeg", ".png", ".webp", ".heic", ".heif"]),
  },
  video: {
    mimeTypes: new Set(["video/mp4", "video/quicktime", "video/webm", "video/3gpp"]),
    extensions: new Set([".mp4", ".mov", ".webm", ".3gp"]),
  },
  audio: {
    mimeTypes: new Set([
      "audio/mpeg", "audio/mp3", "audio/mp4", "audio/m4a", "audio/x-m4a", "audio/aac", "audio/wav",
      "audio/x-wav", "audio/ogg", "audio/webm", "audio/3gpp", "audio/amr",
      "application/octet-stream",
    ]),
    extensions: new Set([".mp3", ".m4a", ".aac", ".wav", ".ogg", ".webm", ".3gp", ".amr"]),
  },
};

const storage = multer.diskStorage({
  destination: (_req, file, callback) => {
    const directory = directories[file.fieldname as keyof typeof directories];
    if (!directory) {
      callback(new Error("Unsupported People Issues attachment field"), uploadRoot);
      return;
    }
    callback(null, directory);
  },
  filename: (_req, file, callback) => {
    const extension = path.extname(file.originalname).toLowerCase();
    callback(null, `${Date.now()}-${randomUUID()}${extension}`);
  },
});

const peopleIssueUpload = multer({
  storage,
  // No file-size or file-count limits. Storage capacity is managed operationally.
  fileFilter: (_req, file, callback) => {
    const rules = allowedByField[file.fieldname];
    const extension = path.extname(file.originalname).toLowerCase();
    if (!rules || !rules.mimeTypes.has(file.mimetype) || !rules.extensions.has(extension)) {
      callback(new Error(`Unsupported ${file.fieldname} file format`));
      return;
    }
    callback(null, true);
  },
});

export const uploadPeopleIssueMedia: RequestHandler = (req, res, next) => {
  peopleIssueUpload.any()(req, res, (error: any) => {
    if (error) {
      const uploaded = (req as any).files as Express.Multer.File[] | undefined;
      for (const file of uploaded || []) {
        try {
          if (file.path && fs.existsSync(file.path)) fs.unlinkSync(file.path);
        } catch (cleanupError) {
          
        }
      }
      const message = error.message || "Unable to upload People Issues attachments";
      return res.status(400).json({ status: 0, message, data: [] });
    }
    next();
  });
};
