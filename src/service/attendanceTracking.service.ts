import mongoose from "mongoose";
import { AttendanceModel } from "../model/attendance.schema.js";
import { UserSchema } from "../model/user.schema.js";
import { AttendanceTrackingSessionModel } from "../model/attendanceTrackingSession.schema.js";
import { AttendanceLocationPointModel } from "../model/attendanceLocationPoint.schema.js";
import { AttendanceTrackingEventModel } from "../model/attendanceTrackingEvent.schema.js";
import { encodeListCursor, decodeListCursor } from "../helper/cursorPagination.js";
import { isValidDateKey } from "../helper/istDate.js";

const ok = (message: string, data: any = {}) => ({
  status: 1,
  message,
  data: Array.isArray(data) ? data : [data],
});
const fail = (message: string, httpStatus = 400, data: any = []) => ({
  status: 0,
  message,
  httpStatus,
  data: Array.isArray(data) ? data : [data],
});

const validId = (value: unknown): value is string =>
  typeof value === "string" && mongoose.isValidObjectId(value);

const parseTimestamp = (value: unknown): number | null => {
  if (typeof value === "number" && Number.isSafeInteger(value) && value >= 946684800000) return value;
  if (typeof value === "string" && value.trim()) {
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed) && parsed > 0) return parsed;
  }
  return null;
};

const parseCoordinatePair = (latitudeInput: unknown, longitudeInput: unknown) => {
  if (latitudeInput === undefined && longitudeInput === undefined) return { valid: true as const, location: undefined };
  if (latitudeInput === "" || longitudeInput === "") {
    return { valid: false as const, message: "Latitude and longitude must be numeric values" };
  }
  const latitude = Number(latitudeInput);
  const longitude = Number(longitudeInput);
  if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90 ||
      !Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
    return { valid: false as const, message: "Provide valid latitude (-90 to 90) and longitude (-180 to 180)" };
  }
  return {
    valid: true as const,
    location: { type: "Point" as const, coordinates: [longitude, latitude] as [number, number] },
  };
};

const toLocationResponse = (location: any) => {
  if (!location?.coordinates || location.coordinates.length !== 2) return null;
  return {
    latitude: Number(location.coordinates[1]),
    longitude: Number(location.coordinates[0]),
  };
};

const toRouteCoordinate = (location: any) => {
  const coordinates = toLocationResponse(location);
  return coordinates
    ? { lat: coordinates.latitude, lng: coordinates.longitude }
    : null;
};

const roundToOneDecimal = (value: number) => Math.round(value * 10) / 10;

const haversineMeters = (first: { lat: number; lng: number }, second: { lat: number; lng: number }) => {
  const earthRadiusMeters = 6_371_000;
  const toRadians = (degrees: number) => degrees * Math.PI / 180;
  const latitudeDelta = toRadians(second.lat - first.lat);
  const longitudeDelta = toRadians(second.lng - first.lng);
  const firstLatitude = toRadians(first.lat);
  const secondLatitude = toRadians(second.lat);
  const value = Math.sin(latitudeDelta / 2) ** 2 +
    Math.cos(firstLatitude) * Math.cos(secondLatitude) * Math.sin(longitudeDelta / 2) ** 2;
  return 2 * earthRadiusMeters * Math.asin(Math.sqrt(Math.min(1, value)));
};

const routeDistanceMeters = (points: Array<{ lat: number; lng: number }>) => {
  let distance = 0;
  for (let index = 1; index < points.length; index += 1) {
    distance += haversineMeters(points[index - 1], points[index]);
  }
  return roundToOneDecimal(distance);
};

const durationInMinutes = (startAt: number | null, endAt: number | null) => {
  if (startAt === null || endAt === null) return 0;
  return Math.floor(Math.max(0, endAt - startAt) / 60_000);
};

const maxTimestamp = (...values: Array<number | null | undefined>) => {
  const validValues = values
    .map((value) => Number(value))
    .filter((value) => Number.isFinite(value) && value > 0);
  return validValues.length ? Math.max(...validValues) : null;
};

/**
 * Validates the original capture time, not the time the batch reaches the API.
 * Completed tracking sessions intentionally remain writable for delayed offline
 * uploads, but only for records captured inside that session's time window.
 */
const getTrackingUploadWindowError = (session: any, timestamp: number, fieldLabel: string): string | null => {
  const startedAt = Number(session?.startedAt);
  if (!Number.isFinite(startedAt) || startedAt <= 0) {
    return "Tracking session has an invalid startedAt timestamp";
  }
  if (timestamp < startedAt - 120_000) {
    return `${fieldLabel} was captured before this tracking session started`;
  }

  const status = String(session?.status || "").toUpperCase();
  const endedAt = Number(session?.endedAt);
  const hasValidEndTime = Number.isFinite(endedAt) && endedAt > 0;
  if (status === "COMPLETED" && !hasValidEndTime) {
    return "Completed tracking session is missing a valid endedAt timestamp";
  }
  if (hasValidEndTime && timestamp > endedAt) {
    return `${fieldLabel} was captured after the tracking session ended`;
  }
  return null;
};

