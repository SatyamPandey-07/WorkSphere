import {
  buildSafeHtmlNoteExport,
  buildSafeMarkdownNoteExport,
  escapeHtml,
  sanitizeExportedHtml,
  sanitizeExportedMarkdownContent,
  sanitizeMetadataText,
} from "@/components/notes/noteExportSanitizer";

describe("noteExportSanitizer", () => {
  it("escapes all HTML special characters", () => {
    expect(escapeHtml(`& < > " '`)).toBe("&amp; &lt; &gt; &quot; &#39;");
  });

  it("collapses control characters and escapes HTML in metadata", () => {
    expect(
      sanitizeMetadataText("Cafe\n<script>alert(1)</script>\r\nRoom"),
    ).toBe("Cafe &lt;script&gt;alert(1)&lt;/script&gt; Room");
  });

  it("escapes raw HTML tags and strips dangerous links in Markdown exports", () => {
    const out = buildSafeMarkdownNoteExport({
      venueName: '<img src=x onerror="alert(1)">Cafe',
      roomId: "room`1<script>",
      dateStr: "Dec 24, 2026",
      content:
        'Hello <img src=x onerror=alert(document.domain)> and [xss](javascript:alert(1)) and [ok](https://example.com)',
    });

    expect(out).not.toContain("<img");
    expect(out).not.toContain("<script");
    expect(out).not.toContain("javascript:alert");
    expect(out).toContain("&lt;img src=x onerror=alert(document.domain)&gt;");
    expect(out).toContain("[xss](#)");
    expect(out).toContain("[ok](https://example.com)");
  });

  it("strips dangerous elements and event handlers in allowlist HTML sanitizer", () => {
    const dirty =
      '<h1>Title</h1><script>alert(1)</script><p onclick="steal()" style="color:red">Safe</p><a href="javascript:alert(1)">bad</a><a href="https://worksphere.app" onmouseover="x()">good</a>';
    const clean = sanitizeExportedHtml(dirty);

    expect(clean).not.toContain("<script");
    expect(clean).not.toContain("alert(1)");
    expect(clean).not.toContain("onclick");
    expect(clean).not.toContain("onmouseover");
    expect(clean).not.toContain("style=");
    expect(clean).toContain("<p>Safe</p>");
    expect(clean).toContain('<a href="#" rel="noopener noreferrer">bad</a>');
    expect(clean).toContain(
      '<a href="https://worksphere.app" rel="noopener noreferrer">good</a>',
    );
  });

  it("produces an escaped CSP-protected HTML export", () => {
    const html = buildSafeHtmlNoteExport({
      venueName: "Studio <script>alert(1)</script>",
      roomId: "room-42",
      dateStr: "Dec 24, 2026",
      content: "<img src=x onerror=alert(document.domain)>\nLine 2",
    });

    expect(html).toContain("Content-Security-Policy");
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).not.toContain("<img src=x");
    expect(html).toContain("&lt;img src=x onerror=alert(document.domain)&gt;");
  });

  it("exports sanitizeExportedMarkdownContent directly", () => {
    expect(sanitizeExportedMarkdownContent("<svg onload=alert(1)>")).toBe(
      "&lt;svg onload=alert(1)&gt;",
    );
  });
});
