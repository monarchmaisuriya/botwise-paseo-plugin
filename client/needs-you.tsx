import { type PluginScreenProps, useRpc, useSubscription } from "@getpaseo/plugin/client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Text, View } from "react-native";
import { attentionSubscription, type Conversation, type PermissionSummary, rememberApprovalRpc, respondPermissionRpc } from "../shared/bots";
import { Button, errorText, FixedIcon, relativeTime, type Styles } from "./ui";
import { StatusIndicator } from "./status-indicator";

export type NeedsYouItem = { botId: string; botName: string; conversation: Conversation };

const KIND: Record<PermissionSummary["kind"], { label: string; icon: string }> = {
  tool: { label: "Approval", icon: "ShieldQuestion" },
  plan: { label: "Plan to review", icon: "ListChecks" },
  question: { label: "Question", icon: "MessageCircleQuestion" },
  mode: { label: "Mode change", icon: "ToggleRight" },
  other: { label: "Request", icon: "Hand" },
};

// Bot screens re-read their data whenever the daemon reports a change in what needs the owner, so a card
// answered elsewhere disappears without waiting for the next poll.
export function useLiveBots(): void {
  const queryClient = useQueryClient();
  useSubscription(attentionSubscription, {}, () => void queryClient.invalidateQueries({ queryKey: ["bots"] }));
}

export function needsYouItems(rows: ReadonlyArray<{ botId: string; botName: string; conversations: readonly Conversation[] }>): NeedsYouItem[] {
  return rows
    .flatMap((row) => row.conversations.filter((conversation) => conversation.needsYou).map((conversation) => ({ botId: row.botId, botName: row.botName, conversation })))
    .sort((a, b) => b.conversation.updatedAt.localeCompare(a.conversation.updatedAt));
}

