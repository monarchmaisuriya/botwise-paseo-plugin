const FALLBACK = "Read this Skill for its purpose.";

function scalar(value: string): string | null {
  const text = value.trim();
  if (text.startsWith('"')) {
    try {
      const parsed: unknown = JSON.parse(text);
      return typeof parsed === "string" ? parsed : null;
    } catch { return null; }
  }
  if (text.startsWith("'")) return /^'(?:[^']|'')*'$/.test(text) ? text.slice(1, -1).replace(/''/g, "'") : null;
  if (!text || /^[\[\]{}!&*|>@`%#?:]/.test(text) || /^-(?:\s|$)/.test(text) || /:\s/.test(text) || /^(?:null|true|false|~|[-+]?\d[\d.eE+-]*)$/i.test(text)) return null;
  return text.replace(/\s+#.*$/, "").trim();
}

// Deliberately not a YAML parser: recognize one bounded, single-line description scalar only.
export function skillDescription(text: string): string {
  const lines = text.slice(0, 32_000).replace(/^\uFEFF/, "").split(/\r\n|\n|\r/);
  let body = lines;
  let description: string | null = null;
  if (lines[0] === "---") {
    const end = lines.indexOf("---", 1);
    if (end < 0) return FALLBACK;
    body = lines.slice(end + 1);
    if (end <= 80 && lines.slice(0, end).join("\n").length <= 4_096) {
      const matches = lines.slice(1, end).filter((line) => /^description\s*:/.test(line));
      if (matches.length === 1) {
        const index = lines.indexOf(matches[0]);
        const next = lines.slice(index + 1, end).find((line) => line.trim() && !line.trimStart().startsWith("#"));
        if (!next || !/^\s/.test(next)) description = scalar(matches[0].slice(matches[0].indexOf(":") + 1));
      }
    }
  }
  if (!description?.trim()) {
    let fence: string | null = null;
    let comment = false;
    description = null;
    for (const line of body) {
      const trimmed = line.trim();
      if (comment || trimmed.startsWith("<!--")) {
        comment = !trimmed.includes("-->");
        continue;
      }
      const marker = /^(?:`{3,}|~{3,})/.exec(trimmed)?.[0];
      if (marker) {
        if (!fence) fence = marker;
        else if (marker[0] === fence[0] && marker.length >= fence.length) fence = null;
        continue;
      }
      if (fence || !trimmed || /^(?:#{1,6}(?:\s|$)|[-*+]\s|\d+[.)]\s|>|\||<|\[[^\]]+\]:|[-=_*]{3,}\s*$)/.test(trimmed) || /^ {4}|^\t/.test(line)) continue;
      description = trimmed;
      break;
    }
  }
  return Array.from(description?.replace(/\s+/g, " ").trim() || FALLBACK).slice(0, 240).join("");
}
