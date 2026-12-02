import { useComposer, useRpc } from "@getpaseo/plugin/client";
import { Select } from "@getpaseo/plugin/client/ui";
import { useQuery } from "@tanstack/react-query";
import { type Bot, BOT_METADATA_KEY, botsOnlyRpc, isSupportedProvider } from "../shared/bots";

const NONE = "";

export function useBotNames() {
  const botsOnly = useRpc(botsOnlyRpc);
  return useQuery({ queryKey: ["bots", "names"], queryFn: () => botsOnly({}), staleTime: 30_000 });
}

function boundId(metadata: Readonly<Record<string, unknown>>): string {
  const value = metadata[BOT_METADATA_KEY];
  const botId = typeof value === "object" && value !== null ? (value as { botId?: unknown }).botId : undefined;
  return typeof botId === "string" ? botId : NONE;
}

// A "Bot" control in new-agent composers. Picking a bot binds the new agent to it (the server's create hook
// checks the binding and its open hook adds the bot's instructions) and sets the bot's agent, model and mode.
// A running agent cannot be rebound, so there the control only names its bot.
export function ComposerBotPicker() {
  const composer = useComposer();
  const bots = useBotNames();
  const current = boundId(composer.agent.metadata);
  const all = bots.data?.bots ?? [];
  const usable = all.filter((bot) => bot.enabled && isSupportedProvider(bot.provider));

  if (composer.context === "agent") {
    const bot = all.find((candidate) => candidate.id === current);
    if (!bot) return null;
    return <Select title="Bot" icon="Bot" disabled value={bot.id} options={[{ value: bot.id, label: bot.name }]} onValueChange={() => undefined} />;
  }
  if (usable.length === 0) return null;

  const pick = async (botId: string) => {
    if (botId === NONE) {
      await composer.setMetadata({ [BOT_METADATA_KEY]: null });
      return;
    }
    const bot: Bot | undefined = usable.find((candidate) => candidate.id === botId);
    if (!bot) throw new Error("That bot is no longer available.");
    await composer.setProvider(bot.provider);
    await composer.setModel(bot.model);
    if (bot.modeId) await composer.setMode(bot.modeId);
    if (bot.thinkingOptionId) await composer.setThinking(bot.thinkingOptionId);
    if (Object.keys(bot.providerOptions).length) await composer.setOptions(bot.providerOptions);
    await composer.setMetadata({ [BOT_METADATA_KEY]: { botId: bot.id } });
  };

  return (
    <Select
      title="Bot"
      icon="Bot"
      value={usable.some((bot) => bot.id === current) ? current : NONE}
      options={[{ value: NONE, label: "No bot", description: "A plain chat" }, ...usable.map((bot) => ({ value: bot.id, label: bot.name, description: bot.purpose || undefined }))]}
      onValueChange={({ value }) => pick(value)}
    />
  );
}
