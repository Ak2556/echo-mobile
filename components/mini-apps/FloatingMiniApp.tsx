import React, { Suspense, useEffect, useState } from 'react';
import { ICON_SIZE } from '../../lib/ui/icons';
import { View, Text, useWindowDimensions, Pressable, ScrollView, Keyboard, Platform, StyleSheet } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Animated, {
  useAnimatedStyle, useSharedValue, withSpring, withTiming, Easing, runOnJS, FadeIn, FadeInDown, SlideInDown, SlideOutDown,
} from 'react-native-reanimated';
import { usePathname } from 'expo-router';
import { BUBBLE_REST_OPACITY, BUBBLE_SIZE, bubbleOpacity, EDGE_MARGIN, isTabRoute, leftRestX, maxBubbleY, restingX, restingY, shouldPersistDrag } from '../../lib/ui/floatingBubblePlacement';
import { tabPillMetrics, tabRailMetrics, useResponsiveLayout } from '../../lib/ui/responsive';
import { useScrollActivity } from '../../lib/ui/scrollActivity';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { Waveform, ArrowsInSimple, GridFour, Microphone } from 'phosphor-react-native';
import { useTheme } from '../../lib/ui/theme';
import { useAuthStore } from '../../lib/auth/store';
import { useFloatingApp } from '../../store/floatingApp';
import { useVoiceControl } from '../../store/voiceControl';
import { tap as haptic } from '../../lib/ui/haptics';
import { useTutorialStore } from '../../store/tutorialStore';
import { FLOATING_APPS, floatingAppMeta } from '../../lib/mini-apps/miniAppRegistry';
import { MiniAppEmbedContext } from '../../lib/mini-apps/miniAppEmbed';
import { MiniAppIcon, MiniAppGlyph, TOOL_TINT } from './MiniAppIcon';
import { MINI_APP_CATALOG } from '../../lib/mini-apps/miniAppCatalog';
import { IconButton } from '../ui/IconButton';
import { useI18n, ttx } from '../../lib/i18n/i18n';
import { LoadingState } from '../common/LoadingState';

// Per-app branding (colour + display name) from the shared catalog, so the
// floating picker reads exactly like the Tools tab. Falls back to the
// registry's own name + accent for anything not in the catalog.
const CATALOG_BY_ID = new Map<string, (typeof MINI_APP_CATALOG)[number]>(
  MINI_APP_CATALOG.map(a => [a.id, a]),
);

const BUBBLE = BUBBLE_SIZE;
// A released drag settles this far from the side edge, outside the system Back gesture strip.
const EDGE = EDGE_MARGIN;
/** No overshoot: the bubble moves and stops (see the position effect below). */
const BUBBLE_GLIDE = { duration: 220, easing: Easing.out(Easing.cubic) };

export function FloatingMiniApp() {
  const mode = useFloatingApp(s => s.mode);
  const authed = useAuthStore(s => s.status === 'ready');
  const pathname = usePathname();

  // Only overlay the signed-in app — never the auth/onboarding flow.
  // Hide on chat screens to reduce clutter, and on the AI Chat tab, whose own
  // composer sits in the same bottom-right corner as this bubble — without
  // this the two circular controls overlap and a tap can land on either one.
  if (
    !authed ||
    mode === 'closed' ||
    pathname.startsWith('/messages/') ||
    pathname.startsWith('/thread/') ||
    pathname === '/chat' ||
    // The post composer grows downward as options are added, so no resting
    // spot stays clear: lifted it sat on the add-on chips, cornered it sat on
    // the last chip row once a poll or photos were added.
    pathname === '/create-post'
  ) return null;
  // box-none: this full-screen layer ignores touches except on its children,
  // so the app underneath stays scrollable "alongside" the floating tool.
  // High zIndex/elevation keeps it above screen content (Toast sits at 9999).
  return (
    <View
      style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, zIndex: 9998, elevation: 24 }}
      pointerEvents="box-none"
    >
      {mode === 'bubble' ? <Bubble pathname={pathname} /> : <Panel />}
    </View>
  );
}

