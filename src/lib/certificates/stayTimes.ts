/**
 * Check-in / check-out instants behind attendance certificates. The certificate
 * and verification routes must derive them the same way, since both are hashed.
 */

import { parseBookingDateTime } from "@/lib/bookingTime";

export interface StaySchedule {
  date: string;
  time: string;
  timeZone?: string | null;
  duration?: number | null;
}

export interface StayTimes {
  checkIn: Date;
  checkOut: Date;
  durationMinutes: number;
}

function toStayTimes(
  checkIn: Date | null,
  durationMinutes: number,
): StayTimes | null {
  if (!checkIn || isNaN(checkIn.getTime())) return null;
  const checkOut = new Date(checkIn.getTime() + durationMinutes * 60000);
  return { checkIn, checkOut, durationMinutes };
}

/**
 * The booked wall-clock time in the booking's own time zone (UTC if missing or
 * unknown), or null when the date/time is invalid or skipped by a DST change.
 */
export function certificateStayTimes(booking: StaySchedule): StayTimes | null {
  return toStayTimes(
    parseBookingDateTime(booking.date, booking.time, booking.timeZone || "UTC"),
    booking.duration || 60,
  );
}

/**
 * Certificates issued before #11623 were hashed with the date/time read as UTC
 * (the server's zone) and a 120 minute default. Only for verifying those.
 */
export function legacyCertificateStayTimes(
  booking: StaySchedule,
): StayTimes | null {
  return toStayTimes(
    new Date(`${booking.date}T${booking.time}Z`),
    booking.duration || 120,
  );
}
