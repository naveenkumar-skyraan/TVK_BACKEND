import mongoose from "mongoose";

export let holidayDatabaseInitialized = false;
let initializationPromise: Promise<void> | null = null;

type RawHolidayDay = Record<string, any>;

const asObjectId = (value: any): mongoose.Types.ObjectId => {
  if (value && mongoose.isValidObjectId(value)) return new mongoose.Types.ObjectId(value);
  return new mongoose.Types.ObjectId();
};

const mergeLegacyHolidayDocuments = async (collection: any): Promise<void> => {
  const documents: RawHolidayDay[] = await collection
    .find({})
    .sort({ dateKey: 1, _id: 1 })
    .toArray();

  const invalidDocuments = documents.filter((document) =>
    typeof document.dateKey !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(document.dateKey),
  );
  if (invalidDocuments.length) {
    throw new Error(`Holiday Admin migration found ${invalidDocuments.length} records with an invalid dateKey`);
  }

  const grouped = new Map<string, RawHolidayDay[]>();
  for (const document of documents) {
    const group = grouped.get(document.dateKey) || [];
    group.push(document);
    grouped.set(document.dateKey, group);
  }

  for (const [dateKey, dateDocuments] of grouped) {
    const [year, month] = dateKey.split("-").map(Number);
    const keeper = dateDocuments[0];
    const list: Array<{ holidayId: mongoose.Types.ObjectId; name: string }> = [];
    const usedIds = new Set<string>();

    const addHoliday = (rawId: any, rawName: any, fallbackId: any): void => {
      const name = typeof rawName === "string" ? rawName.trim() : "";
      if (!name) return;

      const holidayId = asObjectId(rawId || fallbackId);
      // Re-running the migration after an interrupted startup must not append
      // the same legacy child again when the old source document still exists.
      if (usedIds.has(String(holidayId))) return;
      usedIds.add(String(holidayId));
      list.push({ holidayId, name });
    };

    for (const document of dateDocuments) {
      if (Array.isArray(document.list)) {
        for (const item of document.list) {
          if (item && typeof item === "object") {
            addHoliday(item.holidayId || item._id, item.name || item.holidayName, document._id);
          }
        }
      }

      // Previous versions stored one `holidayName` per document. Merge each
      // old document's name into the new date-level list rather than discarding it.
      if (document.isHoliday === true && typeof document.holidayName === "string") {
        addHoliday(document.holidayId, document.holidayName, document._id);
      }
    }

    const isHoliday = dateDocuments.some((document) => document.isHoliday === true) || list.length > 0;
    const latestDocument = [...dateDocuments].sort((left, right) =>
      new Date(right.updated_at || right.created_at || 0).getTime() -
      new Date(left.updated_at || left.created_at || 0).getTime()
    )[0];

    const set: Record<string, any> = {
      dateKey,
      year,
      month,
      isHoliday,
      list: isHoliday ? list : [],
    };
    if (latestDocument?.updatedBy) set.updatedBy = latestDocument.updatedBy;
    if (latestDocument?.updated_at) set.updated_at = latestDocument.updated_at;

    await collection.updateOne(
      { _id: keeper._id },
      {
        $set: set,
        $unset: { holidayName: "", holidayId: "" },
      },
    );

    const duplicateIds = dateDocuments.slice(1).map((document) => document._id);
    if (duplicateIds.length) {
      await collection.deleteMany({ _id: { $in: duplicateIds } });
    }
  }
};

const ensureCollectionAndIndexes = async (model: mongoose.Model<any>): Promise<void> => {
  try {
    await model.createCollection();
  } catch (error: any) {
    if (error?.code !== 48 && error?.codeName !== "NamespaceExists") throw error;
  }

  // Earlier versions stored one document per holiday description. Consolidate
  // those documents first so the unique dateKey index can be safely restored.
  await mergeLegacyHolidayDocuments(model.collection);

  // This is a dedicated collection. Drop its previous non-unique/date cursor
  // indexes and recreate only the indexes required by the one-document-per-date model.
  const existingIndexes = await model.collection.indexes();
  for (const index of existingIndexes) {
    if (!index.name || index.name === "_id_") continue;
    await model.collection.dropIndex(index.name);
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
