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

export function isSafeContentHref(href) {
  if (typeof href !== "string") return false;
  const value = href.trim();
  if (value.startsWith("/") && !value.startsWith("//")) return true;
  return /^https:\/\/(www\.)?windeg\.com(\/|$)/.test(value);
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