export class AttendanceTrackingService {
  /**
   * A tracking session is tied to the currently open attendance session.
   * Repeated start calls for the same clock-in are idempotent.
   */
  async startSession(employeeId: string) {
    try {
      if (!validId(employeeId)) return fail("Authenticated employee ID is invalid", 401);

      const employeeObjectId = new mongoose.Types.ObjectId(employeeId);
      const attendance: any = await AttendanceModel.findOne({
        employeeId: employeeObjectId,
        currentStatus: "CLOCKED_IN",
        sessions: { $elemMatch: { clockOutAt: { $exists: false } } },
      }).sort({ dateKey: -1 }).lean();

      if (!attendance) return fail("Clock in before starting location tracking", 409);

      const openAttendanceSession = [...(attendance.sessions || [])].reverse()
        .find((session: any) => session?.clockOutAt === undefined);
      if (!openAttendanceSession) return fail("No open attendance session was found", 409);

      const clockInAt = Number(openAttendanceSession.clockInAt);
      const existingForAttendance: any = await AttendanceTrackingSessionModel.findOne({
        employeeId: employeeObjectId,
        attendanceClockInAt: clockInAt,
      }).lean();

      if (existingForAttendance) {
        if (existingForAttendance.status === "ACTIVE") {
          return ok("Location tracking session is already active", {
            trackingSessionId: String(existingForAttendance._id),
            attendanceDateKey: existingForAttendance.attendanceDateKey,
            startedAt: existingForAttendance.startedAt,
            status: existingForAttendance.status,
            resumed: true,
          });
        }
        return fail("Location tracking was already stopped for this attendance session", 409, {
          trackingSessionId: String(existingForAttendance._id),
          endedAt: existingForAttendance.endedAt ?? null,
        });
      }

      const active = await AttendanceTrackingSessionModel.findOne({
        employeeId: employeeObjectId,
        status: "ACTIVE",
      }).lean() as any;
      if (active) return fail("Another location tracking session is already active for this employee", 409);

      const startedAt = Date.now();
      let created: any;
      try {
        created = await AttendanceTrackingSessionModel.create({
          employeeId: employeeObjectId,
          attendanceRecordId: attendance._id,
          attendanceDateKey: attendance.dateKey,
          attendanceClockInAt: clockInAt,
          startedAt,
          status: "ACTIVE",
        });
      } catch (error: any) {
        if (error?.code !== 11000) throw error;
        const existing: any = await AttendanceTrackingSessionModel.findOne({
          employeeId: employeeObjectId,
          attendanceClockInAt: clockInAt,
        }).lean();
        if (!existing) throw error;
        if (existing.status !== "ACTIVE") {
          return fail("Location tracking was already stopped for this attendance session", 409, {
            trackingSessionId: String(existing._id),
            endedAt: existing.endedAt ?? null,
          });
        }
        return ok("Location tracking session is already active", {
          trackingSessionId: String(existing._id),
          attendanceDateKey: existing.attendanceDateKey,
          startedAt: existing.startedAt,
          status: existing.status,
          resumed: true,
        });
      }

      return ok("Location tracking session started successfully", {
        trackingSessionId: String(created._id),
        attendanceDateKey: created.attendanceDateKey,
        startedAt: created.startedAt,
        status: created.status,
        resumed: false,
      });
    } catch (error: any) {
      return fail("Unable to start location tracking session", 500, [error.message]);
    }
  }

  /**
   * Stop is idempotent. Completed sessions still accept delayed offline uploads
   * when their capturedAt/occurredAt is not later than endedAt.
   */
  async stopSession(employeeId: string, sessionIdInput: unknown) {
    try {
      if (!validId(employeeId)) return fail("Authenticated employee ID is invalid", 401);
      if (!validId(sessionIdInput)) return fail("Provide a valid trackingSessionId");

      const session: any = await AttendanceTrackingSessionModel.findOne({
        _id: new mongoose.Types.ObjectId(sessionIdInput),
        employeeId: new mongoose.Types.ObjectId(employeeId),
      }).lean();
      if (!session) return fail("Tracking session was not found", 404);

      if (session.status === "COMPLETED") {
        return ok("Location tracking session is already completed", {
          trackingSessionId: String(session._id),
          endedAt: session.endedAt,
          status: session.status,
          alreadyCompleted: true,
        });
      }

      const endedAt = Date.now();
      const updated: any = await AttendanceTrackingSessionModel.findOneAndUpdate(
        { _id: session._id, employeeId: new mongoose.Types.ObjectId(employeeId), status: "ACTIVE" },
        { $set: { status: "COMPLETED", endedAt, endReason: "MANUAL" } },
        { new: true, runValidators: true }
      ).lean();

      if (!updated) return fail("Tracking session could not be stopped; refresh its status and retry", 409);
      return ok("Location tracking session stopped successfully", {
        trackingSessionId: String(updated._id),
        endedAt: updated.endedAt,
        status: updated.status,
      });
    } catch (error: any) {
      return fail("Unable to stop location tracking session", 500, [error.message]);
    }
  }

