import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { ICON_SIZE } from '../../lib/ui/icons';
import { View, Text, Alert, StyleSheet, Pressable, ScrollView } from 'react-native';
import { KeyboardAvoidingView } from '../../components/ui/KeyboardAvoidingView';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useRouter, usePathname, useFocusEffect, useLocalSearchParams, type Href } from 'expo-router';
import Animated, { FadeIn, FadeOut, useAnimatedKeyboard, useAnimatedStyle } from 'react-native-reanimated';
import { EdgeGlass } from '../../components/ui/EdgeGlass';
import { FlashList } from '@shopify/flash-list';
import { MessageBubble, Message } from '../../components/ai/MessageBubble';
import { ChatInput } from '../../components/ai/ChatInput';
import { useVoiceScreenActions } from '../../lib/voice/useVoiceScreenActions';
import { ActionCenter } from '../../components/ai/ActionCenter';
import { ToolCallCard, ToolCallItem } from '../../components/ai/ToolCallCard';
import { TypingIndicator } from '../../components/ui/TypingIndicator';
import { AnimatedPressable } from '../../components/ui/AnimatedPressable';
import { HeaderActionButton } from '../../components/ui/HeaderActionButton';
import { HeaderAddButton } from '../../components/ui/HeaderAddButton';
import { SessionsDrawer } from '../../components/ai/SessionsDrawer';
import { EditMessageModal } from '../../components/ai/EditMessageModal';
import { streamEchoAI, isRateLimitError } from '../../lib/ai/api';
import { speak } from '../../lib/mini-apps/tts';
import { isLocalTool, LocalToolContext } from '../../lib/ai/localTools';
import { localContinuationFailureMessage, runLocalToolFlow } from '../../lib/ai/localToolFlow';
import { generateSessionTitle } from '../../lib/ai/aiTitle';
import { gatherProactiveContext, pickProactiveOpener, expandChip, type ProactiveOpener } from '../../lib/ai/proactiveAI';
import { syncPersonalNudges, recordAppOpen } from '../../lib/ai/personalNudges';
import { markCheckinSeen } from '../../lib/ai/proactiveCheckin';
import { useAppStore } from '../../store/useAppStore';
import { useTheme } from '../../lib/ui/theme';
import { useTracking } from '../../lib/ui/tracking';
import { Avatar } from '../../components/ui/Avatar';
import { wantsToPost } from '../../lib/ai/postIntent';
import { List, Question, ArrowUpRight, Envelope, SealCheck, PencilSimple, Waveform, Target, SquaresFour, NotePencil, Users, ChatCircleText, CaretRight } from 'phosphor-react-native';
import { ChatMessage } from '../../types';
import { peekPendingPublishContext, setPendingPublishContext } from '../../lib/feed/publishContext';
import { track } from '../../lib/core/analytics';
import { useResponsiveLayout } from '../../lib/ui/responsive';
import { useTabBarScrollEvent } from '../../lib/ui/tabBarCollapse';
import { buildPersonaPromptContext, loadPersonaProfile, recordPersonaSignal, syncPersonaFromMessages } from '../../lib/ai/persona';
import { playSoundEffect } from '../../lib/ui/sound';
import { isSupabaseRemote } from '../../lib/core/remoteConfig';
import { useRemoteConversations } from '../../hooks/queries/useDMs';
import type { RemoteConversation } from '../../lib/supabaseEchoApi';
import type { Conversation } from '../../types';
import { FeedCardSkeleton } from '../../components/ui/Skeleton';
import { getTargetCategory } from '../../lib/retention/targetCategories';
import { miniAppById } from '../../lib/mini-apps/miniAppCatalog';
import { persistGet } from '../../store/persist';
import { assistantLanguageInstruction } from '../../lib/i18n/languages';
import { useI18n, ttx } from '../../lib/i18n/i18n';
import type { AiMode } from '../../supabase/functions/echo-ai/mode';
import { ON_MEDIA } from '../../lib/ui/fixedColors';





/**
 * Ask / Do.
 *
 * Ask keeps Echo conversational — the Edge Function offers it no tools, so it
 * cannot post, follow or log anything. Do offers all 34, with writes still
 * pausing on the confirm card that already existed.
 *
 * It sits directly above the composer rather than in the header, because the
 * mode belongs to the message you are about to send, and the header segment
 * already means something else (Echo vs Messages).
 */
