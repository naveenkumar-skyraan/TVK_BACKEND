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

const pairEvents = (
  events: any[],
  eventType: "trip" | "visit",
  idField: "tripId" | "visitId",
  startAction: "start" | "arrive",
  endAction: "end" | "depart"
) => {
  const grouped = new Map<string, { start?: any; end?: any }>();
  for (const event of events) {
    if (String(event.eventType || "").toLowerCase() !== eventType || !event[idField]) continue;
    const id = String(event[idField]);
    const current = grouped.get(id) || {};
    if (event.action === startAction && (!current.start || event.occurredAt < current.start.occurredAt)) current.start = event;
    if (event.action === endAction && (!current.end || event.occurredAt > current.end.occurredAt)) current.end = event;
    grouped.set(id, current);
  }

  return [...grouped.entries()]
    .map(([id, pair]) => {
      const start = pair.start;
      const end = pair.end;
      if (eventType === "trip") {
        return {
          tripId: id,
          startedAt: start?.occurredAt ?? null,
          endedAt: end?.occurredAt ?? null,
          status: end ? "COMPLETED" : start ? "IN_PROGRESS" : "INCOMPLETE",
          durationMilliseconds: start && end ? Math.max(0, end.occurredAt - start.occurredAt) : null,
          startLocation: toLocationResponse(start?.location),
          endLocation: toLocationResponse(end?.location),
        };
      }
      const event = start || end;
      return {
        visitId: id,
        placeId: event?.placeId || null,
        placeName: event?.placeName || null,
        arrivedAt: start?.occurredAt ?? null,
        departedAt: end?.occurredAt ?? null,
        status: end ? "COMPLETED" : start ? "PRESENT" : "INCOMPLETE",
        durationMilliseconds: start && end ? Math.max(0, end.occurredAt - start.occurredAt) : null,
        location: toLocationResponse(start?.location || end?.location),
      };
    })
    .sort((a: any, b: any) => Number(a.startedAt ?? a.arrivedAt ?? 0) - Number(b.startedAt ?? b.arrivedAt ?? 0));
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

      const session: any = await AttendanceTrackingSessionModel.findOne({
        _id: new mongoose.Types.ObjectId(sessionId),
        employeeId: new mongoose.Types.ObjectId(employeeId),
      }).lean();
      if (!session) return fail("Tracking session was not found for this employee", 404);

      const receivedAt = Date.now();
      const pointIds = new Set<string>();
      const documents: any[] = [];
      for (let index = 0; index < points.length; index += 1) {
        const point = points[index];
        if (!point || typeof point !== "object" || Array.isArray(point)) return fail(`points[${index}] must be an object`);

        const pointId = typeof point.pointId === "string" ? point.pointId.trim() : "";
        if (!pointId || pointId.length > 100) return fail(`points[${index}].pointId is required as a string and must be at most 100 characters`);
        if (pointIds.has(pointId)) return fail(`Duplicate pointId "${pointId}" exists in this batch`);
        pointIds.add(pointId);

        const capturedAt = parseTimestamp(point.capturedAt);
        if (!capturedAt) return fail(`points[${index}].capturedAt must be Unix milliseconds or an ISO-8601 timestamp`);
        if (capturedAt < Number(session.startedAt) - 120_000) {
          return fail(`points[${index}] was captured before this tracking session started`);
        }
        if (session.endedAt && capturedAt > Number(session.endedAt)) {
          return fail(`points[${index}] was captured after the tracking session ended`);
        }

        const location = parseCoordinatePair(point.latitude, point.longitude);
        if (!location.valid || !location.location) return fail(`points[${index}]: ${location.valid ? "latitude and longitude are required" : location.message}`);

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
        if (!sequence.valid) return fail(sequence.message);
        if (!accuracy.valid) return fail(accuracy.message);
        if (!speed.valid) return fail(speed.message);
        if (!heading.valid) return fail(heading.message);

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

      const existingPointRows: any[] = await AttendanceLocationPointModel.find({
        trackingSessionId: session._id,
        pointId: { $in: documents.map((item) => item.pointId) },
      }).select("pointId").lean();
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
          // A concurrent retry can win the unique-key race. Count only records
          // that appeared after the pre-check, so the session counter stays sound.
          if (error?.code !== 11000 && !error?.writeErrors?.every((item: any) => item?.code === 11000)) throw error;
          insertedCount = 0; // A concurrent request may have inserted part or all of this batch. The route data remains idempotently stored; counters are computed from MongoDB on reads.
        }
      }

      const newestCapturedAt = Math.max(...documents.map((item) => item.capturedAt));
      await AttendanceTrackingSessionModel.updateOne(
        { _id: session._id },
        { $max: { lastPointAt: newestCapturedAt } }
      );

      return ok("Location points received successfully", {
        trackingSessionId: String(session._id),
        receivedCount: documents.length,
        insertedCount,
        duplicateCount: Math.max(0, documents.length - insertedCount),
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

      const session: any = await AttendanceTrackingSessionModel.findOne({
        _id: new mongoose.Types.ObjectId(sessionId),
        employeeId: new mongoose.Types.ObjectId(employeeId),
      }).lean();
      if (!session) return fail("Tracking session was not found for this employee", 404);

      const receivedAt = Date.now();
      const eventIds = new Set<string>();
      const documents: any[] = [];
      for (let index = 0; index < events.length; index += 1) {
        const event = events[index];
        if (!event || typeof event !== "object" || Array.isArray(event)) return fail(`events[${index}] must be an object`);

        const eventId = typeof event.eventId === "string" ? event.eventId.trim() : "";
        if (!eventId || eventId.length > 100) return fail(`events[${index}].eventId is required as a string and must be at most 100 characters`);
        if (eventIds.has(eventId)) return fail(`Duplicate eventId "${eventId}" exists in this batch`);
        eventIds.add(eventId);

        const eventType = String(event.eventType || "").trim().toUpperCase();
        const actionInput = String(event.action || "").trim().toUpperCase();
        const allowedActions: Record<string, string[]> = {
          VISIT: ["ARRIVE", "DEPART"],
          SPOT: ["MARK"],
          TRIP: ["START", "END"],
          HEARTBEAT: ["PING"],
        };
        if (!Object.prototype.hasOwnProperty.call(allowedActions, eventType)) {
          return fail(`events[${index}].eventType must be visit, spot, trip or heartbeat`);
        }
        const action = actionInput || (eventType === "SPOT" ? "MARK" : eventType === "HEARTBEAT" ? "PING" : "");
        if (!allowedActions[eventType].includes(action)) {
          return fail(`events[${index}].action is invalid for ${eventType.toLowerCase()}`);
        }

        const occurredAt = parseTimestamp(event.occurredAt);
        if (!occurredAt) return fail(`events[${index}].occurredAt must be Unix milliseconds or an ISO-8601 timestamp`);
        if (occurredAt < Number(session.startedAt) - 120_000) {
          return fail(`events[${index}] occurred before this tracking session started`);
        }
        if (session.endedAt && occurredAt > Number(session.endedAt)) {
          return fail(`events[${index}] occurred after the tracking session ended`);
        }

        const location = parseCoordinatePair(event.latitude, event.longitude);
        if (!location.valid) return fail(`events[${index}]: ${location.message}`);
        if (eventType === "SPOT" && !location.location) {
          return fail(`events[${index}] of type spot requires latitude and longitude`);
        }

        const tripId = typeof event.tripId === "string" ? event.tripId.trim() : undefined;
        const visitId = typeof event.visitId === "string" ? event.visitId.trim() : undefined;
        if (eventType === "TRIP" && (!tripId || tripId.length > 100)) {
          return fail(`events[${index}].tripId is required for trip events`);
        }
        if (eventType === "VISIT" && (!visitId || visitId.length > 100)) {
          return fail(`events[${index}].visitId is required for visit events`);
        }

        if (event.batteryPercent === "") return fail(`events[${index}].batteryPercent must be numeric`);
        const batteryPercent = event.batteryPercent === undefined || event.batteryPercent === null
          ? undefined : Number(event.batteryPercent);
        if (batteryPercent !== undefined && (!Number.isFinite(batteryPercent) || batteryPercent < 0 || batteryPercent > 100)) {
          return fail(`events[${index}].batteryPercent must be between 0 and 100`);
        }

        const optionalTexts = [
          ["placeId", event.placeId, 150],
          ["placeName", event.placeName, 200],
          ["label", event.label, 200],
          ["networkType", event.networkType, 40],
        ] as const;
        for (const [field, value, maxLength] of optionalTexts) {
          if (value !== undefined && value !== null &&
              (typeof value !== "string" || value.trim().length > maxLength)) {
            return fail(`events[${index}].${field} must be a string of at most ${maxLength} characters`);
          }
        }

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

      const existingEventRows: any[] = await AttendanceTrackingEventModel.find({
        trackingSessionId: session._id,
        eventId: { $in: documents.map((item) => item.eventId) },
      }).select("eventId").lean();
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
          insertedCount = 0; // Concurrent retry; final event counts are read directly from MongoDB.
        }
      }

      const newestOccurredAt = Math.max(...documents.map((item) => item.occurredAt));
      await AttendanceTrackingSessionModel.updateOne(
        { _id: session._id },
        { $max: { lastEventAt: newestOccurredAt } }
      );

      return ok("Tracking events received successfully", {
        trackingSessionId: String(session._id),
        receivedCount: documents.length,
        insertedCount,
        duplicateCount: Math.max(0, documents.length - insertedCount),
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

      const employee: any = await UserSchema.findOne({
        _id: new mongoose.Types.ObjectId(employeeIdInput),
        role: "User",
        s_delete: { $ne: 1 },
      }).select("_id name employeeCode image").lean();
      if (!employee) return fail("Active employee was not found", 404);

      const sessions: any[] = await AttendanceTrackingSessionModel.find({
        employeeId: employee._id,
        attendanceDateKey: dateKey,
      }).sort({ startedAt: 1 }).lean();

      if (!sessions.length) {
        return ok("No location tracking history found for this employee and date", {
          employee: {
            employeeId: String(employee._id),
            name: employee.name,
            employeeCode: employee.employeeCode || null,
            image: employee.image || null,
          },
          dateKey,
          trackingSessions: [],
          timeline: [],
          trips: [],
          visits: [],
          spots: [],
          events: [],
        });
      }

      const sessionIds = sessions.map((session) => session._id);
      const [events, eventSummaries, pointSummaries] = await Promise.all([
        AttendanceTrackingEventModel.find({ trackingSessionId: { $in: sessionIds }, eventType: { $ne: "HEARTBEAT" } })
          .sort({ occurredAt: 1, _id: 1 }).lean(),
        AttendanceTrackingEventModel.aggregate([
          { $match: { trackingSessionId: { $in: sessionIds } } },
          {
            $group: {
              _id: "$trackingSessionId",
              eventCount: { $sum: 1 },
              heartbeatCount: { $sum: { $cond: [{ $eq: ["$eventType", "HEARTBEAT"] }, 1, 0] } },
              lastHeartbeatAt: {
                $max: { $cond: [{ $eq: ["$eventType", "HEARTBEAT"] }, "$occurredAt", null] },
              },
            },
          },
        ]),
        AttendanceLocationPointModel.aggregate([
          { $match: { trackingSessionId: { $in: sessionIds } } },
          { $group: { _id: "$trackingSessionId", pointCount: { $sum: 1 } } },
        ]),
      ]);

      const eventRows = events.map((event: any) => ({
        eventId: event.eventId,
        trackingSessionId: String(event.trackingSessionId),
        eventType: event.eventType.toLowerCase(),
        action: event.action.toLowerCase(),
        occurredAt: event.occurredAt,
        location: toLocationResponse(event.location),
        tripId: event.tripId || null,
        visitId: event.visitId || null,
        placeId: event.placeId || null,
        placeName: event.placeName || null,
        label: event.label || null,
      }));

      const eventSummaryMap = new Map<string, { eventCount: number; heartbeatCount: number; lastHeartbeatAt: number | null }>(
        eventSummaries.map((item: any) => [
          String(item._id),
          {
            eventCount: Number(item.eventCount || 0),
            heartbeatCount: Number(item.heartbeatCount || 0),
            lastHeartbeatAt: item.lastHeartbeatAt ?? null,
          },
        ] as [string, { eventCount: number; heartbeatCount: number; lastHeartbeatAt: number | null }])
      );
      const pointCountMap = new Map<string, number>(
        pointSummaries.map((item: any) => [String(item._id), Number(item.pointCount || 0)] as [string, number])
      );

      const trackingSessions = sessions.map((session: any) => {
        const eventSummary = eventSummaryMap.get(String(session._id)) || {
          eventCount: 0,
          heartbeatCount: 0,
          lastHeartbeatAt: null,
        };
        return {
          trackingSessionId: String(session._id),
          attendanceDateKey: session.attendanceDateKey,
          startedAt: session.startedAt,
          endedAt: session.endedAt ?? null,
          status: session.status.toLowerCase(),
          endReason: session.endReason ? String(session.endReason).toLowerCase() : null,
          pointCount: pointCountMap.get(String(session._id)) || 0,
          eventCount: eventSummary.eventCount,
          lastPointAt: session.lastPointAt ?? null,
          lastEventAt: session.lastEventAt ?? null,
          trackingHealth: {
            heartbeatCount: eventSummary.heartbeatCount,
            lastHeartbeatAt: eventSummary.lastHeartbeatAt,
          },
        };
      });

      const trips = pairEvents(eventRows, "trip", "tripId", "start", "end");
      const visits = pairEvents(eventRows, "visit", "visitId", "arrive", "depart");
      const spots = eventRows.filter((event: any) => event.eventType === "spot");
      const timeline = [
        ...trips.map((trip: any) => ({ type: "trip", timestamp: trip.startedAt, ...trip })),
        ...visits.map((visit: any) => ({ type: "visit", timestamp: visit.arrivedAt, ...visit })),
        ...spots.map((spot: any) => ({ type: "spot", timestamp: spot.occurredAt, ...spot })),
      ].sort((a: any, b: any) => Number(a.timestamp || 0) - Number(b.timestamp || 0));

      return ok("Employee location tracking history fetched successfully", {
        employee: {
          employeeId: String(employee._id),
          name: employee.name,
          employeeCode: employee.employeeCode || null,
          image: employee.image || null,
        },
        dateKey,
        trackingSessions,
        timeline,
        trips,
        visits,
        spots,
        events: eventRows,
      });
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
