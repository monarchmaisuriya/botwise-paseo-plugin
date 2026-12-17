import { type PluginTimelineItemProps, useRpc } from "@getpaseo/plugin/client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Text, View } from "react-native";
import { chatItemRpc, itemAnswerRpc } from "../shared/bots";
import type { QuestionCard as QuestionCardData } from "../shared/chat-cards";
import { openQuestions } from "../shared/items";
import { QuestionCard } from "./item-view";
import { errorText, useStyles } from "./ui";

// A bot's question in its own chat: answer with a button where it asked, instead of opening Home. The server resolves
// the item for the bot that owns this chat, and re-reads it, so the card shows "Answered" once anyone answers.
export function ChatQuestionCard({ agentId, item, theme, layout }: PluginTimelineItemProps<QuestionCardData>) {
  const styles = useStyles(theme, layout.compact);
  const read = useRpc(chatItemRpc);
  const answerRpc = useRpc(itemAnswerRpc);
  const queryClient = useQueryClient();
  const current = useQuery({ queryKey: ["bots", "card-item", agentId, item.data.item], queryFn: () => read({ agentId, item: item.data.item }), refetchInterval: 15_000 });
  const answer = useMutation({ mutationFn: (input: { questionId: string; answer: string }) => answerRpc({ botId: current.data!.botId, item: item.data.item, ...input }), onSuccess: () => queryClient.invalidateQueries({ queryKey: ["bots"] }) });
  if (current.isPending) return null;
  if (current.error) return <Text style={styles.small}>The question on item #{item.data.item} could not be loaded: {errorText(current.error)}</Text>;
  const { item: found, botName } = current.data;
  const open = openQuestions(found);
  if (!open.length) {
    const last = found.questions.at(-1);
    return (
      <View style={[styles.panel, { gap: 4 }]}>
        <Text style={styles.small}>#{found.number} {found.title}</Text>
        <Text style={styles.body}>{last ? `${last.text} Answered: ${last.answer ?? "elsewhere"}` : "Answered."}</Text>
      </View>
    );
  }
  return (
    <View style={{ gap: 8 }}>
      <Text style={styles.small}>#{found.number} {found.title} · {botName} needs your decision</Text>
      {open.map((question) => (
        <QuestionCard key={question.id} question={question} botName={botName} styles={styles} busy={answer.isPending} onAnswer={(text) => answer.mutate({ questionId: question.id, answer: text })} />
      ))}
      {answer.error ? <Text accessibilityRole="alert" style={styles.danger}>{errorText(answer.error)}</Text> : null}
    </View>
  );
}