function Bubble({ pathname }: { pathname: string }) {
  const { colors } = useTheme();
  const { t } = useI18n();
  const { width: SCREEN_W, height: SCREEN_H } = useWindowDimensions();
  const { x, y, appId, openApp, openPicker, setPosition } = useFloatingApp();
  const startVoice = useVoiceControl(s => s.startVoice);
  const voicePhase = useVoiceControl(s => s.phase);
  const listening = voicePhase === 'listening';
  const registerTutorialTarget = useTutorialStore(s => s.registerTarget);
  const activeTour = useTutorialStore(s => s.activeTour);
  const meta = floatingAppMeta(appId);
  // Minimized bubble carries the active app's own colour (like its Tools tile).
  // While a voice session is listening it glows in the danger tint instead, so
  // the same bubble doubles as the live mic indicator.
  const brand = listening
    ? colors.danger
    : meta ? (CATALOG_BY_ID.get(meta.id)?.color ?? meta.color ?? colors.accent) : colors.accent;

  // iPad in landscape: the tab pill stands on the left edge of the tab screens, so the
  // bubble's left-hand spot sits to the right of it (lib/ui/floatingBubblePlacement).
  const layout = useResponsiveLayout();
  const insets = useSafeAreaInsets();
  const railRight = layout.verticalTabBar && isTabRoute(pathname) ? tabRailMetrics(insets.left, insets.bottom).railRight : 0;
  const leftSnapX = leftRestX(railRight);
  const startX = restingX(pathname, SCREEN_W, x, railRight);
  // Never on the tab pill along the bottom: its top is its offset plus its height above the bottom,
  // plus a gap. With the pill standing on the left there is none along the bottom to clear.
  const pill = tabPillMetrics(insets.bottom);
  const maxY = maxBubbleY(SCREEN_H, layout.verticalTabBar ? 0 : pill.pillBottom + pill.pillHeight + 12);
  // Bottom-right on the tab screens, where that corner is free; lifted up the
  // right edge everywhere else, where the corner holds real controls
  // (lib/floatingBubblePlacement).
  const startY = restingY(pathname, SCREEN_H, y, maxY);
  const persistDrag = shouldPersistDrag(pathname);
  const tx = useSharedValue(startX);
  const ty = useSharedValue(startY);
  // The bubble outlives navigation: move it when the screen changes.
  // A glide, not a spring: the spring overshot and settled every time the
  // screen changed or a drag ended, which read as the bubble bouncing.
  useEffect(() => {
    tx.value = withTiming(startX, BUBBLE_GLIDE);
    ty.value = withTiming(startY, BUBBLE_GLIDE);
  }, [startX, startY, tx, ty]);
  const offX = useSharedValue(0);
  const offY = useSharedValue(0);

  // How visible the bubble is: faint while the page scrolls or the keyboard is up, full while
  // it is held or listening (lib/ui/floatingBubblePlacement.bubbleOpacity).
  const scrolling = useScrollActivity(st => st.scrolling);
  const [keyboardOpen, setKeyboardOpen] = useState(false);
  const [dragging, setDragging] = useState(false);
  useEffect(() => {
    const show = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow', () => setKeyboardOpen(true));
    const hide = Keyboard.addListener(Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide', () => setKeyboardOpen(false));
    return () => { show.remove(); hide.remove(); };
  }, []);
  const opacity = useSharedValue(BUBBLE_REST_OPACITY);
  const targetOpacity = bubbleOpacity({ scrolling, keyboardOpen, dragging, listening });
  useEffect(() => {
    opacity.value = withTiming(targetOpacity, { duration: 160 });
  }, [targetOpacity, opacity]);

  // Publish the bubble's resting rect to the coach-mark tour. We register the
  // known position directly (not measureInWindow) because the bubble is placed
  // by a Reanimated transform, which the shadow-tree measure ignores.
  useEffect(() => {
    if (!activeTour) return;
    registerTutorialTarget('floating-bubble', { x: startX, y: startY, width: BUBBLE, height: BUBBLE });
  }, [activeTour, startX, startY, registerTutorialTarget]);

  const open = () => (meta ? openApp(meta.id) : openPicker());

  const pan = Gesture.Pan()
    .onStart(() => { offX.value = tx.value; offY.value = ty.value; runOnJS(setDragging)(true); })
    .onUpdate((e) => {
      tx.value = Math.max(6, Math.min(SCREEN_W - BUBBLE - 6, offX.value + e.translationX));
      ty.value = Math.max(60, Math.min(maxY, offY.value + e.translationY));
    })
    .onFinalize(() => { runOnJS(setDragging)(false); })
    .onEnd(() => {
      // Snap to the nearest side edge.
      const snapX = tx.value + BUBBLE / 2 < SCREEN_W / 2 ? leftSnapX : SCREEN_W - BUBBLE - EDGE;
      tx.value = withTiming(snapX, BUBBLE_GLIDE);
      // Only remembered where the corner is free; on a lifted screen the drag
      // lasts for the visit, so it cannot move the tab position into a control.
      if (persistDrag) runOnJS(setPosition)(snapX, ty.value);
    });
  // Long-press starts a hands-free voice session (the mic lives here now, not
  // as a separate button). Tap still opens the app/picker; drag still moves.
  const triggerVoice = () => {
    if (!startVoice) return;
    haptic('medium');
    startVoice();
  };
  const longPress = Gesture.LongPress().minDuration(260).maxDistance(12).onStart(() => runOnJS(triggerVoice)());
  const tap = Gesture.Tap().maxDistance(8).onEnd(() => runOnJS(open)());
  const gesture = Gesture.Exclusive(pan, longPress, tap);

  const style = useAnimatedStyle(() => ({ transform: [{ translateX: tx.value }, { translateY: ty.value }], opacity: opacity.value }));

  return (
    <GestureDetector gesture={gesture}>
      <Animated.View
        entering={FadeIn.duration(180)}
        style={[{
          position: 'absolute', width: BUBBLE, height: BUBBLE, borderRadius: BUBBLE / 2,
          alignItems: 'center', justifyContent: 'center',
          backgroundColor: brand,
          shadowColor: brand, shadowOpacity: 0.45, shadowRadius: 12, shadowOffset: { width: 0, height: 4 }, elevation: 8,
          borderWidth: 2, borderColor: colors.bg,
        }, style]}
        accessibilityRole="button"
        accessibilityLabel={listening ? t('voice.listening') : meta ? `${t('common.open')} ${meta.name}` : `${t('common.open')} ${t('mini.pickerTitle')}`}
        accessibilityHint={t('voice.holdToTalk')}
      >
        {listening
          ? <Microphone color={colors.bgPure} size={ICON_SIZE.md} weight="fill" />
          : meta ? <MiniAppGlyph id={meta.id} color={colors.bgPure} size={20} /> : <Waveform color={colors.bgPure} size={ICON_SIZE.md} weight="fill" />}
      </Animated.View>
    </GestureDetector>
  );
}

function Panel() {
  const { colors, radius, font } = useTheme();
  const { t } = useI18n();
  const insets = useSafeAreaInsets();
  const { width: SCREEN_W, height: SCREEN_H } = useWindowDimensions();
  const { appId, openApp, openPicker, minimize } = useFloatingApp();
  // On tablets/desktop the panel is a centred card, not a full-width sheet.
  const wide = SCREEN_W >= 744;
  const panelWidth = wide ? Math.min(560, SCREEN_W - 48) : SCREEN_W;
  const sideInset = wide ? (SCREEN_W - panelWidth) / 2 : 0;
  const meta = floatingAppMeta(appId);
  const brand = meta ? (TOOL_TINT[meta.id] ?? CATALOG_BY_ID.get(meta.id)?.color ?? meta.color ?? colors.accent) : colors.accent;

  // Bottom sheet ~72% of the screen; the top stays touchable (box-none parent).
  const panelHeight = Math.round(SCREEN_H * 0.72);

  const dragY = useSharedValue(0);
  const pan = Gesture.Pan()
    .onUpdate((e) => { dragY.value = Math.max(0, e.translationY); })
    .onEnd((e) => {
      if (e.translationY > 90) runOnJS(minimize)();
      dragY.value = withSpring(0, { damping: 20, stiffness: 220 });
    });
  const sheetStyle = useAnimatedStyle(() => ({ transform: [{ translateY: dragY.value }] }));

  return (
    <Animated.View
      entering={SlideInDown.duration(240)}
      exiting={SlideOutDown.duration(180)}
      style={[{
        position: 'absolute', left: sideInset, right: sideInset, bottom: 0, height: panelHeight,
        backgroundColor: colors.bg,
        borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl,
        borderWidth: 1, borderColor: colors.glassBorder, borderBottomWidth: 0,
        shadowColor: '#000', shadowOpacity: 0.3, shadowRadius: 20, shadowOffset: { width: 0, height: -6 }, elevation: 16,
        overflow: 'hidden',
      }, sheetStyle]}
    >
      {/* Ambient accent wash, matching the app's editorial cards. */}
      <LinearGradient
        colors={[`${brand}22`, `${brand}0A`, 'transparent']}
        start={{ x: 0, y: 0 }}
        end={{ x: 0.9, y: 1 }}
        style={{ position: 'absolute', top: 0, left: 0, right: 0, height: 200 }}
        pointerEvents="none"
      />
      {/* Header — drag the grip to minimize; switch apps / close on the right. */}
      <GestureDetector gesture={pan}>
        <View style={{ paddingTop: 8, paddingHorizontal: 14, paddingBottom: 8, borderBottomWidth: 1, borderBottomColor: colors.glassBorder }}>
          <View style={{ alignSelf: 'center', width: 38, height: 4, borderRadius: radius.sm, backgroundColor: colors.textMuted, opacity: 0.5, marginBottom: 8 }} />
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 9 }}>
            {meta
              ? <MiniAppIcon id={meta.id} color={brand} size={28} />
              : <Waveform color={colors.accent} size={ICON_SIZE.md} weight="fill" />}
            <Text style={{ flex: 1, color: colors.text, fontSize: 18, ...font.displayBlack, letterSpacing: -0.3 }} numberOfLines={1}>
              {meta ? meta.name : t('mini.pickerTitle')}
            </Text>
            {meta ? (
              <IconButton icon={GridFour} label={t('mini.switchApp')} onPress={openPicker} size="sm" variant="surface" hitSize={34} color={colors.textSecondary} />
            ) : null}
            <IconButton icon={ArrowsInSimple} label={t('mini.minimize')} onPress={minimize} size="sm" variant="surface" hitSize={34} color={colors.textSecondary} />
          </View>
        </View>
      </GestureDetector>

      {/* Body — the picker grid, or the embedded mini-app. It clips what overflows: a
          mini-app that is taller than the body used to spill upward, paint over the
          header and block its minimize/switch buttons, then get cut at the sheet's top. */}
      <View style={{ flex: 1, paddingBottom: insets.bottom, overflow: 'hidden' }}>
        {meta ? (
          <MiniAppEmbedContext.Provider value={true}>
            <Suspense fallback={<LoadingState />}>
              <meta.Component />
            </Suspense>
          </MiniAppEmbedContext.Provider>
        ) : (
          <Picker onPick={openApp} />
        )}
      </View>
    </Animated.View>
  );
}