  async ingestLocationPoints(employeeId: string, body: any) {
    try {
      if (!validId(employeeId)) return fail("Authenticated employee ID is invalid", 401);
      const { sessionId, points } = body || {};
      if (!validId(sessionId)) return fail("Provide a valid trackingSessionId");
      if (!Array.isArray(points) || points.length < 1 || points.length > 500) {
        return fail("points must contain between 1 and 500 location samples");
      }

      // Completed sessions are intentionally allowed here. Offline points can
      // arrive after clock-out/stop, provided capturedAt is within the session.
      const session: any = await AttendanceTrackingSessionModel.findOne({
        _id: new mongoose.Types.ObjectId(sessionId),
        employeeId: new mongoose.Types.ObjectId(employeeId),
      }).lean();
      if (!session) return fail("Tracking session was not found for this employee", 404);

      const receivedAt = Date.now();
      const pointIds = new Set<string>();
      const documents: any[] = [];
      const rejected: Array<{ index: number; pointId: string | null; reason: string }> = [];

      const rejectPoint = (index: number, pointId: string | null, reason: string) => {
        rejected.push({ index, pointId, reason });
      };

      for (let index = 0; index < points.length; index += 1) {
        const point = points[index];
        if (!point || typeof point !== "object" || Array.isArray(point)) {
          rejectPoint(index, null, `points[${index}] must be an object`);
          continue;
        }

        const pointId = typeof point.pointId === "string" ? point.pointId.trim() : "";
        if (!pointId || pointId.length > 100) {
          rejectPoint(index, pointId || null, `points[${index}].pointId is required as a string and must be at most 100 characters`);
          continue;
        }
        // Retried/offline queues may contain the same item more than once in a
        // batch. Keep the first valid occurrence; the unique DB index handles
        // duplicates already received in earlier requests.
        if (pointIds.has(pointId)) continue;

        const capturedAt = parseTimestamp(point.capturedAt);
        if (!capturedAt) {
          rejectPoint(index, pointId, `points[${index}].capturedAt must be Unix milliseconds or an ISO-8601 timestamp`);
          continue;
        }
        const timeError = getTrackingUploadWindowError(session, capturedAt, `points[${index}]`);
        if (timeError) {
          rejectPoint(index, pointId, timeError);
          continue;
        }

        const location = parseCoordinatePair(point.latitude, point.longitude);
        if (!location.valid || !location.location) {
          rejectPoint(index, pointId, `points[${index}]: ${location.valid ? "latitude and longitude are required" : location.message}`);
          continue;
        }

        const optionalNumber = (value: unknown, field: string, min: number, max = Number.MAX_SAFE_INTEGER) => {
          if (value === undefined || value === null) return { valid: true as const, value: undefined };
          if (value === "") return { valid: false as const, message: `${field} must be numeric` };
          const number = Number(value);
          if (!Number.isFinite(number) || number < min || number > max) {
            return { valid: false as const, message: `${field} must be between ${min} and ${max}` };
          }
          return { valid: true as const, value: number };
        };

        const sequence = optionalNumber(point.sequence, `points[${index}].sequence`, 0);
        const accuracy = optionalNumber(point.accuracyMeters, `points[${index}].accuracyMeters`, 0);
        const speed = optionalNumber(point.speedMps, `points[${index}].speedMps`, 0);
        const heading = optionalNumber(point.headingDegrees, `points[${index}].headingDegrees`, 0, 360);
        const invalidOptional = [sequence, accuracy, speed, heading].find((item) => !item.valid) as any;
        if (invalidOptional) {
          rejectPoint(index, pointId, invalidOptional.message);
          continue;
        }

        pointIds.add(pointId);
        documents.push({
          employeeId: new mongoose.Types.ObjectId(employeeId),
          trackingSessionId: session._id,
          attendanceDateKey: session.attendanceDateKey,
          pointId,
          ...(sequence.value !== undefined ? { sequence: sequence.value } : {}),
          capturedAt,
          receivedAt,
          location: location.location,
          ...(accuracy.value !== undefined ? { accuracyMeters: accuracy.value } : {}),
          ...(speed.value !== undefined ? { speedMps: speed.value } : {}),
          ...(heading.value !== undefined ? { headingDegrees: heading.value } : {}),
        });
      }

      const existingPointRows: any[] = documents.length
        ? await AttendanceLocationPointModel.find({
            trackingSessionId: session._id,
            pointId: { $in: documents.map((item) => item.pointId) },
          }).select("pointId").lean()
        : [];
      const existingPointIds = new Set(existingPointRows.map((item) => String(item.pointId)));
      const newDocuments = documents.filter((item) => !existingPointIds.has(item.pointId));
      let insertedCount = 0;
      if (newDocuments.length) {
        const operations = newDocuments.map((document) => ({
          updateOne: {
            filter: { trackingSessionId: session._id, pointId: document.pointId },
            update: { $setOnInsert: document },
            upsert: true,
          },
        }));
        try {
          const result: any = await AttendanceLocationPointModel.bulkWrite(operations, { ordered: false });
          insertedCount = Number(result.upsertedCount || 0);
        } catch (error: any) {
          if (error?.code !== 11000 && !error?.writeErrors?.every((item: any) => item?.code === 11000)) throw error;
          // A concurrent retry may have inserted some/all records. Count all
          // newly-present IDs that were absent at the pre-check.
          const persistedRows: any[] = await AttendanceLocationPointModel.find({
            trackingSessionId: session._id,
            pointId: { $in: newDocuments.map((item) => item.pointId) },
          }).select("pointId").lean();
          const persistedIds = new Set(persistedRows.map((item) => String(item.pointId)));
          insertedCount = newDocuments.filter((item) => persistedIds.has(item.pointId)).length;
        }
      }

      const newestCapturedAt = documents.length
        ? Math.max(...documents.map((item) => item.capturedAt))
        : null;
      if (newestCapturedAt !== null) {
        await AttendanceTrackingSessionModel.updateOne(
          { _id: session._id },
          { $max: { lastPointAt: newestCapturedAt } }
        );
      }

      const acceptedCount = points.length - rejected.length;
      return ok(rejected.length ? "Location points batch processed with rejected items" : "Location points received successfully", {
        trackingSessionId: String(session._id),
        sessionStatus: String(session.status || "").toLowerCase(),
        lateUpload: String(session.status).toUpperCase() === "COMPLETED",
        sessionEndedAt: session.endedAt ?? null,
        receivedCount: points.length,
        acceptedCount,
        insertedCount,
        duplicateCount: Math.max(0, acceptedCount - insertedCount),
        rejectedCount: rejected.length,
        rejected,
        latestCapturedAt: newestCapturedAt,
      });
    } catch (error: any) {
      return fail("Unable to save location points", 500, [error.message]);
    }
  }

