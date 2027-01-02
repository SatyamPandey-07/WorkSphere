import { escapeIcsText, formatIcsUtcDate, generateBookingIcs } from "../ics";

describe("ics booking invite helper", () => {
  it("escapes backslashes, semicolons, commas, and newlines per RFC 5545", () => {
    const raw =
      "Room A; Floor 2, Building\\North\nBring ID\r\nCheck-in at desk";
    expect(escapeIcsText(raw)).toBe(
      "Room A\\; Floor 2\\, Building\\\\North\\nBring ID\\nCheck-in at desk",
    );
  });

  it("formats dates as UTC ICS timestamps", () => {
    expect(formatIcsUtcDate(new Date("2027-01-15T09:05:30.456Z"))).toBe(
      "20270115T090530Z",
    );
  });

  it("generates a valid VCALENDAR/VEVENT payload with CRLF line endings", () => {
    const ics = generateBookingIcs(
      {
        id: "bk-11505",
        venueName: "Quiet Hub, Bandra; West",
        startTime: new Date("2027-01-15T09:00:00.000Z"),
        endTime: new Date("2027-01-15T12:00:00.000Z"),
        location: "4B Dreams Complex, Mumbai",
        description: "Desk A4\nWiFi: WorkSphere; Fast",
      },
      new Date("2027-01-01T10:00:00.000Z"),
    );

    expect(ics.endsWith("\r\n")).toBe(true);
    expect(ics).toContain("BEGIN:VCALENDAR\r\nVERSION:2.0");
    expect(ics).toContain("UID:bk-11505@worksphere.app");
    expect(ics).toContain("DTSTAMP:20270101T100000Z");
    expect(ics).toContain("DTSTART:20270115T090000Z");
    expect(ics).toContain("DTEND:20270115T120000Z");
    expect(ics).toContain(
      "SUMMARY:WorkSphere Booking: Quiet Hub\\, Bandra\\; West",
    );
    expect(ics).toContain("LOCATION:4B Dreams Complex\\, Mumbai");
    expect(ics).toContain("DESCRIPTION:Desk A4\\nWiFi: WorkSphere\\; Fast");
    expect(ics).toContain("END:VEVENT\r\nEND:VCALENDAR\r\n");
  });
});
