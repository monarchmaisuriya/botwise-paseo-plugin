import { randomUUID } from "node:crypto";
import type { PluginServerContext } from "@getpaseo/plugin/server";
import type { ConnectorKind, ConnectionStatus } from "../shared/connectors";
import { libraryRpc } from "../shared/library";
import { requireOwner } from "./crew";
import { BotMcpServers } from "./mcp-servers";
import { libraryPath, resources, sharedResources, type Resource } from "./shared-resources";
import { SkillStore } from "./skills";
import { revisionOf, type BotStore } from "./store";

function view(row: Resource) {
  const { id, name, kind, label, grants, revision } = row;
  return { id, name, kind, label, grants, revision, description: row.kind === "skill" ? row.text : `${row.config.type} · Full server access` };
}
export class Library {
  constructor(private readonly bots: BotStore) {}
  private async write(rows: Resource[]) {
    const text = JSON.stringify(resources.parse(rows));
    if (Buffer.byteLength(text) > 4_000_000) throw new Error("Shared library is full. Remove an unused entry.");
    await this.bots.writeAtomic(libraryPath(this.bots), text, 0o600);
  }
  async inventory(botId: string) {
    const skills = await new SkillStore(this.bots).list(botId);
    const servers = new BotMcpServers(this.bots);
    const mcp = await servers.list(botId);
    return [...skills.filter(row => row.enabled).map(row => ({ kind: "skill" as const, name: row.id, description: row.text, revision: row.revision })),
      ...await Promise.all(mcp.filter(row => row.enabled).map(async row => ({ kind: "mcp" as const, name: row.name, description: row.type, revision: revisionOf(JSON.stringify(await servers.snapshot(botId,row.name))) })))];
  }
  publish(botId: string, kind: Resource["kind"], name: string, label: string, revision: string) {
    return this.bots.serialize(async () => {
      await this.bots.get(botId);
      const rows = await sharedResources(this.bots);
      if (rows.some(row => row.kind === kind && row.name.toLowerCase() === name.toLowerCase())) throw new Error("That name is already shared. Remove the old snapshot before replacing it.");
      const base = { id: randomUUID(), label, name, grants: [], revision: 0 };
      let entry: Resource;
      if (kind === "skill") {
        const source = (await new SkillStore(this.bots).list(botId)).find(row => row.id === name);
        if (!source?.enabled || source.revision !== revision) throw new Error("Skill changed. Review the source again.");
        entry = { ...base, kind, text: source.text };
      } else {
        const source = await new BotMcpServers(this.bots).snapshot(botId,name);
        if (!source?.enabled || revisionOf(JSON.stringify(source)) !== revision) throw new Error("Server changed. Review the source again.");
        entry = { ...base, kind, config: source.config };
      }
      await this.write([...rows,entry]);
      return view(entry);
    });
  }
  grant(id: string, botId: string, enabled: boolean, revision: number) {
    return this.bots.serialize(async () => {
      const bot = await this.bots.get(botId);
      const rows = await sharedResources(this.bots);
      const entry = rows.find(row => row.id === id);
      if (!entry || entry.revision !== revision) throw new Error("Library changed. Refresh before changing access.");
      if (enabled) {
        if (!bot.enabled) throw new Error("Resume this bot first.");
        const names = entry.kind === "skill" ? (await new SkillStore(this.bots).list(botId)).map(row => row.id) : (await new BotMcpServers(this.bots).list(botId)).map(row => row.name);
        if (names.some(name => name.toLowerCase() === entry.name.toLowerCase())) throw new Error("This bot already has a private entry with this name.");
      }
      entry.grants = entry.grants.filter(value => value !== botId);
      if (enabled) entry.grants.push(botId);
      entry.revision++;
      await this.write(rows);
    });
  }
  remove(id: string, revision: number) {
    return this.bots.serialize(async () => {
      const rows = await sharedResources(this.bots);
      const row = rows.find(r => r.id === id);
      if (!row || row.revision !== revision) throw new Error("Library changed. Review the latest snapshot.");
      await this.write(rows.filter(entry => entry.id !== id));
    });
  }
  async native(botId: string, kind: ConnectorKind, on: boolean, expected: string) {
    const { connectors } = await this.bots.get(botId);
    const current = connectors[kind];
    if (!current) throw new Error("Configure this connection on the bot first.");
    await this.bots.patch(botId,{ connectors: { ...connectors, [kind]: { ...current, on } } },new Date(),expected);
  }
}

export function registerLibrary(server: PluginServerContext, stores: () => Promise<{ bots: BotStore; connectors: { status(): Promise<ConnectionStatus[]> } }>) {
  server.handle(libraryRpc, async (input,context) => {
    requireOwner(context);
    const { bots, connectors } = await stores();
    const service = new Library(bots);
    switch (input.action) {
      case "publish": await service.publish(input.botId,input.kind,input.name,input.label,input.revision); break;
      case "grant": await service.grant(input.id,input.botId,input.enabled,input.revision); break;
      case "remove": await service.remove(input.id,input.revision); break;
      case "native": await service.native(input.botId,input.kind,input.enabled,input.updatedAt); break;
    }
    const all = await bots.list();
    const selected = input.botId ?? all[0]?.id ?? null;
    return { bots: all, selected, connections: await connectors.status(), resources: (await sharedResources(bots)).map(view), inventory: selected ? await service.inventory(selected) : [] };
  });
}
