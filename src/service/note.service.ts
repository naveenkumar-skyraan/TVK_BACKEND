import mongoose from "mongoose";
import { NoteModel } from "../model/note.schema.js";
import { isValidDateKey } from "../helper/istDate.js";
import { decodeListCursor, encodeListCursor } from "../helper/cursorPagination.js";

const success = (message: string, data: any = []): any => ({
  status: 1,
  message,
  data: Array.isArray(data) ? data : [data],
});

const failure = (message: string, data: any = []): any => ({
  status: 0,
  message,
  data: Array.isArray(data) ? data : [data],
});

const validObjectId = (value: string): boolean => mongoose.Types.ObjectId.isValid(value);
const objectId = (value: string): mongoose.Types.ObjectId => new mongoose.Types.ObjectId(value);

const sanitizeNote = (note: any) => {
  if (!note) return null;
  const source = typeof note.toObject === "function" ? note.toObject() : note;
  return {
    _id: source._id,
    employeeId: source.employeeId,
    dateKey: source.dateKey,
    title: source.title || "",
    description: source.description,
    created_at: source.created_at,
    updated_at: source.updated_at,
  };
};

export class NoteService {
  async create(employeeId: string, input: any): Promise<any> {
    try {
      const dateKey = String(input?.dateKey || "");
      const title = String(input?.title || "").trim();
      const description = String(input?.description || "").trim();
      if (!isValidDateKey(dateKey)) return failure("A valid note date in YYYY-MM-DD format is required");
      if (!description) return failure("Note description is required");
      if (title.length > 200) return failure("Note title must not exceed 200 characters");
      if (description.length > 10000) return failure("Note description must not exceed 10000 characters");

      const note = await NoteModel.create({
        employeeId: objectId(employeeId),
        dateKey,
        ...(title ? { title } : {}),
        description,
      });
      return success("Note created successfully", sanitizeNote(note));
    } catch (error: any) {
      return failure("Unable to create note", [error.message]);
    }
  }

  async list(employeeId: string, filters: any = {}): Promise<any> {
    try {
      const limit = 10;
      const query: any = { employeeId: objectId(employeeId) };
      // Exact-date filtering uses dateKey only. Do not accept the legacy `date` alias.
      // When dateKey is not supplied, the existing month/year filter remains available.
      if (filters.dateKey !== undefined) {
        const dateKey = String(filters.dateKey);
        if (!isValidDateKey(dateKey)) {
          return failure("Provide a valid dateKey in YYYY-MM-DD format");
        }
        if (filters.year !== undefined || filters.month !== undefined) {
          return failure("Use either dateKey or month and year for notes filtering");
        }
        query.dateKey = dateKey;
      } else if (filters.year !== undefined || filters.month !== undefined) {
        const year = Number(filters.year);
        const month = Number(filters.month);
        if (!Number.isInteger(year) || year < 2000 || year > 2100 || !Number.isInteger(month) || month < 1 || month > 12) {
          return failure("Provide a valid year and month (month must be 1-12)");
        }
        const start = `${year}-${String(month).padStart(2, "0")}-01`;
        const next = new Date(Date.UTC(year, month, 1));
        const endExclusive = `${next.getUTCFullYear()}-${String(next.getUTCMonth() + 1).padStart(2, "0")}-01`;
        query.dateKey = { $gte: start, $lt: endExclusive };
      }
      const search = String(filters.search || "").trim();
      if (search) {
        const escapedSearch = search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        query.$and = [{ $or: [
          { title: { $regex: escapedSearch, $options: "i" } },
          { description: { $regex: escapedSearch, $options: "i" } },
        ] }];
      }
      if (filters.cursor) {
        const decoded = decodeListCursor(filters.cursor);
        const createdAt = decoded?.createdAt ? new Date(decoded.createdAt) : null;
        if (!decoded || typeof decoded.dateKey !== "string" || !createdAt || Number.isNaN(createdAt.getTime()) || !validObjectId(String(decoded._id))) return failure("Invalid notes cursor");
        const cursorFilter = { $or: [
          { dateKey: { $lt: decoded.dateKey } },
          { dateKey: decoded.dateKey, created_at: { $lt: createdAt } },
          { dateKey: decoded.dateKey, created_at: createdAt, _id: { $lt: objectId(String(decoded._id)) } },
        ] };
        query.$and = [...(query.$and || []), cursorFilter];
      }
      const rows = await NoteModel.find(query).sort({ dateKey: -1, created_at: -1, _id: -1 }).limit(limit + 1).lean();
      const hasNextPage = rows.length > limit;
      const notes = hasNextPage ? rows.slice(0, limit) : rows;
      const last: any = notes[notes.length - 1];
      const nextCursor = hasNextPage && last ? encodeListCursor({ dateKey: last.dateKey, createdAt: new Date(last.created_at).toISOString(), _id: String(last._id) }) : null;
      return success("Notes fetched successfully", {
        notes: notes.map(sanitizeNote),
        pagination: { limit, nextCursor, hasNextPage },
      });
    } catch (error: any) {
      return failure("Unable to fetch notes", [error.message]);
    }
  }

  async detail(employeeId: string, noteId: string): Promise<any> {
    try {
      if (!validObjectId(noteId)) return failure("Invalid note ID");
      const note = await NoteModel.findOne({ _id: objectId(noteId), employeeId: objectId(employeeId) }).lean();
      if (!note) return failure("Note not found");
      return success("Note details fetched successfully", sanitizeNote(note));
    } catch (error: any) {
      return failure("Unable to fetch note details", [error.message]);
    }
  }

  async update(employeeId: string, noteId: string, input: any): Promise<any> {
    try {
      if (!validObjectId(noteId)) return failure("Invalid note ID");
      const setFields: any = {};
      const unsetFields: any = {};

      if (input?.dateKey !== undefined) {
        const dateKey = String(input.dateKey);
        if (!isValidDateKey(dateKey)) return failure("Provide a valid note date in YYYY-MM-DD format");
        setFields.dateKey = dateKey;
      }

      if (input?.title !== undefined) {
        const title = String(input.title || "").trim();
        if (title.length > 200) return failure("Note title must not exceed 200 characters");
        if (title) setFields.title = title;
        else unsetFields.title = 1;
      }

      if (input?.description !== undefined) {
        const description = String(input.description || "").trim();
        if (!description) return failure("Note description cannot be empty");
        if (description.length > 10000) return failure("Note description must not exceed 10000 characters");
        setFields.description = description;
      }

      if (!Object.keys(setFields).length && !Object.keys(unsetFields).length) {
        return failure("Provide at least one field to update");
      }
      const update: any = {};
      if (Object.keys(setFields).length) update.$set = setFields;
      if (Object.keys(unsetFields).length) update.$unset = unsetFields;
      const note = await NoteModel.findOneAndUpdate(
        { _id: objectId(noteId), employeeId: objectId(employeeId) },
        update,
        { new: true, runValidators: true }
      ).lean();
      if (!note) return failure("Note not found");
      return success("Note updated successfully", sanitizeNote(note));
    } catch (error: any) {
      return failure("Unable to update note", [error.message]);
    }
  }

  async delete(employeeId: string, noteId: string): Promise<any> {
    try {
      if (!validObjectId(noteId)) return failure("Invalid note ID");
      const result = await NoteModel.findOneAndDelete({
        _id: objectId(noteId),
        employeeId: objectId(employeeId),
      }).lean();
      if (!result) return failure("Note not found");
      return success("Note deleted successfully", { noteId, deleted: true });
    } catch (error: any) {
      return failure("Unable to delete note", [error.message]);
    }
  }
}