  async ingestTrackingEvents(employeeId: string, body: any) {
    try {
      if (!validId(employeeId)) return fail("Authenticated employee ID is invalid", 401);
      const { sessionId, events } = body || {};
      if (!validId(sessionId)) return fail("Provide a valid trackingSessionId");
      if (!Array.isArray(events) || events.length < 1 || events.length > 500) {
        return fail("events must contain between 1 and 500 tracking events");
      }

      // A COMPLETED session remains an upload target for offline events captured
      // before endedAt. The session itself is never reopened by late ingestion.
      const session: any = await AttendanceTrackingSessionModel.findOne({
        _id: new mongoose.Types.ObjectId(sessionId),
        employeeId: new mongoose.Types.ObjectId(employeeId),
      }).lean();
      if (!session) return fail("Tracking session was not found for this employee", 404);

      const receivedAt = Date.now();
      const eventIds = new Set<string>();
      const documents: any[] = [];
      const rejected: Array<{ index: number; eventId: string | null; reason: string }> = [];

      const rejectEvent = (index: number, eventId: string | null, reason: string) => {
        rejected.push({ index, eventId, reason });
      };

      for (let index = 0; index < events.length; index += 1) {
        const event = events[index];
        if (!event || typeof event !== "object" || Array.isArray(event)) {
          rejectEvent(index, null, `events[${index}] must be an object`);
          continue;
        }

        const eventId = typeof event.eventId === "string" ? event.eventId.trim() : "";
        if (!eventId || eventId.length > 100) {
          rejectEvent(index, eventId || null, `events[${index}].eventId is required as a string and must be at most 100 characters`);
          continue;
        }
        // Duplicate queue entries are safe: first valid event wins. The
        // trackingSessionId + eventId unique index protects cross-request retries.
        if (eventIds.has(eventId)) continue;

        const eventType = String(event.eventType || "").trim().toUpperCase();
        const actionInput = String(event.action || "").trim().toUpperCase();
        const allowedActions: Record<string, string[]> = {
          VISIT: ["ARRIVE", "DEPART"],
          SPOT: ["MARK"],
          TRIP: ["START", "END"],
          HEARTBEAT: ["PING"],
        };
        if (!Object.prototype.hasOwnProperty.call(allowedActions, eventType)) {
          rejectEvent(index, eventId, `events[${index}].eventType must be visit, spot, trip or heartbeat`);
          continue;
        }
        const action = actionInput || (eventType === "SPOT" ? "MARK" : eventType === "HEARTBEAT" ? "PING" : "");
        if (!allowedActions[eventType].includes(action)) {
          rejectEvent(index, eventId, `events[${index}].action is invalid for ${eventType.toLowerCase()}`);
          continue;
        }

        const occurredAt = parseTimestamp(event.occurredAt);
        if (!occurredAt) {
          rejectEvent(index, eventId, `events[${index}].occurredAt must be Unix milliseconds or an ISO-8601 timestamp`);
          continue;
        }
        const timeError = getTrackingUploadWindowError(session, occurredAt, `events[${index}]`);
        if (timeError) {
          rejectEvent(index, eventId, timeError);
          continue;
        }

        const location = parseCoordinatePair(event.latitude, event.longitude);
        if (!location.valid) {
          rejectEvent(index, eventId, `events[${index}]: ${location.message}`);
          continue;
        }
        if (eventType === "SPOT" && !location.location) {
          rejectEvent(index, eventId, `events[${index}] of type spot requires latitude and longitude`);
          continue;
        }

        const tripId = typeof event.tripId === "string" ? event.tripId.trim() : undefined;
        const visitId = typeof event.visitId === "string" ? event.visitId.trim() : undefined;
        if (eventType === "TRIP" && (!tripId || tripId.length > 100)) {
          rejectEvent(index, eventId, `events[${index}].tripId is required for trip events`);
          continue;
        }
        if (eventType === "VISIT" && (!visitId || visitId.length > 100)) {
          rejectEvent(index, eventId, `events[${index}].visitId is required for visit events`);
          continue;
        }

        if (event.batteryPercent === "") {
          rejectEvent(index, eventId, `events[${index}].batteryPercent must be numeric`);
          continue;
        }
        const batteryPercent = event.batteryPercent === undefined || event.batteryPercent === null
          ? undefined : Number(event.batteryPercent);
        if (batteryPercent !== undefined && (!Number.isFinite(batteryPercent) || batteryPercent < 0 || batteryPercent > 100)) {
          rejectEvent(index, eventId, `events[${index}].batteryPercent must be between 0 and 100`);
          continue;
        }

        const optionalTexts = [
          ["placeId", event.placeId, 150],
          ["placeName", event.placeName, 200],
          ["label", event.label, 200],
          ["networkType", event.networkType, 40],
        ] as const;
        let textError: string | null = null;
        for (const [field, value, maxLength] of optionalTexts) {
          if (value !== undefined && value !== null &&
              (typeof value !== "string" || value.trim().length > maxLength)) {
            textError = `events[${index}].${field} must be a string of at most ${maxLength} characters`;
            break;
          }
        }
        if (textError) {
          rejectEvent(index, eventId, textError);
          continue;
        }

        eventIds.add(eventId);
        documents.push({
          employeeId: new mongoose.Types.ObjectId(employeeId),
          trackingSessionId: session._id,
          attendanceDateKey: session.attendanceDateKey,
          eventId,
          eventType,
          action,
          occurredAt,
          receivedAt,
          ...(location.location ? { location: location.location } : {}),
          ...(tripId ? { tripId } : {}),
          ...(visitId ? { visitId } : {}),
          ...(typeof event.placeId === "string" && event.placeId.trim() ? { placeId: event.placeId.trim() } : {}),
          ...(typeof event.placeName === "string" && event.placeName.trim() ? { placeName: event.placeName.trim() } : {}),
          ...(typeof event.label === "string" && event.label.trim() ? { label: event.label.trim() } : {}),
          ...(batteryPercent !== undefined ? { batteryPercent } : {}),
          ...(typeof event.networkType === "string" && event.networkType.trim() ? { networkType: event.networkType.trim() } : {}),
        });
      }

      const existingEventRows: any[] = documents.length
        ? await AttendanceTrackingEventModel.find({
            trackingSessionId: session._id,
            eventId: { $in: documents.map((item) => item.eventId) },
          }).select("eventId").lean()
        : [];
      const existingEventIds = new Set(existingEventRows.map((item) => String(item.eventId)));
      const newDocuments = documents.filter((item) => !existingEventIds.has(item.eventId));
      let insertedCount = 0;
      if (newDocuments.length) {
        const operations = newDocuments.map((document) => ({
          updateOne: {
            filter: { trackingSessionId: session._id, eventId: document.eventId },
            update: { $setOnInsert: document },
            upsert: true,
          },
        }));
        try {
          const result: any = await AttendanceTrackingEventModel.bulkWrite(operations, { ordered: false });
          insertedCount = Number(result.upsertedCount || 0);
        } catch (error: any) {
          if (error?.code !== 11000 && !error?.writeErrors?.every((item: any) => item?.code === 11000)) throw error;
          const persistedRows: any[] = await AttendanceTrackingEventModel.find({
            trackingSessionId: session._id,
            eventId: { $in: newDocuments.map((item) => item.eventId) },
          }).select("eventId").lean();
          const persistedIds = new Set(persistedRows.map((item) => String(item.eventId)));
          insertedCount = newDocuments.filter((item) => persistedIds.has(item.eventId)).length;
        }
      }

      const newestOccurredAt = documents.length
        ? Math.max(...documents.map((item) => item.occurredAt))
        : null;
      if (newestOccurredAt !== null) {
        await AttendanceTrackingSessionModel.updateOne(
          { _id: session._id },
          { $max: { lastEventAt: newestOccurredAt } }
        );
      }

      const acceptedCount = events.length - rejected.length;
      return ok(rejected.length ? "Tracking events batch processed with rejected items" : "Tracking events received successfully", {
        trackingSessionId: String(session._id),
        sessionStatus: String(session.status || "").toLowerCase(),
        lateUpload: String(session.status).toUpperCase() === "COMPLETED",
        sessionEndedAt: session.endedAt ?? null,
        receivedCount: events.length,
        acceptedCount,
        insertedCount,
        duplicateCount: Math.max(0, acceptedCount - insertedCount),
        rejectedCount: rejected.length,
        rejected,
        latestOccurredAt: newestOccurredAt,
      });
    } catch (error: any) {
      return fail("Unable to save tracking events", 500, [error.message]);
    }
  }

