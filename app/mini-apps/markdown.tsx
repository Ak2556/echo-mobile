import React, { useState } from 'react';
import { useVoiceScreenActions } from '../../lib/voice/useVoiceScreenActions';
import { View, Text, TextInput, Pressable, ScrollView } from 'react-native';
import { Trash } from 'phosphor-react-native';
import { GlassPanel } from '../../components/ui/GlassPanel';
import { MiniAppShell } from '../../components/mini-apps/MiniAppShell';
import { HeaderActionButton } from '../../components/ui/HeaderActionButton';
import { MiniCommandDeck } from '../../components/mini-apps/MiniKit';
import { useTheme } from '../../lib/ui/theme';
import { countWords } from '../../lib/mini-apps/wordCount';
import { ttx } from '../../lib/i18n/i18n';
import { inlineTokens, lineKind } from '../../lib/mini-apps/markdownLite';

const SAMPLE = `# Hello, Markdown!

## Features

**Bold text** and *italic text* are easy.

> Blockquotes look great here too.

### Lists

- Item one
- Item two
- Item three

1. First
2. Second
3. Third

### Code

\`inline code\` or blocks:

\`\`\`
const hello = "world";
return hello;
\`\`\`

---

**Links** and ~~strikethrough~~ work too!
`;

function applyInline(text: string, colors: any): React.ReactNode {
  return inlineTokens(text).map((t, i) => {
    if (t.kind === 'bold') return <Text key={i} style={{ fontWeight: '800', color: colors.text }}>{t.text}</Text>;
    if (t.kind === 'italic') return <Text key={i} style={{ fontStyle: 'italic', color: colors.text }}>{t.text}</Text>;
    if (t.kind === 'code') return <Text key={i} style={{ fontFamily: 'monospace', backgroundColor: colors.inputBg, color: colors.accent, fontSize: 13 }}>{t.text}</Text>;
    if (t.kind === 'strike') return <Text key={i} style={{ textDecorationLine: 'line-through', color: colors.textMuted }}>{t.text}</Text>;
    // A link is shown as a link; it is not opened from a preview.
    if (t.kind === 'link') return <Text key={i} style={{ color: colors.accent, textDecorationLine: 'underline' }}>{t.text}</Text>;
    return t.text;
  });
}

const HEADING_SIZE = [28, 22, 18, 16, 15, 14];

function renderMarkdown(md: string, colors: any, radius?: any) {
  const lines = md.split('\n');
  const elements: React.ReactNode[] = [];
  let inCode = false, codeLines: string[] = [], codeKey = 0;

  const flushCode = () => {
    elements.push(
      <View key={`code-${codeKey}`} style={{ backgroundColor: colors.inputBg, borderRadius: radius?.md ?? 10, padding: 14, marginVertical: 6, borderWidth: 1, borderColor: colors.glassBorder }}>
        <Text style={{ color: colors.text, fontFamily: 'monospace', fontSize: 13, lineHeight: 20 }}>{codeLines.join('\n')}</Text>
      </View>
    );
    codeLines = []; codeKey++;
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.startsWith('```')) {
      if (inCode) { flushCode(); inCode = false; } else { inCode = true; }
      continue;
    }
    if (inCode) { codeLines.push(line); continue; }
    const kind = lineKind(line);
    if (kind.type === 'heading') {
      const size = HEADING_SIZE[kind.level - 1];
      elements.push(
        <Text key={i} style={{ color: colors.text, fontSize: size, fontWeight: kind.level === 1 ? '800' : '700', marginTop: kind.level === 1 ? 12 : kind.level === 2 ? 10 : 8, marginBottom: 3, lineHeight: Math.round(size * 1.25) }}>
          {applyInline(kind.text, colors)}
        </Text>
      );
    } else if (kind.type === 'quote') {
      elements.push(
        <View key={i} style={{ borderLeftWidth: 3, borderLeftColor: colors.accent, paddingLeft: 12, marginVertical: 4 }}>
          <Text style={{ color: colors.textSecondary, fontSize: 15, fontStyle: 'italic', lineHeight: 22 }}>{applyInline(kind.text, colors)}</Text>
        </View>
      );
    } else if (kind.type === 'task') {
      elements.push(
        <View key={i} style={{ flexDirection: 'row', marginVertical: 2, paddingLeft: 4 }}>
          <Text style={{ color: kind.done ? colors.accent : colors.textMuted, fontSize: 16, marginRight: 8, lineHeight: 22 }}>{kind.done ? '☑' : '☐'}</Text>
          <Text style={{ color: kind.done ? colors.textMuted : colors.textSecondary, fontSize: 15, flex: 1, lineHeight: 22, textDecorationLine: kind.done ? 'line-through' : 'none' }}>{applyInline(kind.text, colors)}</Text>
        </View>
      );
    } else if (kind.type === 'bullet') {
      elements.push(
        <View key={i} style={{ flexDirection: 'row', marginVertical: 2, paddingLeft: 4 }}>
          <Text style={{ color: colors.accent, fontSize: 16, marginRight: 8, lineHeight: 22 }}>•</Text>
          <Text style={{ color: colors.textSecondary, fontSize: 15, flex: 1, lineHeight: 22 }}>{applyInline(kind.text, colors)}</Text>
        </View>
      );
    } else if (kind.type === 'number') {
      elements.push(
        <View key={i} style={{ flexDirection: 'row', marginVertical: 2, paddingLeft: 4 }}>
          <Text style={{ color: colors.accent, fontSize: 15, marginRight: 8, fontWeight: '700', minWidth: 20, lineHeight: 22 }}>{kind.num}.</Text>
          <Text style={{ color: colors.textSecondary, fontSize: 15, flex: 1, lineHeight: 22 }}>{applyInline(kind.text, colors)}</Text>
        </View>
      );
    } else if (kind.type === 'rule') {
      elements.push(<View key={i} style={{ height: 1, backgroundColor: colors.glassBorder, marginVertical: 12 }} />);
    } else if (kind.type === 'blank') {
      elements.push(<View key={i} style={{ height: 6 }} />);
    } else {
      elements.push(<Text key={i} style={{ color: colors.textSecondary, fontSize: 15, lineHeight: 23, marginVertical: 1 }}>{applyInline(kind.text, colors)}</Text>);
    }
  }
  // A fence that was opened and never closed (the user is still typing it) used to drop its contents entirely.
  if (inCode) flushCode();
  return elements;
}

