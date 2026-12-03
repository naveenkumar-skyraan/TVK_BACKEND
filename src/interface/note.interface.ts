import type { Types } from "mongoose";

export interface INote {
  employeeId: Types.ObjectId;
  dateKey: string;
  title?: string;
  description: string;
}
