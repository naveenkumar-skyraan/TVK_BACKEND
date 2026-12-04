import mongoose, { Schema } from "mongoose";
import type { INote } from "../interface/note.interface.js";

const noteSchema = new Schema<INote>(
  {
    employeeId: { type: Schema.Types.ObjectId, required: true, ref: "users" },
    dateKey: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
    title: { type: String, trim: true, maxlength: 200 },
    description: { type: String, required: true, trim: true, maxlength: 10000 },
  },
  {
    collection: "notes",
    timestamps: { createdAt: "created_at", updatedAt: "updated_at" },
    autoIndex: false,
  }
);

noteSchema.index({ employeeId: 1, dateKey: -1, created_at: -1, _id: -1 }, { name: "idx_notes_employee_date_cursor" });
noteSchema.index({ employeeId: 1, updated_at: -1 }, { name: "idx_notes_employee_updated" });

export const NoteModel =
  (mongoose.models.Note as mongoose.Model<INote>) ||
  mongoose.model<INote>("Note", noteSchema, "notes");