function AskDoSwitch({ mode, onChange }: { mode: AiMode; onChange: (next: AiMode) => void }) {
  const { colors, font, radius, fontSizes } = useTheme();

  return (
    <View
      accessibilityRole="tablist"
      style={{ flexDirection: 'row', alignSelf: 'center', gap: 6, marginBottom: 8 }}
    >
      {(['ask', 'do'] as const).map(value => {
        const active = mode === value;
        return (
          <Pressable
            key={value}
            onPress={() => onChange(value)}
            accessibilityRole="tab"
            accessibilityState={{ selected: active }}
            accessibilityLabel={value === 'ask' ? ttx('Ask') : ttx('Do')}
            accessibilityHint={
              value === 'ask'
                ? ttx('The assistant replies but takes no action')
                : ttx('The assistant can act, and asks before anything is written')
            }
            hitSlop={8}
            style={{
              paddingHorizontal: 14,
              paddingVertical: 5,
              borderRadius: radius.full,
              backgroundColor: active ? colors.accent : 'transparent',
              borderWidth: StyleSheet.hairlineWidth,
              borderColor: active ? colors.accent : colors.glassBorder,
            }}
          >
            <Text
              style={[
                font.body,
                {
                  fontSize: fontSizes.meta,
                  fontWeight: active ? '700' : '600',
                  color: active ? colors.bg : colors.textMuted,
                },
              ]}
            >
              {value === 'ask' ? ttx('Ask') : ttx('Do')}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

function ChatEmptyLaunchpad({
  targetLabel,
  targetOutcome,
  targetAppIds,
  onPrompt,
  opener,
  onSend,
  showPrivacy,
}: {
  targetLabel: string;
  targetOutcome: string;
  targetAppIds: string[];
  onPrompt: (value: string) => void;
  opener?: ProactiveOpener | null;
  onSend?: (value: string) => void;
  showPrivacy: boolean;
}) {
  const tracking = useTracking();
  const { colors, font, radius, fontSizes } = useTheme();
  const { t } = useI18n();
  const layout = useResponsiveLayout();
  const router = useRouter();
  const toolApps = targetAppIds.map(id => miniAppById(id)).filter(Boolean).slice(0, 3);
  const quickActions = [
    {
      key: 'target',
      title: t('chat.moveTarget'),
      subtitle: targetLabel,
      icon: <Target color={colors.accent} size={ICON_SIZE.md} weight="bold" />,
      onPress: () => onPrompt(t('chat.promptTarget')),
    },
    {
      key: 'draft',
      title: t('chat.draftEcho'),
      subtitle: t('chat.turnIdea'),
      icon: <NotePencil color={colors.accent} size={ICON_SIZE.md} weight="bold" />,
      onPress: () => onPrompt(t('chat.promptDraft')),
    },
    {
      key: 'tools',
      title: t('chat.openTools'),
      subtitle: toolApps.map(app => app?.name).filter(Boolean).join(' · ') || t('chat.miniApps'),
      // The same accent glyph as the rows above it. A tool's own coloured icon
      // here was a red tile among olive outlines.
      icon: <SquaresFour color={colors.accent} size={ICON_SIZE.md} weight="bold" />,
      onPress: () => router.push('/(tabs)/apps' as Href),
    },
  ];

  return (
    <View style={[layout.contentStyle, { paddingHorizontal: layout.gutter, paddingTop: layout.isPhone ? 12 : 18, paddingBottom: 28, gap: 14 }]}>
      {/* No inset of its own: the 4pt it had put the chips at 20 while the
          action cards below start at 16 (iPhone, 2026-11-27). */}
      {/* No glow behind the greeting: on the light page it was a grey smear with
          an edge under the header (iPhone, 2026-11-27). */}
      <View>
        <View style={{ paddingTop: 12, gap: 16 }}>
          <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 13 }}>
            <View style={{ width: 50, height: 50, borderRadius: 25, backgroundColor: `${colors.accent}15`, alignItems: 'center', justifyContent: 'center', marginTop: 2 }}>
              <Waveform color={colors.accent} size={ICON_SIZE.xl} weight="fill" />
            </View>
            <View style={{ flex: 1, minWidth: 0 }}>
              {opener ? (
                <Text style={[font.displayBlack, { color: colors.text, fontSize: layout.isPhone ? 28 : 34, lineHeight: layout.isPhone ? 34 : 40, letterSpacing: tracking(-0.5) }]}>
                  {opener.message}
                </Text>
              ) : (
                <>
                  <Text style={[font.displayBlack, { color: colors.text, fontSize: layout.isPhone ? 34 : 40, lineHeight: layout.isPhone ? 38 : 44, letterSpacing: tracking(-0.5) }]}>
                    {t('chat.emptyTitle')}
                  </Text>
                  <Text style={[font.body, { color: colors.textSecondary, fontSize: fontSizes.label, lineHeight: 22, marginTop: 8 }]} numberOfLines={2}>
                    {targetOutcome || t('chat.emptyBody', { target: targetLabel.toLowerCase() })}
                  </Text>
                </>
              )}
              {showPrivacy ? (
                <Text style={[font.body, { color: colors.textMuted, fontSize: fontSizes.caption, lineHeight: 15, marginTop: 8 }]} numberOfLines={1}>
                  {t('chat.avoidPrivate')}
                </Text>
              ) : null}
            </View>
          </View>

          {opener && opener.chips.length > 0 && (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              {opener.chips.map(chip => (
                <Pressable
                  key={chip}
                  onPress={() => (onSend ?? onPrompt)(expandChip(chip))}
                  accessibilityRole="button"
                  style={({ pressed }) => ({ opacity: pressed ? 0.65 : 1 })}
                >
                  <View style={{
                    borderRadius: radius.full,
                    backgroundColor: colors.isDark ? 'rgba(255,255,255,0.08)' : 'rgba(255,255,255,0.72)',
                    borderWidth: StyleSheet.hairlineWidth,
                    borderColor: colors.glassBorder,
                    paddingHorizontal: 14,
                    paddingVertical: 9,
                  }}>
                    <Text style={[font.bodySemibold, { color: colors.text, fontSize: 13.5 }]}>{ttx(chip)}</Text>
                  </View>
                </Pressable>
              ))}
            </View>
          )}

          {/* No "Ask Echo anything" box here: the real composer is right below,
              and two text boxes on one screen left people unsure which to use. */}
        </View>
      </View>

      <View style={{ gap: 9 }}>
        {quickActions.map(action => (
          <Pressable
            key={action.key}
            onPress={action.onPress}
            accessibilityRole="button"
            style={{
              minHeight: 56,
              borderRadius: radius.xl,
              borderWidth: StyleSheet.hairlineWidth,
              borderColor: colors.border,
              backgroundColor: colors.surface,
              paddingHorizontal: 14,
              paddingVertical: 10,
              flexDirection: 'row',
              alignItems: 'center',
              gap: 12,
            }}
          >
            <View style={{ width: 36, height: 36, borderRadius: 13, backgroundColor: `${colors.accent}18`, alignItems: 'center', justifyContent: 'center' }}>
              {action.icon}
            </View>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={[font.bodyBold, { color: colors.text, fontSize: fontSizes.label }]} numberOfLines={1}>{action.title}</Text>
              <Text style={[font.body, { color: colors.textMuted, fontSize: fontSizes.meta, marginTop: 2 }]} numberOfLines={1}>{action.subtitle}</Text>
            </View>
            <ArrowUpRight color={colors.textMuted} size={ICON_SIZE.sm} weight="bold" />
          </Pressable>
        ))}
      </View>
    </View>
  );
}


type ChatItem =
  | { kind: 'text'; message: Message; isStreaming?: boolean }
  | { kind: 'tool'; tool: ToolCallItem };

export default function ChatScreen() {
  const router = useRouter();
  const voiceParams = useLocalSearchParams<{ prompt?: string }>();
  const sentVoicePromptRef = useRef<string | null>(null);
  const pathname = usePathname();
  const { colors, animation, reduceAnimations, font, radius, fontSizes } = useTheme();
  const { t } = useI18n();
  const showTyping = useAppStore(s => s.showTypingIndicator);
  const aiModel = useAppStore(s => s.aiModel);
  const sessions = useAppStore(s => s.sessions);
  const currentSessionId = useAppStore(s => s.currentSessionId);
  const conversationIdBySession = useAppStore(s => s.conversationIdBySession);
  const messagesBySession = useAppStore(s => s.messagesBySession);
  const createSession = useAppStore(s => s.createSession);
  const setCurrentSessionId = useAppStore(s => s.setCurrentSessionId);
  const setSessionConversationId = useAppStore(s => s.setSessionConversationId);
  const updateSessionTitle = useAppStore(s => s.updateSessionTitle);
  const updateSessionLastMessage = useAppStore(s => s.updateSessionLastMessage);
  const addMessage = useAppStore(s => s.addMessage);
  const updateMessage = useAppStore(s => s.updateMessage);
  const truncateMessagesAfter = useAppStore(s => s.truncateMessagesAfter);
  const branchSession = useAppStore(s => s.branchSession);
  const hasSeenChatTabHint = useAppStore(s => s.hasSeenChatTabHint);
  const setHasSeenChatTabHint = useAppStore(s => s.setHasSeenChatTabHint);
  const hasSeenChatEmptyHint = useAppStore(s => s.hasSeenChatEmptyHint);
  const autoSaveChats = useAppStore(s => s.autoSaveChats);
  const deleteSession = useAppStore(s => s.deleteSession);
  const streamResponses = useAppStore(s => s.streamResponses);
  const personaLearningEnabled = useAppStore(s => s.personaLearningEnabled);
  const accountUserId = useAppStore(s => s.userId);
  const appLanguage = useAppStore(s => s.appLanguage);
  const username = useAppStore(s => s.username);
  const displayName = useAppStore(s => s.displayName);
  const proactiveAiEnabled = useAppStore(s => s.proactiveAiEnabled);
  const setCheckinPending = useAppStore(s => s.setProactiveCheckinPending);
  const targetCategoryId = useAppStore(s => s.targetCategory);
  const targetOutcome = useAppStore(s => s.targetOutcome);
  const targetMiniApps = useAppStore(s => s.targetMiniApps);
  const insets = useSafeAreaInsets();
  const layout = useResponsiveLayout();

  // Proactive opener: Echo greets first with a message tied to the user's real
  // day (streak at risk, habits due, target, time). Recomputed each time the
  // Chat tab regains focus so the greeting stays current.
  const [opener, setOpener] = useState<ProactiveOpener | null>(null);
  useFocusEffect(
    useCallback(() => {
      let cancelled = false;
      recordAppOpen('chat');
      const name = (displayName || username || '').trim().split(/\s+/)[0] ?? '';
      // Most recent prior conversation that actually has history — for continuity.
      const { sessions: allSessions, currentSessionId: curId } = useAppStore.getState();
      const prior = allSessions
        .filter(s => s.id !== curId && (s.messageCount ?? 0) > 0)
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0];
      const lastChat = prior
        ? { title: prior.title, ageDays: Math.max(0, Math.floor((Date.now() - Date.parse(prior.updatedAt)) / 86400000)) }
        : null;
      gatherProactiveContext({ name, targetOutcome, lastChat })
        .then(ctx => {
          if (cancelled) return;
          setOpener(pickProactiveOpener(ctx, useAppStore.getState().appLanguage));
          // Personalized reach-back nudges: learned timing + interest, now fed the
          // same reasoned per-user signals the chat opener uses — streak on the
          // line, habits still open today, and focus-goal momentum — so the pings
          // reference the person's actual day, not a generic "come back".
          void syncPersonalNudges(proactiveAiEnabled, {
            streakAtRisk: ctx.streakAtRisk,
            habitsRemaining: Math.max(0, ctx.habitsDueToday - ctx.habitsDoneToday),
            focusGoal: { done: ctx.focusToday, goal: ctx.focusGoal },
            bestStreak: ctx.bestStreak,
          });
        })
        .catch(() => {});
      return () => { cancelled = true; };
    }, [displayName, username, targetOutcome, proactiveAiEnabled]),
  );

  // Viewing the AI chat clears the "check-in waiting" dot for the day.
  useFocusEffect(
    useCallback(() => {
      void markCheckinSeen(); setCheckinPending(false);
    }, [setCheckinPending]),
  );

  // Ephemeral live items: persisted text messages + transient tool cards.
  const [toolItems, setToolItems] = useState<Record<string, ToolCallItem>>({});
  const [isStreaming, setIsStreaming] = useState(false);
  const [streamingMsgId, setStreamingMsgId] = useState<string | null>(null);
  const [showActionCenter, setShowActionCenter] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [draft, setDraft] = useState('');

  // Voice dictation lands in the box, not in the thread. A mis-transcription
  // that sends itself is not recoverable; an unsent draft is. The user reads
  // what was heard and presses send.
  useVoiceScreenActions({
    composeText: (text) => {
      setDraft((prev) => (prev ? `${prev} ${text}` : text));
      return true;
    },
  });
  const [aiMode, setAiMode] = useState<AiMode>('ask');
  const [showHint, setShowHint] = useState(false);
  // Height of the bottom block (share nudge, Ask/Do, input, tab-bar clearance), so the
  // first-run tip floats above it. A fixed `insets.bottom + 92` landed on the input.
  const [composerHeight, setComposerHeight] = useState(0);
  // The composer's room for the tab pill, given back as the keyboard rises over the pill. The screen
  // is lifted by the keyboard less the bottom inset (components/ui/KeyboardAvoidingView), so keeping
  // the full clearance left the input floating 66pt above the keyboard, and 82pt on Android once the
  // pill moved above the navigation bar. Now the input stays put until the keyboard reaches it, then
  // rides 12pt above it. With the keyboard down this is exactly bottomBarClearance.
  const keyboard = useAnimatedKeyboard();
  const barClearance = layout.bottomBarClearance;
  const keyboardFloor = insets.bottom + 12;
  const composerKeyboardPad = useAnimatedStyle(() => ({
    paddingBottom: Math.max(keyboardFloor, barClearance - keyboard.height.value),
  }));
  const [editTarget, setEditTarget] = useState<Message | null>(null);
  const listRef = useRef<any>(null);
  const onListScroll = useTabBarScrollEvent();
  const didInitialPersonaSyncRef = useRef(false);
  const targetCategory = useMemo(() => getTargetCategory(targetCategoryId), [targetCategoryId]);

  // Stop handle — set by openStream, called to cancel mid-stream.
  const stopStreamRef = useRef<(() => void) | null>(null);

  // Delta buffer: accumulates token deltas between 50ms flush ticks.
  // Reduces Zustand + MMKV writes from ~per-token to 20/sec.
  const deltaBufferRef = useRef<Map<string, { content: string; role: 'user' | 'assistant' }>>(new Map());
  const flushTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const flushDeltas = useCallback(() => {
    if (!currentSessionId || deltaBufferRef.current.size === 0) return;
    deltaBufferRef.current.forEach(({ content }, id) => {
      updateMessage(currentSessionId, id, content);
    });
  }, [currentSessionId, updateMessage]);

  const startFlush = useCallback(() => {
    if (flushTimerRef.current) return;
    flushTimerRef.current = setInterval(flushDeltas, 50);
  }, [flushDeltas]);

  const stopFlush = useCallback(() => {
    if (flushTimerRef.current) {
      clearInterval(flushTimerRef.current);
      flushTimerRef.current = null;
    }
    flushDeltas(); // final flush
    deltaBufferRef.current.clear();
  }, [flushDeltas]);

  // Bootstrap: ensure there is a current session.
  useEffect(() => {
    if (!currentSessionId) {
      const fallback = sessions[0]?.id;
      if (fallback) setCurrentSessionId(fallback);
      else createSession();
    }
  }, [currentSessionId, sessions, setCurrentSessionId, createSession]);

  // Keep latest values in refs so the unmount cleanup can read them.
  const autoSaveChatsRef = useRef(autoSaveChats);
  autoSaveChatsRef.current = autoSaveChats;
  const currentSessionIdRef = useRef(currentSessionId);
  currentSessionIdRef.current = currentSessionId;
  const streamResponsesRef = useRef(streamResponses);
  streamResponsesRef.current = streamResponses;

  // When auto-save is off, discard the session when the user leaves the screen.
  useEffect(() => {
    return () => {
      if (!autoSaveChatsRef.current && currentSessionIdRef.current) {
        deleteSession(currentSessionIdRef.current);
      }
    };
  }, [deleteSession]);

  // Show command-palette hint once on first focus.
  useEffect(() => {
    if (!hasSeenChatTabHint) {
      const t = setTimeout(() => setShowHint(true), 600);
      const dismissAt = setTimeout(() => {
        setShowHint(false);
        setHasSeenChatTabHint(true);
      }, 6500);
      return () => { clearTimeout(t); clearTimeout(dismissAt); };
    }
  }, [hasSeenChatTabHint, setHasSeenChatTabHint]);

  useEffect(() => {
    const persona = loadPersonaProfile(accountUserId);
    if (!personaLearningEnabled || !persona.enabled) {
      didInitialPersonaSyncRef.current = false;
      return;
    }
    if (!didInitialPersonaSyncRef.current) {
      syncPersonaFromMessages(useAppStore.getState().messagesBySession, accountUserId);
      didInitialPersonaSyncRef.current = true;
    }
  }, [personaLearningEnabled, accountUserId]);

  const messages: ChatMessage[] = useMemo(
    () => (currentSessionId ? messagesBySession[currentSessionId] || [] : []),
    [currentSessionId, messagesBySession],
  );
  const conversationIdRef = useRef<string | null>(null);
  useEffect(() => {
    conversationIdRef.current = currentSessionId ? (conversationIdBySession[currentSessionId] ?? null) : null;
  }, [currentSessionId, conversationIdBySession]);

  const items: ChatItem[] = useMemo(() => {
    const textItems: ChatItem[] = messages.map(m => ({
      kind: 'text',
      message: { id: m.id, role: m.role, content: m.content },
      isStreaming: isStreaming && m.id === streamingMsgId,
    }));
    const tools: ChatItem[] = Object.values(toolItems).map(t => ({ kind: 'tool', tool: t }));
    return [...textItems, ...tools];
  }, [messages, toolItems, isStreaming, streamingMsgId]);

  // extraData includes content length of last message so FlashList re-renders during streaming
  const extraData = useMemo(
    () => items.length + (messages[messages.length - 1]?.content?.length ?? 0),
    [items.length, messages],
  );

  const setConvId = useCallback((id: string) => {
    if (currentSessionId) setSessionConversationId(currentSessionId, id);
    conversationIdRef.current = id;
  }, [currentSessionId, setSessionConversationId]);

  const buildEchoContext = useCallback(() => {
    return [
      buildPersonaPromptContext(loadPersonaProfile(accountUserId)),
      assistantLanguageInstruction(appLanguage),
    ].filter(Boolean).join('\n');
  }, [accountUserId, appLanguage]);

  // Accumulate deltas in buffer — only flush to Zustand/MMKV every 50ms
  const upsertText = useCallback((id: string, role: 'user' | 'assistant', delta: string) => {
    if (!currentSessionId) return;

    const buffered = deltaBufferRef.current.get(id);
    if (buffered) {
      // Accumulate
      deltaBufferRef.current.set(id, { content: buffered.content + delta, role });
    } else {
      const existing = (useAppStore.getState().messagesBySession[currentSessionId] || []).find(m => m.id === id);
      if (existing) {
        deltaBufferRef.current.set(id, { content: existing.content + delta, role });
      } else {
        // First token — create the message immediately so it appears
        addMessage(currentSessionId, { id, role, content: delta, createdAt: new Date().toISOString() });
        deltaBufferRef.current.set(id, { content: delta, role });
      }
    }
  }, [currentSessionId, addMessage]);

  const upsertTool = useCallback((tool: ToolCallItem) => {
    setToolItems(prev => ({ ...prev, [tool.id]: tool }));
  }, []);

  const continueWithLocalResult = useCallback(
    async (tool: ToolCallItem, ok: boolean, result?: any, error?: string) => {
      const assistantId = `a-${Date.now()}`;
      setStreamingMsgId(assistantId);
      setIsStreaming(true);
      startFlush();
      try {
        await streamEchoAI({
          preferredModel: aiModel,
          conversationId: conversationIdRef.current ?? undefined,
          localResult: { tool_call_id: tool.id, tool_name: tool.name, args: tool.args, ok, result, error },
          personaContext: buildEchoContext(),
          onAbortHandle: (stop) => { stopStreamRef.current = stop; },
          onEvent: (e) => {
            if (e.type === 'conversation') setConvId(e.id);
            else if (e.type === 'text_delta') upsertText(assistantId, 'assistant', e.delta);
            else if (e.type === 'tool_result') {
              upsertTool({
                id: e.id, name: e.name, preview: tool.preview, args: tool.args,
                status: e.ok ? 'ok' : 'error',
                resultSummary: summarizeResult(e.name, e.result),
                errorMessage: e.error,
              });
            }
          },
        });
      } catch (err: any) {
        upsertText(`local-stream-err-${Date.now()}`, 'assistant', localContinuationFailureMessage(tool, ok, err?.message ?? 'unknown error'));
      } finally {
        stopFlush();
        stopStreamRef.current = null;
        setIsStreaming(false);
        setStreamingMsgId(null);
      }
    },
    [aiModel, buildEchoContext, setConvId, startFlush, stopFlush, upsertText, upsertTool],
  );

  const navigateFn = useCallback((screen: string) => {
    // v1 navigation surface. Secondary routes are still defined in the app
    // but hidden from AI navigation per `lib/core/featureFlags.ts`.
    const routeMap: Record<string, string> = {
      discover: '/(tabs)/home',
      profile: '/(tabs)/you',
      search: '/(tabs)/explore',
      'create-post': '/create-post',
      messages: '/messages',
      bookmarks: '/bookmarks',
      notifications: '/notifications',
    };
    router.push((routeMap[screen] ?? '/(tabs)/home') as Href);
  }, [router]);

  const draftFn = useCallback((prompt: string, response: string) => {
    router.push({
      pathname: '/create-post',
      params: { prefillTitle: prompt, prefillBody: response },
    });
  }, [router]);

  const localToolContext = useMemo<LocalToolContext>(
    () => ({ navigateFn, draftFn }),
    [navigateFn, draftFn],
  );

  const runLocalTool = useCallback(
    async (tool: ToolCallItem) => {
      if (!isLocalTool(tool.name)) return;
      await runLocalToolFlow(tool, {
        upsertTool,
        appendAssistantText: (text) => upsertText(`local-err-${Date.now()}`, 'assistant', text),
        continueWithLocalResult,
      }, localToolContext);
    },
    [continueWithLocalResult, localToolContext, upsertText, upsertTool],
  );

  const runStream = useCallback(
    async (opts: Parameters<typeof streamEchoAI>[0]) => {
      const assistantId = `a-${Date.now()}`;
      setStreamingMsgId(assistantId);
      setIsStreaming(true);
      startFlush();
      let bufferedText = '';
      try {
        await streamEchoAI({
          ...opts,
          mode: aiMode,
          preferredModel: aiModel,
          personaContext: opts.personaContext ?? buildEchoContext(),
          onAbortHandle: (stop) => { stopStreamRef.current = stop; },
          onEvent: (e) => {
            if (e.type === 'conversation') setConvId(e.id);
            else if (e.type === 'text_delta') {
              if (streamResponsesRef.current) {
                upsertText(assistantId, 'assistant', e.delta);
              } else {
                bufferedText += e.delta;
              }
            }
            else if (e.type === 'tool_call_pending') {
              const tool: ToolCallItem = {
                id: e.id, name: e.name, preview: e.preview, args: e.args,
                status: 'pending_confirm', requiresConfirm: e.requiresConfirm,
              };
              upsertTool(tool);
              if (e.requiresConfirm === false && isLocalTool(e.name)) runLocalTool(tool);
            } else if (e.type === 'tool_result') {
              upsertTool({
                id: e.id, name: e.name, preview: '', args: undefined,
                status: e.ok ? 'ok' : 'error',
                resultSummary: summarizeResult(e.name, e.result),
                errorMessage: e.error,
              });
            }
            opts.onEvent?.(e);
          },
        });
        // If non-streaming mode, flush the full buffer at once now
        if (!streamResponsesRef.current && bufferedText) {
          upsertText(assistantId, 'assistant', bufferedText);
        }
        // Update session metadata once stream finishes.
        if (currentSessionId) {
          const final = useAppStore.getState().messagesBySession[currentSessionId] || [];
          const last = final[final.length - 1];
          if (last) updateSessionLastMessage(currentSessionId, last.content.slice(0, 80), final.length);
          // Auto-read the AI reply aloud when enabled — hands-free conversation.
          if (last && last.role === 'assistant' && useAppStore.getState().autoReadAiReplies) {
            speak(last.content, { id: `msg:${last.id}` });
          }
        }
      } catch (err: any) {
        if (isRateLimitError(err?.message)) {
          upsertText(
            `err-${Date.now()}`,
            'assistant',
            "You've reached the hourly limit for the assistant. It resets within the hour, so try again in a little while.",
          );
          track('chat_rate_limited');
        } else {
          upsertText(`err-${Date.now()}`, 'assistant', `Error: ${err?.message ?? 'unknown'}`);
        }
      } finally {
        stopFlush();
        stopStreamRef.current = null;
        setIsStreaming(false);
        setStreamingMsgId(null);
      }
    },
    [aiMode, aiModel, buildEchoContext, currentSessionId, runLocalTool, setConvId, startFlush, stopFlush, updateSessionLastMessage, upsertText, upsertTool],
  );

  const handleStop = useCallback(() => {
    stopStreamRef.current?.();
  }, []);

  const handleSend = useCallback(
    (text: string) => {
      if (!currentSessionId) return;
      const userId = `u-${Date.now()}`;
      const createdAt = new Date().toISOString();
      const isFirst = (useAppStore.getState().messagesBySession[currentSessionId] || []).length === 0;
      track('chat_message_sent', { is_first_in_session: isFirst, length: text.length, model: aiModel });
      // First message sent — dismiss the verbose "Best first chat" hint
      // panel for good. Suggestion chips remain useful for re-entry.
      if (!useAppStore.getState().hasSeenChatEmptyHint) {
        useAppStore.getState().setHasSeenChatEmptyHint(true);
      }
      addMessage(currentSessionId, { id: userId, role: 'user', content: text, createdAt });
      playSoundEffect('send');
      if (personaLearningEnabled && loadPersonaProfile(accountUserId).enabled) recordPersonaSignal(text, createdAt, accountUserId);
      runStream({
        message: text,
        conversationId: conversationIdRef.current ?? undefined,
        currentScreen: pathname,
        onEvent: () => {},
      });
      // Auto-title on first user turn (best-effort, non-blocking).
      if (isFirst) {
        setTimeout(() => {
          generateSessionTitle(text, aiModel)
            .then((title) => {
              if (!title) return;
              const stillExists = useAppStore.getState().sessions.some(s => s.id === currentSessionId);
              if (stillExists) updateSessionTitle(currentSessionId, title);
            })
            .catch(() => {});
        }, 1500);
      }
    },
    [accountUserId, aiModel, addMessage, currentSessionId, pathname, personaLearningEnabled, runStream, updateSessionTitle],
  );

  // Voice: "ask Echo <question>" opens chat with a prompt param — auto-send it so
  // speaking actually starts an AI conversation (paired with auto-read replies,
  // it's a fully hands-free chat).
  useEffect(() => {
    const p = typeof voiceParams.prompt === 'string' ? voiceParams.prompt.trim() : '';
    if (!p || sentVoicePromptRef.current === p || !currentSessionId) return;
    sentVoicePromptRef.current = p;
    handleSend(p);
  }, [voiceParams.prompt, currentSessionId, handleSend]);

  const handleConfirm = useCallback(
    async (tool: ToolCallItem) => {
      if (isLocalTool(tool.name)) { runLocalTool(tool); return; }
      upsertTool({ ...tool, status: 'running' });
      runStream({
        conversationId: conversationIdRef.current ?? undefined,
        confirm: { tool_call_id: tool.id, tool_name: tool.name, args: tool.args, approve: true },
        onEvent: () => {},
      });
    },
    [runLocalTool, runStream, upsertTool],
  );

  const handleReject = useCallback(
    (tool: ToolCallItem) => {
      upsertTool({ ...tool, status: 'rejected' });
      runStream({
        conversationId: conversationIdRef.current ?? undefined,
        confirm: { tool_call_id: tool.id, tool_name: tool.name, args: tool.args, approve: false },
        onEvent: () => {},
      });
    },
    [runStream, upsertTool],
  );

  const handleNewChat = useCallback(() => {
    setToolItems({});
    createSession();
  }, [createSession]);

  // Edit / Regenerate / Branch
  const regenerateAfter = useCallback((priorUserMsg: ChatMessage) => {
    if (!currentSessionId) return;
    truncateMessagesAfter(currentSessionId, priorUserMsg.id, false);
    setToolItems({});
    runStream({
      message: priorUserMsg.content,
      conversationId: conversationIdRef.current ?? undefined,
      onEvent: () => {},
    });
  }, [currentSessionId, runStream, truncateMessagesAfter]);

  const handleRegenerate = useCallback((m: Message) => {
    if (!currentSessionId) return;
    const all = useAppStore.getState().messagesBySession[currentSessionId] || [];
    const idx = all.findIndex(x => x.id === m.id);
    if (idx <= 0) return;
    let priorUser: ChatMessage | undefined;
    for (let i = idx - 1; i >= 0; i--) {
      if (all[i].role === 'user') { priorUser = all[i]; break; }
    }
    if (!priorUser) return;
    regenerateAfter(priorUser);
  }, [currentSessionId, regenerateAfter]);

  const handleEdit = useCallback((m: Message) => {
    if (!currentSessionId) return;
    setEditTarget(m);
  }, [currentSessionId]);

  const handleEditSubmit = useCallback((text: string) => {
    if (!currentSessionId || !editTarget) return;
    truncateMessagesAfter(currentSessionId, editTarget.id, true);
    setToolItems({});
    const userId = `u-${Date.now()}`;
    const createdAt = new Date().toISOString();
    addMessage(currentSessionId, { id: userId, role: 'user', content: text, createdAt });
    if (personaLearningEnabled && loadPersonaProfile(accountUserId).enabled) recordPersonaSignal(text, createdAt, accountUserId);
    runStream({ message: text, conversationId: conversationIdRef.current ?? undefined, onEvent: () => {} });
    setEditTarget(null);
  }, [accountUserId, addMessage, currentSessionId, editTarget, personaLearningEnabled, runStream, truncateMessagesAfter]);

  const handleBranch = useCallback((m: Message) => {
    if (!currentSessionId) return;
    setToolItems({});
    branchSession(currentSessionId, m.id);
    conversationIdRef.current = null;
  }, [branchSession, currentSessionId]);

  const handleSelectSession = useCallback((id: string) => {
    setToolItems({});
    setCurrentSessionId(id);
  }, [setCurrentSessionId]);

  const handleShare = useCallback(() => {
    const userMsgs = messages.filter(m => m.role === 'user');
    const aiMsgs = messages.filter(m => m.role === 'assistant');
    if (userMsgs.length === 0 || aiMsgs.length === 0) {
      Alert.alert('Nothing to share', 'Have a conversation first, then share it.');
      return;
    }
    const lastUser = userMsgs[userMsgs.length - 1];
    const lastAi = aiMsgs[aiMsgs.length - 1];
    // Stash the full conversation history so the share screen can persist it
    // with the echo (powers remixing + better embeddings). URL params only
    // carry the last exchange for back-compat with thread-based share entry.
    // Preserve any pre-staged context (e.g. parentEchoId set by the remix
    // entry screen) so the lineage isn't lost when the user finally publishes.
    const existing = peekPendingPublishContext();
    setPendingPublishContext({
      ...(existing ?? {}),
      sourceConversationId: conversationIdRef.current ?? undefined,
      conversationSnapshot: messages
        .filter(m => m.role === 'user' || m.role === 'assistant')
        .map(m => ({ role: m.role as 'user' | 'assistant', content: m.content })),
    });
    track('echo_drafted', {
      source: 'chat_share_nudge',
      length_prompt: lastUser.content.length,
      length_response: lastAi.content.length,
    });
    router.push({ pathname: '/share', params: { prompt: lastUser.content, response: lastAi.content } });
  }, [messages, router]);

  // One row. The model picker used to sit alone on a second row, which made
  // the header 92pt tall and hid the top of the conversation under it.
  const headerHeight = insets.top + 54;
  const showEmptySuggestions = items.length === 0;
  // Hide the onboarding panel after the first sent message.
  const showFirstChatPanel = showEmptySuggestions && !hasSeenChatEmptyHint;
  const hasExchange = messages.some(m => m.role === 'user') && messages.some(m => m.role === 'assistant');
  const lastUserText = [...messages].reverse().find(m => m.role === 'user')?.content;
  // A plain conversation stays a conversation. The banner appears only once the
  // user has asked to post/draft/share; any chat can still be shared from the header.
  const showShareNudge = !isStreaming && hasExchange && wantsToPost(lastUserText);

  const emptyChatState = showEmptySuggestions ? (
    <ChatEmptyLaunchpad
      targetLabel={targetCategory.label}
      targetOutcome={targetOutcome}
      targetAppIds={targetMiniApps.length ? targetMiniApps : targetCategory.apps}
      onPrompt={setDraft}
      opener={opener}
      onSend={handleSend}
      showPrivacy={showFirstChatPanel}
    />
  ) : null;

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <KeyboardAvoidingView
        style={{ flex: 1, display: 'flex' }}
        behavior="padding"
        keyboardVerticalOffset={0}
      >
        <View style={{ flex: 1 }}>
          <FlashList 
            ref={listRef as any}
            data={items}
            extraData={extraData}
            keyExtractor={(item) => item.kind === 'text' ? `t-${item.message.id}` : `c-${item.tool.id}`}
            renderItem={({ item }) =>
              (
                <View style={layout.contentStyle}>
                  {item.kind === 'text' ? (
                    <MessageBubble
                      message={item.message}
                      isStreaming={item.isStreaming}
                      onEdit={handleEdit}
                      onRegenerate={handleRegenerate}
                      onBranch={handleBranch}
                    />
                  ) : (
                    <ToolCallCard item={item.tool} onConfirm={handleConfirm} onReject={handleReject} />
                  )}
                </View>
              )
            }
            contentContainerStyle={{ paddingTop: headerHeight + 8, paddingBottom: layout.isDesktop ? 20 : 10 }}
            ListEmptyComponent={emptyChatState}
            onScroll={onListScroll}
            scrollEventThrottle={64}
            onContentSizeChange={() => {
              listRef.current?.scrollToEnd({ animated: false });
            }}
          />
          {isStreaming && showTyping && <TypingIndicator />}
        </View>
        {/* Clear the floating tab bar itself. bottomChromePadding is for
            content that scrolls under the bar and left an empty band here.
            With the keyboard up the bar is under it, so composerKeyboardPad
            gives that room back as the keyboard rises. */}
        <Animated.View
          onLayout={(e) => setComposerHeight(e.nativeEvent.layout.height)}
          style={[{ paddingBottom: layout.bottomBarClearance, backgroundColor: colors.bg }, composerKeyboardPad]}
        >
          {showShareNudge ? (
            <Animated.View
              entering={animation(FadeIn.duration(200))}
              style={[layout.contentStyle, { paddingHorizontal: layout.gutter, paddingBottom: 8 }]}
            >
              <AnimatedPressable onPress={handleShare} haptic="medium" accessibilityRole="button">
                {/* Layout on the inner View. On the AnimatedPressable it dropped
                    out in release builds and the text collapsed to nothing,
                    leaving an empty green bar with an arrow. */}
                <View style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 10,
                  borderRadius: radius.lg,
                  backgroundColor: colors.accent,
                  paddingHorizontal: 16,
                  paddingVertical: 12,
                }}>
                  <View style={{ flex: 1 }}>
                    <Text style={[font.bodyBold, { color: colors.onAccent, fontSize: fontSizes.label }]}>
                      {ttx('Draft ready')}
                    </Text>
                    <Text style={{ color: colors.onAccent, opacity: 0.8, fontSize: fontSizes.meta, marginTop: 2 }}>
                      {ttx('Turn this conversation into a post.')}
                    </Text>
                  </View>
                  <ArrowUpRight color={colors.onAccent} size={18} weight="bold" />
                </View>
              </AnimatedPressable>
            </Animated.View>
          ) : null}
          <View style={[layout.contentStyle, { paddingHorizontal: layout.isDesktop ? layout.gutter : 0 }]}>
            <AskDoSwitch mode={aiMode} onChange={setAiMode} />
            <ChatInput
              onSend={handleSend}
              isLoading={isStreaming}
              onStop={handleStop}
              draft={draft}
              onDraftChange={setDraft}
            />
          </View>
        </Animated.View>
      </KeyboardAvoidingView>

      {/* Screen chrome, not an object: a GlassPanel at borderRadius 0 draws a
       * border and a bevel on a bar whose other three sides are off-screen, so
       * it read as a slab with a hard line under it. EdgeGlass fades the blur
       * out into the content instead — the tab bar and home header do the same. */}
      <EdgeGlass edge="top" height={headerHeight} style={{ zIndex: 10 }}>
            <Animated.View
              entering={animation(FadeIn.duration(80))}
              style={{
                width: '100%',
                maxWidth: layout.contentMaxWidth,
                alignSelf: 'center',
                paddingTop: insets.top + 6,
                height: headerHeight,
                paddingHorizontal: layout.gutter,
                paddingBottom: 7,
                gap: 7,
              }}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: colors.isDark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.05)', padding: 3, borderRadius: radius.full }}>
                  <View style={{ paddingHorizontal: 16, paddingVertical: 6, borderRadius: radius.full, backgroundColor: colors.accent, shadowColor: colors.accent, shadowOpacity: 0.2, shadowRadius: 4, shadowOffset: { width: 0, height: 2 } }}>
                    <Text style={{ color: colors.onAccent, fontSize: fontSizes.small, fontWeight: '700' }}>AI</Text>
                  </View>
                  <Pressable onPress={() => router.push('/messages' as Href)} accessibilityRole="button">
                    <View style={{ paddingHorizontal: 16, paddingVertical: 6, borderRadius: radius.full }}>
                      <Text style={{ color: colors.textSecondary, fontSize: fontSizes.small, fontWeight: '700' }}>{ttx('Messages')}</Text>
                    </View>
                  </Pressable>
                </View>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                  <HeaderActionButton icon={List} label={t('chat.recent')} onPress={() => setDrawerOpen(true)} />
                                    <HeaderActionButton icon={Question} label={t('mini.echoActions')} onPress={() => setShowActionCenter(true)} />
                  {/* Shown only when there is a conversation and the "Draft ready"
                      banner is not already offering the same thing. */}
                  {hasExchange && !showShareNudge && !isStreaming ? (
                    <HeaderActionButton icon={ArrowUpRight} label={ttx('Share as post')} onPress={handleShare} />
                  ) : null}
                  <HeaderAddButton onPress={handleNewChat} label={ttx('New chat')} />
                </View>
              </View>
            </Animated.View>
    
      </EdgeGlass>

      {/* First-run command palette tooltip */}
      {showHint && (
        <Animated.View
          entering={FadeIn.duration(160)}
          exiting={FadeOut.duration(120)}
          style={{
            position: 'absolute',
            // Above the measured input block; before the first layout, above the tab bar plus a typical input.
            bottom: (composerHeight || layout.bottomBarClearance + 120) + 8,
            alignSelf: 'center',
            paddingHorizontal: 14,
            paddingVertical: 10,
            borderRadius: radius.lg,
            backgroundColor: colors.isDark ? 'rgba(0,0,0,0.85)' : 'rgba(20,20,30,0.92)',
            borderWidth: StyleSheet.hairlineWidth,
            borderColor: colors.glassBorder,
            zIndex: 20,
          }}
        >
          <Text style={{ color: ON_MEDIA, fontSize: fontSizes.small, fontWeight: '600' }}>{ttx('Tip · long-press the Chat tab to open quick actions')}</Text>
        </Animated.View>
      )}

      <ActionCenter visible={showActionCenter} onClose={() => setShowActionCenter(false)} onSelectExample={setDraft} />
      <SessionsDrawer
        visible={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        onSelect={handleSelectSession}
        onNew={handleNewChat}
      />
      <EditMessageModal
        visible={!!editTarget}
        initialValue={editTarget?.content ?? ''}
        onCancel={() => setEditTarget(null)}
        onSubmit={handleEditSubmit}
      />
    </View>
  );
}

