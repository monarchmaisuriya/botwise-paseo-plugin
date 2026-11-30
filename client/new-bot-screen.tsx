import { type PluginScreenProps, useRpc } from "@getpaseo/plugin/client";
import { Icon, Loading } from "@getpaseo/plugin/client/ui";
import { useQuery } from "@tanstack/react-query";
import { Pressable, ScrollView, Text, View } from "react-native";
import { templatesRpc } from "../shared/bots";
import { BotForm } from "./bot-form";
import { Button, errorText, type Styles, useStyles } from "./ui";

type OpenScreen = (input: { screenId: string; params?: Record<string, string> }) => void;

function useTemplates() {
  const templates = useRpc(templatesRpc);
  return useQuery({ queryKey: ["bots", "templates"], queryFn: () => templates({}), staleTime: Infinity });
}

// Starting points, each named for its job. Picking one fills the new-bot form; nothing is created until Create.
export function TemplateList({ styles, onPick, selected }: { styles: Styles; onPick(id: string): void; selected?: string }) {
  const templates = useTemplates();
  const c = styles.colors;
  if (templates.isPending) return <Text style={styles.muted}>Loading templates...</Text>;
  if (templates.error) return <Text style={styles.danger}>Could not load templates: {errorText(templates.error)}</Text>;
  const options = [{ id: "", name: "Blank", purpose: "Write the name, purpose and instructions yourself" }, ...templates.data.templates];
  return (
    <View accessibilityRole="radiogroup" style={styles.list}>
      {options.map((template) => {
        const on = selected !== undefined && selected === template.id;
        return (
          <Pressable key={template.id || "blank"} accessibilityRole="radio" accessibilityState={{ checked: on }} accessibilityLabel={`${template.name}. ${template.purpose}`} onPress={() => onPick(template.id)} style={(state) => ({ opacity: state.pressed ? 0.7 : 1 })}>
            <View style={[styles.listRow, { flexDirection: "row", alignItems: "center", gap: 12 }]}>
              <Icon name={template.id ? "Sparkles" : "Plus"} size={16} color={on ? c.accent : c.foregroundMuted} />
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={[styles.title, on && { color: c.accent }]}>{template.name}</Text>
                <Text style={styles.muted} numberOfLines={2}>
                  {template.purpose}
                </Text>
              </View>
              {on ? <Icon name="Check" size={16} color={c.accent} /> : null}
            </View>
          </Pressable>
        );
      })}
    </View>
  );
}

export function NewBotScreen({ theme, layout, params, openScreen }: PluginScreenProps & { openScreen: OpenScreen }) {
  const styles = useStyles(theme, layout.compact);
  const templates = useTemplates();
  const templateId = params.template ?? "";
  const pick = (id: string) => openScreen({ screenId: "new-bot", params: id ? { template: id } : {} });
  if (templates.isPending) return <Loading />;
  const template = templates.data?.templates.find((candidate) => candidate.id === templateId);

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content}>
      <View style={styles.stack}>
        <View style={styles.row}>
          <Button kind="quiet" icon="ChevronLeft" label="Bots" styles={styles} onPress={() => openScreen({ screenId: "bots" })} />
        </View>
        <Text accessibilityRole="header" style={styles.heading}>
          New bot
        </Text>
        <Text style={styles.muted}>Start from a template or a blank bot. You can change everything later.</Text>
      </View>
      <TemplateList styles={styles} onPick={pick} selected={templateId} />
      <BotForm
        key={templateId || "blank"}
        styles={styles}
        initial={template ? { name: template.name, purpose: template.purpose, soul: template.soul } : undefined}
        onCancel={() => openScreen({ screenId: "bots" })}
        onSaved={(bot) => openScreen({ screenId: "bot", params: { botId: bot.id } })}
      />
    </ScrollView>
  );
}
