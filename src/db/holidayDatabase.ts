import mongoose from "mongoose";

export let holidayDatabaseInitialized = false;
let initializationPromise: Promise<void> | null = null;

const ensureCollectionAndIndexes = async (model: mongoose.Model<any>): Promise<void> => {
  try {
    await model.createCollection();
  } catch (error: any) {
    if (error?.code !== 48 && error?.codeName !== "NamespaceExists") throw error;
  }

  // Older versions enforced one record per dateKey. Remove that legacy unique
  // index before creating the new non-unique indexes, otherwise the database
  // would still reject additional holidays for an already-used date.
  const existingIndexes = await model.collection.indexes();
  const legacyDateUniqueIndexes = existingIndexes.filter((index: any) =>
    index.unique === true &&
    Object.keys(index.key || {}).length === 1 &&
    index.key.dateKey === 1
  );
  for (const index of legacyDateUniqueIndexes) {
    if (index.name) await model.collection.dropIndex(index.name);
  }

  await model.createIndexes();
};

export const initializeHolidayDatabase = async (): Promise<void> => {
  if (mongoose.connection.readyState !== 1) {
    throw new Error("Holiday Admin requires the primary MongoDB connection to be ready");
  }
  if (holidayDatabaseInitialized) return;
  if (initializationPromise) return initializationPromise;

  initializationPromise = (async () => {
    const { HolidayCalendarDayModel } = await import("../model/holidayCalendarDay.schema.js");
    await ensureCollectionAndIndexes(HolidayCalendarDayModel);
    holidayDatabaseInitialized = true;
  })();

  try {
    await initializationPromise;
  } finally {
    initializationPromise = null;
  }
};
