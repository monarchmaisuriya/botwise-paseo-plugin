import { type PluginScreenProps, useRpc } from "@getpaseo/plugin/client";
import { Loading } from "@getpaseo/plugin/client/ui";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Pressable, ScrollView, Text, View } from "react-native";
import { listBotsRpc, MAX_SCANNED_AGENTS } from "../shared/bots";
import { BotForm } from "./bot-form";
import { Badge, Button, errorText, useStyles } from "./ui";

export function BotsScreen({ theme, layout, openScreen }: PluginScreenProps & { openScreen(input: { screenId: string; params?: Record<string, string> }): void }) {
  const styles = useStyles(theme, layout.compact);
  const listBots = useRpc(listBotsRpc);
  const bots = useQuery({ queryKey: ["bots", "list"], queryFn: () => listBots({}) });
  const [creating, setCreating] = useState(false);
  const openBot = (botId: string) => openScreen({ screenId: "bot", params: { botId } });

  if (bots.isPending) return <Loading />;
  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <View style={styles.spread}>
        <Text accessibilityRole="header" style={styles.heading}>
          Botwise
        </Text>
        {!creating ? <Button kind="primary" label="New bot" styles={styles} onPress={() => setCreating(true)} /> : null}
      </View>
      <Text style={styles.muted}>A bot is a named role with its own instructions and memory. Each chat you start from it is a normal Paseo agent that already knows its job.</Text>
      {creating ? <BotForm styles={styles} onCancel={() => setCreating(false)} onSaved={(bot) => openBot(bot.id)} /> : null}
      {bots.error ? (
        <View style={styles.card}>
          <Text style={styles.danger}>Could not load bots: {errorText(bots.error)}</Text>
          <Button label="Try again" styles={styles} onPress={() => void bots.refetch()} />
        </View>
      ) : null}
      {bots.data && bots.data.bots.length === 0 && !creating ? (
        <View style={styles.card}>
          <Text style={styles.section}>No bots yet</Text>
          <Text style={styles.muted}>Create one for a job you repeat, such as triaging bug reports in one repository or reviewing pull requests.</Text>
          <View style={styles.row}>
            <Button kind="primary" label="New bot" styles={styles} onPress={() => setCreating(true)} />
          </View>
        </View>
      ) : null}
      {bots.data?.scanTruncated ? <Text style={styles.muted}>Showing conversations from the newest {MAX_SCANNED_AGENTS.toLocaleString()} agents.</Text> : null}
      {bots.data?.bots.map(({ bot, conversations }) => {
        const active = conversations.filter((c) => !c.archived);
        const needsYou = active.filter((c) => c.needsYou).length;
        const working = active.filter((c) => c.status === "running").length;
        return (
          <Pressable key={bot.id} accessibilityRole="button" accessibilityLabel={`Open bot ${bot.name}${needsYou ? `, ${needsYou} need you` : ""}`} onPress={() => openBot(bot.id)}>
            <View style={styles.card}>
              <View style={styles.spread}>
                <Text style={styles.section}>{bot.name}</Text>
                <View style={styles.row}>
                  {!bot.enabled ? <Badge label="Off" styles={styles} /> : null}
                  {needsYou ? <Badge label={`${needsYou} need you`} styles={styles} tone={theme.colors.statusWarning} /> : null}
                  {working ? <Badge label={`${working} working`} styles={styles} tone={theme.colors.accent} /> : null}
                </View>
              </View>
              {bot.purpose ? (
                <Text style={styles.muted} numberOfLines={2}>
                  {bot.purpose}
                </Text>
              ) : null}
              <Text style={styles.muted} numberOfLines={1}>
                {bot.provider}/{bot.model} in {bot.cwd.split("/").filter(Boolean).pop() ?? bot.cwd}
                {active.length ? `, ${active.length} conversation${active.length === 1 ? "" : "s"}` : ""}
              </Text>
            </View>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}