export default function MarkdownScreen() {
  const { colors, radius, fontSizes } = useTheme();
  const [text, setText] = useState(SAMPLE);

  // Voice dictation appends here, so a document can be spoken in pieces. It
  // fills the field and never submits: the user reads back what was heard
  // before it goes anywhere.
  useVoiceScreenActions({
    composeText: (spoken) => {
      setText((prev) => (prev ? `${prev} ${spoken}` : spoken));
      return true;
    },
  });
  const [tab, setTab] = useState<'edit' | 'preview'>('edit');

  const words = countWords(text);
  const chars = text.length;

  const ClearBtn = <HeaderActionButton icon={Trash} label={ttx("Clear text")} onPress={() => setText('')} />;

  return (
    <MiniAppShell title={ttx("Markdown")} headerRight={ClearBtn} scrollable={false}>
      <View style={{ flex: 1, paddingTop: 4 }}>
        <MiniCommandDeck
          compact
          accent={colors.accent}
          title={ttx("Publish-ready writing")}
          subtitle={ttx("Draft, preview, publish.")}
          metrics={[
            { label: 'Words', value: `${words}` },
            { label: 'Chars', value: `${chars}` },
          ]}
        />
        <GlassPanel variant="light" borderRadius={radius.card} contentStyle={{ flexDirection: 'row', padding: 4 }} style={{ marginBottom: 12 }}>
          {[{ id: 'edit', label: 'Editor' }, { id: 'preview', label: 'Preview' }].map(t => (
            <Pressable
              key={t.id}
              onPress={() => setTab(t.id as any)}
              style={{
                flex: 1, paddingVertical: 10, borderRadius: radius.md,
                backgroundColor: tab === t.id ? colors.surfaceHover : 'transparent',
                alignItems: 'center',
              }}
            >
              <Text style={{ color: tab === t.id ? colors.text : colors.textMuted, fontWeight: '700', fontSize: fontSizes.label }}>{t.label}</Text>
            </Pressable>
          ))}
        </GlassPanel>

        {tab === 'edit' ? (
          <TextInput
            value={text}
            onChangeText={setText}
            multiline
            style={{
              flex: 1,
              backgroundColor: colors.inputBg, borderRadius: radius.card,
              borderWidth: 1, borderColor: colors.glassBorder,
              padding: 16, color: colors.text, fontSize: fontSizes.label, fontFamily: 'monospace',
              lineHeight: 22, textAlignVertical: 'top',
            }}
          />
        ) : (
          <GlassPanel variant="medium" borderRadius={radius.card} style={{ flex: 1 }} contentStyle={{ flex: 1 }}>
            <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 20 }}>
              {renderMarkdown(text, colors, radius)}
              <View style={{ height: 8 }} />
            </ScrollView>
          </GlassPanel>
        )}
      </View>
    </MiniAppShell>
  );
}
