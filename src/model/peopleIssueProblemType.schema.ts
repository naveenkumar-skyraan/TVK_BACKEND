import mongoose, { Schema } from "mongoose";

export interface IPeopleIssueProblemType {
  name: string;
  normalizedName: string;
  isActive: boolean;
  sortOrder: number;
  createdBy?: mongoose.Types.ObjectId;
  updatedBy?: mongoose.Types.ObjectId;
  created_at?: Date;
  updated_at?: Date;
}

const peopleIssueProblemTypeSchema = new Schema<IPeopleIssueProblemType>(
  {
    name: { type: String, required: true, trim: true, maxlength: 100 },
    normalizedName: { type: String, required: true, trim: true, lowercase: true },
    isActive: { type: Boolean, required: true, default: true },
    sortOrder: { type: Number, required: true, default: 0, min: 0 },
    createdBy: { type: Schema.Types.ObjectId, ref: "users" },
    updatedBy: { type: Schema.Types.ObjectId, ref: "users" },
  },
  {
    collection: "people_issue_problem_types",
    timestamps: { createdAt: "created_at", updatedAt: "updated_at" },
    autoIndex: false,
  }
);

peopleIssueProblemTypeSchema.index(
  { normalizedName: 1 },
  { unique: true, name: "uq_people_issue_problem_type_name" }
);
peopleIssueProblemTypeSchema.index(
  { isActive: 1, sortOrder: 1, name: 1, _id: 1 },
  { name: "idx_people_issue_problem_type_listing_cursor" }
);

export const PeopleIssueProblemTypeModel =
  (mongoose.models.PeopleIssueProblemType as mongoose.Model<IPeopleIssueProblemType>) ||
  mongoose.model<IPeopleIssueProblemType>(
    "PeopleIssueProblemType",
    peopleIssueProblemTypeSchema,
    "people_issue_problem_types"
  );
