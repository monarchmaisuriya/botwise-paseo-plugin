import { openExternalUrl, type PluginScreenProps, useRpc } from "@getpaseo/plugin/client";
import { Markdown, TextInput } from "@getpaseo/plugin/client/ui";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Text, View } from "react-native";
import { itemAnswerRpc, itemStatusRpc, workerInspectRpc, workerAcknowledgeRpc } from "../shared/bots";
import { ITEM_STATUSES, type Item, type ItemEvent, type ItemQuestion, type ItemStatus, STATUS_NAMES } from "../shared/items";
import { StatusIcon } from "./avatar";
import { evidenceLabel } from "../shared/evidence";
import { Button, errorText, FixedIcon, type Styles, Tip } from "./ui";

const ACTOR: Record<ItemEvent["by"], string> = { bot: "", owner: "You", botwise: "Botwise" };

function eventText(event: ItemEvent, botName: string): string {
  const who = event.by === "bot" ? botName : ACTOR[event.by];
  switch (event.kind) {
    case "made":
      return `${who} added this item`;
    case "status":
      return `${who} moved this to ${event.text}`;
    case "edited":
      return `${who} changed the item`;
    case "linked":
      return `${who} linked ${event.text}`;
    case "asked":
      return `${who} asked: ${event.text}`;
    case "answered":
      return `${who} answered ${event.text}`;
    case "comment":
      return `${who}: ${event.text}`;
  }
}

