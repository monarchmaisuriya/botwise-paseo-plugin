import { randomBytes } from "node:crypto";
import { join } from "node:path";
import type { Bot } from "../shared/bots";
import {
  isOpen,
  isProtectedWorker,
  type Item,
  type ItemActor,
  type ItemEvent,
  type ItemEvidence,
  type ItemLink,
  type ItemOption,
  type ItemsFile,
  itemsFileSchema,
  type ItemStatus,
  MAX_CLOSED_KEPT,
  MAX_ITEMS,
  openQuestions,
  STATUS_NAMES,
} from "../shared/items";
import { readJson, type BotStore } from "./store";

export type AskInput = { text: string; options: ItemOption[]; recommended: number | null };

export class ItemNotFoundError extends Error {
  constructor(number: number) {
    super(`No item #${number}. List your items with bot_item_list.`);
  }
}

function id(): string {
  return randomBytes(6).toString("hex");
}

function event(by: ItemActor, kind: ItemEvent["kind"], text: string, now: Date, status: ItemStatus | null = null): ItemEvent {
  return { id: id(), at: now.toISOString(), by, kind, text, status };
}

// Closed items beyond MAX_CLOSED_KEPT are dropped oldest first; open items are never dropped.
function trim(items: Item[]): Item[] {
  const closed = items.filter((item) => !isOpen(item.status) && !item.workers?.some(isProtectedWorker)).sort((a, b) => (b.closedAt ?? "").localeCompare(a.closedAt ?? ""));
  const drop = new Set(closed.slice(MAX_CLOSED_KEPT).map((item) => item.number));
  return items.filter((item) => !drop.has(item.number));
}

// A bot's items, kept in items.json in its folder. Every change goes through the bot store's one write queue.
export class ItemStore {
  constructor(private readonly bots: BotStore) {}

  private path(botId: string): string {
    return join(this.bots.dir(botId), "items.json");
  }

  async read(botId: string): Promise<ItemsFile> {
    await this.bots.get(botId);
    return readJson(this.path(botId), itemsFileSchema, { counter: 0, items: [] });
  }

  async list(botId: string): Promise<Item[]> {
    return (await this.read(botId)).items;
  }

  async get(botId: string, number: number): Promise<Item> {
    const item = (await this.list(botId)).find((candidate) => candidate.number === number);
    if (!item) throw new ItemNotFoundError(number);
    return item;
  }

  private change<T>(botId: string, apply: (file: ItemsFile) => T): Promise<T> {
    return this.bots.serialize(async () => {
      const file = await this.read(botId);
      const result = apply(file);
      file.items = trim(file.items);
      itemsFileSchema.parse(file);
      await this.bots.writeAtomic(this.path(botId), `${JSON.stringify(file, null, 2)}\n`);
      return result;
    });
  }

  private update(botId: string, number: number, now: Date, apply: (item: Item) => void): Promise<Item> {
    return this.change(botId, (file) => {
      const item = file.items.find((candidate) => candidate.number === number);
      if (!item) throw new ItemNotFoundError(number);
      apply(item);
      item.updatedAt = now.toISOString();
      return structuredClone(item);
    });
  }

  changeWorker<T>(botId: string, number: number, apply: (item: Item, file: ItemsFile, bot: Bot) => T): Promise<T> {
    return this.bots.serialize(async () => {
      const bot = await this.bots.get(botId);
      const file = await this.read(botId);
      const item = file.items.find((candidate) => candidate.number === number);
      if (!item) throw new ItemNotFoundError(number);
      const result = apply(item, file, bot);
      file.items = trim(file.items);
      itemsFileSchema.parse(file);
      await this.bots.writeAtomic(this.path(botId), `${JSON.stringify(file, null, 2)}\n`);
      return result;
    });
  }

  add(botId: string, input: { title: string; description?: string | null; doneMeans?: string | null; status?: ItemStatus; chatId: string | null; links?: ItemLink[] }, now = new Date()): Promise<Item> {
    return this.change(botId, (file) => {
      if (file.items.filter((item) => isOpen(item.status)).length >= MAX_ITEMS) throw new Error(`This bot has ${MAX_ITEMS} open items. Close some before adding more.`);
      const status = input.status ?? "planned";
      if (!["planned", "working"].includes(status)) throw new Error("A new item starts Planned or In progress.");
      const stamp = now.toISOString();
      file.counter += 1;
      const item: Item = {
        number: file.counter,
        title: input.title.trim(),
        description: input.description?.trim() || null,
        doneMeans: input.doneMeans?.trim() || null,
        status,
        chatId: input.chatId,
        wait: null,
        closeNote: null,
        questions: [],
        links: input.links ?? [],
        events: [event("bot", "made", input.title.trim(), now, status)],
        createdAt: stamp,
        updatedAt: stamp,
        closedAt: null,
      };
      file.items.push(item);
      return structuredClone(item);
    });
  }

