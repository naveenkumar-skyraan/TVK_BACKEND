import multer from "multer";
import path from "node:path";
import fs from "node:fs";
import { randomUUID } from "node:crypto";
import type { RequestHandler } from "express";

const allowedMimeTypes = new Set([
  "application/pdf",
  "image/jpeg",
  "image/png",
]);

const allowedExtensions = new Set([".pdf", ".jpg", ".jpeg", ".png"]);

const uploadRoot = path.resolve(process.cwd(), "private_uploads", "tasks");
const originalDirectory = path.join(uploadRoot, "original");
const submissionDirectory = path.join(uploadRoot, "submissions");

for (const directory of [originalDirectory, submissionDirectory]) {
  fs.mkdirSync(directory, { recursive: true });
}

const storage = multer.diskStorage({
  destination: (req, _file, callback) => {
    const destination = req.path.includes("/submissions")
      ? submissionDirectory
      : originalDirectory;
    callback(null, destination);
  },
  filename: (_req, file, callback) => {
    const extension = path.extname(file.originalname).toLowerCase();
    callback(null, `${Date.now()}-${randomUUID()}${extension}`);
  },
});

const taskUpload = multer({
  storage,
  // No file-size or file-count limits for task attachments.
  fileFilter: (_req, file, callback) => {
    if (file.fieldname !== "documents") {
      callback(new Error("Unsupported task attachment field"));
      return;
    }
    const extension = path.extname(file.originalname).toLowerCase();
    if (!allowedMimeTypes.has(file.mimetype) || !allowedExtensions.has(extension)) {
      callback(new Error("Only PDF, JPEG and PNG documents are supported"));
      return;
    }
    callback(null, true);
  },
});

export const uploadTaskDocuments: RequestHandler = (req, res, next) => {
  taskUpload.any()(req, res, (error: any) => {
    if (error) {
      const message = error.message || "Unable to upload task documents";

      return res.status(400).json({
        status: 0,
        message,
        data: [],
      });
    }
    next();
  });
};
