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
  if (mongoose.connection.readyState !== 1 || mongoose.connection.name !== "tvk") {
    throw new Error("People Issues must use the active primary tvk database connection");
  }
  if (peopleIssuesDatabaseInitialized) return;
  if (initializationPromise) return initializationPromise;

  initializationPromise = (async () => {
    const { PeopleIssueModel } = await import("../model/peopleIssue.schema.js");
    await ensureCollectionAndIndexes(PeopleIssueModel);
    peopleIssuesDatabaseInitialized = true;
    
  })();

  try {
    await initializationPromise;
  } finally {
    initializationPromise = null;
  }
};