function RequestBlock({ item, request, styles, navigation }: { item: NeedsYouItem; request: PermissionSummary; styles: Styles; navigation: PluginScreenProps["navigation"] }) {
  const respond = useRpc(respondPermissionRpc);
  const remember = useRpc(rememberApprovalRpc);
  const queryClient = useQueryClient();
  const [pressed, setPressed] = useState<string | null>(null);
  const answer = useMutation({
    mutationFn: (input: { behavior: "allow" | "deny"; actionId?: string; key: string }) => {
      setPressed(input.key);
      if (input.key === "always") return remember({ agentId: item.conversation.agentId, requestId: request.id });
      return respond({ agentId: item.conversation.agentId, requestId: request.id, behavior: input.behavior, actionId: input.actionId });
    },
    onSettled: () => void queryClient.invalidateQueries({ queryKey: ["bots"] }),
  });
  const kind = KIND[request.kind];
  const c = styles.colors;
  const busy = answer.isPending;
  const choices = request.actions.length > 0 ? request.actions.map((action) => ({ key: action.id, label: action.label, behavior: action.behavior, actionId: action.id })) : [
    { key: "allow", label: "Allow", behavior: "allow" as const, actionId: undefined },
    { key: "deny", label: "Deny", behavior: "deny" as const, actionId: undefined },
  ];
  return (
    <View style={{ gap: 8 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
        <FixedIcon name={kind.icon} size={14} color={c.statusWarning} />
        <Text style={[styles.label, { color: c.statusWarning, flexShrink: 0 }]}>{kind.label}</Text>
        <Text style={[styles.small, { flex: 1, minWidth: 0 }]} numberOfLines={1}>
          · {request.title}
        </Text>
      </View>
      {request.detail ? (
        <Text selectable style={styles.code}>
          {request.detail}
        </Text>
      ) : null}
      {request.rememberable && request.cwd ? <Text style={styles.small} numberOfLines={1}>in {request.cwd}</Text> : null}
      {answer.isSuccess ? (
        <Text style={styles.muted} accessibilityLiveRegion="polite">
          Answered. Updating…
        </Text>
      ) : (
        <View style={styles.row}>
          {request.answerable
            ? choices.map((choice) => (
                <Button
                  key={choice.key}
                  kind={choice.behavior === "allow" ? "primary" : "secondary"}
                  label={busy && pressed === choice.key ? (choice.behavior === "allow" ? "Allowing…" : "Denying…") : choice.label}
                  tooltip={choice.behavior === "allow" ? `${choice.label}: let ${item.botName} go ahead` : `${choice.label}: ${item.botName} is told no and carries on`}
                  disabled={busy}
                  styles={styles}
                  onPress={() => answer.mutate({ behavior: choice.behavior, actionId: choice.actionId, key: choice.key })}
                />
              ))
            : null}
          {request.answerable && request.rememberable ? (
            <Button
              kind="secondary"
              label={busy && pressed === "always" ? "Allowing…" : "Always allow"}
              tooltip={`Allow now, and let ${item.botName} run exactly this command${request.cwd ? ` in ${request.cwd}` : ""} again without asking. Remove it in the bot's Settings.`}
              disabled={busy}
              styles={styles}
              onPress={() => answer.mutate({ behavior: "allow", key: "always" })}
            />
          ) : null}
          {navigation ? <Button kind={request.answerable ? "quiet" : "primary"} label={request.answerable ? "Open chat" : "Answer in chat"} tooltip={request.answerable ? "See the whole request in its chat" : "This request needs the chat: it shows more than fits here"} icon="ArrowUpRight" styles={styles} onPress={() => navigation.openAgent({ agentId: item.conversation.agentId })} /> : null}
          {!request.answerable && !navigation ? <Text style={styles.muted}>Answer it in the chat.</Text> : null}
        </View>
      )}
      {answer.error ? (
        <Text style={styles.danger} accessibilityLiveRegion="assertive">
          {errorText(answer.error)}
        </Text>
      ) : null}
    </View>
  );
}

// One conversation that is waiting on the owner: which bot and chat, what it asks, and the answers that are
// safe to give from here.
export function NeedsYouCard({ item, styles, navigation, showBot }: { item: NeedsYouItem; styles: Styles; navigation: PluginScreenProps["navigation"]; showBot: boolean }) {
  const { conversation } = item;
  const c = styles.colors;
  return (
    <View style={[styles.panel, { borderColor: conversation.needsYou === "error" ? c.statusDanger : c.statusWarning }]}>
      <View style={styles.spread}>
        <Text style={[styles.title, { flexShrink: 1, fontWeight: "600" }]} numberOfLines={1}>
          {showBot ? <Text style={{ color: c.foregroundMuted, fontWeight: "400" }}>{item.botName} · </Text> : null}
          {conversation.title || "New chat"}
        </Text>
        <Text style={[styles.small, { flexShrink: 0 }]} numberOfLines={1} accessibilityLabel={`Updated ${new Date(conversation.updatedAt).toLocaleString()}`}>
          {relativeTime(conversation.updatedAt)}
        </Text>
      </View>
      {conversation.source === "env" ? <Text style={styles.small}>From outside · memory read-only</Text> : null}
      {conversation.needsYou === "permission"
        ? conversation.requests.map((request) => <RequestBlock key={request.id} item={item} request={request} styles={styles} navigation={navigation} />)
        : null}
      {conversation.needsYou === "permission" && conversation.requests.length === 0 ? <Text style={styles.warning}>Waiting for your approval.</Text> : null}
      {conversation.needsYou === "error" ? (
        <View style={{ gap: 8 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            <StatusIndicator state="failed" colors={c} size={14} label="Stopped with an error" />
            <Text style={[styles.label, { color: c.statusDanger }]}>Stopped with an error</Text>
          </View>
          {conversation.lastError ? (
            <Text selectable style={styles.code}>
              {conversation.lastError}
            </Text>
          ) : null}
          {navigation ? (
            <View style={styles.row}>
              <Button kind="primary" label="Open chat" icon="ArrowUpRight" styles={styles} onPress={() => navigation.openAgent({ agentId: conversation.agentId })} />
            </View>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}
