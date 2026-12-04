import mongoose from "mongoose";

export let peopleIssuesDatabaseInitialized = false;
let initializationPromise: Promise<void> | null = null;

const ensureCollectionAndIndexes = async (model: mongoose.Model<any>): Promise<void> => {
  try {
    await model.createCollection();
  } catch (error: any) {
    if (error?.code !== 48 && error?.codeName !== "NamespaceExists") throw error;
  }
  await model.createIndexes();
};

export const initializePeopleIssuesDatabase = async (): Promise<void> => {
  if (mongoose.connection.readyState !== 1) {
    throw new Error("People Issues requires the primary MongoDB connection to be ready");
  }
  if (peopleIssuesDatabaseInitialized) return;
  if (initializationPromise) return initializationPromise;

  initializationPromise = (async () => {
    const { PeopleIssueModel } = await import("../model/peopleIssue.schema.js");
    const { PeopleIssueProblemTypeModel } = await import("../model/peopleIssueProblemType.schema.js");
    await ensureCollectionAndIndexes(PeopleIssueModel);
    await ensureCollectionAndIndexes(PeopleIssueProblemTypeModel);

    // Seed the initial dropdown values only when the master collection is empty.
    // This prevents renamed/deactivated defaults from being re-created at the next restart.
    const existingProblemTypeCount = await PeopleIssueProblemTypeModel.countDocuments();
    if (existingProblemTypeCount === 0) {
      const defaultProblemTypes = [
        "Electricity",
        "Road",
        "School",
        "Street light",
        "Water",
        "Others",
        "Septic Tank",
      ];
      await PeopleIssueProblemTypeModel.insertMany(
        defaultProblemTypes.map((name, index) => ({
          name,
          normalizedName: name.trim().toLowerCase(),
          isActive: true,
          sortOrder: (index + 1) * 10,
        })),
        { ordered: true }
      );
    }
    peopleIssuesDatabaseInitialized = true;
    
  })();

  try {
    await initializationPromise;
  } finally {
    initializationPromise = null;
  }
};
