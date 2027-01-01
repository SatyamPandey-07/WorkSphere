import { describe, expect, it } from "vitest";
import { escapeCsvCell, sanitizeCsvCell } from "../sanitizeCsv";

describe("sanitizeCsvCell", () => {
  it("prefixes formula-injection payloads starting with =, +, -, or @", () => {
    expect(sanitizeCsvCell("=SUM(A1:A2)")).toBe("'=SUM(A1:A2)");
    expect(sanitizeCsvCell("+1+1")).toBe("'+1+1");
    expect(sanitizeCsvCell('-cmd|"/C calc"!A0')).toBe('\'-cmd|"/C calc"!A0');
    expect(sanitizeCsvCell("@SUM(1+1)")).toBe("'@SUM(1+1)");
  });

  it("leaves safe values untouched", () => {
    expect(sanitizeCsvCell("WorkSphere Hub")).toBe("WorkSphere Hub");
    expect(sanitizeCsvCell("42")).toBe("42");
    expect(sanitizeCsvCell("")).toBe("");
    expect(sanitizeCsvCell(null)).toBe("");
    expect(sanitizeCsvCell(undefined)).toBe("");
  });
});

describe("escapeCsvCell", () => {
  it("sanitizes and quotes values containing commas, quotes, or newlines", () => {
    expect(escapeCsvCell('=cmd|"/C calc"!A0')).toBe('"\'=cmd|""/C calc""!A0"');
    expect(escapeCsvCell("hello, world")).toBe('"hello, world"');
    expect(escapeCsvCell("line1\nline2")).toBe('"line1\nline2"');
  });
});
