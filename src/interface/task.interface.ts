import type { Types } from "mongoose";

export type TaskAssignmentStatus =
  | "Upcoming"
  | "Pending"
  | "In Progress"
  | "Submitted"
  | "Rejected"
  | "Completed"
  | "Reassigned"
  | "Transferred";

export type TaskSubmissionStatus = "Submitted" | "Approved" | "Rejected" | "Revision Requested";
export type TaskAssignmentType = "Primary" | "Additional";

export interface ITaskDocument {
  _id?: Types.ObjectId;
  originalName: string;
  storedName: string;
  mimeType: string;
  size: number;
  storagePath: string;
  uploadedBy: Types.ObjectId;
  uploadedAt: Date;
}

export interface ITask {
  title: string;
  description: string;
  startDate: Date;
  endDate: Date;
  startDateKey: string;
  endDateKey: string;
  createdBy: Types.ObjectId;
  documents: ITaskDocument[];
}

export interface ITaskAssignment {
  taskId: Types.ObjectId;
  employeeId: Types.ObjectId;
  assignmentType: TaskAssignmentType;
  assignedBy: Types.ObjectId;
  status: TaskAssignmentStatus;
  isActive?: boolean;
  latestSubmissionId?: Types.ObjectId;
  assignedStartDate?: Date;
  assignedEndDate?: Date;
  assignedStartDateKey?: string;
  assignedEndDateKey?: string;
  statusBeforeReassignment?: Exclude<TaskAssignmentStatus, "Reassigned" | "Transferred">;
  reassignedAt?: Date;
  reassignedBy?: Types.ObjectId;
  reassignmentMessage?: string;
}

export interface ITaskSubmission {
  taskId: Types.ObjectId;
  assignmentId: Types.ObjectId;
  employeeId: Types.ObjectId;
  version: number;
  completionDescription: string;
  documents: ITaskDocument[];
  status: TaskSubmissionStatus;
  rejectionReason?: string;
  revisionReason?: string;
  reviewedBy?: Types.ObjectId;
  reviewedAt?: Date;
  submittedAt: Date;
}


export interface ITaskAssignmentHistory {
  taskId: Types.ObjectId;
  assignmentId?: Types.ObjectId;
  employeeId?: Types.ObjectId;
  status: "Task Created" | "Task Updated" | "Assigned" | "In Progress" | "Pending" | "Submitted" | "Rejected" | "Reassigned" | "Transferred" | "Completed" | "Task Completed";
  timestamp: Date;
  startDate?: Date;
  endDate?: Date;
  employees?: Array<{
    employeeId: Types.ObjectId;
    assignmentId: Types.ObjectId;
    name?: string | null;
    assignmentType: "Primary" | "Additional";
  }>;
  reassignedTo?: Array<{
    employeeId: Types.ObjectId;
    assignmentId: Types.ObjectId;
    name?: string | null;
    assignmentType: "Primary" | "Additional";
    startDate: Date;
    endDate: Date;
  }>;
  reason?: string;
  performedBy?: Types.ObjectId;
  actorType?: "Admin" | "Employee" | "System";
  details?: Record<string, unknown>;
  sourceId?: Types.ObjectId;
  eventKey: string;
}
