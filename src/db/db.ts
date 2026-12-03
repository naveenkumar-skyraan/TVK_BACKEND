import mongoose from "mongoose";
import dotenv from "dotenv";

dotenv.config();

export const TVK_DATABASE_NAME = "tvk";

export const db = async (): Promise<void> => {
  try {
    const mongoUrl = process.env.URL;
    if (!mongoUrl) {
      throw new Error("MongoDB connection URL is missing. Please configure URL in the environment.");
    }

    await mongoose.connect(mongoUrl, { dbName: TVK_DATABASE_NAME });

    if (mongoose.connection.readyState !== 1 || mongoose.connection.name !== TVK_DATABASE_NAME) {
      throw new Error(`MongoDB did not connect to the required ${TVK_DATABASE_NAME} database`);
    }

    console.log(`MongoDB connected successfully`);
  } catch (error) {
    
    process.exit(1);
  }
};
