import React, { useCallback, useState } from 'react';
import { ICON_SIZE } from '../lib/ui/icons';
import { useVoiceScreenActions } from '../lib/voice/useVoiceScreenActions';
import { Alert, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { ResponsiveScreen } from '../components/ui/ResponsiveScreen';
import { useFocusEffect } from 'expo-router';
import { Check, Database, PencilSimple, Plus, Trash, X } from 'phosphor-react-native';
import { ScreenHeader } from '../components/ui/ScreenHeader';
import Animated, { FadeInDown } from 'react-native-reanimated';
import { AnimatedPressable } from '../components/ui/AnimatedPressable';
import { GlassPanel } from '../components/ui/GlassPanel';
import { showToast } from '../components/ui/Toast';
import { clearMemory, forgetPreference, loadMemory, MemoryItem, rememberPreference, updatePreference } from '../lib/ai/aiMemory';
import { useTheme } from '../lib/ui/theme';
import { ttx } from '../lib/i18n/i18n';
import { confirmAction } from '../lib/ui/confirm';

const NEW_ID = '__new__';

export default function AIMemoryScreen() {
  const theme = useTheme();
  const { colors, radius, fontSizes, animation } = theme;
  const [items, setItems] = useState<MemoryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editKey, setEditKey] = useState('');
  const [editValue, setEditValue] = useState('');

  // Voice dictation appends here, so a memory can be spoken in pieces. It
  // fills the field and never submits: the user reads back what was heard
  // before it goes anywhere.
  useVoiceScreenActions({
    composeText: (spoken) => {
      setEditValue((prev) => (prev ? `${prev} ${spoken}` : spoken));
      return true;
    },
  });

  const refresh = useCallback(async () => {
    setLoading(true);
    setItems(await loadMemory());
    setLoading(false);
  }, []);

  useFocusEffect(
    useCallback(() => {
      refresh();
    }, [refresh]),
  );

  const removeItem = (item: MemoryItem) => {
    void confirmAction({
      title: 'Forget memory?',
      message: `${item.key}: ${item.value}`,
      confirmLabel: 'Forget',
      destructive: true,
    }).then(async (confirmed) => {
      if (!confirmed) return;
      await forgetPreference({ id: item.id });
            await refresh();
            showToast('Memory removed');
    });
  };

  const removeAll = () => {
    if (!items.length) return;
    void confirmAction({
      title: 'Clear AI memory?',
      message: 'This removes all remembered preferences stored on this device.',
      confirmLabel: 'Clear',
      destructive: true,
    }).then(async (confirmed) => {
      if (!confirmed) return;
      const count = await clearMemory();
            await refresh();
            showToast(`${count} memories cleared`);
    });
  };

  const startEdit = (item: MemoryItem) => {
    setEditingId(item.id);
    setEditKey(item.key);
    setEditValue(item.value);
  };

  const startAdd = () => {
    setEditingId(NEW_ID);
    setEditKey('');
    setEditValue('');
  };

  const cancelEdit = () => {
    setEditingId(null);
    setEditKey('');
    setEditValue('');
  };

  const saveEdit = async () => {
    if (!editingId) return;
    const adding = editingId === NEW_ID;
    try {
      if (adding) await rememberPreference({ key: editKey, value: editValue });
      else await updatePreference({ id: editingId, key: editKey, value: editValue });
      cancelEdit();
      await refresh();
      showToast(adding ? 'Memory saved' : 'Memory updated');
    } catch (err: any) {
      Alert.alert('Could not update memory', err?.message ?? 'Unknown error');
    }
  };

  return (
    <ResponsiveScreen>
      <View style={{ flex: 1 }}>
        <ScreenHeader
          title={ttx("AI Memory")}
          subtitle={ttx("Preferences the assistant can reuse in future local actions.")}
          right={
            <View style={{ flexDirection: 'row' }}>
            <AnimatedPressable
              onPress={startAdd}
              accessibilityLabel="Add memory"
              style={[styles.iconButton, { backgroundColor: colors.accentMuted, borderRadius: radius.md, marginRight: 6 }]}
            >
              <Plus color={colors.accent} size={ICON_SIZE.md} />
            </AnimatedPressable>
            <AnimatedPressable
              onPress={removeAll}
              disabled={!items.length}
              style={[
                styles.iconButton,
                { backgroundColor: items.length ? colors.dangerMuted : colors.surfaceHover, borderRadius: radius.md, opacity: items.length ? 1 : 0.45, marginRight: 6 },
              ]}
            >
              <Trash color={items.length ? colors.danger : colors.textMuted} size={ICON_SIZE.md} />
            </AnimatedPressable>
            </View>
          }
        />

        <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
          <Animated.View entering={animation(FadeInDown.delay(60).duration(220))}>
            <GlassPanel borderRadius={radius.card} contentStyle={{ padding: 16 }}>
              <View style={styles.summaryRow}>
                <View style={[styles.summaryIcon, { backgroundColor: colors.surfaceHover, borderRadius: radius.md }]}>
                  <Database color={colors.accent} size={22} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={{ color: colors.text, fontSize: fontSizes.body, fontWeight: '700' }}>
                    {items.length} {ttx("remembered")} {items.length === 1 ? 'preference' : 'preferences'}
                  </Text>
                  <Text style={{ color: colors.textMuted, fontSize: fontSizes.caption, marginTop: 2 }}>
                    {ttx("Stored only on this device.")}
                  </Text>
                </View>
              </View>
            </GlassPanel>
          </Animated.View>

          <Animated.View entering={animation(FadeInDown.delay(120).duration(220))}>
            {loading ? (
              <Text style={[styles.emptyText, { color: colors.textMuted, fontSize: fontSizes.body }]}>{ttx("Loading memory...")}</Text>
            ) : items.length === 0 && editingId !== NEW_ID ? (
              <GlassPanel borderRadius={radius.card} contentStyle={{ padding: 20, alignItems: 'center' }}>
                <Text style={{ color: colors.text, fontSize: fontSizes.body, fontWeight: '700' }}>{ttx("No memory saved")}</Text>
                <Text style={[styles.emptyText, { color: colors.textMuted, fontSize: fontSizes.caption }]}>
                  {ttx("Tap + to add one, or the assistant will offer to remember a preference in chat and wait for your confirmation.")}
                </Text>
              </GlassPanel>
            ) : (
              <View style={{ gap: 10 }}>
                {editingId === NEW_ID && (
                  <GlassPanel borderRadius={radius.card} contentStyle={{ padding: 14 }}>
                    <View style={styles.memoryRow}>
                      <View style={{ flex: 1, gap: 8 }}>
                        <TextInput
                          value={editKey}
                          onChangeText={setEditKey}
                          placeholder={ttx("Key")}
                          placeholderTextColor={colors.textMuted}
                          autoFocus
                          style={[styles.input, { borderColor: colors.glassBorder, color: colors.text, backgroundColor: colors.inputBg }]}
                        />
                        <TextInput
                          value={editValue}
                          onChangeText={setEditValue}
                          placeholder={ttx("Value")}
                          placeholderTextColor={colors.textMuted}
                          multiline
                          style={[styles.input, { borderColor: colors.glassBorder, color: colors.text, backgroundColor: colors.inputBg, minHeight: 72, textAlignVertical: 'top' }]}
                        />
                      </View>
                      <View style={{ gap: 8 }}>
                        <AnimatedPressable onPress={saveEdit} style={[styles.deleteButton, { backgroundColor: colors.accentMuted, borderRadius: radius.md }]}>
                          <Check color={colors.accent} size={18} />
                        </AnimatedPressable>
                        <AnimatedPressable onPress={cancelEdit} style={[styles.deleteButton, { backgroundColor: colors.surfaceHover, borderRadius: radius.md }]}>
                          <X color={colors.textMuted} size={18} />
                        </AnimatedPressable>
                      </View>
                    </View>
                  </GlassPanel>
                )}
                {items.map(item => (
                  <GlassPanel key={item.id} borderRadius={radius.card} contentStyle={{ padding: 14 }}>
                    <View style={styles.memoryRow}>
                      <View style={{ flex: 1 }}>
                        {editingId === item.id ? (
                          <View style={{ gap: 8 }}>
                            <TextInput
                              value={editKey}
                              onChangeText={setEditKey}
                              placeholder={ttx("Key")}
                              placeholderTextColor={colors.textMuted}
                              style={[styles.input, { borderColor: colors.glassBorder, color: colors.text, backgroundColor: colors.inputBg }]}
                            />
                            <TextInput
                              value={editValue}
                              onChangeText={setEditValue}
                              placeholder={ttx("Value")}
                              placeholderTextColor={colors.textMuted}
                              multiline
                              style={[styles.input, { borderColor: colors.glassBorder, color: colors.text, backgroundColor: colors.inputBg, minHeight: 72, textAlignVertical: 'top' }]}
                            />
                          </View>
                        ) : (
                          <>
                            <Text style={{ color: colors.text, fontSize: fontSizes.body, fontWeight: '700' }}>{item.key}</Text>
                            <Text style={{ color: colors.textSecondary, fontSize: fontSizes.body, marginTop: 4 }}>{item.value}</Text>
                          </>
                        )}
                        <Text style={{ color: colors.textMuted, fontSize: fontSizes.caption, marginTop: 8 }}>
                          {ttx("Saved")} {new Date(item.createdAt).toLocaleDateString()}
                        </Text>
                      </View>
                      {editingId === item.id ? (
                        <View style={{ gap: 8 }}>
                          <AnimatedPressable
                            onPress={saveEdit}
                            style={[styles.deleteButton, { backgroundColor: colors.accentMuted, borderRadius: radius.md }]}
                          >
                            <Check color={colors.accent} size={18} />
                          </AnimatedPressable>
                          <AnimatedPressable
                            onPress={cancelEdit}
                            style={[styles.deleteButton, { backgroundColor: colors.surfaceHover, borderRadius: radius.md }]}
                          >
                            <X color={colors.textMuted} size={18} />
                          </AnimatedPressable>
                        </View>
                      ) : (
                        <View style={{ gap: 8 }}>
                          <AnimatedPressable
                            onPress={() => startEdit(item)}
                            style={[styles.deleteButton, { backgroundColor: colors.surfaceHover, borderRadius: radius.md }]}
                          >
                            <PencilSimple color={colors.textSecondary} size={18} />
                          </AnimatedPressable>
                          <AnimatedPressable
                            onPress={() => removeItem(item)}
                            style={[styles.deleteButton, { backgroundColor: colors.dangerMuted, borderRadius: radius.md }]}
                          >
                            <Trash color={colors.danger} size={18} />
                          </AnimatedPressable>
                        </View>
                      )}
                    </View>
                  </GlassPanel>
                ))}
              </View>
            )}
          </Animated.View>
        </ScrollView>
      </View>
    </ResponsiveScreen>
  );
}

const styles = StyleSheet.create({
  header: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 12,
    paddingHorizontal: 20,
    paddingVertical: 14,
  },
  iconButton: {
    alignItems: 'center',
    height: 42,
    justifyContent: 'center',
    width: 42,
  },
  content: {
    gap: 16,
    padding: 20,
    paddingBottom: 40,
  },
  summaryRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 12,
  },
  summaryIcon: {
    alignItems: 'center',
    height: 44,
    justifyContent: 'center',
    width: 44,
  },
  memoryRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 12,
  },
  deleteButton: {
    alignItems: 'center',
    height: 38,
    justifyContent: 'center',
    width: 38,
  },
  input: {
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    fontSize: 14,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  emptyText: {
    lineHeight: 20,
    textAlign: 'center',
  },
});
