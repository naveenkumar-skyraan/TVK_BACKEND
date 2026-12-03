import mongoose from "mongoose";
import dotenv from "dotenv";

dotenv.config();

export const db = async (): Promise<void> => {
  try {
    const mongoUrl = process.env.URL;
    if (!mongoUrl) {
      throw new Error("MongoDB connection URL is missing. Please configure URL in the environment.");
    }

    // Require the database name to be part of the connection string.
    // Do not pass a dbName option: that would override the environment-specific URI path.
    const connectionUrl = new URL(mongoUrl);
    const databaseName = decodeURIComponent(
      connectionUrl.pathname.replace(/^\/+/, "").split("/")[0] || ""
    );

    if (!databaseName) {
      throw new Error("MongoDB connection URL must include a database name in its path.");
    }

    await mongoose.connect(mongoUrl);

    if (mongoose.connection.readyState !== 1 || mongoose.connection.name !== databaseName) {
      throw new Error(
        `MongoDB did not connect to the database specified in URL. Expected: ${databaseName}, Connected: ${mongoose.connection.name || "unknown"}`
      );
    }

    console.log(`MongoDB connected successfully`);
  } catch (error) {
    console.error("MongoDB connection failed:", error);
    process.exit(1);
  }
};
