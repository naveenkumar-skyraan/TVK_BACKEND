import type { Types } from "mongoose";

export type TrackingSessionStatus = "ACTIVE" | "COMPLETED";
export type TrackingSessionEndReason = "CLOCK_OUT" | "AUTO_CLOCK_OUT" | "MANUAL";

export type TrackingEventType = "VISIT" | "SPOT" | "TRIP" | "HEARTBEAT";
export type TrackingEventAction = "ARRIVE" | "DEPART" | "MARK" | "START" | "END" | "PING";

export interface ITrackingSession {
  employeeId: Types.ObjectId;
  attendanceRecordId: Types.ObjectId;
  attendanceDateKey: string;
  attendanceClockInAt: number;
  startedAt: number;
  endedAt?: number;
  status: TrackingSessionStatus;
  endReason?: TrackingSessionEndReason;
  lastPointAt?: number;
  lastEventAt?: number;
}

export interface ITrackingLocation {
  type: "Point";
  /** GeoJSON order is [longitude, latitude]. */
  coordinates: [number, number];
}

export interface IAttendanceLocationPoint {
  employeeId: Types.ObjectId;
  trackingSessionId: Types.ObjectId;
  attendanceDateKey: string;
  pointId: string;
  sequence?: number;
  capturedAt: number;
  receivedAt: number;
  location: ITrackingLocation;
  accuracyMeters?: number;
  speedMps?: number;
  headingDegrees?: number;
}

export interface IAttendanceTrackingEvent {
  employeeId: Types.ObjectId;
  trackingSessionId: Types.ObjectId;
  attendanceDateKey: string;
  eventId: string;
  eventType: TrackingEventType;
  action: TrackingEventAction;
  occurredAt: number;
  receivedAt: number;
  location?: ITrackingLocation;
  tripId?: string;
  visitId?: string;
  placeId?: string;
  placeName?: string;
  label?: string;
  batteryPercent?: number;
  networkType?: string;
}
