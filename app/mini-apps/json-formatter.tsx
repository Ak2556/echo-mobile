import React, { useState } from 'react';
import { ICON_SIZE } from '../../lib/ui/icons';
import { View, Text, TextInput, Pressable, ScrollView, StyleSheet , Clipboard } from 'react-native';
import { Check, Copy, Trash, CornersIn, CornersOut, Warning, CheckCircle } from 'phosphor-react-native';
import { GlassPanel } from '../../components/ui/GlassPanel';
import { MiniAppShell } from '../../components/mini-apps/MiniAppShell';
import { EdgeFeaturePanel } from '../../components/mini-apps/EdgeFeaturePanel';
import { MiniCommandDeck } from '../../components/mini-apps/MiniKit';
import { useTheme } from '../../lib/ui/theme';
import { ttx } from '../../lib/i18n/i18n';
import { formatJson } from '../../lib/mini-apps/jsonFormat';

type ViewMode = 'formatted' | 'minified';

function colorize(json: string): { text: string; color: string }[] {
  const tokens: { text: string; color: string }[] = [];
  const re = /("(\\u[a-zA-Z0-9]{4}|\\[^u]|[^\\"])*"(\s*:)?|\b(true|false|null)\b|-?\d+(?:\.\d*)?(?:[eE][+\-]?\d+)?|[{}[\],:])/g;
  let last = 0, m;
  while ((m = re.exec(json)) !== null) {
    if (m.index > last) tokens.push({ text: json.slice(last, m.index), color: '#64748B' });
    const tok = m[0];
    let color = '#64748B';
    if (/^"/.test(tok)) color = /:$/.test(tok) ? '#38BDF8' : '#A3E635';
    else if (/true|false/.test(tok)) color = '#FB923C';
    else if (/null/.test(tok)) color = '#94A3B8';
    else if (/^[{}\[\]]/.test(tok)) color = '#E2E8F0';
    else if (!isNaN(Number(tok))) color = '#C084FC';
    tokens.push({ text: tok, color });
    last = m.index + tok.length;
  }
  if (last < json.length) tokens.push({ text: json.slice(last), color: '#64748B' });
  return tokens;
}

