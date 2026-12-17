export type ServerDraft = { name: string; type: "http" | "sse" | "stdio"; target: string; secrets: string };
type Config = { type: "stdio"; command: string; args?: string[]; env?: Record<string, string> } | { type: "http" | "sse"; url: string; headers?: Record<string, string> };

// Splits a command line on spaces, keeping "quoted parts" together.
export function splitCommand(text: string): string[] {
  return [...text.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)].map((match) => match[1] ?? match[2] ?? match[3]);
}

// NAME=value lines; the first = splits, so values may contain =.
export function parsePairs(text: string): { pairs: Record<string, string>; error: string | null } {
  const pairs: Record<string, string> = {};
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (!line) continue;
    const at = line.indexOf("=");
    if (at <= 0) return { pairs, error: `Write each line as NAME=value; "${line.slice(0, 40)}" has no name.` };
    pairs[line.slice(0, at).trim()] = line.slice(at + 1).trim();
  }
  return { pairs, error: null };
}

export function parseServerDraft(draft: ServerDraft): { config: Config | null; error: string | null } {
  const name = draft.name.trim();
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(name)) return { config: null, error: "Give the server a name: letters, digits, hyphens and underscores." };
  if (["paseo", "botwise"].includes(name.toLowerCase())) return { config: null, error: `"${name}" is reserved for Paseo's own tools.` };
  const secrets = parsePairs(draft.secrets);
  if (secrets.error) return { config: null, error: secrets.error };
  const extra = Object.keys(secrets.pairs).length ? secrets.pairs : undefined;
  if (draft.type === "stdio") {
    const [command, ...args] = splitCommand(draft.target.trim());
    if (!command) return { config: null, error: "Type the command that starts the server." };
    return { config: { type: "stdio", command, ...(args.length ? { args } : {}), ...(extra ? { env: extra } : {}) }, error: null };
  }
  if (!/^https?:\/\/\S+$/.test(draft.target.trim())) return { config: null, error: "Use the server's http or https address." };
  return { config: { type: draft.type, url: draft.target.trim(), ...(extra ? { headers: extra } : {}) }, error: null };
}
