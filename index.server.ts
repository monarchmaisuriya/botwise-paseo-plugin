import { registerMeetings } from "./server/meetings";
import { registerLibrary } from "./server/library";
import { registerTeams } from "./server/teams";
import { learnRpc, specialistsRpc } from "./shared/crew";
import { learnFromChat, requireOwner, specialistItems } from "./server/crew";
import { ChatModels } from "./server/chat-model";
import { chatModelRpc } from "./shared/chat-model";
import { classifyMessage, writeDraft } from "./server/drafts";
import { Routes, fingerprint, specialist } from "./server/observation-routing";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import type { PluginHandlerContext, PluginHookAgent, PluginServerContext } from "@getpaseo/plugin/server";
import { automationWebhookRpc, BOT_ENV, BOT_METADATA_KEY, type BindingSource, type Bot, toolPolicyRpc } from "./shared/bots";
import { type Automation, isOpen } from "./shared/items";
import { AutomationStore, dispatchFingerprint } from "./server/automations";
import { AutomationFolderError, resolveFolder } from "./server/automation-folder";
import { lookAround, tidyUp } from "./server/background";
import { bindOnCreate, binding, boundBotId, connectorThread, instructOnOpen, ToolPolicyNotes } from "./server/hooks";
import { ItemStore } from "./server/items";
import { notifyIfBackground, notifyItem } from "./server/notify";
import { resolveDataRoot } from "./server/paseo-home";
import { createAttentionFeed, registerRpcs, type Services } from "./server/rpc";
import { ensureHomeChat, queueHomePrompt, registerHomeRpcs, sendWhenIdle } from "./server/rpc-home";
import { Scheduler } from "./server/scheduler";
import { BotStore } from "./server/store";
import { automationTools, instructionsTool, isOwnBookkeeping, itemTools, memoryTools, replyTool, type Stores, suggestTool, workerTool } from "./server/tools";
import { Connectors } from "./server/connectors/manager";
import { Vault } from "./server/connectors/vault";
import { registerConnectorRpcs } from "./server/connectors/rpc";
import { runtimeConfig } from "./server/providers";
import { workflowTools } from "./server/workflow-tools";
import { offerApprovalsTool, requestWorkspaceTool, statusTool } from "./server/slack-tools";
import { decideProposal, registerWorkflowRpcs } from "./server/workflow-rpc";
import { handleSlackAction } from "./server/slack-actions";
import { DelegationStore, delegationTools } from "./server/delegations";
import { ProposalStore } from "./server/proposals";
import { deliverRunResult, lastTurnText } from "./server/automation-runs";
import { MemoryFiles } from "./server/memory-files";
import { BotMcpServers, mcpServersFor } from "./server/mcp-servers";
import { WorkerStore } from "./server/workers";
import { sendWorkerModeNotices } from "./server/worker-mode-notice";
import { FollowUpLedger, runFollowUp } from "./server/follow-up";
import { ApprovalRules, ownerStarted, rememberedApproval } from "./server/approvals";
import { WEBHOOK_PORT, WebhookListener, WebhookSecrets, webhookPrompt } from "./server/webhooks";
import { automationWorkspace } from "./server/placement";
import { runLabel, runMessage } from "./server/run-message";
import { startupCleanup, checkWorkspaceAdmission, finishWorkspaceAdmission, checkBotCreation, cleanupLateCreation } from "./server/bot-cleanup";
import { PipelineStore } from "./server/pipeline-store";
import { PipelineRuntime, isPipelineAgent } from "./server/pipeline-runtime";
import { registerPipelineRpcs, startPipeline, freezePipelineBots } from "./server/pipeline-rpc";
import { prioritiesRpc } from "./shared/proactivity";
import { ownerContext, OwnerMessages, Priorities } from "./server/proactivity";
import { stopPluginServices } from "./server/shutdown";

type PaseoApi = PluginHandlerContext["paseo"];

