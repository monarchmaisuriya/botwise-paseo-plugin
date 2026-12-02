import type { PluginHandlerContext } from "@getpaseo/plugin/server";

type PaseoApi = PluginHandlerContext["paseo"];
import { isSupportedProvider, type ProviderOption, UNTESTED_PROVIDERS, type Bot } from "../shared/bots";

export function runtimeConfig(bot: Pick<Bot, "provider" | "model" | "modeId" | "thinkingOptionId" | "providerOptions">) {
  return { provider: `${bot.provider}/${bot.model}`, ...(bot.modeId ? { modeId: bot.modeId } : {}), ...(bot.thinkingOptionId ? { thinkingOptionId: bot.thinkingOptionId } : {}), ...(Object.keys(bot.providerOptions).length ? { options: bot.providerOptions } : {}) };
}

type Snapshot = Awaited<ReturnType<PaseoApi["providers"]["snapshot"]>>;

export function providerOptions(snapshot: Snapshot): ProviderOption[] {
  return snapshot.entries
    .filter((entry) => entry.enabled !== false && entry.status === "ready")
    .map((entry) => {
      const supported = isSupportedProvider(entry.provider);
      return {
        id: entry.provider,
        label: entry.label ?? entry.provider,
        supported,
        note: !supported
          ? "This provider is not known to receive bot instructions, so a bot cannot use it."
          : UNTESTED_PROVIDERS.includes(entry.provider)
            ? "Instruction delivery is not yet tested for this provider."
            : null,
        modes: (entry.modes ?? []).map((mode) => ({ id: mode.id, label: mode.label })),
        models: (entry.models ?? []).filter((model) => model.isSelectable !== false).map((model) => ({ id: model.id, label: model.label, thinkingOptions: (model.thinkingOptions ?? []).map((option) => ({ id: option.id, label: option.label })) })),
        defaultModel: entry.models?.find((model) => model.isDefault)?.id ?? entry.models?.[0]?.id ?? null,
      };
    });
}
