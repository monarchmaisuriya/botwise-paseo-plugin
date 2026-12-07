import type { HomeData } from "../shared/bots";
import type { Proposal } from "../shared/workflows";

export type InboxBotData = { home: HomeData; proposals: { proposals: Proposal[] } };
export function inboxBotRows(loaded: InboxBotData[]) {
  return {
    questions: loaded.flatMap(({ home }) => home.items.filter((item) => item.status === "needs_you").map((item) => ({ bot: home.bot, item }))),
    changes: loaded.flatMap(({ home, proposals }) => proposals.proposals.filter((row) => ["pending", "applying", "uncertain"].includes(row.state)).map((proposal) => ({ bot: home.bot, proposal }))),
    uncertain: loaded.filter(({ home }) => !!home.bot.homeCreation),
  };
}
