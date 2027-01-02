export interface BookingIcsInput {
  id: string;
  venueName: string;
  startTime: Date;
  endTime: Date;
  location?: string;
  description?: string;
  url?: string;
}

/**
 * Escapes special characters in ICS text fields per RFC 5545 Section 3.3.11:
 * backslash (\), semicolon (;), comma (,), and newlines (\r\n / \n / \r).
 */
export function escapeIcsText(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/\r\n|\r|\n/g, "\\n")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,");
}

/**
 * Formats a Date as an RFC 5545 UTC timestamp: YYYYMMDDTHHMMSSZ.
 */
export function formatIcsUtcDate(date: Date): string {
  const iso = date.toISOString(); // e.g. 2027-01-01T10:30:00.000Z
  return iso.replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
}

/**
 * Builds an RFC 5545 .ics calendar invite string for a WorkSphere booking.
 */
export function generateBookingIcs(
  booking: BookingIcsInput,
  dtStamp: Date = new Date(),
): string {
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//WorkSphere//Booking Confirmation//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "BEGIN:VEVENT",
    `UID:${escapeIcsText(`${booking.id}@worksphere.app`)}`,
    `DTSTAMP:${formatIcsUtcDate(dtStamp)}`,
    `DTSTART:${formatIcsUtcDate(booking.startTime)}`,
    `DTEND:${formatIcsUtcDate(booking.endTime)}`,
    `SUMMARY:${escapeIcsText(`WorkSphere Booking: ${booking.venueName}`)}`,
  ];

  if (booking.location && booking.location.trim().length > 0) {
    lines.push(`LOCATION:${escapeIcsText(booking.location.trim())}`);
  }

  if (booking.description && booking.description.trim().length > 0) {
    lines.push(`DESCRIPTION:${escapeIcsText(booking.description.trim())}`);
  }

  if (booking.url && booking.url.trim().length > 0) {
    lines.push(`URL:${booking.url.trim()}`);
  }

  lines.push("END:VEVENT", "END:VCALENDAR");
  return `${lines.join("\r\n")}\r\n`;
}

/**
 * Triggers a browser download of the generated .ics calendar invite.
 */
export function downloadBookingIcs(booking: BookingIcsInput): void {
  const icsContent = generateBookingIcs(booking);
  const blob = new Blob([icsContent], { type: "text/calendar;charset=utf-8" });
  const objectUrl = URL.createObjectURL(blob);

  const link = document.createElement("a");
  link.href = objectUrl;
  link.download = `worksphere-booking-${booking.id.replace(/[^a-zA-Z0-9_-]/g, "") || "invite"}.ics`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(objectUrl);
}
