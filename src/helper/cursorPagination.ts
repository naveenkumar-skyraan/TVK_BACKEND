/** Shared cursor encoding used by scrollable list APIs. The payload is opaque to clients. */
export const encodeListCursor = (payload: Record<string, unknown>): string =>
  Buffer.from(JSON.stringify(payload), "utf8").toString("base64");

export const decodeListCursor = (cursor: unknown): Record<string, any> | null => {
  if (typeof cursor !== "string" || !cursor.trim()) return null;
  try {
    const decoded = JSON.parse(Buffer.from(cursor, "base64").toString("utf8"));
    return decoded && typeof decoded === "object" && !Array.isArray(decoded) ? decoded : null;
  } catch {
    return null;
  }
};