/** The name the Tools tab uses (Money, not the registry's "Expenses"), translated. */
function toolName(app: { id: string; name: string }): string {
  return ttx(CATALOG_BY_ID.get(app.id)?.name ?? app.name);
}

function Picker({ onPick }: { onPick: (id: string) => void }) {
  const { colors, font, radius } = useTheme();
  const { t } = useI18n();
  const [agent, ...tools] = FLOATING_APPS;
  // Mono: the assistant card is neutral; its only colour is the Start button in the accent.
  const agentColor = colors.text;
  return (
    <ScrollView contentContainerStyle={{ paddingHorizontal: 14, paddingTop: 14, paddingBottom: 24 }}>
      <Pressable
        onPress={() => onPick(agent.id)}
        accessibilityRole="button"
        accessibilityLabel={`${t('common.open')} ${t('mini.echoAi')}`}
        style={({ pressed }) => ({
          borderRadius: radius.card,
          padding: 14,
          marginBottom: 16,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.border,
          backgroundColor: colors.surface,
          opacity: pressed ? 0.72 : 1,
          transform: [{ scale: pressed ? 0.98 : 1 }],
        })}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <MiniAppIcon id={agent.id} color={agentColor} size={58} />
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={[font.display, { color: colors.text, fontSize: 24 }]} numberOfLines={1}>
              {t('mini.echoAi')}
            </Text>
            <Text style={[font.body, { color: colors.textMuted, marginTop: 3 }]} numberOfLines={2}>
              {t('mini.echoAiPitch')}
            </Text>
          </View>
          <View
            style={{
              paddingHorizontal: 14,
              height: 38,
              borderRadius: radius.full,
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: colors.accent,
            }}
          >
            <Text style={[font.bodySemibold, { color: colors.onAccent, fontSize: 13 }]}>{t('common.start')}</Text>
          </View>
        </View>
      </Pressable>

      <Text style={[font.eyebrow, { color: colors.textMuted, marginBottom: 14, marginHorizontal: 4 }]}>
        {t('mini.floatTool')}
      </Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
        {tools.map((app, i) => {
          // Catalog supplies the tile colour; the registry supplies the tool's
          // actual name (avoids the catalog's marketing labels like "Write").
          const color = CATALOG_BY_ID.get(app.id)?.color ?? app.color ?? colors.accent;
          return (
            <Animated.View key={app.id} entering={FadeInDown.delay(Math.min(i, 12) * 24).duration(240)} style={{ width: '33.33%', marginBottom: 22, alignItems: 'center' }}>
              <Pressable
                onPress={() => onPick(app.id)}
                accessibilityRole="button"
                accessibilityLabel={toolName(app)}
                style={({ pressed }) => ({
                  alignItems: 'center',
                  opacity: pressed ? 0.6 : 1,
                  transform: [{ scale: pressed ? 0.94 : 1 }],
                })}
              >
                <MiniAppIcon id={app.id} color={color} size={64} />
                <Text
                  style={[font.bodySemibold, { color: colors.textSecondary, fontSize: 13, lineHeight: 16, marginTop: 10, textAlign: 'center', maxWidth: 90 }]}
                  numberOfLines={1}
                >
                  {toolName(app)}
                </Text>
              </Pressable>
            </Animated.View>
          );
        })}
      </View>
    </ScrollView>
  );
}