  async getAdminDayHistory(employeeIdInput: unknown, dateKeyInput: unknown) {
    try {
      if (!validId(employeeIdInput)) return fail("Provide a valid employeeId");
      const dateKey = String(dateKeyInput || "");
      if (!isValidDateKey(dateKey)) return fail("Provide a valid dateKey in YYYY-MM-DD format");

      const employeeObjectId = new mongoose.Types.ObjectId(employeeIdInput);
      const employee: any = await UserSchema.findOne({
        _id: employeeObjectId,
        role: "User",
        s_delete: { $ne: 1 },
      }).select("_id name employeeCode image").lean();
      if (!employee) return fail("Active employee was not found", 404);

      const [attendance, sessions]: [any, any[]] = await Promise.all([
        AttendanceModel.findOne({ employeeId: employeeObjectId, dateKey })
          .select("sessions currentStatus")
          .lean(),
        AttendanceTrackingSessionModel.find({
          employeeId: employee._id,
          attendanceDateKey: dateKey,
        }).sort({ startedAt: 1 }).lean(),
      ]);

      const sessionIds = sessions.map((session: any) => session._id);
      const [events, locationPoints]: [any[], any[]] = await Promise.all([
        sessionIds.length
          ? AttendanceTrackingEventModel.find({ trackingSessionId: { $in: sessionIds } })
              .sort({ occurredAt: 1, _id: 1 }).lean()
          : Promise.resolve([]),
        sessionIds.length
          ? AttendanceLocationPointModel.find({ trackingSessionId: { $in: sessionIds } })
              .sort({ capturedAt: 1, _id: 1 }).lean()
          : Promise.resolve([]),
      ]);

      const sessionById = new Map<string, any>(
        sessions.map((session: any) => [String(session._id), session] as [string, any])
      );
      const eventsBySession = new Map<string, any[]>();
      const pointsBySession = new Map<string, any[]>();
      for (const event of events) {
        const key = String(event.trackingSessionId);
        const rows = eventsBySession.get(key) || [];
        rows.push(event);
        eventsBySession.set(key, rows);
      }
      for (const point of locationPoints) {
        const key = String(point.trackingSessionId);
        const rows = pointsBySession.get(key) || [];
        rows.push(point);
        pointsBySession.set(key, rows);
      }

      const lastSeenBySession = new Map<string, number>();
      for (const session of sessions) {
        const sessionId = String(session._id);
        const sessionEvents = eventsBySession.get(sessionId) || [];
        const sessionPoints = pointsBySession.get(sessionId) || [];
        const heartbeatAt = maxTimestamp(
          ...sessionEvents
            .filter((event: any) => String(event.eventType).toUpperCase() === "HEARTBEAT")
            .map((event: any) => Number(event.occurredAt))
        );
        const lastPointAt = maxTimestamp(...sessionPoints.map((point: any) => Number(point.capturedAt)));
        const lastEventAt = maxTimestamp(...sessionEvents.map((event: any) => Number(event.occurredAt)));
        const lastSeenAt = maxTimestamp(
          heartbeatAt,
          lastPointAt,
          lastEventAt,
          session.lastPointAt,
          session.lastEventAt,
        );
        if (lastSeenAt !== null) lastSeenBySession.set(sessionId, lastSeenAt);
      }

      const pairTrackingEvents = (
        eventType: "TRIP" | "VISIT",
        idField: "tripId" | "visitId",
        startAction: "START" | "ARRIVE",
        endAction: "END" | "DEPART",
      ) => {
        const groups = new Map<string, { id: string; sessionId: string; start?: any; end?: any }>();
        for (const event of events) {
          if (String(event.eventType).toUpperCase() !== eventType || !event[idField]) continue;
          const sessionId = String(event.trackingSessionId);
          const id = String(event[idField]);
          const key = `${sessionId}:${id}`;
          const group = groups.get(key) || { id, sessionId };
          const action = String(event.action).toUpperCase();
          if (action === startAction && (!group.start || Number(event.occurredAt) < Number(group.start.occurredAt))) {
            group.start = event;
          }
          if (action === endAction && (!group.end || Number(event.occurredAt) > Number(group.end.occurredAt))) {
            group.end = event;
          }
          groups.set(key, group);
        }
        return [...groups.values()].filter((group) => Boolean(group.start));
      };

      const tripPairs = pairTrackingEvents("TRIP", "tripId", "START", "END");
      const visitPairs = pairTrackingEvents("VISIT", "visitId", "ARRIVE", "DEPART");

      const buildTripCard = (pair: any) => {
        const session = sessionById.get(pair.sessionId);
        const sessionIsActive = String(session?.status).toUpperCase() === "ACTIVE";
        const startTime = Number(pair.start.occurredAt);
        const explicitEndTime = pair.end ? Number(pair.end.occurredAt) : null;
        const effectiveEndTime = explicitEndTime ?? (
          sessionIsActive
            ? lastSeenBySession.get(pair.sessionId) ?? startTime
            : maxTimestamp(session?.endedAt, lastSeenBySession.get(pair.sessionId), startTime)
        );
        const isOngoing = !pair.end && sessionIsActive;

        const tripLocationPoints = (pointsBySession.get(pair.sessionId) || [])
          .filter((point: any) => Number(point.capturedAt) >= startTime &&
            (effectiveEndTime === null || Number(point.capturedAt) <= effectiveEndTime))
          .map((point: any) => ({
            at: Number(point.capturedAt),
            coordinate: toRouteCoordinate(point.location),
          }))
          .filter((item: any) => Boolean(item.coordinate));

        const routeEntries: Array<{ at: number; coordinate: { lat: number; lng: number } }> = [];
        const startCoordinate = toRouteCoordinate(pair.start.location);
        const endCoordinate = toRouteCoordinate(pair.end?.location);
        if (startCoordinate) routeEntries.push({ at: startTime, coordinate: startCoordinate });
        routeEntries.push(...tripLocationPoints);
        if (endCoordinate && effectiveEndTime !== null) {
          routeEntries.push({ at: effectiveEndTime, coordinate: endCoordinate });
        }
        routeEntries.sort((a, b) => a.at - b.at);

        const routePoints: Array<{ lat: number; lng: number }> = [];
        for (const entry of routeEntries) {
          const previous = routePoints[routePoints.length - 1];
          if (!previous || previous.lat !== entry.coordinate.lat || previous.lng !== entry.coordinate.lng) {
            routePoints.push(entry.coordinate);
          }
        }

        const startLabel = pair.start.placeName || pair.start.label || "Start";
        const endLabel = pair.end?.placeName || pair.end?.label || (isOngoing ? "Current Location" : "Destination");
        const durationEnd = effectiveEndTime ?? startTime;
        return {
          cardId: `trip-${pair.id}`,
          cardType: "trip",
          tripId: pair.id,
          title: `${startLabel} → ${endLabel}`,
          startTime,
          endTime: explicitEndTime ?? (sessionIsActive ? null : effectiveEndTime),
          durationMinutes: durationInMinutes(startTime, durationEnd),
          distanceMeters: routeDistanceMeters(routePoints),
          isOngoing,
          routePoints,
          _sessionId: pair.sessionId,
        };
      };

      const buildVisitCard = (pair: any) => {
        const session = sessionById.get(pair.sessionId);
        const sessionIsActive = String(session?.status).toUpperCase() === "ACTIVE";
        const arrivalTime = Number(pair.start.occurredAt);
        const explicitDepartureTime = pair.end ? Number(pair.end.occurredAt) : null;
        const effectiveEndTime = explicitDepartureTime ?? (
          sessionIsActive
            ? lastSeenBySession.get(pair.sessionId) ?? arrivalTime
            : maxTimestamp(session?.endedAt, lastSeenBySession.get(pair.sessionId), arrivalTime)
        );
        const isOngoing = !pair.end && sessionIsActive;
        const visitPoints = (pointsBySession.get(pair.sessionId) || [])
          .filter((point: any) => Number(point.capturedAt) >= arrivalTime &&
            (effectiveEndTime === null || Number(point.capturedAt) <= effectiveEndTime))
          .sort((a: any, b: any) => Number(a.capturedAt) - Number(b.capturedAt));
        const latestVisitPoint = visitPoints[visitPoints.length - 1];
        const latestVisitEvent = (eventsBySession.get(pair.sessionId) || [])
          .filter((event: any) => Number(event.occurredAt) >= arrivalTime &&
            (effectiveEndTime === null || Number(event.occurredAt) <= effectiveEndTime) &&
            (event.placeName || event.label || event.location))
          .slice(-1)[0];
        const location = latestVisitPoint?.location || latestVisitEvent?.location || pair.start.location;
        const address = pair.start.placeName || pair.start.label ||
          latestVisitEvent?.placeName || latestVisitEvent?.label || null;
        const heartbeatTimes = (eventsBySession.get(pair.sessionId) || [])
          .filter((event: any) => String(event.eventType).toUpperCase() === "HEARTBEAT" &&
            Number(event.occurredAt) >= arrivalTime &&
            (effectiveEndTime === null || Number(event.occurredAt) <= effectiveEndTime))
          .map((event: any) => Number(event.occurredAt));
        const lastHeartbeatAt = maxTimestamp(...heartbeatTimes);
        const coordinates = toLocationResponse(location);

        return {
          cardId: `visit-${pair.id}`,
          cardType: "visit",
          visitId: pair.id,
          title: isOngoing ? "Currently Here" : (address || "Visit"),
          arrivalTime,
          departureTime: explicitDepartureTime ?? (sessionIsActive ? null : effectiveEndTime),
          durationMinutes: durationInMinutes(arrivalTime, effectiveEndTime ?? arrivalTime),
          latitude: coordinates?.latitude ?? null,
          longitude: coordinates?.longitude ?? null,
          address,
          lastHeartbeatAt,
          isOngoing,
          _sessionId: pair.sessionId,
        };
      };

      const tripCards = tripPairs.map(buildTripCard);
      const visitCards = visitPairs.map(buildVisitCard);

      // A spot/mark event is a single location marker, not a duration-based
      // visit or trip. Return it as its own chronological timeline card.
      const spotCards = events
        .filter((event: any) =>
          String(event.eventType).toUpperCase() === "SPOT" &&
          String(event.action).toUpperCase() === "MARK" &&
          Number(event.occurredAt) > 0
        )
        .map((event: any) => {
          const coordinates = toLocationResponse(event.location);
          return {
            cardId: `spot-${String(event._id)}`,
            cardType: "spot",
            title: event.placeName || event.label || "Marked Location",
            occurredAt: Number(event.occurredAt),
            latitude: coordinates?.latitude ?? null,
            longitude: coordinates?.longitude ?? null,
          };
        });

      // Clock-in and clock-out are individual timeline events, matching the
      // Figma attendance timeline and keeping the Flutter card contract flat.
      const attendanceCards = (attendance?.sessions || []).flatMap((session: any) => {
        const cardsForSession: any[] = [];
        const clockInAt = Number(session.clockInAt);
        const toAttendanceCoordinates = (location: any) => ({
          latitude: location?.latitude !== undefined ? Number(location.latitude) : null,
          longitude: location?.longitude !== undefined ? Number(location.longitude) : null,
        });

        if (Number.isFinite(clockInAt) && clockInAt > 0) {
          const coordinates = toAttendanceCoordinates(session.clockInLocation);
          cardsForSession.push({
            cardId: `clock-in-${clockInAt}`,
            cardType: "clock_in",
            occurredAt: clockInAt,
            latitude: coordinates.latitude,
            longitude: coordinates.longitude,
          });
        }

        const clockOutAt = Number(session.clockOutAt);
        if (Number.isFinite(clockOutAt) && clockOutAt > 0) {
          const coordinates = toAttendanceCoordinates(session.clockOutLocation);
          cardsForSession.push({
            cardId: `clock-out-${clockOutAt}`,
            cardType: "clock_out",
            occurredAt: clockOutAt,
            latitude: coordinates.latitude,
            longitude: coordinates.longitude,
          });
        }

        return cardsForSession;
      });

      const cards: any[] = [
        ...attendanceCards,
        ...spotCards,
        ...tripCards.map(({ _sessionId, ...card }) => card),
        ...visitCards.map(({ _sessionId, ...card }) => card),
      ].sort((first: any, second: any) => {
        const firstAt = Number(first.timestamp ?? first.occurredAt ?? first.startTime ?? first.arrivalTime ?? 0);
        const secondAt = Number(second.timestamp ?? second.occurredAt ?? second.startTime ?? second.arrivalTime ?? 0);
        return firstAt - secondAt;
      });

      const totalVisitMinutes = visitCards.reduce((total, card) => total + card.durationMinutes, 0);
      const totalTravelMinutes = tripCards.reduce((total, card) => total + card.durationMinutes, 0);
      const totalTrackedMinutes = totalVisitMinutes + totalTravelMinutes;

      let totalDistanceMeters = 0;
      if (tripCards.length) {
        // Travel distance is the sum of the route geometry attached to trip cards.
        totalDistanceMeters = tripCards.reduce((total, card) => total + card.distanceMeters, 0);
      } else {
        // Keep useful distance totals for days where GPS samples exist but no trip was marked.
        for (const session of sessions) {
          const sessionPoints = (pointsBySession.get(String(session._id)) || [])
            .map((point: any) => toRouteCoordinate(point.location))
            .filter((point: any) => Boolean(point));
          totalDistanceMeters += routeDistanceMeters(sessionPoints);
        }
      }
      totalDistanceMeters = roundToOneDecimal(totalDistanceMeters);

      const activeSessions = sessions.filter((session: any) => String(session.status).toUpperCase() === "ACTIVE");
      const activeSession = activeSessions[activeSessions.length - 1] || null;
      const activeSessionId = activeSession ? String(activeSession._id) : null;
      const activeTrip = activeSessionId
        ? tripCards.filter((card) => card._sessionId === activeSessionId && card.isOngoing)
            .sort((a, b) => b.startTime - a.startTime)[0]
        : null;
      const activeVisit = activeSessionId
        ? visitCards.filter((card) => card._sessionId === activeSessionId && card.isOngoing)
            .sort((a, b) => b.arrivalTime - a.arrivalTime)[0]
        : null;

      let currentState = activeSession ? "tracking" : "not_tracking";
      let currentSince: number | null = activeSession ? Number(activeSession.startedAt) :
        maxTimestamp(...sessions.map((session: any) => session.endedAt));
      if (activeTrip && (!activeVisit || activeTrip.startTime > activeVisit.arrivalTime)) {
        currentState = "in_trip";
        currentSince = activeTrip.startTime;
      } else if (activeVisit) {
        currentState = "at_visit";
        currentSince = activeVisit.arrivalTime;
      }

      const latestPositionCandidates: Array<{
        at: number;
        latitude: number;
        longitude: number;
        address: string | null;
      }> = [];
      for (const event of events) {
        const coordinates = toLocationResponse(event.location);
        if (coordinates) {
          latestPositionCandidates.push({
            at: Number(event.occurredAt),
            ...coordinates,
            address: event.placeName || event.label || null,
          });
        }
      }
      for (const point of locationPoints) {
        const coordinates = toLocationResponse(point.location);
        if (coordinates) {
          latestPositionCandidates.push({
            at: Number(point.capturedAt),
            ...coordinates,
            address: null,
          });
        }
      }
      latestPositionCandidates.sort((a, b) => b.at - a.at);
      const latestPosition = latestPositionCandidates[0] || null;
      const latestSessionSeenAt = maxTimestamp(...sessions.map((session: any) =>
        lastSeenBySession.get(String(session._id))
      ));
      const currentVisitAddress = activeVisit?.address || null;
      const currentStatus = {
        state: currentState,
        since: currentSince,
        lastSeenAt: latestSessionSeenAt,
        latitude: activeVisit?.latitude ?? latestPosition?.latitude ?? null,
        longitude: activeVisit?.longitude ?? latestPosition?.longitude ?? null,
        address: currentVisitAddress || latestPosition?.address || null,
      };

      const data = {
        date: dateKey,
        emp_name: String(employee.name || ""),
        currentStatus,
        summary: {
          totalTrackedMinutes,
          totalVisitMinutes,
          totalTravelMinutes,
          totalDistanceMeters,
          visitCount: visitCards.length,
          tripCount: tripCards.length,
        },
        cards,
      };

      // This dashboard endpoint intentionally returns a single data object,
      // matching the admin day-history contract (not the standard data array).
      return { status: 1, data };
    } catch (error: any) {
      return fail("Unable to retrieve employee location tracking history", 500, [error.message]);
    }
  }

