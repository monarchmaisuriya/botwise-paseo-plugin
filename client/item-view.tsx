import { type PluginScreenProps, useRpc } from "@getpaseo/plugin/client";
import { Icon, Markdown } from "@getpaseo/plugin/client/ui";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Pressable, Text, TextInput, View } from "react-native";
import { itemAnswerRpc, itemStatusRpc } from "../shared/bots";
import { ITEM_STATUSES, type Item, type ItemEvent, type ItemQuestion, type ItemStatus, STATUS_NAMES } from "../shared/items";
import { StatusIcon } from "./avatar";
import { Button, errorText, type Styles } from "./ui";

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

function QuestionCard({ question, botName, styles, busy, onAnswer }: { question: ItemQuestion; botName: string; styles: Styles; busy: boolean; onAnswer(answer: string): void }) {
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
              <Pressable
                key={option.label}
                accessibilityRole="button"
                accessibilityLabel={`${option.label}${question.recommended === index ? ", recommended" : ""}${option.detail ? `. ${option.detail}` : ""}`}
                disabled={busy}
                onPress={() => onAnswer(option.label)}
                style={(state) => [styles.optionButton, question.recommended === index ? { borderColor: c.accent } : null, (state as { hovered?: boolean }).hovered ? { backgroundColor: c.surface2 } : null, busy ? styles.disabled : null]}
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
              </Pressable>
            ))}
            {other === null ? (
              <Pressable accessibilityRole="button" accessibilityLabel="Other answer" disabled={busy} onPress={() => setOther("")} style={[styles.optionButton, { flexDirection: "row", alignItems: "center", gap: 6 }]}>
                <Icon name="Pencil" size={13} color={c.foregroundMuted} />
                <Text style={styles.muted}>Other…</Text>
              </Pressable>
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
  const queryClient = useQueryClient();
  const [comment, setComment] = useState("");
  const [statusOpen, setStatusOpen] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["bots"] });
  const answer = useMutation({
    mutationFn: (input: { questionId: string | null; answer: string }) => answerRpc({ botId, item: item.number, ...input }),
    onSuccess: async () => {
      setComment("");
      await refresh();
    },
  });
  const setStatus = useMutation({ mutationFn: (status: ItemStatus) => statusRpc({ botId, item: item.number, status }), onSuccess: refresh });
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
          <Pressable accessibilityRole="button" accessibilityLabel={`Status ${STATUS_NAMES[item.status]}. Change status`} accessibilityState={{ expanded: statusOpen }} onPress={() => setStatusOpen(!statusOpen)} style={styles.statusPill}>
            <StatusIcon status={item.status} styles={styles} size={13} />
            <Text style={styles.body}>{STATUS_NAMES[item.status]}</Text>
            <Icon name="ChevronDown" size={12} color={c.foregroundMuted} />
          </Pressable>
          <Text style={styles.small}>
            Item {item.number} · {chat?.title ?? "Chat"} · {time(item.createdAt)}
          </Text>
        </View>
        {statusOpen ? (
          <View style={[styles.panel, { padding: 6, gap: 0, alignSelf: "flex-start" }]}>
            {ITEM_STATUSES.map((status) => (
              <Pressable
                key={status}
                accessibilityRole="menuitem"
                onPress={() => {
                  setStatusOpen(false);
                  if (status !== item.status) setStatus.mutate(status);
                }}
                style={(state) => [{ flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 10, minHeight: 32, borderRadius: 6 }, (state as { hovered?: boolean }).hovered ? { backgroundColor: c.surface2 } : null]}
              >
                <StatusIcon status={status} styles={styles} size={13} />
                <Text style={styles.body}>{STATUS_NAMES[status]}</Text>
                {status === item.status ? <Icon name="Check" size={13} color={c.accent} /> : null}
              </Pressable>
            ))}
          </View>
        ) : null}
        {setStatus.error ? <Text style={styles.danger}>{errorText(setStatus.error)}</Text> : null}
      </View>

      {item.status === "waiting" && item.wait ? (
        <View style={[styles.banner, { flexDirection: "row", gap: 8, alignItems: "center" }]}>
          <Icon name="CircleDashed" size={14} color={c.statusWarning} />
          <Text style={[styles.body, { flex: 1 }]}>Waiting on {item.wait}</Text>
        </View>
      ) : null}

      <View style={styles.fields}>
        {chat ? (
          <View style={styles.fieldRow}>
            <Text style={styles.fieldLabel}>Chat</Text>
            {navigation ? (
              <Pressable accessibilityRole="link" onPress={() => navigation.openAgent({ agentId: chat.ref })} style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
                <Text style={styles.link}>{chat.title ?? "Open chat"}</Text>
                <Icon name="ArrowUpRight" size={12} color={c.accent} />
              </Pressable>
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
                <Pressable key={link.ref} accessibilityRole="link" disabled={link.kind !== "worker" || !navigation} onPress={() => navigation?.openAgent({ agentId: link.ref })} style={styles.chipLink}>
                  <Icon name={link.kind === "worker" ? "GitBranch" : "Link"} size={12} color={c.foregroundMuted} />
                  <Text style={styles.small} numberOfLines={1}>
                    {link.title ?? link.ref}
                  </Text>
                </Pressable>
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
          <Pressable accessibilityRole="button" onPress={() => setShowAll(true)}>
            <Text style={styles.link}>Show earlier</Text>
          </Pressable>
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
