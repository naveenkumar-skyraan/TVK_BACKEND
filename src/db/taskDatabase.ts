import mongoose from "mongoose";
import { taskDateToIstDateKey } from "../helper/istDate.js";

export let taskDatabaseInitialized = false;
let initializationPromise: Promise<void> | null = null;

const normalizeForComparison = (value: any): any => {
  if (Array.isArray(value)) {
    return value.map(normalizeForComparison);
  }

  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, normalizeForComparison(value[key])])
    );
  }

  return value;
};

const sameKeyPattern = (existingKey: Record<string, unknown>, desiredKey: Record<string, unknown>): boolean => {
  const existingEntries = Object.entries(existingKey ?? {});
  const desiredEntries = Object.entries(desiredKey ?? {});

  return (
    existingEntries.length === desiredEntries.length &&
    existingEntries.every(
      ([field, direction], index) =>
        desiredEntries[index]?.[0] === field && desiredEntries[index]?.[1] === direction
    )
  );
};

const sameIndexOptions = (existing: any, desired: any): boolean => {
  const booleanOptions = ["unique", "sparse", "hidden"];
  const valueOptions = [
    "expireAfterSeconds",
    "partialFilterExpression",
    "collation",
    "wildcardProjection",
  ];

  for (const option of booleanOptions) {
    if (Boolean(existing?.[option]) !== Boolean(desired?.[option])) {
      return false;
    }
  }

  for (const option of valueOptions) {
    const existingValue = normalizeForComparison(existing?.[option] ?? null);
    const desiredValue = normalizeForComparison(desired?.[option] ?? null);

    if (JSON.stringify(existingValue) !== JSON.stringify(desiredValue)) {
      return false;
    }
  }

  return true;
};


/**
 * Backfills normalized IST calendar-day keys for tasks created before these
 * fields were introduced. Cursor batching avoids loading the complete tasks
 * collection into application memory.
 */
const backfillTaskDateKeys = async (TaskModel: mongoose.Model<any>): Promise<void> => {
  const migrations = mongoose.connection.collection("tvk_module_migrations");
  const migrationId = "task_ist_date_keys_v1";
  const completed = await migrations.findOne({ _id: migrationId });
  if (completed) return;

  const cursor = TaskModel.find({
    $or: [
      { startDateKey: { $exists: false } },
      { endDateKey: { $exists: false } },
      { startDateKey: null },
      { endDateKey: null },
    ],
  })
    .select("_id startDate endDate")
    .lean()
    .cursor({ batchSize: 500 });

  let operations: any[] = [];
  let migrated = 0;
  let invalidTaskCount = 0;

  const flush = async (): Promise<void> => {
    if (!operations.length) return;
    await TaskModel.collection.bulkWrite(operations, { ordered: false });
    migrated += operations.length;
    operations = [];
  };

  for await (const task of cursor as any) {
    const startDateKey = taskDateToIstDateKey(task.startDate);
    const endDateKey = taskDateToIstDateKey(task.endDate);
    if (!startDateKey || !endDateKey) {
      invalidTaskCount += 1;
      
      continue;
    }

    operations.push({
      updateOne: {
        filter: { _id: task._id },
        update: { $set: { startDateKey, endDateKey } },
      },
    });

    if (operations.length >= 500) await flush();
  }

  await flush();
  if (invalidTaskCount > 0) {
    throw new Error(`Task date-key migration found ${invalidTaskCount} task(s) with invalid startDate/endDate. Correct those records and restart; the migration marker was not written.`);
  }

  try {
    await migrations.insertOne({
      _id: migrationId,
      completedAt: new Date(),
      migratedTaskCount: migrated,
    });
  } catch (error: any) {
    // Another application instance may have completed the same idempotent migration.
    if (error?.code !== 11000 && error?.codeName !== "DuplicateKey") throw error;
  }


};

const ensureCollectionExists = async (model: mongoose.Model<any>): Promise<void> => {
  try {
    await model.createCollection();
  } catch (error: any) {
    if (error?.code !== 48 && error?.codeName !== "NamespaceExists") throw error;
  }
};

const ensureCollection = async (model: mongoose.Model<any>): Promise<void> => {
  await ensureCollectionExists(model);

  // Reconcile indexes one at a time. Existing indexes with the same key pattern
  // but incompatible options are replaced; equivalent indexes are retained,
  // even when MongoDB assigned them a different name.
  const declaredIndexes = model.schema.indexes();

  for (const [keyPattern, desiredOptions] of declaredIndexes) {
    let existingIndexes = await model.collection.indexes();
    const sameKeyIndexes = existingIndexes.filter((index: any) =>
      sameKeyPattern(index.key ?? {}, keyPattern as Record<string, unknown>)
    );

    if (sameKeyIndexes.some((index: any) => sameIndexOptions(index, desiredOptions))) {
      continue;
    }

    for (const existingIndex of sameKeyIndexes) {
      if (!existingIndex.name || existingIndex.name === "_id_") {
        continue;
      }

      
      await model.collection.dropIndex(existingIndex.name);
    }

    try {
      await model.collection.createIndex(keyPattern as any, desiredOptions as any);
    } catch (error: any) {
      if (error?.code === 11000 || error?.codeName === "DuplicateKey") {
        const indexName = desiredOptions.name || JSON.stringify(keyPattern);
        throw new Error(
          `Cannot create task index ${indexName} on ${model.collection.collectionName}: existing documents violate its uniqueness constraint. Resolve duplicate records before restarting. Original error: ${error.message}`
        );
      }

      throw error;
    }
  }
};

export const initializeTaskDatabase = async (): Promise<void> => {
  if (mongoose.connection.readyState !== 1) {
    throw new Error("The primary TVK MongoDB connection is not ready");
  }

  if (mongoose.connection.name !== "tvk") {
    throw new Error(
      `Task collections must use the tvk database, but the active database is ${mongoose.connection.name || "unknown"}`
    );
  }

  if (taskDatabaseInitialized) return;
  if (initializationPromise) return initializationPromise;

  initializationPromise = (async () => {
    const { TaskModel } = await import("../model/task.schema.js");
    const { TaskAssignmentModel } = await import("../model/taskAssignment.schema.js");
    const { TaskSubmissionModel } = await import("../model/taskSubmission.schema.js");
    const { TaskNotificationModel } = await import("../model/taskNotification.schema.js");

    await ensureCollectionExists(TaskModel);
    await backfillTaskDateKeys(TaskModel);
    await ensureCollection(TaskModel);
    await ensureCollection(TaskAssignmentModel);
    await ensureCollection(TaskSubmissionModel);
    await ensureCollection(TaskNotificationModel);

    taskDatabaseInitialized = true;
    
  })();

  try {
    await initializationPromise;
  } finally {
    initializationPromise = null;
  }
};