export default function JsonFormatterScreen() {
  const { colors, radius, fontSizes } = useTheme();
  const accent = colors.accent;

  const [input, setInput] = useState('');
  const [viewMode, setViewMode] = useState<ViewMode>('formatted');
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState('');
  // The text that parsed, not the parsed value: a value of 0, false, null or "" is valid JSON but falsy, and
  // writing the value back changes big numbers.
  const [validText, setValidText] = useState<string | null>(null);
  const parsed = validText !== null;

  const process = (text: string) => {
    setInput(text); setError(''); setValidText(null);
    if (!text.trim()) return;
    try { JSON.parse(text); setValidText(text); } catch (e: any) { setError(e.message); }
  };

  const output = validText !== null ? (formatJson(validText, viewMode === 'formatted' ? 'pretty' : 'minified') ?? '') : '';
  const copy = () => { if (!output) return; Clipboard.setString(output); setCopied(true); setTimeout(() => setCopied(false), 2000); };
  const tokens = output ? colorize(output) : [];
  const stats = validText !== null ? (() => { const s = formatJson(validText, 'minified') ?? ''; const keys = (s.match(/"[^"]+"\s*:/g)||[]).length; const sz = new Blob([s]).size; return { keys, size: sz > 1024 ? `${(sz/1024).toFixed(1)}KB` : `${sz}B` }; })() : null;
  const status = error ? 'Invalid' : parsed ? 'Valid' : 'Empty';
  const statusAccent = error ? colors.danger : parsed ? colors.success : accent;

  const HeaderActions = output ? (
    <View style={{ flexDirection: 'row', gap: 8 }}>
      <Pressable
        onPress={() => setViewMode(v => v === 'formatted' ? 'minified' : 'formatted')}
        style={{ paddingHorizontal: 12, paddingVertical: 7, borderRadius: radius.md, backgroundColor: colors.inputBg, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.glassBorder, flexDirection: 'row', alignItems: 'center', gap: 5 }}
      >
        {viewMode === 'formatted' ? <CornersIn color={colors.textMuted} size={ICON_SIZE.sm} weight="bold" /> : <CornersOut color={colors.textMuted} size={ICON_SIZE.sm} weight="bold" />}
        <Text style={{ color: colors.text, fontSize: fontSizes.meta, fontWeight: '600' }}>{viewMode === 'formatted' ? 'Minify' : 'Format'}</Text>
      </Pressable>
      <Pressable
        onPress={copy}
        style={{ paddingHorizontal: 12, paddingVertical: 7, borderRadius: radius.md, backgroundColor: copied ? colors.success : accent, flexDirection: 'row', alignItems: 'center', gap: 5 }}
      >
        {copied ? <Check color={colors.bgPure} size={ICON_SIZE.sm} weight="bold" /> : <Copy color={colors.bgPure} size={ICON_SIZE.sm} weight="bold" />}
        <Text style={{ color: colors.bgPure, fontSize: fontSizes.meta, fontWeight: '600' }}>{copied ? 'Done!' : 'Copy'}</Text>
      </Pressable>
    </View>
  ) : undefined;

  return (
    <MiniAppShell title={ttx("JSON Tools")} headerRight={HeaderActions}>
      <View>
        {input.trim().length > 0 && (
          <MiniCommandDeck
            accent={statusAccent}
            title={ttx("Format data into clarity")}
            subtitle={ttx("Validate, inspect, copy.")}
            metrics={[
              { label: 'Status', value: status, detail: 'parser' },
              { label: 'Keys', value: stats ? `${stats.keys}` : '0', detail: 'fields' },
              { label: 'Size', value: stats?.size ?? '0B', detail: viewMode },
            ]}
            chips={['Pretty print', 'Minify', 'Schema read']}
          />
        )}
        {/* Input */}
        <View style={{ marginBottom: 12 }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
            <Text style={{ color: colors.textMuted, fontSize: fontSizes.caption, fontWeight: '700', letterSpacing: 1 }}>{ttx("PASTE JSON")}</Text>
            <Pressable onPress={() => { setInput(''); setError(''); setValidText(null); }} style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
              <Trash color={colors.textMuted} size={ICON_SIZE.xs} weight="bold" />
              <Text style={{ color: colors.textMuted, fontSize: fontSizes.meta }}>{ttx("Clear")}</Text>
            </Pressable>
          </View>
          <TextInput
            value={input}
            onChangeText={process}
            multiline
            placeholder={'{\n  "key": "value"\n}'}
            placeholderTextColor={colors.textMuted}
            style={{
              backgroundColor: colors.inputBg, borderRadius: radius.card, borderWidth: 1.5,
              borderColor: error ? colors.danger : parsed ? colors.success : colors.glassBorder,
              padding: 16, color: colors.text, fontSize: fontSizes.small, fontFamily: 'monospace',
              height: 160, textAlignVertical: 'top', lineHeight: 20,
            }}
          />
          {error ? (
            <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 8, marginTop: 8, padding: 12, backgroundColor: colors.danger + '18', borderRadius: radius.md, borderWidth: 1, borderColor: colors.danger + '33' }}>
              <Warning color={colors.danger} size={ICON_SIZE.sm} weight="fill" />
              <Text style={{ color: colors.danger, fontSize: fontSizes.small, flex: 1, fontFamily: 'monospace' }}>{error}</Text>
            </View>
          ) : parsed ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 8 }}>
              <CheckCircle color={colors.success} size={ICON_SIZE.sm} weight="fill" />
              <Text style={{ color: colors.success, fontSize: fontSizes.small, fontWeight: '600' }}>{ttx("Valid JSON")}</Text>
              {stats && <Text style={{ color: colors.textMuted, fontSize: fontSizes.small }}>· {stats.keys} {ttx("keys ·")} {stats.size}</Text>}
            </View>
          ) : null}
        </View>

        {/* Output */}
        {output ? (
          <View style={{ marginBottom: 14 }}>
            <Text style={{ color: colors.textMuted, fontSize: fontSizes.caption, fontWeight: '700', letterSpacing: 1, marginBottom: 8 }}>{ttx("OUTPUT")}</Text>
            <GlassPanel variant="medium" borderRadius={radius.card}>
              <ScrollView style={{ maxHeight: 360, backgroundColor: colors.inputBg, borderRadius: radius.card }} contentContainerStyle={{ padding: 16 }} nestedScrollEnabled>
                <Text style={{ fontFamily: 'monospace', fontSize: fontSizes.small, lineHeight: 22 }}>
                  {tokens.map((t, i) => <Text key={i} style={{ color: t.color }}>{t.text}</Text>)}
                </Text>
              </ScrollView>
            </GlassPanel>
          </View>
        ) : null}
        <EdgeFeaturePanel
          appName="JSON Tools"
          accent={error ? colors.danger : parsed ? colors.success : accent}
          headline={ttx("Debug data faster")}
          caption={ttx("Validate, summarize, and turn JSON structures into implementation notes.")}
          metrics={[
            { label: 'Status', value: error ? 'Invalid' : parsed ? 'Valid' : 'Empty' },
            { label: 'Keys', value: stats ? `${stats.keys}` : '0' },
            { label: 'Size', value: stats?.size ?? '0B' },
          ]}
          prompt={error ? `Explain this JSON parse error and how to fix it: ${error}` : 'Summarize this JSON schema and identify the important fields.'}
          shareText={error ? `JSON error: ${error}` : output ? `Valid JSON · ${stats?.keys ?? 0} keys · ${stats?.size ?? '0B'}` : 'JSON Tools ready.'}
          publishTitle="JSON note"
          publishBody={error ? `JSON parse error: ${error}` : output ? `Validated JSON with ${stats?.keys ?? 0} keys and size ${stats?.size ?? '0B'}.` : 'Prepared JSON validation workflow.'}
        />
      </View>
    </MiniAppShell>
  );
}
