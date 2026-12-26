import { expect, it, vi } from "vitest";
import { inspectFiles, downloadFiles } from "./slack-files";

const file = { id: "F123", size: 3, mimetype: "text/plain", url_private: "https://files.slack.com/files-pri/T1-F123/test.log" };
it("rejects unexpected hosts, protocols, paths, credentials, file types and advertised sizes", () => {
  for (const url_private of ["http://files.slack.com/files-pri/x", "https://files.slack.com.evil.test/files-pri/x", "https://user@files.slack.com/files-pri/x", "https://files.slack.com/other"]) {
    expect(() => inspectFiles([{ ...file, url_private }])).toThrow();
  }
  for (const input of [[file, file, file, file], [{ ...file, size: 65537 }], [{ ...file, mimetype: "application/zip" }], [{ ...file, is_external: true }], [null]]) {
    expect(() => inspectFiles(input)).toThrow();
  }
});

it("uses bearer auth only on the checked URL without redirects and transports screenshots separately", async () => {
  const png = Buffer.from("89504e470d0a1a0a", "hex");
  const jpeg = Buffer.from("ffd8ff", "hex");
  const fetcher = vi.fn().mockResolvedValueOnce(new Response(png, { headers: { "content-type": "image/png" } })).mockResolvedValueOnce(new Response(jpeg, { headers: { "content-type": "image/jpeg" } }));
  const input = inspectFiles([{ ...file, mimetype: "image/png", size: png.length }, { ...file, mimetype: "image/jpeg" }]);
  const result = await downloadFiles(input, fetcher, "secret", async () => {});
  expect(fetcher).toHaveBeenCalledWith(file.url_private, expect.objectContaining({ headers: { Authorization: "Bearer secret" }, redirect: "error" }));
  expect(result.images).toEqual([{ mimeType: "image/png", data: png.toString("base64") }, { mimeType: "image/jpeg", data: jpeg.toString("base64") }]);
});

it("rejects redirects, mislabeled, truncated and oversized bodies", async () => {
  for (const response of [Response.redirect("https://example.org", 302), new Response("abc", { headers: { "content-type": "text/html" } }), new Response("ab"), new Response("abcd"), new Response("a\0b")]) {
    await expect(downloadFiles(inspectFiles([file]), async () => response, "token", async () => {})).rejects.toThrow();
  }
});