function summarizeResult(name: string, result: any): string {
  if (!result) return 'Done';
  switch (name) {
    case 'create_note': return `Created "${result.title ?? 'note'}"`;
    case 'update_note': return `Updated "${result.title ?? 'note'}"`;
    case 'create_habit': return `Created "${result.name ?? 'habit'}"`;
    case 'complete_habit': return `Completed "${result.name ?? 'habit'}"`;
    case 'uncomplete_habit': return `Uncompleted "${result.name ?? 'habit'}"`;
    case 'log_expense_transaction': return `Logged ${result.type ?? 'transaction'}`;
    case 'rename_voice_memo': return `Renamed "${result.title ?? 'voice memo'}"`;
    case 'delete_voice_memo': return `Deleted "${result.title ?? 'voice memo'}"`;
    case 'compose_post': return `Posted "${result.title ?? ''}"`;
    case 'compose_poll': return `Posted poll "${(result.question ?? '').slice(0, 60)}" · ${Array.isArray(result.options) ? result.options.length : 0} options`;
    case 'search_feed':
    case 'summarize_feed': return `${Array.isArray(result) ? result.length : 0} posts`;
    case 'find_user': return `${Array.isArray(result) ? result.length : 0} matches`;
    case 'list_my_followers': return `${Array.isArray(result) ? result.length : 0} followers`;
    case 'update_profile': return `Updated ${result.updated?.join(', ') ?? ''}`;
    default: return 'Done';
  }
}
