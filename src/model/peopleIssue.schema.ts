import mongoose, { Schema } from "mongoose";
import type { IPeopleIssue } from "../interface/peopleIssue.interface.js";

const mediaSchema = new Schema(
  {
    mediaId: { type: String, required: true },
    originalName: { type: String, required: true },
    storedName: { type: String, required: true },
    mimeType: { type: String, required: true },
    sizeBytes: { type: Number, required: true, min: 1 },
  },
  { _id: false }
);

const personSnapshotSchema = new Schema(
  {
    voterId: String,
    fullName: String,
    fatherName: String,
    age: Number,
    gender: String,
    profilepic: String,
    district: String,
    constituency: String,
    panjayth: String,
    village: String,
    ward: String,
  },
  { _id: false }
);

const peopleIssueSchema = new Schema<IPeopleIssue>(
  {
    createdBy: { type: Schema.Types.ObjectId, required: true, ref: "users" },
    dateKey: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
    problemType: { type: String, required: true, trim: true, maxlength: 100 },
    description: { type: String, required: true, trim: true, maxlength: 10000 },
    problemFor: {
      type: String,
      required: true,
      enum: ["Panchayat", "Village", "Ward", "By People"],
    },
    panjaythId: { type: Schema.Types.ObjectId, ref: "panjayth" },
    villageId: { type: Schema.Types.ObjectId, ref: "villages" },
    wardId: { type: Schema.Types.ObjectId, ref: "wards" },
    panjaythSnapshot: { type: String, trim: true },
    villageSnapshot: { type: String, trim: true },
    wardSnapshot: { type: String, trim: true },
    memberId: { type: Schema.Types.ObjectId, ref: "Members" },
    personSnapshot: { type: personSnapshotSchema },
    images: { type: [mediaSchema], default: [] },
    video: { type: [mediaSchema], default: [] },
    audio: { type: [mediaSchema], default: [] },
  },
  {
    collection: "people_issues",
    timestamps: { createdAt: "created_at", updatedAt: "updated_at" },
    autoIndex: false,
  }
);

peopleIssueSchema.index(
  { createdBy: 1, dateKey: -1, created_at: -1, _id: -1 },
  { name: "idx_people_issues_user_date_cursor" }
);
peopleIssueSchema.index(
  { createdBy: 1, problemFor: 1, created_at: -1 },
  { name: "idx_people_issues_user_target" }
);
peopleIssueSchema.index(
  { createdBy: 1, problemType: 1, created_at: -1 },
  { name: "idx_people_issues_user_problem" }
);
peopleIssueSchema.index({ createdBy: 1, "images.mediaId": 1 });
peopleIssueSchema.index({ createdBy: 1, "video.mediaId": 1 });
peopleIssueSchema.index({ createdBy: 1, "audio.mediaId": 1 });
// Global admin list/detail filters and date ordering.
peopleIssueSchema.index({ dateKey: -1, created_at: -1, _id: -1 }, { name: "idx_people_issues_admin_date" });
peopleIssueSchema.index({ problemFor: 1, dateKey: -1, created_at: -1 }, { name: "idx_people_issues_admin_target_date" });
peopleIssueSchema.index({ problemType: 1, dateKey: -1, created_at: -1 }, { name: "idx_people_issues_admin_type_date" });

export const PeopleIssueModel =
  (mongoose.models.PeopleIssue as mongoose.Model<IPeopleIssue>) ||
  mongoose.model<IPeopleIssue>("PeopleIssue", peopleIssueSchema, "people_issues");
