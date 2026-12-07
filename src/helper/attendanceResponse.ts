/**
 * Convert public attendance status enum fields to lower snake_case at the HTTP boundary.
 * Database enums and internal comparisons intentionally remain unchanged.
 */
export const normalizeAttendanceResponse = <T>(value: T): T => {
  if (Array.isArray(value)) {
    return value.map((item) => normalizeAttendanceResponse(item)) as T;
  }
  if (value && typeof value === "object") {
    const result: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      if ((key === "attendanceStatus" || key === "currentStatus" || key === "status") && typeof item === "string") {
        result[key] = item.toLowerCase();
      } else {
        result[key] = normalizeAttendanceResponse(item);
      }
    }
    return result as T;
  }
  return value;
};
