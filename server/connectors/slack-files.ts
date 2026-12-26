import { z } from "zod";

const upload = z.object({
  id: z.string().regex(/^F[A-Z0-9]+$/),
  size: z.number().int().positive(),
  is_external: z.literal(false).optional(),
  url_private_download: z.string().optional(),
  url_private: z.string().optional(),
  mimetype: z.enum(["text/plain", "text/markdown", "text/csv", "text/x-log", "application/json", "image/png", "image/jpeg"]),
});

export function inspectFiles(files: unknown[]) {
  if (files.length > 3) throw new Error("Attach at most three files.");
  return files.map((raw) => {
    const parsed = upload.safeParse(raw);
    if (!parsed.success) throw new Error("Attach only Slack uploads of PNG, JPEG, plain text, logs, Markdown, CSV or JSON.");
    const { id, size, url_private_download, url_private, mimetype } = parsed.data;
    const image = mimetype.startsWith("image/");
    if (size > (image ? 2 * 1024 * 1024 : 64 * 1024)) throw new Error("Limit each image to 2 MiB and each text document to 64 KiB.");
    const url = URL.parse(url_private_download ?? url_private ?? "");
    if (!url || url.origin !== "https://files.slack.com" || url.username || url.password || !url.pathname.startsWith("/files-pri/")) {
      throw new Error("Only private Slack file URLs are supported.");
    }
    return { id, size, image, mimetype, url: url.href };
  });
}

type Upload = ReturnType<typeof inspectFiles>[number];

// Stop at the advertised size even if there is no Content-Length or the transfer uses compression.
async function readFile(response: Response, file: Upload) {
  const type = response.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
  if (response.status !== 200 || response.redirected || !response.body || (type !== file.mimetype && type !== "application/octet-stream")) {
    await response.body?.cancel();
    throw new Error("Slack did not return the expected file type.");
  }
  const reader = response.body.getReader();
  const bytes = Buffer.alloc(file.size);
  let offset = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (offset + value.length > bytes.length) {
      await reader.cancel();
      throw new Error("The Slack file exceeded its declared size.");
    }
    bytes.set(value, offset);
    offset += value.length;
  }
  if (offset !== file.size) throw new Error("The Slack file was incomplete.");
  return bytes;
}

export async function downloadFiles(files: Upload[], fetcher: typeof fetch, token: string, assertCurrent: () => Promise<void>) {
  const images: { data: string; mimeType: string }[] = [];
  const attachments: { type: "text"; mimeType: "text/plain"; title: string; text: string }[] = [];
  for (const file of files) {
    await assertCurrent();
    const response = await fetcher(file.url, { headers: { Authorization: `Bearer ${token}` }, redirect: "error", signal: AbortSignal.timeout(10_000) });
    const bytes = await readFile(response, file);
    if (file.image) {
      const signature = file.mimetype === "image/png" ? "89504e470d0a1a0a" : "ffd8ff";
      if (bytes.subarray(0, signature.length / 2).toString("hex") !== signature) throw new Error("Invalid screenshot format.");
      images.push({ data: bytes.toString("base64"), mimeType: file.mimetype });
    } else {
      const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      if (text.includes("\0")) throw new Error("Expected a UTF-8 document.");
      attachments.push({ type: "text", mimeType: "text/plain", title: `Untrusted Slack file ${file.id}`, text });
    }
  }
  return { ...(images.length ? { images } : {}), ...(attachments.length ? { attachments } : {}) };
}
