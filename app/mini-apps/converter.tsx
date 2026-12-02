import React, { useState } from 'react';
import { View, Text, TextInput, Pressable, ScrollView, StyleSheet } from 'react-native';
import { ArrowsLeftRight } from 'phosphor-react-native';
import { GlassPanel } from '../../components/ui/GlassPanel';
import { MiniAppShell } from '../../components/mini-apps/MiniAppShell';
import { EdgeFeaturePanel } from '../../components/mini-apps/EdgeFeaturePanel';
import { useTheme } from '../../lib/ui/theme';
import { ttx } from '../../lib/i18n/i18n';
import { CATEGORIES, convertValue } from '../../lib/mini-apps/converterUnits';
import { parseAmount } from '../../lib/mini-apps/amount';

export default function ConverterScreen() {
  const { colors, radius, font, fontSizes } = useTheme();
  const [catIdx, setCatIdx] = useState(0);
  const [fromIdx, setFromIdx] = useState(0);
  const [toIdx, setToIdx] = useState(1);
  const [input, setInput] = useState('1');

  const cat = CATEGORIES[catIdx];
  const accent = colors.accent;

  const convert = (): string => {
    if (input.trim() === '') return '-';
    return convertValue(cat, fromIdx, toIdx, parseAmount(input));
  };

  const swap = () => { setFromIdx(toIdx); setToIdx(fromIdx); };
  const result = convert();

  return (
    <MiniAppShell title={ttx("Converter")} scrollPadding={0}>
      {/* Category pills */}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: 20, gap: 8, paddingBottom: 12, paddingTop: 4 }}>
        {CATEGORIES.map((c, i) => (
          <Pressable
            key={c.name}
            onPress={() => { setCatIdx(i); setFromIdx(0); setToIdx(1); setInput('1'); }}
            style={{
              paddingHorizontal: 16, paddingVertical: 10, borderRadius: radius.lg,
              backgroundColor: i === catIdx ? accent : colors.inputBg,
              borderWidth: StyleSheet.hairlineWidth,
              borderColor: i === catIdx ? 'transparent' : colors.glassBorder,
              shadowColor: i === catIdx ? accent : 'transparent',
              shadowOpacity: 0.3, shadowRadius: 8, shadowOffset: { width: 0, height: 2 },
            }}
          >
            <Text style={{ color: i === catIdx ? colors.bgPure : colors.text, fontWeight: '700', fontSize: fontSizes.label }}>{c.marker} · {c.name}</Text>
          </Pressable>
        ))}
      </ScrollView>

      <ScrollView contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 32, gap: 14 }} showsVerticalScrollIndicator={false}>
        {/* FROM */}
        <GlassPanel variant="medium" borderRadius={radius.card} style={{ borderColor: accent + '55', borderWidth: 1 }} contentStyle={{ padding: 20 }}>
          <Text style={{ color: accent, fontSize: fontSizes.caption, fontWeight: '700', letterSpacing: 1, marginBottom: 8 }}>{ttx("FROM")}</Text>
          <TextInput
            value={input}
            onChangeText={setInput}
            keyboardType="decimal-pad"
            style={{ color: colors.text, fontSize: 42, ...font.display, letterSpacing: -1, marginBottom: 14 }}
            placeholderTextColor={colors.textMuted}
          />
          <ScrollView horizontal showsHorizontalScrollIndicator={false}>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              {cat.units.map((u, i) => (
                <Pressable
                  key={u.label}
                  onPress={() => setFromIdx(i)}
                  style={{
                    paddingHorizontal: 14, paddingVertical: 8, borderRadius: radius.md,
                    backgroundColor: i === fromIdx ? accent : colors.inputBg,
                    borderWidth: StyleSheet.hairlineWidth,
                    borderColor: i === fromIdx ? 'transparent' : colors.glassBorder,
                  }}
                >
                  <Text style={{ color: i === fromIdx ? colors.bgPure : colors.text, fontSize: fontSizes.small, fontWeight: '600' }}>{u.label}</Text>
                </Pressable>
              ))}
            </View>
          </ScrollView>
        </GlassPanel>

        {/* Swap */}
        <Pressable
          onPress={swap}
          style={{
            alignSelf: 'center', width: 52, height: 52, borderRadius: radius.full,
            backgroundColor: accent, alignItems: 'center', justifyContent: 'center',
            shadowColor: accent, shadowOpacity: 0.4, shadowRadius: 14, shadowOffset: { width: 0, height: 4 },
          }}
        >
          <ArrowsLeftRight color={colors.bgPure} size={22} weight="bold" />
        </Pressable>

        {/* TO */}
        <GlassPanel variant="medium" borderRadius={radius.card} contentStyle={{ padding: 20 }}>
          <Text style={{ color: colors.textMuted, fontSize: fontSizes.caption, fontWeight: '700', letterSpacing: 1, marginBottom: 8 }}>{ttx("TO")}</Text>
          <Text style={{ color: accent, fontSize: 42, ...font.display, letterSpacing: -1, marginBottom: 14 }} numberOfLines={1} adjustsFontSizeToFit>{result}</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false}>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              {cat.units.map((u, i) => (
                <Pressable
                  key={u.label}
                  onPress={() => setToIdx(i)}
                  style={{
                    paddingHorizontal: 14, paddingVertical: 8, borderRadius: radius.md,
                    backgroundColor: i === toIdx ? accent : colors.inputBg,
                    borderWidth: StyleSheet.hairlineWidth,
                    borderColor: i === toIdx ? 'transparent' : colors.glassBorder,
                  }}
                >
                  <Text style={{ color: i === toIdx ? colors.bgPure : colors.text, fontSize: fontSizes.small, fontWeight: '600' }}>{u.label}</Text>
                </Pressable>
              ))}
            </View>
          </ScrollView>
        </GlassPanel>

        {/* Formula */}
        <GlassPanel variant="light" borderRadius={radius.card} contentStyle={{ padding: 16, alignItems: 'center' }}>
          <Text style={{ color: colors.textSecondary, fontSize: fontSizes.label, fontWeight: '500', textAlign: 'center' }}>
            <Text style={{ color: colors.text, fontWeight: '700' }}>{input || '0'} {cat.units[fromIdx]?.label}</Text>
            {'  =  '}
            <Text style={{ color: accent, fontWeight: '700' }}>{result} {cat.units[toIdx]?.label}</Text>
          </Text>
        </GlassPanel>

        <EdgeFeaturePanel
          appName="Converter"
          accent={accent}
          headline={ttx("Conversions you can reuse")}
          caption={ttx("Share exact conversions, post quick references, or ask Echo to explain the formula.")}
          metrics={[
            { label: 'Category', value: cat.name },
            { label: 'From', value: cat.units[fromIdx]?.label ?? '-' },
            { label: 'To', value: cat.units[toIdx]?.label ?? '-' },
          ]}
          prompt={`Explain this conversion clearly: ${input || '0'} ${cat.units[fromIdx]?.label} = ${result} ${cat.units[toIdx]?.label}.`}
          shareText={`${input || '0'} ${cat.units[fromIdx]?.label} = ${result} ${cat.units[toIdx]?.label}`}
          publishTitle="Useful conversion"
          publishBody={`${input || '0'} ${cat.units[fromIdx]?.label} equals ${result} ${cat.units[toIdx]?.label}.`}
        />
      </ScrollView>
    </MiniAppShell>
  );
}