function time(iso: string): string {
  return new Date(iso).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

export function QuestionCard({ question, botName, styles, busy, onAnswer }: { question: ItemQuestion; botName: string; styles: Styles; busy: boolean; onAnswer(answer: string): void }) {
  const [other, setOther] = useState<string | null>(null);
  const c = styles.colors;
  return (
    <View style={[styles.panel, { borderColor: c.statusWarning, gap: 12 }]}>
      <View style={{ flexDirection: "row", gap: 8, alignItems: "flex-start" }}>
        <View style={{ width: 8, height: 8, borderRadius: 999, backgroundColor: c.statusWarning, marginTop: 6 }} />
        <Text style={[styles.body, { flex: 1, fontWeight: "600" }]} accessibilityRole="header">
          {question.text}
        </Text>
      </View>
      {question.options.length ? (
        <View style={{ gap: 6 }}>
          <Text style={styles.label}>{question.recommended !== null ? "Suggested" : "Options"}</Text>
          <View style={styles.row}>
            {question.options.map((option, index) => (
              <Tip
                key={option.label}
                styles={styles}
                tooltip={`Answer “${option.label}”${question.recommended === index ? " (recommended)" : ""}; it goes to ${botName}'s chat`}
                accessibilityRole="button"
                accessibilityLabel={`${option.label}${question.recommended === index ? ", recommended" : ""}${option.detail ? `. ${option.detail}` : ""}`}
                disabled={busy}
                onPress={() => onAnswer(option.label)}
                style={[styles.optionButton, question.recommended === index ? { borderColor: c.accent } : null]}
              >
                <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                  <Text style={styles.body}>{option.label}</Text>
                  {question.recommended === index ? (
                    <View style={styles.recommended}>
                      <Text style={styles.recommendedText}>Recommended</Text>
                    </View>
                  ) : null}
                </View>
                {option.detail ? <Text style={styles.small}>{option.detail}</Text> : null}
              </Tip>
            ))}
            {other === null ? (
              <Tip styles={styles} tooltip="Write your own answer" accessibilityRole="button" accessibilityLabel="Other answer" disabled={busy} onPress={() => setOther("")} style={[styles.optionButton, { flexDirection: "row", alignItems: "center", gap: 6 }]}>
                <FixedIcon name="Pencil" size={13} color={c.foregroundMuted} />
                <Text style={styles.muted}>Other…</Text>
              </Tip>
            ) : null}
          </View>
        </View>
      ) : null}
      {other !== null || question.options.length === 0 ? (
        <View style={{ gap: 8 }}>
          <TextInput accessibilityLabel={`Your answer to ${botName}`} style={[styles.input, { minHeight: 64, textAlignVertical: "top" }]} multiline value={other ?? ""} onChangeText={setOther} placeholder="Your answer…" autoFocus={other !== null} />
          <View style={styles.row}>
            <Button kind="primary" label={busy ? "Sending…" : "Send answer"} disabled={busy || !(other ?? "").trim()} styles={styles} onPress={() => onAnswer((other ?? "").trim())} />
            {question.options.length ? <Button kind="quiet" label="Cancel" styles={styles} onPress={() => setOther(null)} /> : null}
          </View>
        </View>
      ) : null}
    </View>
  );
}

export function ItemView({ botId, botName, item, styles, navigation, onBack }: { botId: string; botName: string; item: Item; styles: Styles; navigation: PluginScreenProps["navigation"]; onBack(): void }) {
  const answerRpc = useRpc(itemAnswerRpc);
  const statusRpc = useRpc(itemStatusRpc);
  const inspectWorker = useRpc(workerInspectRpc);
  const acknowledgeWorker = useRpc(workerAcknowledgeRpc);
  const queryClient = useQueryClient();
  const [comment, setComment] = useState("");
  const [statusOpen, setStatusOpen] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [workerSnapshot, setWorkerSnapshot] = useState<NonNullable<Item["workers"]>[number] | null>(null);
  const [workerNote, setWorkerNote] = useState("");
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["bots"] });
  const answer = useMutation({
    mutationFn: (input: { questionId: string | null; answer: string }) => answerRpc({ botId, item: item.number, ...input }),
    onSuccess: async () => {
      setComment("");
      await refresh();
    },
  });
  const setStatus = useMutation({ mutationFn: (status: ItemStatus) => statusRpc({ botId, item: item.number, status }), onSuccess: refresh });
  const inspect = useMutation({ mutationFn: (attempt: string) => inspectWorker({ botId, item: item.number, attempt }), onSuccess: refresh, retry: false });
  const acknowledge = useMutation({ mutationFn: () => acknowledgeWorker({ botId, item: item.number, attempt: workerSnapshot!.id, expected: JSON.stringify(workerSnapshot), note: workerNote }), onSuccess: async () => { setWorkerSnapshot(null); setWorkerNote(""); onBack(); await refresh(); }, retry: false });
  const open = item.questions.filter((question) => question.answer === null);
  const chat = item.links.find((link) => link.kind === "chat");
  const others = item.links.filter((link) => link.kind !== "chat");
  const events = showAll ? item.events : item.events.slice(-12);
  const c = styles.colors;

  return (
    <View style={{ gap: 18 }}>
      <View style={{ gap: 10 }}>
        <View style={styles.row}>
          <Button kind="quiet" size="small" icon="ChevronLeft" label="Home" styles={styles} onPress={onBack} />
        </View>
        <Text accessibilityRole="header" style={styles.heading}>
          <Text style={[styles.heading, { color: c.foregroundMuted }]}>#{item.number} </Text>
          {item.title}
        </Text>
        <View style={styles.row}>
          <Tip styles={styles} tooltip="Change status" accessibilityRole="button" accessibilityLabel={`Status ${STATUS_NAMES[item.status]}. Change status`} accessibilityState={{ expanded: statusOpen }} onPress={() => setStatusOpen(!statusOpen)} style={styles.statusPill}>
            <View style={{ width: 14, height: 14, flexShrink: 0, alignItems: "center", justifyContent: "center" }}>
              <StatusIcon status={item.status} styles={styles} size={13} />
            </View>
            <Text style={styles.body}>{STATUS_NAMES[item.status]}</Text>
            <FixedIcon name={statusOpen ? "ChevronUp" : "ChevronDown"} size={12} color={c.foregroundMuted} />
          </Tip>
          <Text style={[styles.small, { flexShrink: 1 }]} numberOfLines={1}>
            Item {item.number} · {chat?.title ?? "Chat"} · {time(item.createdAt)}
          </Text>
        </View>
        {statusOpen ? (
          <View accessibilityRole="menu" accessibilityLabel="Status" style={[styles.panel, { padding: 6, gap: 0, alignSelf: "flex-start" }]}>
            {ITEM_STATUSES.map((status) => (
              <Tip
                key={status}
                styles={styles}
                tooltip={status === item.status ? `Already ${STATUS_NAMES[status]}` : `Move to ${STATUS_NAMES[status]}`}
                accessibilityRole="menuitem"
                accessibilityLabel={STATUS_NAMES[status]}
                accessibilityState={{ checked: status === item.status }}
                onPress={() => {
                  setStatusOpen(false);
                  if (status !== item.status) setStatus.mutate(status);
                }}
                style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 10, minHeight: styles.compact ? 40 : 32, borderRadius: 6 }}
              >
                <View style={{ width: 14, height: 14, flexShrink: 0, alignItems: "center", justifyContent: "center" }}>
                  <StatusIcon status={status} styles={styles} size={13} />
                </View>
                <Text style={styles.body}>{STATUS_NAMES[status]}</Text>
                {status === item.status ? <FixedIcon name="Check" size={13} color={c.accent} /> : null}
              </Tip>
            ))}
          </View>
        ) : null}
        {setStatus.error ? <Text style={styles.danger}>{errorText(setStatus.error)}</Text> : null}
      </View>

      {item.status === "waiting" && item.wait ? (
        <View style={[styles.banner, { flexDirection: "row", gap: 8, alignItems: "center" }]}>
          <StatusIcon status="waiting" styles={styles} size={14} />
          <Text style={[styles.body, { flex: 1, minWidth: 0 }]}>Waiting on {item.wait}</Text>
        </View>
      ) : null}

      <View style={styles.fields}>
        <View style={styles.fieldRow}>
          <Text style={styles.fieldLabel}>Evidence</Text>
          <View style={{ flex: 1, gap: 4 }}>
            <Text style={styles.body}>{evidenceLabel(item)}</Text>
            {item.evidence ? <><Text selectable style={styles.body}>{item.evidence.summary}</Text>{item.evidence.checks.map((check, index) => <Text selectable key={index} style={styles.small}>{check.result.replace(/_/g, " ")}: {check.criterion}{check.reference ? ` · ${check.reference}` : ""}</Text>)}</> : null}
          </View>
        </View>
        {item.links.some((link) => link.kind === "worker") ? <Text style={styles.small}>Closing this item does not stop linked workers. Open a worker to inspect its live state.</Text> : null}
        {chat ? (
          <View style={styles.fieldRow}>
            <Text style={styles.fieldLabel}>Chat</Text>
            {navigation ? (
              <Tip styles={styles} tooltip="Open the chat this item came from" accessibilityRole="link" accessibilityLabel={`Open chat ${chat.title ?? ""}`.trim()} onPress={() => navigation.openAgent({ agentId: chat.ref })} style={{ flexDirection: "row", alignItems: "center", gap: 4, flexShrink: 1, minWidth: 0, borderRadius: 4, paddingHorizontal: 2, marginHorizontal: -2 }}>
                <Text style={[styles.link, { flexShrink: 1 }]} numberOfLines={1}>
                  {chat.title ?? "Open chat"}
                </Text>
                <FixedIcon name="ArrowUpRight" size={12} color={c.accent} />
              </Tip>
            ) : (
              <Text style={styles.body}>{chat.title ?? chat.ref}</Text>
            )}
          </View>
        ) : null}
        {item.doneMeans ? (
          <View style={styles.fieldRow}>
            <Text style={styles.fieldLabel}>Done means</Text>
            <Text style={[styles.body, { flex: 1 }]}>{item.doneMeans}</Text>
          </View>
        ) : null}
        {others.length ? (
          <View style={styles.fieldRow}>
            <Text style={styles.fieldLabel}>Linked</Text>
            <View style={[styles.row, { flex: 1 }]}>
              {others.map((link) => (
                <Tip
                  key={link.ref}
                  styles={styles}
                  tooltip={link.kind === "url" ? `Open ${link.ref}` : link.kind === "worker" ? (navigation ? "Open the worker's chat" : "This app can't open chats from here") : "Open the chat"}
                  accessibilityRole="link"
                  accessibilityLabel={link.title ?? link.ref}
                  accessibilityState={{ disabled: link.kind !== "url" && !navigation }}
                  disabled={link.kind !== "url" && !navigation}
                  onPress={() => (link.kind === "url" ? void openExternalUrl(link.ref) : navigation?.openAgent({ agentId: link.ref }))}
                  style={styles.chipLink}
                >
                  <FixedIcon name={link.kind === "worker" ? "GitBranch" : link.kind === "url" ? "Link" : "MessageSquare"} size={12} color={c.foregroundMuted} />
                  <Text style={[styles.small, { flexShrink: 1, minWidth: 0 }]} numberOfLines={1}>
                    {link.title ?? link.ref}
                  </Text>
                </Tip>
              ))}
            </View>
          </View>
        ) : null}
        {item.closeNote && (item.status === "done" || item.status === "canceled") ? (
          <View style={styles.fieldRow}>
            <Text style={styles.fieldLabel}>{item.status === "done" ? "Note" : "Reason"}</Text>
            <Text style={[styles.body, { flex: 1 }]}>{item.closeNote}</Text>
          </View>
        ) : null}
      </View>

      {item.workers?.length ? <View style={{ gap: 8 }}>
        <Text style={styles.section}>Worker attempts</Text>
        {item.workers.map((worker) => <View key={worker.id} style={styles.panel}>
          <Text style={styles.title}>{worker.title}</Text>
          <Text selectable style={styles.small}>{worker.phase} · {worker.agentId}</Text>
          {worker.note ? <Text selectable style={styles.body}>{worker.note}</Text> : null}
          <View style={styles.row}>
            {navigation ? <Button label="Open native worker" kind="quiet" styles={styles} onPress={() => navigation.openAgent({ agentId: worker.agentId })} /> : null}
            <Button label="Refresh exact identity" kind="quiet" styles={styles} disabled={inspect.isPending} onPress={() => inspect.mutate(worker.id)} />
            {worker.phase === "unknown" && !worker.acknowledgedAt ? <Button label="Acknowledge unknown tracking…" kind="quiet" styles={styles} onPress={() => { setWorkerSnapshot(structuredClone(worker)); setWorkerNote(""); }} /> : null}
          </View>
        </View>)}
        {workerSnapshot ? <View style={{ gap: 8 }}>
          <Text style={styles.body}>Release tracking only. The worker may still exist or run. This does not stop work or mark success; closed-item history may expire normally afterward.</Text>
          <TextInput accessibilityLabel="Reason for acknowledging unknown worker" style={styles.input} value={workerNote} onChangeText={setWorkerNote} maxLength={2_000} />
          <View style={styles.row}><Button label="Release tracking with warning" styles={styles} disabled={!workerNote.trim() || acknowledge.isPending} onPress={() => acknowledge.mutate()} /><Button label="Keep tracking" kind="quiet" styles={styles} onPress={() => setWorkerSnapshot(null)} /></View>
        </View> : null}
        {inspect.error || acknowledge.error ? <Text accessibilityRole="alert" style={styles.danger}>{errorText(inspect.error ?? acknowledge.error)} Refresh and inspect the current attempt before trying again.</Text> : null}
      </View> : null}

      {item.description ? (
        <View style={styles.markdown}>
          <Markdown>{item.description}</Markdown>
        </View>
      ) : null}

      {open.map((question) => (
        <QuestionCard key={question.id} question={question} botName={botName} styles={styles} busy={answer.isPending} onAnswer={(text) => answer.mutate({ questionId: question.id, answer: text })} />
      ))}
      {answer.data && !answer.data.delivered ? <Text style={styles.warning}>Saved on the item, but {botName}'s chat could not be reached. It will see the answer the next time it reads this item.</Text> : null}
      {answer.error ? <Text style={styles.danger}>{errorText(answer.error)}</Text> : null}

      <View style={{ gap: 10 }}>
        <Text style={styles.groupTitle}>Activity</Text>
        {item.events.length > events.length ? (
          <Tip styles={styles} tooltip={`Show ${item.events.length - events.length} earlier events`} accessibilityRole="button" accessibilityLabel="Show earlier activity" onPress={() => setShowAll(true)} style={[styles.moreRow, { paddingLeft: 4, alignSelf: "flex-start", paddingRight: 8 }]}>
            <Text style={styles.link}>Show earlier</Text>
          </Tip>
        ) : null}
        <View style={{ gap: 0 }}>
          {events.map((event) => (
            <View key={event.id} style={styles.activityRow}>
              <View style={styles.activityDot} />
              <View style={{ flex: 1, minWidth: 0 }}>
                {event.kind === "comment" ? (
                  <View style={{ gap: 4 }}>
                    <Text style={styles.small}>
                      {event.by === "bot" ? botName : ACTOR[event.by]} · {time(event.at)}
                    </Text>
                    <View style={styles.markdown}>
                      <Markdown>{event.text}</Markdown>
                    </View>
                  </View>
                ) : (
                  <Text style={styles.muted}>
                    {eventText(event, botName)} <Text style={styles.small}>{time(event.at)}</Text>
                  </Text>
                )}
              </View>
            </View>
          ))}
        </View>
      </View>

      <View style={{ gap: 8 }}>
        <TextInput accessibilityLabel="Comment" style={[styles.input, { minHeight: 64, textAlignVertical: "top" }]} multiline value={comment} onChangeText={setComment} placeholder={open.length ? "Reply or pick an option" : `Reply to ${botName}…`} />
        <View style={styles.row}>
          <Button kind="primary" label={answer.isPending ? "Sending…" : "Comment"} disabled={answer.isPending || !comment.trim()} styles={styles} onPress={() => answer.mutate({ questionId: null, answer: comment.trim() })} />
          <Text style={styles.small}>Goes to {botName}'s chat.</Text>
        </View>
      </View>
    </View>
  );
}
