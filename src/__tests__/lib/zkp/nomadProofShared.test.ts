import { generateBadgeSvgMarkup } from "@/lib/zkp/nomadProofShared";

describe("generateBadgeSvgMarkup", () => {
  it("removes XML-forbidden control characters before escaping text", () => {
    const svg = generateBadgeSvgMarkup({
      stampId: "stamp-1",
      badgeType: "NOMAD_100_HOURS",
      tierTitle: "Focus Master",
      epoch: 2026,
      issuedAt: "2026-01-01T00:00:00.000Z",
      nullifierHash: "nullifier-1",
      verificationSignature: "signature-1",
      svgMarkup: "",
      venueName: "Room\u0001 & <Desk>\u007f",
    });

    expect(svg).toContain("Room &amp; &lt;Desk&gt;");
    expect(svg).not.toMatch(
      /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\uFFFE\uFFFF]/,
    );
  });
});
