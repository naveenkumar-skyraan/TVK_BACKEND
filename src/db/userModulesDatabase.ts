import mongoose from "mongoose";
import { getIstDateKey } from "../helper/istDate.js";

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
        shiftEndTime: "21:00",
        priority: 0,
      },
    },
    { upsert: true, setDefaultsOnInsert: true }
  );
};

const migrateAttendancePoliciesToNineToNine = async (AttendancePolicyModel: mongoose.Model<any>): Promise<void> => {
  const effectiveFrom = getIstDateKey();
  const shiftStartTime = "09:00";
  const shiftEndTime = "21:00";

  const policies = await AttendancePolicyModel.find({})
    .sort({ scopeKey: 1, effectiveFrom: 1 })
    .lean() as any[];

  const policiesByScope = new Map<string, any[]>();
  for (const policy of policies) {
    const scopeKey = String(policy.scopeKey || "");
    if (!scopeKey) continue;

    const scopedPolicies = policiesByScope.get(scopeKey) || [];
    scopedPolicies.push(policy);
    policiesByScope.set(scopeKey, scopedPolicies);

    // Future-dated policies should also follow the new 09:00-21:00 schedule.
    // Past records are intentionally left unchanged for historical reporting.
    if (String(policy.effectiveFrom) > effectiveFrom &&
        (policy.shiftStartTime !== shiftStartTime || policy.shiftEndTime !== shiftEndTime)) {
      await AttendancePolicyModel.updateOne(
        { _id: policy._id },
        { $set: { shiftStartTime, shiftEndTime } }
      );
    }
  }

  for (const [scopeKey, scopedPolicies] of policiesByScope.entries()) {
    const currentPolicy = scopedPolicies
      .filter((policy) => String(policy.effectiveFrom) <= effectiveFrom)
      .sort((a, b) => String(b.effectiveFrom).localeCompare(String(a.effectiveFrom)))[0];

    if (!currentPolicy) continue;
    if (currentPolicy.shiftStartTime === shiftStartTime && currentPolicy.shiftEndTime === shiftEndTime) continue;

    if (String(currentPolicy.effectiveFrom) === effectiveFrom) {
      await AttendancePolicyModel.updateOne(
        { _id: currentPolicy._id },
        { $set: { shiftStartTime, shiftEndTime } }
      );
      continue;
    }

    // Add a new policy version effective today instead of rewriting past policy
    // history. This applies the 09:00-21:00 schedule to every existing scope.
    const nextPolicy: Record<string, any> = {
      scopeType: currentPolicy.scopeType,
      scopeKey,
      effectiveFrom,
      sundayOff: currentPolicy.sundayOff !== false,
      saturdayOffOccurrences: Array.isArray(currentPolicy.saturdayOffOccurrences)
        ? [...currentPolicy.saturdayOffOccurrences]
        : [1, 2, 3, 4, 5],
      shiftStartTime,
      shiftEndTime,
      priority: Number(currentPolicy.priority || 0),
    };
    if (currentPolicy.scopeId) nextPolicy.scopeId = currentPolicy.scopeId;

    try {
      await AttendancePolicyModel.updateOne(
        { scopeKey, effectiveFrom },
        { $set: nextPolicy },
        { upsert: true, setDefaultsOnInsert: true }
      );
    } catch (error: any) {
      if (error?.code !== 11000) throw error;
      await AttendancePolicyModel.updateOne(
        { scopeKey, effectiveFrom },
        { $set: { shiftStartTime, shiftEndTime } }
      );
    }
  }
};

export const initializeUserModulesDatabase = async (): Promise<void> => {
  if (mongoose.connection.readyState !== 1) {
    throw new Error("Attendance, Notes and Attendance Policies require the primary MongoDB connection to be ready");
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
    await migrateAttendancePoliciesToNineToNine(AttendancePolicyModel);

    userModulesDatabaseInitialized = true;
    
  })();

  try {
    await initializationPromise;
  } finally {
    initializationPromise = null;
  }
};
