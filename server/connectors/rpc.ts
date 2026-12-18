import type { PluginServerContext } from "@getpaseo/plugin/server";
import { connectorsAcknowledgeRpc, connectorsConnectRpc, connectorsDisconnectRpc, connectorsStatusRpc, slackManifestRpc, slackManifestUpdatedRpc } from "../../shared/connectors";
import { type Services, withConnection } from "../rpc";
import type { Connectors } from "./manager";
import { slackManifest } from "./slack";

export function registerConnectorRpcs(server: PluginServerContext, services: Services, connectors: () => Promise<Connectors>): void {
  const handle = withConnection(server, services.connect);
  handle(connectorsStatusRpc, async () => {
    const manager = await connectors();
    const state = await manager.deliveries();
    return { connections: await manager.status(), deliveries: state, inbox: await manager.inbox() };
  });
  handle(connectorsConnectRpc, async (input) => ({ status: await (await connectors()).connectWith(input) }));
  handle(connectorsDisconnectRpc, async ({ kind }) => {
    await (await connectors()).disconnect(kind);
    return { ok: true as const };
  });
  handle(connectorsAcknowledgeRpc, async (input) => {
    await (await connectors()).acknowledge(input);
    return { ok: true as const };
  });
  handle(slackManifestUpdatedRpc, async () => {
    await (await connectors()).manifestUpdated();
    return { ok: true as const };
  });
  handle(slackManifestRpc, async () => ({ yaml: slackManifest(), createUrl: "https://api.slack.com/apps?new_app=1" }));
}
