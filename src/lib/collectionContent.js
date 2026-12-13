// Structured rendering for the admin-controlled collection bottomDescription.
//
// Islam controls the wording from the admin panel; this module only turns a
// small, safe subset of markdown-lite into blocks the page can render:
//   ## heading        -> { type: "heading", level: 2 }
//   ### heading       -> { type: "heading", level: 3 }
//   - item            -> { type: "list", items: [...] }
//   blank-line split  -> { type: "paragraph" }
//   [نص الرابط](/collections/bolero) -> inline internal link
//
// Only internal paths (starting with "/") and https://windeg.com links become
// anchors; anything else stays plain text, so admin copy can never inject
// external or script URLs. Plain legacy text (no markers) parses to plain
// paragraphs exactly as before.

const LINK_PATTERN = /\[([^\]]+)\]\(([^)\s]+)\)/g;

const CONTENT_BASE_URL = "https://windeg.com";
// Encoded slash/backslash or encoded whitespace/control characters can be
// decoded downstream into path separators or smuggled separators, so any
// href carrying them is rejected outright.
const ENCODED_SEPARATOR_OR_CONTROL = /%(?:2f|5c|00|09|0a|0d)/i;
// Raw whitespace or control characters anywhere in the href (including
// leading/trailing padding the URL parser would silently strip).
const RAW_WHITESPACE_OR_CONTROL = /[\s\u0000-\u001f\u007f]/;

export function isSafeContentHref(href) {
  if (typeof href !== "string" || !href) return false;
  // Browsers treat "\" as "/" in URLs, so a backslash anywhere can turn an
  // apparent internal path (/\evil.com, \\evil.com) into an external one.
  if (href.includes("\\")) return false;
  if (RAW_WHITESPACE_OR_CONTROL.test(href)) return false;
  if (ENCODED_SEPARATOR_OR_CONTROL.test(href)) return false;

  // Only two shapes are legitimate here: an internal absolute path or an
  // absolute https URL. Everything else (relative paths, protocol-relative
  // //host, javascript:/data: and other schemes, https:host tricks) is
  // rejected before parsing.
  const isInternalPath = href.startsWith("/") && !href.startsWith("//");
  const isAbsoluteHttps = /^https:\/\//i.test(href);
  if (!isInternalPath && !isAbsoluteHttps) return false;

  let url;
  try {
    url = new URL(href, CONTENT_BASE_URL);
  } catch {
    return false;
  }
  if (url.protocol !== "https:") return false;
  if (url.hostname !== "windeg.com" && url.hostname !== "www.windeg.com") return false;
  // No embedded credentials (https://windeg.com@evil.com already fails the
  // hostname check; https://user@windeg.com is rejected here) and no
  // non-standard port (the parser normalizes :443 away).
  if (url.username || url.password || url.port) return false;
  return true;
}

// Split one line of text into text/link segments.
export function parseInlineLinks(text) {
  const segments = [];
  let lastIndex = 0;
  for (const match of String(text || "").matchAll(LINK_PATTERN)) {
    const [raw, label, href] = match;
    if (!isSafeContentHref(href)) continue;
    if (match.index > lastIndex) {
      segments.push({ type: "text", text: text.slice(lastIndex, match.index) });
    }
    segments.push({ type: "link", text: label.trim(), href: href.trim() });
    lastIndex = match.index + raw.length;
  }
  if (lastIndex < text.length) {
    segments.push({ type: "text", text: text.slice(lastIndex) });
  }
  return segments.length ? segments : [{ type: "text", text: String(text || "") }];
}

export function parseCollectionContent(raw) {
  const text = String(raw || "").replace(/\r\n?/g, "\n").trim();
  if (!text) return [];

  const blocks = [];
  let paragraph = [];
  let list = null;

  const flushParagraph = () => {
    if (paragraph.length) {
      blocks.push({ type: "paragraph", segments: parseInlineLinks(paragraph.join(" ")) });
      paragraph = [];
    }
  };
  const flushList = () => {
    if (list?.length) blocks.push({ type: "list", items: list });
    list = null;
  };

  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) {
      flushParagraph();
      flushList();
      continue;
    }
    const heading = trimmed.match(/^(#{2,3})\s+(.+)$/);
    if (heading) {
      flushParagraph();
      flushList();
      blocks.push({
        type: "heading",
        level: heading[1].length,
        segments: parseInlineLinks(heading[2].trim()),
      });
      continue;
    }
    const item = trimmed.match(/^[-•]\s+(.+)$/);
    if (item) {
      flushParagraph();
      list = list || [];
      list.push(parseInlineLinks(item[1].trim()));
      continue;
    }
    flushList();
    paragraph.push(trimmed);
  }
  flushParagraph();
  flushList();
  return blocks;
}