  // Sets fields, status, a comment recorded with the move, and questions for Needs you.
  set(
    botId: string,
    number: number,
    input: { title?: string; description?: string | null; doneMeans?: string | null; status?: ItemStatus; comment?: string; wait?: string; reason?: string; asks?: AskInput[]; evidence?: Omit<ItemEvidence, "source" | "recordedAt"> },
    by: ItemActor,
    now = new Date(),
  ): Promise<Item> {
    return this.update(botId, number, now, (item) => {
      const reopening = !isOpen(item.status) && (input.status !== undefined ? isOpen(input.status) : Boolean(input.asks?.length));
      if (input.title !== undefined || input.description !== undefined || input.doneMeans !== undefined || reopening) delete item.evidence;
      if (input.evidence !== undefined) item.evidence = { ...input.evidence, source: by === "owner" ? "owner" : "bot", recordedAt: now.toISOString() };
      if (input.title !== undefined) item.title = input.title.trim();
      if (input.description !== undefined) item.description = input.description?.trim() || null;
      if (input.doneMeans !== undefined) item.doneMeans = input.doneMeans?.trim() || null;
      if (input.title !== undefined || input.description !== undefined || input.doneMeans !== undefined) item.events.push(event(by, "edited", "changed the item", now));
      if (input.status === "waiting" && !input.wait?.trim()) throw new Error("Waiting needs a note saying what it waits on.");
      if (input.status === "canceled" && !input.reason?.trim()) throw new Error("Canceling needs a reason.");
      if (input.asks?.length && input.status !== undefined && input.status !== "needs_you") throw new Error("Questions go with the Needs you status.");
      if (input.comment?.trim()) item.events.push(event(by, "comment", input.comment.trim(), now));
      if (input.asks?.length) {
        // A new set of questions replaces any earlier ones still unanswered.
        item.questions = item.questions.filter((question) => question.answer !== null);
        for (const ask of input.asks) {
          if (ask.recommended !== null && (ask.recommended < 0 || ask.recommended >= ask.options.length)) throw new Error("--recommended must point at one of the options.");
          item.questions.push({ id: id(), text: ask.text.trim(), options: ask.options.map((option) => ({ ...option, label: option.label.trim() })), recommended: ask.recommended, answer: null, answeredAt: null });
          item.events.push(event(by, "asked", ask.text.trim(), now));
        }
      }
      const status = input.status ?? (input.asks?.length ? "needs_you" : undefined);
      if (status && status !== item.status) {
        item.status = status;
        item.wait = status === "waiting" ? input.wait!.trim() : null;
        item.closedAt = isOpen(status) ? null : now.toISOString();
        item.closeNote = status === "canceled" ? input.reason!.trim() : status === "done" ? (input.comment?.trim() ?? null) : null;
        item.events.push(event(by, "status", STATUS_NAMES[status], now, status));
      } else if (status === "waiting") item.wait = input.wait!.trim();
    });
  }

  comment(botId: string, number: number, text: string, by: ItemActor, now = new Date()): Promise<Item> {
    if (!text.trim()) throw new Error("The comment is empty.");
    return this.update(botId, number, now, (item) => item.events.push(event(by, "comment", text.trim(), now)));
  }

  link(botId: string, number: number, links: ItemLink[], now = new Date()): Promise<Item> {
    return this.update(botId, number, now, (item) => {
      for (const link of links) {
        if (item.links.some((existing) => existing.kind === link.kind && existing.ref === link.ref)) continue;
        item.links.push(link);
        item.events.push(event("bot", "linked", link.title ?? link.ref, now));
      }
    });
  }

  // The owner's answer: recorded on the question and as a comment, and the item goes back to In progress
  // once no question is left open.
  answer(botId: string, number: number, questionId: string | null, answer: string, now = new Date()): Promise<Item> {
    if (!answer.trim()) throw new Error("The answer is empty.");
    return this.update(botId, number, now, (item) => {
      const question = questionId ? item.questions.find((candidate) => candidate.id === questionId) : openQuestions(item)[0];
      if (questionId && !question) throw new Error("That question is no longer on this item.");
      if (question && question.answer === null) {
        question.answer = answer.trim();
        question.answeredAt = now.toISOString();
      }
      item.events.push(event("owner", question ? "answered" : "comment", question ? `${question.text} → ${answer.trim()}` : answer.trim(), now));
      if (item.status === "needs_you" && openQuestions(item).length === 0) {
        item.status = "working";
        item.events.push(event("botwise", "status", STATUS_NAMES.working, now, "working"));
      }
    });
  }

  // Follow-up bookkeeping on many items at once. It never touches updatedAt, so a pass is not activity and an
  // item it counts still looks as quiet as it is. Items the callback returns a question for move to Needs you.
  followUpPass(botId: string, numbers: readonly number[], apply: (item: Item) => { ask: string } | null, now = new Date()): Promise<number[]> {
    return this.change(botId, (file) => {
      const escalated: number[] = [];
      for (const number of numbers) {
        const item = file.items.find((candidate) => candidate.number === number);
        if (!item || !isOpen(item.status) || item.status === "needs_you") continue;
        const escalate = apply(item);
        if (!escalate) continue;
        item.questions = item.questions.filter((question) => question.answer !== null);
        item.questions.push({ id: id(), text: escalate.ask, options: [{ label: "Keep working on it", detail: "Back to In progress" }, { label: "Cancel it", detail: "Tell the bot to cancel the item" }], recommended: null, answer: null, answeredAt: null });
        item.events.push(event("botwise", "asked", escalate.ask, now));
        item.status = "needs_you";
        item.wait = null;
        item.events.push(event("botwise", "status", STATUS_NAMES.needs_you, now, "needs_you"));
        item.updatedAt = now.toISOString();
        escalated.push(number);
      }
      return escalated;
    });
  }

  // Items open longer than `days` without activity, for the Stale group.
  static stale(items: readonly Item[], days: number | null, now = Date.now()): Set<number> {
    if (days === null) return new Set();
    const cutoff = now - days * 86_400_000;
    return new Set(items.filter((item) => isOpen(item.status) && item.status !== "needs_you" && Date.parse(item.updatedAt) < cutoff).map((item) => item.number));
  }
}
