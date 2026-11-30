import type { PluginHookAgent, PluginServerContext } from "@getpaseo/plugin/server";
import { BOT_ENV } from "./shared/bots";
import { bindOnCreate, boundBotId, instructOnOpen, rememberTool } from "./server/hooks";
import { notifyIfBackground } from "./server/notify";
import { resolveDataRoot } from "./server/paseo-home";
import { createAttentionFeed, registerRpcs } from "./server/rpc";
import { BotStore } from "./server/store";

export default function contribute(server: PluginServerContext) {
  const log = (line: string) => console.log(line);
  let store: Promise<BotStore> | null = null;
  const getStore = () => {
    store ??= resolveDataRoot().then((root) => {
      console.log(`botwise: data folder ${root}`);
      return new BotStore(root);
    });
    return store;
  };
  let tool: ReturnType<typeof rememberTool> | null = null;

  const attention = createAttentionFeed(server, getStore);
  registerRpcs(server, getStore, (paseo) => attention.refresh(paseo));
  // A bot conversation changed in a way the sidebar shows: refresh the list now instead of at the next poll.
  const refreshFor = (agent: PluginHookAgent, paseo: Parameters<typeof attention.refresh>[0]) => {
    if (boundBotId(agent.metadata)) void attention.refresh(paseo);
  };
  // Both hooks run for every agent on the daemon. They check the binding before touching the data
  // folder, so a problem with bot data can only affect bot agents.
  const removers = [
    server.addHook("agent.create.before", async ({ request }) => {
      if (!request.env?.[BOT_ENV] && !boundBotId(request.metadata)) return undefined;
      return bindOnCreate(await getStore(), request, log);
    }),
    server.addHook("agent.open.before", async ({ request }) => {
      if (request.purpose !== "interactive" || !boundBotId(request.metadata)) return undefined;
      const resolved = await getStore();
      tool ??= rememberTool(resolved);
      return instructOnOpen(resolved, request, log, tool);
    }),
    server.addHook("agent.permission.before", async ({ agent }, { paseo }) => {
      refreshFor(agent, paseo);
      await notifyIfBackground(server.notifications, agent, "permission", log);
    }),
    server.addHook("agent.permission.after", async ({ agent }, { paseo }) => refreshFor(agent, paseo)),
    server.addHook("agent.turn.before", async ({ agent }, { paseo }) => refreshFor(agent, paseo)),
    server.addHook("agent.turn.after", async ({ agent, outcome }, { paseo }) => {
      refreshFor(agent, paseo);
      if (outcome.kind === "failed") await notifyIfBackground(server.notifications, agent, "error", log);
    }),
    server.addHook("agent.archive.after", async ({ agent }, { paseo }) => refreshFor(agent, paseo)),
  ];
  return () => {
    attention.dispose();
    for (const remove of removers) remove();
  };
}
