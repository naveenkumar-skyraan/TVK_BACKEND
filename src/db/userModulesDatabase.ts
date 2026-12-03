import mongoose from "mongoose";

export let userModulesDatabaseInitialized = false;
let initializationPromise: Promise<void> | null = null;

const ensureCollectionAndIndexes = async (model: mongoose.Model<any>): Promise<void> => {
  try {
    await model.createCollection();
  } catch (error: any) {
    if (error?.code !== 48 && error?.codeName !== "NamespaceExists") throw error;
  }
  await model.createIndexes();
};

const seedGlobalAttendancePolicy = async (AttendancePolicyModel: mongoose.Model<any>): Promise<void> => {
  await AttendancePolicyModel.updateOne(
    { scopeKey: "GLOBAL", effectiveFrom: "2000-01-01" },
    {
      $setOnInsert: {
        scopeType: "GLOBAL",
        scopeKey: "GLOBAL",
        effectiveFrom: "2000-01-01",
        sundayOff: true,
        saturdayOffOccurrences: [1, 2, 3, 4, 5],
        shiftStartTime: "09:00",
        shiftEndTime: "18:00",
        priority: 0,
      },
    },
    { upsert: true, setDefaultsOnInsert: true }
  );
};

export const initializeUserModulesDatabase = async (): Promise<void> => {
  if (mongoose.connection.readyState !== 1 || mongoose.connection.name !== "tvk") {
    throw new Error("Attendance, Notes and Attendance Policies must use the active primary tvk database connection");
  }
  if (userModulesDatabaseInitialized) return;
  if (initializationPromise) return initializationPromise;

  initializationPromise = (async () => {
    const { AttendanceModel } = await import("../model/attendance.schema.js");
    const { NoteModel } = await import("../model/note.schema.js");
    const { AttendancePolicyModel } = await import("../model/attendancePolicy.schema.js");

    await ensureCollectionAndIndexes(AttendanceModel);
    await ensureCollectionAndIndexes(NoteModel);
    await ensureCollectionAndIndexes(AttendancePolicyModel);
    await seedGlobalAttendancePolicy(AttendancePolicyModel);

    userModulesDatabaseInitialized = true;
    
  })();

  try {
    await initializationPromise;
  } finally {
    initializationPromise = null;
  }
};
