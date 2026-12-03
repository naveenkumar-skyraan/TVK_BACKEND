/** TVK is India-only. Calendar grouping always uses Asia/Kolkata. */
export const TVK_TIME_ZONE = "Asia/Kolkata";

export const getIstDateKey = (timestamp: number = Date.now()): string => {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: TVK_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date(timestamp));
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
};

export const isValidDateKey = (value: unknown): value is string => {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
};

export const getMonthDateKeys = (year: number, month: number): string[] => {
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return Array.from({ length: daysInMonth }, (_, index) =>
    `${year}-${String(month).padStart(2, "0")}-${String(index + 1).padStart(2, "0")}`
  );
};

/**
 * Task dates were historically stored as Date values. Preserve date-only values
 * submitted as YYYY-MM-DD (which Node parses as UTC midnight); otherwise
 * convert the instant to its India-local calendar date.
 */
export const taskDateToIstDateKey = (value: Date | string | number): string => {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const isUtcMidnight = date.getUTCHours() === 0 && date.getUTCMinutes() === 0 &&
    date.getUTCSeconds() === 0 && date.getUTCMilliseconds() === 0;
  return isUtcMidnight ? date.toISOString().slice(0, 10) : getIstDateKey(date.getTime());
};

/** Convert an IST wall-clock time (HH:mm) for a dateKey into Unix milliseconds. */
export const getIstTimestampForDateTime = (dateKey: string, time: string): number => {
  if (!isValidDateKey(dateKey)) throw new Error("Invalid dateKey. Expected YYYY-MM-DD.");
  if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)) {
    throw new Error("Invalid time. Expected HH:mm in 24-hour format.");
  }
  const [year, month, day] = dateKey.split("-").map(Number);
  const [hour, minute] = time.split(":").map(Number);
  // India Standard Time is UTC+05:30 and does not observe daylight saving time.
  return Date.UTC(year, month - 1, day, hour, minute, 0, 0) - (5 * 60 + 30) * 60 * 1000;
};