export default function contribute(server: PluginServerContext) {
  const log = (line: string) => console.log(line);
  let stopping = false;
  let stores: Promise<Stores & { connectors: Connectors }> | null = null;
  const getStores = () => {
    const dataDir = (server as PluginServerContext & { dataDir?: string }).dataDir;
    stores ??= (dataDir ? Promise.resolve(dataDir) : resolveDataRoot()).then(async (root) => {
      console.log(`botwise: data folder ${root}`);
      const bots = new BotStore(root);
      const automations = new AutomationStore(bots);
      const items = new ItemStore(bots);
      for (const bot of await bots.list()) {
        await bots.recoverHomeHandoff(bot.id);
        await new ProposalStore(bots).recover(bot.id);
        await new DelegationStore(bots).recover(bot.id);
        await automations.recover(bot.id);
        await new WorkerStore(bots, items).recover(bot.id);
      }
      await automations.reconcileSpecialist(new PipelineStore(bots), true);
      const connectors: Connectors = new Connectors({
        vault: new Vault(join(root, "connectors")),
        bots,
        notify: (title, body) => void server.notifications.send({ title: `Botwise: ${title}`, body, key: `connector:${title}`, open: { type: "screen", screenId: "bots" } }).catch(() => undefined),
        log,
        onAction: (action, paseo) => handleSlackAction(action, paseo, {
          dmUser: (userId, text) => connectors.dmUser(userId, text),
          settle: (channel, ts, text) => connectors.settle(channel, ts, text),
          proposals: (botId) => new ProposalStore(bots).list(botId),
          decide: (api, botId, id, choice) => decideProposal(services, api, botId, id, choice),
          answered: (api) => void services.afterAnswer(api).catch(() => undefined),
          log,
        }),
      });
      return { bots, items, automations, connectors };
    });
    return stores;
  };
  const messages = new OwnerMessages();
  const background = (server as PluginServerContext & { paseo?: PaseoApi }).paseo;
  const getStore = async () => (await getStores()).bots;
  let pipelineRuntime: Promise<PipelineRuntime> | null = null;
  const getPipelineRuntime = () => {
    pipelineRuntime ??= getStore().then(async (bots) => {
      const store = new PipelineStore(bots);
      const routes = new Routes(bots);
      const runtime = new PipelineRuntime(store, { log,
        checkWatch: async run => {
          const route = await routes.owner(run.requestKey.slice(6));
          const { automations, connectors } = await getStores();
          const job = (await automations.list(route.botId)).find(row => row.id === route.automationId);
          const bot = await bots.get(route.botId);
          const definition = (await store.listDefinitions()).find(row => row.id === run.definition.id);
          if (!background || !bot.enabled || !job?.active || !job.watch || !bot.connectors.github?.on || !bot.connectors.github.repos.some(repo => repo.toLowerCase() === job.watch!.repo) || !definition || definition.revision !== run.definition.revision || !route.linked || route.generation !== await connectors.githubGeneration()) throw new Error("Specialist permission or source changed.");
          specialist(definition);
          if (fingerprint(await freezePipelineBots(bots, background, definition)) !== route.snapshot) throw new Error("Specialist settings changed.");
        },
        reconcile: async () => (await getStores()).automations.reconcileSpecialist(store),
        startScheduled: async (paseo, definition, key) => { await startPipeline(runtime, paseo, definition.id, {}, key, definition.revision); } });
      await runtime.initialize();
      return runtime;
    });
    return pipelineRuntime;
  };
  const sweepDeletedBots = startupCleanup(getStore, async (message) => {
    log(`botwise: ${message}`);
    await server.notifications.send({ title: "Botwise: deleted-bot cleanup", body: message, key: "deleted-bot-cleanup", open: { type: "screen", screenId: "bots" } });
  });

  // Tool sets by binding source (see BINDING_SOURCES in shared/bots.ts). Built once the stores exist.
  const perRunSuggestions = new Map<string, number>();
  let toolSets: Record<BindingSource | "connector", ReturnType<typeof itemTools>> | null = null;
  const toolsFor = async (source: BindingSource, connector: boolean) => {
    if (!toolSets) {
      const resolved = await getStores();
      const items = itemTools(resolved, (botId, item) => {
        void resolved.bots.get(botId).then(async (bot) => {
          if (item.status === "needs_you" && bot.notifications.needsPermission) {
            const ask = item.questions.find((question) => question.answer === null)?.text;
            await notifyItem(server.notifications, bot, "needs you", `#${item.number} ${item.title}${ask ? `: ${ask}` : ""}`, `item:${item.number}:needs`, log);
          } else if (item.status === "done" && bot.notifications.taskComplete) {
            await notifyItem(server.notifications, bot, "done", `#${item.number} ${item.title}`, `item:${item.number}:done`, log);
          }
        }).catch(() => undefined);
      });
      toolSets = {
        app: [...items, ...memoryTools(resolved), ...automationTools(resolved), workerTool(resolved), instructionsTool(resolved), ...workflowTools(resolved), ...delegationTools(resolved.bots)] as never,
        env: items as never,
        connector: [...items, workflowTools(resolved)[0], replyTool(resolved, (thread, ask, agentId, text, botName) => resolved.connectors.reply(thread, ask, agentId, text, botName)), statusTool(resolved, resolved.connectors), requestWorkspaceTool(resolved, resolved.connectors), offerApprovalsTool(resolved.connectors)] as never,
        look: [suggestTool(resolved, perRunSuggestions)] as never,
        tidy: [],
        worker: [],
        "slack-workspace": [],
      };
    }
    return toolSets[source === "env" && connector ? "connector" : source];
  };

  // Every tool Botwise can attach, across sources, for matching a provider's tool policy against Botwise's own tools.
  const allToolNames = async () => {
    await toolsFor("app", false);
    return [...new Set(Object.values(toolSets!).flat().map((tool) => tool.name))];
  };
  const toolPolicy = new ToolPolicyNotes();

  const attention = createAttentionFeed(server, getStores, (paseo) => services.connect(paseo));

  async function deliver(paseo: PaseoApi, agentId: string, text: string): Promise<boolean> {
    try {
      await sendWhenIdle(paseo, agentId, text);
      return true;
    } catch (error) {
      log(`botwise: could not deliver to ${agentId}: ${error instanceof Error ? error.message : String(error)}`);
      return false;
    }
  }

  // One automation run: the prompt goes to the Home Chat or a new chat, and the run is recorded. The slot is
  // claimed before anything starts, so a reload never runs it twice.
  async function runAutomation(paseo: PaseoApi, bot: Bot, automation: Automation, slot: Date, manual = false, webhookBody: string | null = null): Promise<void> {
    const { automations, connectors } = await getStores();
    if (automation.watch && (!background || manual)) throw new Error("Watched jobs require an owner-capable host and a scheduled check.");
    const observation = automation.watch && !manual ? await connectors.observe(bot, automation.watch) : undefined;
    let at = new Date().toISOString();
    const childId = automation.runIn !== "home" ? randomUUID() : null;
    const run = { at, status: "running" as const, agentId: childId, outcome: "running" as const, turnId: null, note: webhookBody !== null ? "Started by webhook" : manual ? "Run now" : null };
    const admission = await automations.admit(bot.id, automation.id, manual ? null : slot.toISOString(), { ...run, phase: automation.runIn === "home" ? "dispatching" : "creating" }, automation.after ?? [], dispatchFingerprint(automation), observation);
    if (admission.alert) await notifyItem(server.notifications, bot, `${automation.name} paused`, admission.reason!, `check:${automation.id}:${slot.toISOString()}`, log);
    if (!admission.admitted || !admission.run) {
      if (manual) throw new Error(admission.reason ?? "Run was not admitted.");
      log(`botwise: automation ${automation.id} skipped: ${admission.reason}`);
      return;
    }
    at = admission.run.at;
    if (observation && "key" in observation && automation.watch) {
      const target = automation.watch.workflow;
      const current = await (await getStore()).get(bot.id);
      const allowed = current.enabled && current.connectors.github?.on && current.connectors.github.repos.some(repo => repo.toLowerCase() === automation.watch!.repo) && observation.generation === await connectors.githubGeneration();
      if (target) {
        try {
          if (!allowed || !background) throw new Error("No current specialist permission.");
          const finding = `${automation.watch.repo}#${automation.watch.number} at ${observation.head}: checks failed`;
          await startPipeline(await getPipelineRuntime(), background, target.id, { finding }, `watch:${observation.key}`, target.revision);
        } catch (error) {
          const runs = await (await getPipelineRuntime()).store.listRuns();
          if (!runs.some(row => row.requestKey === `watch:${observation.key}`)) await automations.settleSpecialist(bot.id, automation.id, observation.key, "failed", "Could not start specialist. Review workflow settings and access.");
          throw error;
        }
        return;
      }
      if (!allowed) {
        await automations.finish(bot.id, automation.id, at, { outcome: "failed", note: "GitHub access changed before launch." });
        return;
      }
      automation = { ...automation, prompt: `${automation.prompt}\nObserved ${automation.watch.repo}#${automation.watch.number} at ${observation.head}.` };
    }
    // Home Chat gets the whole task as a message; other runs get a label, with the task in hidden instructions.
    const prompt = `[Botwise automation "${automation.name}", ${slot.toLocaleString()}]\n${webhookBody !== null ? webhookPrompt(automation.prompt, webhookBody) : automation.prompt}`;
    const runtime = runtimeConfig(automation.runtime ?? bot);
    const message = runMessage(automation, slot, runtime.provider, webhookBody);
    const config = message.systemPrompt ? { ...runtime, systemPrompt: message.systemPrompt } : runtime;
    const label = runLabel(automation, slot);
    let cwd = bot.cwd;
    try {
      if (automation.runIn !== "home") cwd = await resolveFolder((await (await getStore()).get(bot.id)).cwd, automation.folder);
    } catch (error) {
      const note = error instanceof Error ? error.message : String(error);
      await automations.finish(bot.id, automation.id, at, { status: "skipped", outcome: "failed", note });
      log(`botwise: automation ${automation.id} folder refused: ${note}`);
      if (bot.notifications.couldNotFinish) await notifyItem(server.notifications, bot, `${automation.name} couldn't run`, note, `run:${automation.id}`, log);
      if (manual) throw error;
      return;
    }
    try {
      let agentId: string;
      if (automation.runIn === "home") agentId = await ensureHomeChat(services, paseo, await (await getStore()).get(bot.id), prompt);
      else if (automation.runIn === "workspace") {
        const workspaceId = await automationWorkspace(paseo, await getStore(), bot, automation, cwd, log);
        const agent = await paseo.workspaces.ref(workspaceId).agents.create({ agentId: childId!, idempotencyKey: `botwise-automation:${automation.id}:${at}`, clientMessageId: `botwise-automation:${automation.id}:${at}:initial`, config, title: label, background: false, prompt: message.prompt, metadata: { [BOT_METADATA_KEY]: { botId: bot.id, automation: automation.id, automationRunAt: at } } });
        if (agent.id !== childId) throw new Error("Tab creation returned a different identity. Inspect the reserved agent; the run was not repeated.");
        agentId = agent.id;
        log(`botwise: automation ${automation.id} started ${agentId} in workspace ${workspaceId}`);
      }
      else {
        const agent = await paseo.agents.create({
          agentId: childId!,
          idempotencyKey: `botwise-automation:${automation.id}:${at}`,
          config,
          cwd,
          title: `${bot.name} · ${label}`,
          prompt: message.prompt,
          background: true,
          metadata: { [BOT_METADATA_KEY]: { botId: bot.id, automation: automation.id, automationRunAt: at, deliver: "home" } },
        });
        agentId = agent.id;
      }
      await automations.finish(bot.id, automation.id, at, { status: "running", agentId, outcome: automation.runIn === "home" ? "launched" : "running", note: automation.runIn === "home" ? "Prompt delivered to Home Chat; task completion is not tracked separately." : "Agent started; awaiting task outcome." });
      log(`botwise: automation ${automation.id} ran -> started ${agentId}`);
    } catch (error) {
      const note = error instanceof Error ? error.message : String(error);
      if (error instanceof AutomationFolderError) {
        await automations.finish(bot.id, automation.id, at, { status: "skipped", outcome: "failed", note });
        log(`botwise: automation ${automation.id} folder refused: ${note}`);
        if (bot.notifications.couldNotFinish) await notifyItem(server.notifications, bot, `${automation.name} couldn't run`, note, `run:${automation.id}`, log);
        if (manual) throw error;
        return;
      }
      await automations.finish(bot.id, automation.id, at, { status: "skipped", outcome: "unknown", phase: "unknown", note: `Dispatch outcome unknown; inspect the recorded agent before repeating. ${note}` });
      log(`botwise: automation ${automation.id} dispatch unknown`);
      if (bot.notifications.couldNotFinish) await notifyItem(server.notifications, bot, `${automation.name} couldn't run`, note, `run:${automation.id}`, log);
    }
  }

  let rotation = 0;
  const scheduler = new Scheduler({
    listBots: async () => (await getStore()).list(),
    automations: { list: async (botId: string) => (await getStores()).automations.list(botId) } as AutomationStore,
    runAutomation,
    drafts: async bots => {
      if (!background) return;
      const service = (await getStores()).connectors.priorities();
      const start = rotation++ % Math.max(1,bots.length);
      const ordered = [...bots.slice(start),...bots.slice(0,start)];
      for (const phase of ["draft","infer"]) for (const bot of ordered) {
        if (!bot.enabled || stopping) continue;
        try {
          if (phase === "draft") await service.draft(bot.id,writeDraft);
          else await service.infer(bot.id,classifyMessage);
        } catch { log(`botwise: ${phase} unavailable for ${bot.id}. Inspect Today and Claude sign-in.`); }
      }
    },
    lookAround: async (paseo, bot) => {
      const { bots, automations, items } = await getStores();
      return lookAround(paseo, bots, automations, bot, new Date(), (await items.list(bot.id)).filter((item) => isOpen(item.status)));
    },
    tidyUp: async (paseo, bot) => tidyUp(paseo, await getStore(), bot),
    followUp: async (paseo, bot, slot) => {
      const { bots, items } = await getStores();
      return runFollowUp(bots, items, new FollowUpLedger(bots), {
        homeChat: (current) => ensureHomeChat(services, paseo, current),
        pendingPermissions: async (agentId) => (await paseo.agents.ref(agentId).refresh())?.agent.pendingPermissions.length ?? 0,
        send: (agentId, text, messageId) => paseo.agents.ref(agentId).send(text, { messageId, activeTurnBehavior: "queue" }).then(() => undefined),
        escalated: async (current, moved) => {
          if (!current.notifications.needsPermission) return;
          for (const item of moved) await notifyItem(server.notifications, current, "needs you", `#${item.number} ${item.title}: no progress after follow-ups`, `item:${item.number}:needs`, log);
        },
      }, bot.id, slot);
    },
    log,
  });

  let workerModeNotices: Promise<void> | null = null;
  // Webhooks: a listener on 127.0.0.1, started when the first webhook exists. A call starts the automation through
  // the same admission as Run now, so pause, overlap and run limits apply.
  let livePaseo: PaseoApi | null = null;
  let webhooksStarted: Promise<void> | null = null;
  let secrets: WebhookSecrets | null = null;
  let listener: WebhookListener | null = null;
  const webhookSecrets = (bots: BotStore) => (secrets ??= new WebhookSecrets(join(bots.root, "webhooks.json"), bots));
  const webhookListener = (bots: BotStore) => (listener ??= new WebhookListener(webhookSecrets(bots), async (botId, automationId, body) => {
    const paseo = livePaseo;
    if (!paseo) return { started: false, reason: "Botwise is not connected to Paseo yet." };
    const { automations } = await getStores();
    const bot = await bots.get(botId).catch(() => null);
    const automation = bot ? (await automations.list(botId)).find((row) => row.id === automationId) : undefined;
    // A hook whose bot or automation was deleted (by any route) is dropped, so its address answers like any unknown one.
    if (!bot || !automation) { await webhookSecrets(bots).remove(botId, automationId); return { started: false, reason: null, gone: true }; }
    // A webhook body is outside text: it never runs in the owner's Home Chat, and a paused automation stays paused.
    if (automation.runIn === "home") return { started: false, reason: "Webhooks cannot start Home Chat automations. Choose another Runs in option." };
    if (!automation.active) return { started: false, reason: "This automation is paused." };
    try {
      await runAutomation(paseo, bot, automation, new Date(), true, body);
      return { started: true, reason: null };
    } catch (error) {
      return { started: false, reason: error instanceof Error ? error.message : String(error) };
    }
  }, { preferredPort: WEBHOOK_PORT, log }));
  const services: Services = {
    getStore,
    getStores,
    scheduler,
    connect: (paseo) => {
      paseo = background ?? paseo;
      if (stopping) return;
      livePaseo = paseo;
      webhooksStarted ??= getStores().then(async ({ bots }) => { if ((await webhookSecrets(bots).list()).length) await webhookListener(bots).start(); }).catch((error: unknown) => log(`botwise: webhooks not started: ${error instanceof Error ? error.message : String(error)}`));
      void sweepDeletedBots(paseo).catch((error: unknown) => log(`botwise: cleanup notification failed: ${error instanceof Error ? error.message : String(error)}`));
      scheduler.connect(paseo);
      void getPipelineRuntime().then((runtime) => { if (!stopping) { runtime.connect(paseo); runtime.wake(); } }).catch((error: unknown) => log(`botwise: workflows not started: ${error instanceof Error ? error.message : String(error)}`));
      getStores().then(({ connectors }) => { if (!stopping) connectors.connect(paseo); }).catch((error: unknown) => log(`botwise: connectors not started: ${error instanceof Error ? error.message : String(error)}`));
      workerModeNotices ??= getStore().then((bots) => sendWorkerModeNotices(bots, async (bot, text) => { await queueHomePrompt(paseo, bot.homeChatId!, text); }, log)).catch((error: unknown) => log(`botwise: worker mode notices failed: ${error instanceof Error ? error.message : String(error)}`));
    },
    afterAnswer: (paseo) => attention.refresh(paseo),
    deliver,
    // A manual run is its own slot; it never takes the place of a scheduled one.
    probeWatch: async (bot, watch) => (await getStores()).connectors.observe(bot, watch),
    runAutomationNow: async (paseo, bot, automation) => { await runAutomation(paseo, bot, automation, new Date(), true); return true; },
    automationDeleted: async (botId, id) => webhookSecrets(await getStore()).remove(botId, id),
  };
  server.handle(automationWebhookRpc, async ({ botId, id, action }, { paseo }) => {
    services.connect(paseo);
    const { bots, automations } = await getStores();
    if (!(await automations.list(botId)).some((row) => row.id === id)) throw new Error("That automation no longer exists.");
    const store = webhookSecrets(bots);
    if (action === "remove") { await store.remove(botId, id); return { url: null }; }
    if (action === "create" && (await automations.list(botId)).find((row) => row.id === id)?.runIn === "home") throw new Error("Webhooks cannot start Home Chat automations, because a webhook body is outside text. Choose another Runs in option first.");
    const found = action === "create" ? await store.create(botId, id) : await store.find(botId, id);
    if (!found) return { url: null };
    const port = await webhookListener(bots).start();
    return { url: `http://127.0.0.1:${port}${found.path}` };
  });
  const meetings = registerMeetings(server, getStore);
  registerLibrary(server, getStores);
  registerTeams(server, getPipelineRuntime, background);
  server.handle(learnRpc, async ({ agentId, focus }, context) => learnFromChat(await getStore(), context.paseo, context, agentId, focus));
  server.handle(specialistsRpc, async ({ query }, context) => {
    requireOwner(context);
    return specialistItems(await (await getStore()).list(), query);
  });
  server.handle(chatModelRpc, async (input,context)=>{
    if (!ownerContext(context)) throw new Error("Use a verified owner session to change models.");
    const models=new ChatModels(await getStore());
    if (input.action!=="list") await models.change(context.paseo,input);
    return models.list(context.paseo,input.botId,input.agentId);
  });
  server.handle(prioritiesRpc, async (input, context) => {
    if (!ownerContext(context)) {
      if (input.action !== "list") throw new Error("This action needs a verified owner session.");
      return { available: false, bots: [], rows: [] };
    }
    const { bots, connectors } = await getStores();
    const service = connectors.priorities();
    if (input.action==="settings" && input.expectedRevision===undefined) throw new Error("Reload Today to use the latest settings controls.");
    await service.apply(input);
    return bots.serialize(async () => ({ available: true, bots: await service.settings(), rows: await service.rows() }));
  });
  registerRpcs(server, services);
  server.handle(toolPolicyRpc, () => ({ blocked: toolPolicy.list() }));
  registerHomeRpcs(server, services);
  registerWorkflowRpcs(server, services);
  registerPipelineRpcs(server, services, getPipelineRuntime);
  registerConnectorRpcs(server, services, async () => (await getStores()).connectors);

  // A bot conversation changed in a way the sidebar shows: refresh the list now instead of at the next poll.
  const refreshFor = (agent: PluginHookAgent, paseo: PaseoApi) => {
    services.connect(paseo);
    if (boundBotId(agent.metadata)) void attention.refresh(paseo);
  };
  function progress(botId: string, id: string, signalId: string, status: string) {
    void getStores().then(({ connectors }) => connectors.progress(botId, id, signalId, status)).catch(() => log("botwise: Slack progress delivery failed. Check the connector."));
  }

  // Hooks run for every agent on the daemon. They check the binding before touching the data folder, so a
  // problem with bot data can only affect bot agents.
  const removers = [
    ...(background ? [(server.addHook as unknown as (name: string, fn: (payload: { request: Parameters<OwnerMessages["observe"]>[0] }, context: unknown) => Promise<void>) => () => void)("agent.message.before", async ({ request }, context) => messages.observe(request, context))] : []),
    server.addHook("agent.create.before", async ({ request }, { paseo }) => {
      services.connect(paseo);
      checkWorkspaceAdmission(request.workspaceId);
      const botId = boundBotId(request.metadata) ?? request.env?.[BOT_ENV];
      if (botId) checkBotCreation(botId);
      if (!request.env?.[BOT_ENV] && !boundBotId(request.metadata)) return undefined;
      return bindOnCreate(await getStore(), request, log);
    }),
    server.addHook("terminal.create.before", async ({ request }) => { checkWorkspaceAdmission(request.workspaceId); }),
    server.addHook("agent.create.after", async ({ agent }, { paseo }) => {
      finishWorkspaceAdmission(agent.workspaceId);
      if (boundBotId(agent.metadata)) await cleanupLateCreation(paseo, await getStore(), agent);
    }),
    server.addHook("agent.open.before", async ({ request }, { paseo }) => {
      services.connect(paseo);
      if (isPipelineAgent(request.metadata)) return (await getPipelineRuntime()).open(request);
      if (request.purpose !== "interactive" || !boundBotId(request.metadata)) return undefined;
      const source = binding(request.metadata)?.source ?? "app";
      const tools = await toolsFor(source, connectorThread(request.metadata) !== null);
      const capabilities = request.capabilities as typeof request.capabilities | undefined;
      if (capabilities) toolPolicy.record(request.provider, await allToolNames(), capabilities.disabledTools);
      return instructOnOpen(await getStore(), request, log, () => tools as never, async (botId, boundSource, metadata) => mcpServersFor(new BotMcpServers(await getStore()), botId, { source: boundSource }, metadata, request.agentId));
    }),
    server.addHook("agent.permission.before", async ({ agent, request }, { paseo }) => {
      refreshFor(agent, paseo);
      if (isPipelineAgent(agent.metadata)) { await (await getPipelineRuntime()).permission(agent, request); return; }
      const bound = binding(agent.metadata);
      if (bound && bound.source !== "look" && bound.source !== "tidy") progress(bound.botId, agent.id, request.id, "waiting for approval");
      const runMetadata = agent.metadata[BOT_METADATA_KEY];
      if (bound && runMetadata && typeof runMetadata === "object" && !Array.isArray(runMetadata)) {
        const automationId = Reflect.get(runMetadata, "automation");
        const runAt = Reflect.get(runMetadata, "automationRunAt");
        if (typeof automationId === "string" && typeof runAt === "string") await (await getStores()).automations.finish(bound.botId, automationId, runAt, { status: "running", outcome: "waiting_permission" });
      }
      // A bot's own bookkeeping (its items, reading its automations, suggestions) never waits on the owner:
      // it touches nothing outside the bot. Memory, instructions, automations and workers still ask.
      if (bound && isOwnBookkeeping(request)) {
        await paseo.agents.ref(agent.id).respondToPermission({ requestId: request.id, response: { behavior: "allow" } }).catch((error: unknown) => log(`botwise: could not approve ${request.name}: ${error instanceof Error ? error.message : String(error)}`));
        return;
      }
      if (bound && await rememberedApproval(new ApprovalRules(await getStore()), bound, request, agent.cwd, agent.metadata)) {
        await paseo.agents.ref(agent.id).respondToPermission({ requestId: request.id, response: { behavior: "allow" } }).catch((error: unknown) => log(`botwise: could not apply remembered approval: ${error instanceof Error ? error.message : String(error)}`));
        log(`botwise: remembered approval used on ${agent.id}`);
        return;
      }
      if (bound && (bound.source === "look" || bound.source === "tidy")) return;
      const bot = bound ? await (await getStore()).get(bound.botId).catch(() => null) : null;
      if (bot && !bot.notifications.needsPermission) return;
      await notifyIfBackground(server.notifications, agent, "permission", log);
    }),
    server.addHook("agent.permission.after", async ({ agent }, { paseo }) => refreshFor(agent, paseo)),
    server.addHook("agent.turn.before", async ({ agent, turnId }, { paseo }) => {
      refreshFor(agent, paseo);
      if (isPipelineAgent(agent.metadata)) { await (await getPipelineRuntime()).beginTurn(agent, turnId); return; }
      const bound = binding(agent.metadata);
      if (bound && turnId && !agent.background && ownerStarted(bound,agent.metadata)) {
        await new ChatModels(await getStore()).begin(bound.botId,agent.id,turnId);
      }
      if (bound && bound.source !== "look" && bound.source !== "tidy") progress(bound.botId, agent.id, turnId ?? randomUUID(), "started");
      const metadata = agent.metadata[BOT_METADATA_KEY];
      if (bound && metadata && typeof metadata === "object" && !Array.isArray(metadata)) {
        const id = Reflect.get(metadata, "automation");
        const at = Reflect.get(metadata, "automationRunAt");
        if (typeof id === "string" && typeof at === "string") await (await getStores()).automations.beginTurn(bound.botId, id, at, agent.id, turnId);
      }
    }),
    server.addHook("agent.turn.after", async ({ agent, outcome, turnId }, { paseo }) => {
      refreshFor(agent, paseo);
      if (isPipelineAgent(agent.metadata)) { await (await getPipelineRuntime()).completeTurn(agent, turnId, outcome); return; }
      const bound = binding(agent.metadata);
      if (bound && bound.source !== "look" && bound.source !== "tidy") progress(bound.botId, agent.id, turnId ?? randomUUID(), outcome.kind);
      if (!bound || bound.source === "look" || bound.source === "tidy") return;
      const bots = await getStore();
      if (background && turnId && outcome.kind==="failed" && outcome.error.code==="rate_limit" && !agent.background && ownerStarted(bound,agent.metadata)) {
        await new ChatModels(bots).onFailure(background,bound.botId,agent.id,turnId,outcome.error.code).catch(()=>log("botwise: model fallback not confirmed. Inspect the chat before switching."));
      }
      await new WorkerStore(bots, (await getStores()).items, {
        homeChat: (bot) => ensureHomeChat(services, paseo, bot),
        send: (agentId, text, messageId) => paseo.agents.ref(agentId).send(text, { sourceAgentId: agent.id, messageId, activeTurnBehavior: "queue" }).then(() => undefined),
      }).finish(agent, outcome, turnId);
      await new DelegationStore(bots).finish(paseo, agent, outcome, turnId);
      const runMetadata = agent.metadata[BOT_METADATA_KEY];
      const deliversHome = runMetadata !== null && typeof runMetadata === "object" && !Array.isArray(runMetadata) && Reflect.get(runMetadata, "deliver") === "home";
      if (runMetadata && typeof runMetadata === "object" && !Array.isArray(runMetadata)) {
        const automationId = Reflect.get(runMetadata, "automation");
        const runAt = Reflect.get(runMetadata, "automationRunAt");
        if (typeof automationId === "string" && typeof runAt === "string") {
          const automations = (await getStores()).automations;
          const result = outcome.kind === "completed" ? "succeeded" : outcome.kind === "canceled" ? "canceled" : "failed";
          const claimed = await automations.completeTurn(bound.botId, automationId, runAt, agent.id, turnId, result, outcome.kind === "failed" ? outcome.error.message : null, deliversHome);
          if (claimed && deliversHome) {
            const automation = (await automations.list(bound.botId)).find((row) => row.id === automationId);
            await deliverRunResult({ paseo, bots, automations, ensureHomeChat: (bot) => ensureHomeChat(services, paseo, bot), notify: (bot, title, body) => notifyItem(server.notifications, bot, title, body, `run-delivery:${automationId}:${runAt}`, log), log, itemTitle: async (botId, number) => (await (await getStores()).items.list(botId)).find((item) => item.number === number)?.title ?? null }, { botId: bound.botId, automationId, automationName: automation?.name ?? agent.title ?? "Automation", runAt, agentId: agent.id, turnId, outcome: result });
          }
        }
      }
      const bot = await bots.get(bound.botId).catch(() => null);
      if (!bot) return;
      if (!deliversHome && bound.source === "app" && outcome.kind !== "canceled") await bots.recordResult(bot.id, agent.id, outcome.kind === "failed");
      // One line per finished owner-chat turn in the bot's daily log, for bot_search_chats. Never fails the turn.
      if (ownerStarted(bound, agent.metadata) && bot.memoryEnabled && outcome.kind === "completed") {
        if (background && turnId) {
          const service = new Priorities(bots);
          if (await service.canCapture(bot.id)) {
            const page = await background.agents.ref(agent.id).timeline.refetch({ direction: "tail", limit: 1, wholeTurns: true });
            if (page.error) log("botwise: owner message unavailable for Today");
            else for (const entry of page.entries) if (entry.turnId === turnId) await messages.complete(service, bot.id, agent.id, turnId, entry.item);
          }
        }
        void lastTurnText(paseo, agent.id, turnId).then((text) => new MemoryFiles(bots).logTurn(bot.id, { at: new Date(), chat: agent.title ?? "Chat", text })).catch((error: unknown) => log(`botwise: daily log not written: ${error instanceof Error ? error.message : String(error)}`));
      }
      // A chat with the bot happened today (memory upkeep runs after such a day), and its first run is over.
      if (bound.source === "app" || bound.source === "env") await bots.mark(bot.id, { lastChatAt: new Date().toISOString(), ...(bot.firstRun && bound.source === "app" && outcome.kind === "completed" ? { firstRun: false } : {}) });
      if (!deliversHome && outcome.kind === "failed" && bot.notifications.couldNotFinish) await notifyIfBackground(server.notifications, agent, "error", log);
    }),
    server.addHook("agent.archive.after", async ({ agent }, { paseo }) => {
      refreshFor(agent, paseo);
      const bound = binding(agent.metadata);
      if (!bound) return;
      const bots = await getStore();
      const bot = await bots.get(bound.botId).catch(() => null);
      if (bot?.homeChatId === agent.id) await bots.mark(bot.id, { homeChatId: null });
    }),
  ];
  return () => {
    stopping = true;
    scheduler.stop();
    void listener?.stop();
    attention.dispose();
    for (const remove of removers) remove();
    return Promise.all([meetings.stop(), stopPluginServices(pipelineRuntime, stores)]).then(() => undefined);
  };
}
