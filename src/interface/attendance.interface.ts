import type { Types } from "mongoose";

export type AttendanceCurrentStatus = "CLOCKED_IN" | "CLOCKED_OUT";
export type AttendanceScopeType = "GLOBAL" | "DISTRICT" | "CONSTITUENCY" | "PANJAYATH" | "EMPLOYEE";

export interface IAttendanceCoordinates {
  latitude: number;
  longitude: number;
}

export interface IAttendanceSession {
  clockInAt: number;
  clockInLocation?: IAttendanceCoordinates;
  clockOutAt?: number;
  clockOutLocation?: IAttendanceCoordinates;
  autoClockedOut?: boolean;
}

export interface IAttendanceRecord {
  employeeId: Types.ObjectId;
  dateKey: string;
  sessions: IAttendanceSession[];
  currentStatus: AttendanceCurrentStatus;
  lastActionAt?: number;
}

/**
 * Attendance policies are append-only, effective-dated records.
 * A newer effectiveFrom record supersedes older records for the same scope
 * from that date onward; earlier records remain available for history.
 */
export interface IAttendancePolicy {
  scopeType: AttendanceScopeType;
  scopeKey: string;
  scopeId?: Types.ObjectId;
  effectiveFrom: string;
  sundayOff: boolean;
  saturdayOffOccurrences: number[];
  shiftStartTime: string;
  shiftEndTime: string;
  priority: number;
}

export interface IResolvedAttendancePolicy {
  policyId?: Types.ObjectId;
  scopeType: AttendanceScopeType;
  scopeKey: string;
  effectiveFrom: string;
  sundayOff: boolean;
  saturdayOffOccurrences: number[];
  shiftStartTime: string;
  shiftEndTime: string;
  priority: number;
}
