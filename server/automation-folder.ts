import { realpath, stat } from "node:fs/promises";
import { isAbsolute, join, relative, sep } from "node:path";
import { automationFolderSchema } from "../shared/items";

export class AutomationFolderError extends Error {}

export async function resolveFolder(botCwd: string, folder?: string | null): Promise<string> {
  try {
    automationFolderSchema.parse(folder);
    const root = await realpath(botCwd);
    const target = folder == null ? root : await realpath(join(root, folder));
    const child = relative(root, target);
    if (folder != null && (!child || child === ".." || child.startsWith(`..${sep}`) || isAbsolute(child))) throw new Error("Folder escapes the root.");
    if (!(await stat(target)).isDirectory()) throw new Error("Folder is not a directory.");
    return target;
  } catch (error) {
    throw new AutomationFolderError(`Folder ${folder ?? "(bot working folder)"} is missing or outside the bot's working folder. Nothing was started.`, { cause: error });
  }
}
