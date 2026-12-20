import {
  isValidBookingDate,
  isValidTimeZone,
  normalizeBookingTime,
} from "../bookingTime";

describe("isValidBookingDate", () => {
  test.each([
    "2025-01-01",
    "2025-12-31",
    "2025-03-01",
    "2025-03-31",
    "2025-04-30",
    "2024-02-29",
    "2000-02-29",
  ])("returns true for valid calendar date %s", (date) => {
    expect(isValidBookingDate(date)).toBe(true);
  });

  test.each([
    ["non-leap year Feb 29", "2023-02-29"],
    ["impossible Feb 30 in leap year", "2024-02-30"],
    ["impossible April 31", "2025-04-31"],
    ["month 00", "2025-00-10"],
    ["month 13", "2025-13-10"],
    ["day 00", "2025-05-00"],
    ["day 32", "2025-05-32"],
    ["single-digit month", "2025-4-10"],
    ["single-digit day", "2025-04-5"],
    ["slash separator", "2025/04/10"],
    ["empty string", ""],
    ["whitespace", "   "],
    ["trailing characters", "2025-04-10T00:00:00Z"],
    ["malformed string", "not-a-date"],
  ])("returns false for %s (%s)", (_label, date) => {
    expect(isValidBookingDate(date)).toBe(false);
  });

  test.each([null, undefined, 20250410, {}, []])(
    "returns false for non-string input %p",
    (input) => {
      expect(isValidBookingDate(input as unknown as string)).toBe(false);
    },
  );
});

describe("isValidTimeZone", () => {
  test.each([
    "UTC",
    "Asia/Kolkata",
    "America/New_York",
    "Europe/London",
    "Asia/Tokyo",
    "Australia/Sydney",
  ])("returns true for valid IANA timezone %s", (timeZone) => {
    expect(isValidTimeZone(timeZone)).toBe(true);
  });

  test.each([
    ["empty string", ""],
    ["non-existent zone", "Mars/Olympus_Mons"],
    ["malformed identifier", "America/Not_A_City"],
    ["arbitrary text", "not-a-timezone"],
    ["whitespace", "   "],
    ["exceeds 64 characters", "A".repeat(65)],
  ])("returns false for %s (%s)", (_label, timeZone) => {
    expect(isValidTimeZone(timeZone)).toBe(false);
  });

  test.each([null, undefined, 0, true, {}, []])(
    "returns false for non-string input %p",
    (input) => {
      expect(isValidTimeZone(input)).toBe(false);
    },
  );
});

describe("normalizeBookingTime", () => {
  test.each([
    ["00:00", "00:00"],
    ["09:30", "09:30"],
    ["14:45", "14:45"],
    ["23:59", "23:59"],
    ["24:00", "24:00"],
    ["9:05", "09:05"],
    [" 09:30 ", "09:30"],
    ["12:00 AM", "00:00"],
    ["12:30 am", "00:30"],
    ["9:05 AM", "09:05"],
    ["12:00 PM", "12:00"],
    ["2:15 PM", "14:15"],
    ["11:59 pm", "23:59"],
  ])("normalizes %s to %s", (input, expected) => {
    expect(normalizeBookingTime(input)).toBe(expected);
  });

  test.each([
    ["hour > 24", "25:00"],
    ["hour 24 with minutes", "24:01"],
    ["minute > 59", "12:60"],
    ["negative hour", "-1:00"],
    ["negative minute", "12:-5"],
    ["12-hour with hour 0", "0:30 AM"],
    ["12-hour with hour 13", "13:00 PM"],
    ["12-hour with minute > 59", "9:60 AM"],
    ["missing minutes", "09"],
    ["missing hours", ":30"],
    ["single-digit minutes", "09:5"],
    ["seconds included", "09:30:00"],
    ["extra trailing text", "09:30 extra"],
    ["empty string", ""],
    ["arbitrary text", "noon"],
  ])("returns null for %s (%s)", (_label, input) => {
    expect(normalizeBookingTime(input)).toBeNull();
  });

  test.each([null, undefined, 930, {}, []])(
    "returns null for non-string input %p",
    (input) => {
      expect(normalizeBookingTime(input as unknown as string)).toBeNull();
    },
  );
});
