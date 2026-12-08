import mongoose from "mongoose";

export let attendanceTrackingDatabaseInitialized = false;
let initializationPromise: Promise<void> | null = null;

const ensureCollectionAndIndexes = async (model: mongoose.Model<any>): Promise<void> => {
  try {
    await model.createCollection();
  } catch (error: any) {
    if (error?.code !== 48 && error?.codeName !== "NamespaceExists") throw error;
  }
  await model.createIndexes();
};

export const initializeAttendanceTrackingDatabase = async (): Promise<void> => {
  if (mongoose.connection.readyState !== 1) {
    throw new Error("Attendance location tracking requires the primary MongoDB connection to be ready");
  }
  if (attendanceTrackingDatabaseInitialized) return;
  if (initializationPromise) return initializationPromise;

  initializationPromise = (async () => {
    const { AttendanceTrackingSessionModel } = await import("../model/attendanceTrackingSession.schema.js");
    const { AttendanceLocationPointModel } = await import("../model/attendanceLocationPoint.schema.js");
    const { AttendanceTrackingEventModel } = await import("../model/attendanceTrackingEvent.schema.js");

    await ensureCollectionAndIndexes(AttendanceTrackingSessionModel);
    await ensureCollectionAndIndexes(AttendanceLocationPointModel);
    await ensureCollectionAndIndexes(AttendanceTrackingEventModel);

    attendanceTrackingDatabaseInitialized = true;
  })();

  try {
    await initializationPromise;
  } finally {
    initializationPromise = null;
  }
};