  async getAdminRoutePoints(sessionIdInput: unknown, tripIdInput: unknown, limitInput: unknown, cursorInput: unknown) {
    try {
      if (!validId(sessionIdInput)) return fail("Provide a valid trackingSessionId");
      const session: any = await AttendanceTrackingSessionModel.findById(sessionIdInput).lean();
      if (!session) return fail("Tracking session was not found", 404);

      const employee: any = await UserSchema.findOne({
        _id: session.employeeId,
        role: "User",
        s_delete: { $ne: 1 },
      }).select("_id name employeeCode").lean();
      if (!employee) return fail("Active employee was not found", 404);

      const limit = Math.min(1000, Math.max(1, Number(limitInput) || 500));
      const tripId = tripIdInput === undefined || tripIdInput === null || String(tripIdInput).trim() === ""
        ? null : String(tripIdInput).trim();
      if (tripId && tripId.length > 100) return fail("tripId must be at most 100 characters");
      const baseQuery: any = { trackingSessionId: session._id };
      let trip: any = null;

      if (tripId) {
        const tripEvents: any[] = await AttendanceTrackingEventModel.find({
          trackingSessionId: session._id,
          eventType: "TRIP",
          tripId,
        }).sort({ occurredAt: 1 }).lean();
        const startEvent = tripEvents.find((event) => event.action === "START");
        const endEvent = [...tripEvents].reverse().find((event) => event.action === "END");
        if (!startEvent) return fail("The requested tripId has no START event in this tracking session", 404);

        const toAt = endEvent?.occurredAt ?? session.endedAt ?? Date.now();
        baseQuery.capturedAt = { $gte: Number(startEvent.occurredAt), $lte: Number(toAt) };
        trip = {
          tripId,
          startedAt: startEvent.occurredAt,
          endedAt: endEvent?.occurredAt ?? null,
          status: endEvent ? "completed" : "in_progress",
          startLocation: toLocationResponse(startEvent.location),
          endLocation: toLocationResponse(endEvent?.location),
        };
      }

      const cursor = cursorInput ? decodeListCursor(cursorInput) : null;
      if (cursorInput && (!cursor || cursor.sessionId !== String(session._id) || (cursor.tripId || null) !== tripId ||
          !Number.isSafeInteger(Number(cursor.capturedAt)) || !validId(cursor.id))) {
        return fail("Invalid or mismatched route cursor");
      }

      const query: any = { ...baseQuery };
      if (cursor) {
        query.$and = [
          baseQuery.capturedAt ? { capturedAt: baseQuery.capturedAt } : {},
          {
            $or: [
              { capturedAt: { ...(baseQuery.capturedAt || {}), $gt: Number(cursor.capturedAt) } },
              { capturedAt: Number(cursor.capturedAt), _id: { $gt: new mongoose.Types.ObjectId(cursor.id) } },
            ],
          },
        ];
        delete query.capturedAt;
      }

      const [pointRows, totalPoints] = await Promise.all([
        AttendanceLocationPointModel.find(query)
          .sort({ capturedAt: 1, _id: 1 })
          .limit(limit + 1)
          .lean(),
        AttendanceLocationPointModel.countDocuments(baseQuery),
      ]);
      const hasNextPage = pointRows.length > limit;
      const page = pointRows.slice(0, limit);
      const last = page[page.length - 1];
      const nextCursor = hasNextPage && last
        ? encodeListCursor({
            sessionId: String(session._id),
            tripId,
            capturedAt: Number(last.capturedAt),
            id: String(last._id),
          })
        : null;

      return ok("Tracking route points fetched successfully", {
        employee: {
          employeeId: String(employee._id),
          name: employee.name,
          employeeCode: employee.employeeCode || null,
        },
        trackingSessionId: String(session._id),
        attendanceDateKey: session.attendanceDateKey,
        sessionStatus: String(session.status).toLowerCase(),
        trip,
        totalPoints,
        returnedPoints: page.length,
        points: page.map((point: any) => ({
          pointId: point.pointId,
          sequence: point.sequence ?? null,
          capturedAt: point.capturedAt,
          receivedAt: point.receivedAt,
          latitude: Number(point.location.coordinates[1]),
          longitude: Number(point.location.coordinates[0]),
          accuracyMeters: point.accuracyMeters ?? null,
          speedMps: point.speedMps ?? null,
          headingDegrees: point.headingDegrees ?? null,
        })),
        pagination: { limit, hasNextPage, nextCursor },
      });
    } catch (error: any) {
      return fail("Unable to retrieve tracking route points", 500, [error.message]);
    }
  }
}
