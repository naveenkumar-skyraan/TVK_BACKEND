import type { Types } from "mongoose";

export type PeopleIssueTarget = "Panchayat" | "Village" | "Ward" | "By People";

export interface IPeopleIssueMedia {
  mediaId: string;
  originalName: string;
  storedName: string;
  mimeType: string;
  sizeBytes: number;
}

export interface IPeopleIssuePersonSnapshot {
  voterId?: string;
  fullName?: string;
  fatherName?: string;
  age?: number;
  gender?: string;
  profilepic?: string;
  district?: string;
  constituency?: string;
  panjayth?: string;
  village?: string;
  ward?: string;
}

export interface IPeopleIssue {
  createdBy: Types.ObjectId;
  dateKey: string;
  problemType: string;
  description: string;
  problemFor: PeopleIssueTarget;
  panjaythId?: Types.ObjectId;
  villageId?: Types.ObjectId;
  wardId?: Types.ObjectId;
  panjaythSnapshot?: string;
  villageSnapshot?: string;
  wardSnapshot?: string;
  memberId?: Types.ObjectId;
  personSnapshot?: IPeopleIssuePersonSnapshot;
  images: IPeopleIssueMedia[];
  video: IPeopleIssueMedia[];
  audio: IPeopleIssueMedia[];
  created_at?: Date;
  updated_at?: Date;
}
