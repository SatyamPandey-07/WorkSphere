const ALLOWED_HTML_TAGS = new Set([
  "h1",
  "h2",
  "h3",
  "p",
  "br",
  "hr",
  "blockquote",
  "pre",
  "code",
  "ul",
  "ol",
  "li",
  "strong",
  "b",
  "em",
  "i",
  "u",
  "a",
]);

const VOID_HTML_TAGS = new Set(["br", "hr"]);

const STRIP_CONTENT_TAGS =
  /<(script|style|iframe|object|embed|svg|math|noscript|template)\b[^>]*>[\s\S]*?<\/\1\s*>/gi;

const STRIP_SELF_OR_UNCLOSED_DANGEROUS_TAGS =
  /<\/?(script|style|iframe|object|embed|svg|math|meta|link|base|form|input|button|textarea|select|option|noscript|template)\b[^>]*>/gi;

const HTML_ESCAPE_MAP: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

/** Escapes HTML special characters in user-authored text nodes. */
export function escapeHtml(value: string): string {
  return String(value).replace(/[&<>"']/g, (ch) => HTML_ESCAPE_MAP[ch] ?? ch);
}

/** Collapses control characters/newlines in metadata fields and HTML-escapes them. */
export function sanitizeMetadataText(value: string): string {
  const normalized = String(value)
    .replace(/[\r\n\u0000-\u001f\u007f]+/g, " ")
    .trim();
  return escapeHtml(normalized);
}

function isSafeUrl(rawUrl: string): boolean {
  const compact = rawUrl
    .replace(/[\u0000-\u0020]+/g, "")
    .trim()
    .toLowerCase();
  if (!compact || compact.startsWith("#") || compact.startsWith("/")) {
    return !compact.startsWith("//");
  }
  return (
    compact.startsWith("https://") ||
    compact.startsWith("http://") ||
    compact.startsWith("mailto:")
  );
}

/**
 * Escapes HTML special characters inside Markdown text and neutralizes
 * dangerous link targets (`javascript:`, `vbscript:`, `data:`).
 */
export function sanitizeExportedMarkdownContent(content: string): string {
  const neutralizedLinks = String(content).replace(
    /(!?\[[^\]]*\]\()([^)\s]+(?:\s+[^)]*)?)(\))/g,
    (_full, prefix: string, target: string, suffix: string) => {
      const cleanedTarget = target.trim();
      const [urlPart] = cleanedTarget.split(/\s+/, 1);
      return isSafeUrl(urlPart ?? "")
        ? `${prefix}${cleanedTarget}${suffix}`
        : `${prefix}#${suffix}`;
    },
  );
  return escapeHtml(neutralizedLinks);
}

/**
 * Allowlist-based sanitizer for exported HTML fragments.
 * Removes dangerous elements, event handler attributes (`on*`), `style`, and unsafe URL schemes.
 */
export function sanitizeExportedHtml(html: string): string {
  let cleaned = String(html)
    .replace(STRIP_CONTENT_TAGS, "")
    .replace(STRIP_SELF_OR_UNCLOSED_DANGEROUS_TAGS, "");

  cleaned = cleaned.replace(
    /<(\/?)([a-zA-Z0-9-]+)([^>]*)>/g,
    (_match, slash: string, rawTag: string, rawAttrs: string) => {
      const tag = rawTag.toLowerCase();
      if (!ALLOWED_HTML_TAGS.has(tag)) {
        return "";
      }
      if (slash) {
        return VOID_HTML_TAGS.has(tag) ? "" : `</${tag}>`;
      }
      if (tag !== "a") {
        return `<${tag}>`;
      }

      let safeHref = "#";
      const hrefMatch = rawAttrs.match(
        /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/i,
      );
      const rawHref = hrefMatch?.[1] ?? hrefMatch?.[2] ?? hrefMatch?.[3] ?? "";
      if (isSafeUrl(rawHref)) {
        safeHref = escapeHtml(rawHref.trim());
      }
      return `<a href="${safeHref}" rel="noopener noreferrer">`;
    },
  );

  return cleaned;
}

export type NoteExportInput = {
  venueName?: string;
  roomId: string;
  dateStr: string;
  content: string;
};

/** Builds a sanitized Markdown document safe for downstream HTML/Markdown previewers. */
export function buildSafeMarkdownNoteExport({
  venueName,
  roomId,
  dateStr,
  content,
}: NoteExportInput): string {
  const safeTitle = sanitizeMetadataText(venueName || "Venue Notes") || "Venue Notes";
  const safeDate = sanitizeMetadataText(dateStr);
  const safeRoomId = sanitizeMetadataText(roomId).replace(/`/g, "\\`");
  const safeBody = sanitizeExportedMarkdownContent(content);

  return [
    `# ${safeTitle}`,
    `> Exported from WorkSphere Collaborative Notes on ${safeDate}`,
    `> Room ID: \`${safeRoomId}\``,
    "",
    "---",
    "",
    safeBody,
    "",
  ].join("\n");
}

/** Builds a sanitized standalone HTML document from collaborative notes. */
export function buildSafeHtmlNoteExport({
  venueName,
  roomId,
  dateStr,
  content,
}: NoteExportInput): string {
  const safeTitle = sanitizeMetadataText(venueName || "Venue Notes") || "Venue Notes";
  const safeDate = sanitizeMetadataText(dateStr);
  const safeRoomId = sanitizeMetadataText(roomId);
  const paragraphs = String(content)
    .split(/\r?\n\r?\n+/)
    .map((block) => `<p>${escapeHtml(block).replace(/\r?\n/g, "<br>")}</p>`)
    .join("\n");

  const safeBody = sanitizeExportedHtml(
    [
      `<h1>${safeTitle}</h1>`,
      `<blockquote>Exported from WorkSphere Collaborative Notes on ${safeDate}<br>Room ID: <code>${safeRoomId}</code></blockquote>`,
      "<hr>",
      paragraphs,
    ].join("\n"),
  );

  return [
    "<!doctype html>",
    '<html lang="en">',
    "<head>",
    '<meta charset="utf-8">',
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\';">',
    `<title>${safeTitle}</title>`,
    "</head>",
    "<body>",
    safeBody,
    "</body>",
    "</html>",
  ].join("\n");
}
