import React, { useEffect, useState } from 'react';
import { View, Text, Pressable, StyleSheet, AppState, Platform } from 'react-native';
import Animated, { interpolate, useAnimatedStyle } from 'react-native-reanimated';
import { BlurView } from 'expo-blur';
import { LinearGradient } from 'expo-linear-gradient';
import { NativeGlassView, isNativeGlassAvailable } from '../../components/ui/nativeGlass';
import { useA11ySignals } from '../../lib/ui/a11ySignals';
import { Tabs, useRouter, type Href } from 'expo-router';
import { BottomTabBarProps } from '@react-navigation/bottom-tabs';
import { House, MagnifyingGlass, ChatTeardropDots, Bell, User, SquaresFour, Envelope, PencilSimple, Plus, Checks, MagicWand, Bell as BellIcon, BellSlash, EyeSlash, Lightning, Storefront, PlayCircle } from 'phosphor-react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../../lib/ui/theme';
import { useAppStore } from '../../store/useAppStore';
import { useCommandPalette } from '../../lib/ui/commandPalette';
import { ActionSheet, ActionItem } from '../../components/common/ActionSheet';
import { MiniAppIcon } from '../../components/mini-apps/MiniAppIcon';
import { ReflectiveNavIcon } from '../../components/ui/ReflectiveNavIcon';
import { showToast } from '../../components/ui/Toast';
import { tap } from '../../lib/ui/haptics';
import { clearPushToken, registerForPush } from '../../lib/notifications/push';
import { toggleOutcome } from '../../lib/notifications/pushRegistration';
import { tabPillMetrics, tabRailMetrics, useResponsiveLayout } from '../../lib/ui/responsive';
import { isCheckinPending } from '../../lib/ai/proactiveCheckin';
import { getRecentTools, recordToolOpen } from '../../lib/mini-apps/miniAppRecents';
import { miniAppById } from '../../lib/mini-apps/miniAppCatalog';
import { rememberPrimaryTab } from '../../lib/routing/navigationMemory';
import { useI18n, type TranslationKey } from '../../lib/i18n/i18n';
import { remountOnLanguageChange } from '../../lib/i18n/languageScope';
import { PushPromptGate } from '../../components/onboarding/PushPromptGate';
import { DateOfBirthGate } from '../../components/onboarding/DateOfBirthGate';
import { ON_MEDIA, ON_STATUS, SHADOW, BRAND } from '../../lib/ui/fixedColors';
import { setTabBarCollapsed, tabBarCollapse } from '../../lib/ui/tabBarCollapse';

// Six tabs: Reverb (the short-video feed) is a core feature and has its own tab. Alerts is reached
// from the bell. The desktop sidebar lists every destination (DESKTOP_ROUTES).
const HIDDEN_ROUTES = new Set(['notifications']);
const DESKTOP_ROUTES = new Set(['home', 'explore', 'watch', 'chat', 'you', 'notifications', 'apps']);

const TAB_ICONS: Record<string, React.ComponentType<any>> = {
  home: House,
  explore: MagnifyingGlass,
  watch: PlayCircle,
  chat: ChatTeardropDots,
  you: User,
  notifications: Bell,
  apps: SquaresFour,
};

function BadgeIcon({ children, count }: { children: React.ReactNode; count: number }) {
  const { colors } = useTheme();

  return (
    <View>
      {children}
      <View
        style={[
          {
            position: 'absolute',
            top: -4,
            right: -8,
            backgroundColor: colors.danger,
            borderRadius: 999,
            minWidth: 15,
            height: 15,
            alignItems: 'center',
            justifyContent: 'center',
            paddingHorizontal: 3,
          },
        ]}
      >
        <Text style={{ color: ON_STATUS, fontSize: 9, fontWeight: '700' }}>
          {count > 99 ? '99+' : count}
        </Text>
      </View>
    </View>
  );
}

/** Small accent dot — a "something's waiting" hint without a count. */
function DotIcon({ children }: { children: React.ReactNode }) {
  const { colors } = useTheme();
  return (
    <View>
      {children}
      <View style={{
        position: 'absolute',
        top: -2,
        right: -5,
        width: 9,
        height: 9,
        borderRadius: 5,
        backgroundColor: colors.accent,
        borderWidth: 1.5,
        borderColor: colors.bg,
      }} />
    </View>
  );
}

const ROUTE_LABEL_KEYS: Record<string, TranslationKey> = {
  home: 'nav.home',
  explore: 'nav.explore',
  watch: 'nav.watch',
  chat: 'nav.chat',
  you: 'nav.you',
  notifications: 'nav.alerts',
  apps: 'nav.tools',
};

function routeLabel(routeName: string, t: (key: TranslationKey) => string, title?: string): string {
  if (title) return title;
  const key = ROUTE_LABEL_KEYS[routeName];
  if (key) return t(key);
  return routeName.charAt(0).toUpperCase() + routeName.slice(1);
}

function DesktopSidebar({ state, descriptors, navigation }: BottomTabBarProps) {
  const { colors, font, lineHeights, fontSizes } = useTheme();
  const { t } = useI18n();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const layout = useResponsiveLayout();
  const unreadNotifications = useAppStore(s => s.unreadNotificationCount());
  const unreadDMs = useAppStore(s => s.totalUnreadDMs());
  const routes = state.routes.filter(r => DESKTOP_ROUTES.has(r.name));
  const badges: Record<string, number> = { chat: unreadDMs, notifications: unreadNotifications };

  return (
    <View
      style={{
        position: 'absolute',
        top: 0,
        bottom: 0,
        left: 0,
        width: layout.sidebarWidth,
        paddingTop: Math.max(insets.top, layout.isMacDesktop ? 42 : 24),
        paddingBottom: Math.max(insets.bottom, 20),
        paddingHorizontal: 12,
        backgroundColor: colors.isDark ? 'rgba(9,11,15,0.96)' : 'rgba(255,255,255,0.96)',
        borderRightWidth: StyleSheet.hairlineWidth,
        borderRightColor: colors.border,
        zIndex: 30,
      }}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 10, marginBottom: 22 }}>
        <View
          style={{
            width: 34,
            height: 34,
            borderRadius: 10,
            backgroundColor: colors.accent,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Lightning color={colors.onAccent} size={18} weight="fill" />
        </View>
        <View>
          <Text style={[font.bodyBold, { color: colors.text, fontSize: 17, lineHeight: lineHeights.body }]}>Echo</Text>
          <Text style={[font.bodyMedium, { color: colors.textMuted, fontSize: fontSizes.meta, lineHeight: lineHeights.caption, marginTop: 1 }]}>
            {layout.isMacDesktop ? 'Mac' : 'Desktop'}
          </Text>
        </View>
      </View>

      <Pressable
        onPress={() => router.push('/create-post')}
        accessibilityRole="button"
        accessibilityLabel="New Echo"
        style={{
          height: 42,
          borderRadius: 12,
          backgroundColor: colors.accent,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 8,
          marginBottom: 18,
        }}
      >
        <Plus color={colors.onAccent} size={18} weight="bold" />
          <Text style={[font.bodyBold, { color: colors.onAccent, fontSize: fontSizes.label, lineHeight: lineHeights.small }]}>{t('nav.newEcho')}</Text>
      </Pressable>

      <View style={{ gap: 4 }}>
        {routes.map(route => {
          const isFocused = state.routes[state.index].name === route.name;
          const IconComp = TAB_ICONS[route.name];
          if (!IconComp) return null;

          const title = descriptors[route.key]?.options.title;
          const label = routeLabel(route.name, t, typeof title === 'string' ? title : undefined);
          const badgeCount = badges[route.name] ?? 0;
          const color = isFocused ? colors.accent : colors.textSecondary;

          return (
            <Pressable
              key={route.key}
              onPress={() => {
                const event = navigation.emit({
                  type: 'tabPress',
                  target: route.key,
                  canPreventDefault: true,
                });
                if (!isFocused && !event.defaultPrevented) {
                  const options = descriptors[route.key]?.options as any;
                  const href = options?.href;
                  if (typeof href === 'string') {
                    router.push(href as Href);
                  } else {
                    navigation.navigate(route.name);
                  }
                }
              }}
              accessibilityRole="button"
              accessibilityLabel={label}
              accessibilityState={{ selected: isFocused }}
              style={{
                height: 42,
                borderRadius: 0,
                paddingHorizontal: 12,
                paddingLeft: isFocused ? 10 : 12,
                flexDirection: 'row',
                alignItems: 'center',
                gap: 11,
                borderLeftWidth: isFocused ? 2 : 0,
                borderLeftColor: colors.accent,
              }}
            >
              <ReflectiveNavIcon active={isFocused} size={30} radius={10}>
                {badgeCount > 0 ? (
                  <BadgeIcon count={badgeCount}>
                    <IconComp color={color} size={18} weight={isFocused ? 'fill' : 'regular'} />
                  </BadgeIcon>
                ) : (
                  <IconComp color={color} size={18} weight={isFocused ? 'fill' : 'regular'} />
                )}
              </ReflectiveNavIcon>
              <Text
                style={[font.bodySemibold, { color, fontSize: fontSizes.label, lineHeight: lineHeights.small, flex: 1 }]}
                numberOfLines={1}
              >
                {label}
              </Text>
            </Pressable>
          );
        })}
      </View>

      <View style={{ flex: 1 }} />

      <Pressable
        onPress={() => useCommandPalette.getState().open()}
        accessibilityRole="button"
        accessibilityLabel="Open command palette"
        style={{
          height: 40,
          borderRadius: 11,
          paddingHorizontal: 12,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 10,
          backgroundColor: colors.surface,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: colors.border,
        }}
      >
        <MagicWand color={colors.accent} size={17} weight="bold" />
        <Text style={[font.bodySemibold, { color: colors.textSecondary, fontSize: fontSizes.small, lineHeight: lineHeights.small }]}>{t('nav.commandPalette')}</Text>
      </Pressable>
    </View>
  );
}

/** The size the pill settles at while a feed is read down: a little smaller, every tab still on it. */
const PILL_SHRUNK_SCALE = 0.88;

/** The pill's specular rim: white catching the top edge, then nothing. */
const ON_MEDIA_RIM_TOP = 'rgba(255,255,255,0.10)';
const ON_MEDIA_RIM_CLEAR = 'rgba(255,255,255,0)';

/** `hex` at `alpha`; for the pill's near-opaque fill. */
function withAlpha(hex: string, alpha: number): string {
  const n = parseInt(hex.replace('#', '').slice(0, 6), 16);
  if (Number.isNaN(n)) return hex;
  return `rgba(${n >> 16},${(n >> 8) & 255},${n & 255},${alpha})`;
}

function FloatingTabBar(props: BottomTabBarProps) {
  const { state, descriptors, navigation } = props;
  const { colors } = useTheme();
  const { t } = useI18n();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const unreadNotifications = useAppStore(s => s.unreadNotificationCount());
  const unreadDMs = useAppStore(s => s.totalUnreadDMs());
  const notificationsEnabled = useAppStore(s => s.notificationsEnabled);
  const setNotificationsEnabled = useAppStore(s => s.setNotificationsEnabled);
  const markAllNotificationsRead = useAppStore(s => s.markAllNotificationsRead);
  const proactiveAiEnabled = useAppStore(s => s.proactiveAiEnabled);
  const checkinPending = useAppStore(s => s.proactiveCheckinPending);
  const glassTabBar = useAppStore(s => s.glassTabBar);
  const setCheckinPending = useAppStore(s => s.setProactiveCheckinPending);
  const [longPressKey, setLongPressKey] = useState<string | null>(null);
  const [recentToolIds, setRecentToolIds] = useState<string[]>([]);
  const layout = useResponsiveLayout();

  useEffect(() => {
    const route = state.routes[state.index];
    if (route) rememberPrimaryTab(route.name);
  }, [state.index, state.routes]);

  useEffect(() => {
    const load = () => { void getRecentTools().then(setRecentToolIds).catch(() => setRecentToolIds([])); };
    load();
    const sub = AppState.addEventListener('change', s => { if (s === 'active') load(); });
    return () => sub.remove();
  }, []);

  // Recompute the "Echo has a check-in" dot on mount and when the app returns
  // to the foreground — a new day surfaces a fresh check-in.
  useEffect(() => {
    const evaluate = () => {
      if (!proactiveAiEnabled) { setCheckinPending(false); return; }
      isCheckinPending().then(setCheckinPending).catch(() => {});
    };
    evaluate();
    const sub = AppState.addEventListener('change', s => { if (s === 'active') evaluate(); });
    return () => sub.remove();
  }, [proactiveAiEnabled, setCheckinPending]);

  // Not usePerformanceProfile: that follows the app-wide Glass theme (off by
  // default). The pill has its own switch, and still yields to Reduce
  // Transparency and Data saver.
  const { reduceTransparency, screenReaderEnabled } = useA11ySignals();
  const dataSaver = useAppStore(s => s.dataSaver);
  const reduceAnimations = useAppStore(s => s.reduceAnimations);

  // The pill gets a little smaller while a feed is read down and returns to full size when it is
  // turned round (lib/ui/tabBarCollapse). Every tab stays on it and works as usual, and every tab's
  // screen reports its scroll to it (the video tab too: "it should shrink on all pages", owner,
  // 2026-12-02). Not under reduced motion or a screen reader, where a control that changes under the
  // thumb is worse than one that stays.
  const collapseEnabled = !reduceAnimations && !screenReaderEnabled;
  const shrinkProgress = tabBarCollapse();
  const pillScaleStyle = useAnimatedStyle(() => ({
    transform: [{ scale: collapseEnabled ? interpolate(shrinkProgress.value, [0, 1], [1, PILL_SHRUNK_SCALE]) : 1 }],
  }));
  // A change of tab restores it: the person is somewhere new.
  useEffect(() => { setTabBarCollapsed(false); }, [state.index]);

  if (layout.navigationKind === 'desktop-sidebar') {
    return <DesktopSidebar {...props} />;
  }

  const badges: Record<string, number> = { chat: unreadDMs, notifications: unreadNotifications };

  const visibleRoutes = state.routes.filter(r => !HIDDEN_ROUTES.has(r.name));
  const isTabletTabs = layout.navigationKind === 'tablet-tabs';
  // iPad in landscape: the same pill, stood up along the left edge (lib/ui/tabBarOrientation).
  const vertical = layout.navigationKind === 'tablet-rail';
  // Floating pill (2026-11-29, owner's reference: Instagram's bar). Icons only;
  // the open tab sits in a bubble with the ember dot of the logo under it.
  //
  // The pill is the one frosted surface in the app (owner, 2026-11-29), iOS only:
  //   iOS 26+    Liquid Glass (UIGlassEffect), interactive, the bubble a second
  //              pane of clear glass: refraction and specular from the system.
  //   older iOS  UIVisualEffectView blur, plus a drawn specular rim.
  //   Android    solid, near-opaque, same rim. No live blur: a dimezis BlurView
  //              re-renders everything behind it on every scrolled frame (~6 ms
  //              of GPU on Home, measured 2026-10-01).
  // Reduce Transparency drops the profile to 'solid', which keeps the opaque pill.
  const { pillHeight, pillBottom } = tabPillMetrics(insets.bottom);
  const frosted = Platform.OS === 'ios' && glassTabBar && !reduceTransparency && !dataSaver;
  // Android's take on the same glass, with no live blur: the near-opaque fill of the
  // solid pill, the specular rim, and a light inner edge. The fill used to be 0.84-0.86,
  // and with no blur that let names, timestamps and Follow buttons read through the
  // icons (Android UI walk, 2026-12-03).
  const androidFrost = Platform.OS === 'android' && glassTabBar && !reduceTransparency && !dataSaver;
  const liquid = frosted && isNativeGlassAvailable() && NativeGlassView ? NativeGlassView : null;
  const bubbleHeight = pillHeight - 12;
  const iconSize = isTabletTabs || vertical ? 26 : 25;
  const recentToolActions = recentToolIds
    .map(id => miniAppById(id))
    .filter((app): app is NonNullable<ReturnType<typeof miniAppById>> => Boolean(app))
    .slice(0, 3);

  const setPushNotifications = async (enabled: boolean) => {
    if (!enabled) {
      setNotificationsEnabled(false);
      await clearPushToken();
      showToast('Push notifications muted', '');
      return;
    }

    const outcome = toggleOutcome(await registerForPush());
    setNotificationsEnabled(outcome.enabled);
    showToast(outcome.message, outcome.action);
  };

  const longPressActions = (routeName: string): ActionItem[] | null => {
    switch (routeName) {
      case 'home':
        return [
          ...(recentToolActions[0] ? [{
            key: 'last-tool',
            label: `Continue ${recentToolActions[0].name}`,
            icon: <MiniAppIcon id={recentToolActions[0].id} color={recentToolActions[0].color} size={30} />,
            onPress: () => {
              void recordToolOpen(recentToolActions[0].id);
              router.push(recentToolActions[0].route);
            },
          }] : []),
          { key: 'tools', label: 'Open Tools', icon: <SquaresFour color={colors.accent} size={18} />, onPress: () => router.push('/(tabs)/apps' as Href) },
          { key: 'compose', label: 'New Echo', icon: <Plus color={colors.accent} size={18} />, onPress: () => router.push('/create-post') },
        ];
      case 'apps':
        return [
          { key: 'tools', label: 'Open Tools', icon: <SquaresFour color={colors.accent} size={18} />, onPress: () => router.push('/(tabs)/apps' as Href) },
          ...recentToolActions.map(app => ({
            key: app.id,
            label: `Open ${app.name}`,
            icon: <MiniAppIcon id={app.id} color={app.color} size={30} />,
            onPress: () => {
              void recordToolOpen(app.id);
              router.push(app.route);
            },
          })),
        ];
      case 'chat':
        return [
          { key: 'inbox',   label: 'Open Messages',    icon: <Envelope     color={colors.accent} size={18} />, onPress: () => router.push('/messages') },
          { key: 'new',     label: 'New message',      icon: <PencilSimple color={colors.accent} size={18} />, onPress: () => router.push('/messages') },
          { key: 'palette', label: 'Command palette',  icon: <MagicWand    color={colors.accent} size={18} />, onPress: () => useCommandPalette.getState().open() },
        ];
      case 'notifications':
        return [
          { key: 'readall', label: 'Mark all as read', icon: <Checks color={colors.accent} size={18} />, onPress: () => { markAllNotificationsRead(); showToast('All caught up', 'Done'); } },
          { key: 'mute',    label: notificationsEnabled ? 'Mute push notifications' : 'Unmute push notifications', icon: notificationsEnabled ? <BellSlash color={colors.accent} size={18} /> : <BellIcon color={colors.accent} size={18} />, onPress: () => void setPushNotifications(!notificationsEnabled) },
        ];
      case 'explore':
        return [
          { key: 'compose', label: 'New Echo',           icon: <Plus color={colors.accent} size={18} />, onPress: () => router.push('/create-post') },
          { key: 'search',  label: 'Search',             icon: <MagnifyingGlass color={colors.accent} size={18} />, onPress: () => router.push('/(tabs)/explore') },
        ];
      case 'marketplace':
        return [
          { key: 'open', label: 'Open Market', icon: <Storefront color={colors.accent} size={18} />, onPress: () => router.push('/mini-apps/marketplace') },
          { key: 'messages', label: 'Seller messages', icon: <Envelope color={colors.accent} size={18} />, onPress: () => router.push('/messages') },
        ];
      case 'you':
        return [
          { key: 'edit',      label: 'Edit profile', icon: <PencilSimple color={colors.accent} size={18} />, onPress: () => router.push('/edit-profile') },
          { key: 'bookmarks', label: 'Bookmarks',    icon: <EyeSlash     color={colors.accent} size={18} />, onPress: () => router.push('/bookmarks') },
        ];
      default:
        return null;
    }
  };

  // Reverb is full-bleed video: the bar goes dark with white icons, like the video
  // it sits on, instead of a pale slab across the bottom of the picture.
  const onVideoTab = state.routes[state.index].name === 'watch';
  const activeTint = onVideoTab ? ON_MEDIA : colors.accent;
  // Over glass the idle icons sit on whatever scrolls behind, so one step stronger.
  const idleTint = onVideoTab ? 'rgba(255,255,255,0.62)' : frosted ? colors.textSecondary : colors.textMuted;

  const longPressMenuRoute = visibleRoutes.find(r => r.name === longPressKey)?.name;
  const longPressActionList = longPressMenuRoute ? longPressActions(longPressMenuRoute) : null;

  return (
    <>
    <View
      pointerEvents="box-none"
      style={vertical
        // Standing up: centred down the left edge, clear of the status bar and the home indicator.
        ? { position: 'absolute', top: 0, bottom: 0, left: tabRailMetrics(insets.left, insets.bottom).railLeft, zIndex: 100, justifyContent: 'center' }
        : { position: 'absolute', left: 0, right: 0, bottom: pillBottom, zIndex: 100, alignItems: 'center' }}
    >
      <View
        style={vertical ? { width: pillHeight } : {
          width: '100%',
          maxWidth: isTabletTabs ? 520 : layout.contentMaxWidth,
          paddingHorizontal: 16,
        }}
      >
        <Animated.View
          style={[{
            // The pill is `pillHeight` thick either way; lying down that is its height, standing up its width.
            ...(vertical ? { width: pillHeight, paddingVertical: 6 } : { height: pillHeight, paddingHorizontal: 6 }),
            borderRadius: pillHeight / 2,
            backgroundColor: onVideoTab ? 'rgba(18,18,20,0.88)' : frosted ? 'transparent' : withAlpha(colors.surface, colors.isDark ? 0.96 : 0.97),
            // Liquid Glass draws its own edge; a hairline on top of it reads as a seam.
            borderWidth: liquid && !onVideoTab ? 0 : StyleSheet.hairlineWidth,
            borderColor: onVideoTab || androidFrost ? (colors.isDark || onVideoTab ? 'rgba(255,255,255,0.14)' : 'rgba(255,255,255,0.7)') : colors.border,
            flexDirection: vertical ? 'column' : 'row',
            alignItems: 'center',
            shadowColor: SHADOW,
            // No shadow over glass: on a transparent view iOS shadows every child (each icon).
            shadowOpacity: frosted && !onVideoTab ? 0 : (colors.isDark ? 0.45 : 0.12),
            shadowRadius: 18,
            shadowOffset: { width: 0, height: 6 },
            // Anchored at the edge it hangs from (bottom, or left when standing), so it shrinks
            // toward that edge instead of floating away from it.
            transformOrigin: vertical ? '0% 50%' : '50% 100%',
            elevation: 10,
          }, pillScaleStyle]}
        >
          <View pointerEvents="none" style={[StyleSheet.absoluteFill, { borderRadius: pillHeight / 2, overflow: 'hidden' }]}>
            {frosted && !onVideoTab ? (
              liquid ? (
                // Tinted with the theme surface so icons keep contrast over a bright photo.
                React.createElement(liquid, { glassEffectStyle: 'regular', isInteractive: true, colorScheme: colors.isDark ? 'dark' : 'light', tintColor: withAlpha(colors.surface, colors.isDark ? 0.55 : 0.5), style: StyleSheet.absoluteFill })
              ) : (
                <>
                  <BlurView intensity={colors.isDark ? 60 : 75} tint={colors.isDark ? 'dark' : 'light'} style={StyleSheet.absoluteFill} />
                  {/* A thin wash so icons stay legible over a busy photo. */}
                  <View style={[StyleSheet.absoluteFill, { backgroundColor: withAlpha(colors.surface, colors.isDark ? 0.32 : 0.42) }]} />
                </>
              )
            ) : null}
            {/* Specular rim: light catching the top edge, fading out by mid-height.
                Liquid Glass renders its own, so this is the fallback and Android. */}
            {!liquid || onVideoTab ? (
              <LinearGradient
                colors={[ON_MEDIA_RIM_TOP, ON_MEDIA_RIM_CLEAR]}
                start={{ x: 0.5, y: 0 }}
                end={{ x: 0.5, y: vertical ? 0.2 : 0.55 }}
                style={[StyleSheet.absoluteFill, { opacity: colors.isDark || onVideoTab ? 1 : 0.7 }]}
              />
            ) : null}
          </View>
          {visibleRoutes.map(route => {
            const isFocused = state.routes[state.index].name === route.name;
            const IconComp = TAB_ICONS[route.name];
            if (!IconComp) return null;

            const color = isFocused ? activeTint : idleTint;
            const badgeCount = badges[route.name] ?? 0;
            const icon = <IconComp color={color} size={iconSize} weight={isFocused ? 'fill' : 'regular'} />;

            return (
              <Pressable
                key={route.key}
                onPress={() => {
                  tap('light');
                  const event = navigation.emit({
                    type: 'tabPress',
                    target: route.key,
                    canPreventDefault: true,
                  });
                  if (!isFocused && !event.defaultPrevented) {
                    const options = descriptors[route.key]?.options as any;
                    const href = options?.href;
                    if (typeof href === 'string') {
                      router.push(href as Href);
                    } else {
                      navigation.navigate(route.name);
                    }
                  }
                }}
                onLongPress={() => {
                  tap('medium');
                  navigation.emit({ type: 'tabLongPress', target: route.key });
                  if (longPressActions(route.name)) {
                    setLongPressKey(route.name);
                  }
                }}
                accessibilityRole="button"
                accessibilityLabel={descriptors[route.key]?.options.title ?? routeLabel(route.name, t)}
                accessibilityState={{ selected: isFocused }}
                style={vertical
                  ? { width: '100%', height: bubbleHeight + 6, alignItems: 'center', justifyContent: 'center' }
                  : { flex: 1, height: '100%', alignItems: 'center', justifyContent: 'center', minWidth: 0 }}
              >
                {/* Layout on an inner View: a style function on a Pressable drops its padding in Release. */}
                <View
                  style={{
                    height: bubbleHeight,
                    // Lying down the open tab's bubble is a stadium filling its slot; standing up, a circle.
                    ...(vertical ? { width: bubbleHeight, alignSelf: 'center' as const } : { alignSelf: 'stretch' as const, marginHorizontal: 2 }),
                    borderRadius: bubbleHeight / 2,
                    alignItems: 'center',
                    justifyContent: 'center',
                    overflow: 'hidden',
                    backgroundColor: !isFocused || (liquid && !onVideoTab)
                      ? 'transparent'
                      : onVideoTab ? 'rgba(255,255,255,0.16)' : frosted ? withAlpha(colors.text, colors.isDark ? 0.14 : 0.09) : colors.surfaceHover,
                  }}
                >
                  {isFocused && liquid && !onVideoTab
                    ? React.createElement(liquid, { glassEffectStyle: 'clear', isInteractive: true, tintColor: withAlpha(colors.text, colors.isDark ? 0.10 : 0.06), style: StyleSheet.absoluteFill })
                    : null}
                  {badgeCount > 0 ? (
                    <BadgeIcon count={badgeCount}>{icon}</BadgeIcon>
                  ) : route.name === 'chat' && checkinPending && !isFocused ? (
                    <DotIcon>{icon}</DotIcon>
                  ) : icon}
                  {/* Echo's mark: the ember dot of the logo, under the open tab. */}
                  {isFocused ? (
                    <View pointerEvents="none" style={{ position: 'absolute', bottom: 6, width: 4, height: 4, borderRadius: 2, backgroundColor: BRAND.ember }} />
                  ) : null}
                </View>
              </Pressable>
            );
          })}
        </Animated.View>
      </View>
    </View>

      <ActionSheet
        visible={!!longPressActionList}
        onClose={() => setLongPressKey(null)}
        title={longPressMenuRoute ? (descriptors[visibleRoutes.find(r => r.name === longPressMenuRoute)!.key]?.options.title ?? longPressMenuRoute) : undefined}
        actions={(longPressActionList ?? []).map(a => ({
          ...a,
          onPress: () => { a.onPress(); setLongPressKey(null); },
        }))}
      />
    </>
  );
}

// Tab screens stay mounted for the whole session, so a language switch has to
// remount them for their ttx() labels to change (lib/i18n/languageScope).
const SCREEN_LAYOUT = remountOnLanguageChange();

export default function TabLayout() {
  const layout = useResponsiveLayout();
  const { colors } = useTheme();
  const { t } = useI18n();

  return (
    <>
    <Tabs
      tabBar={props => <FloatingTabBar {...props} />}
      screenLayout={SCREEN_LAYOUT}
      screenOptions={{
        headerShown: false,
        sceneStyle: {
          backgroundColor: colors.bg,
          marginLeft: layout.navigationKind === 'desktop-sidebar' ? layout.sidebarWidth : 0,
        },
      }}
    >
      <Tabs.Screen name="home" options={{ title: t('nav.home') }} />
      <Tabs.Screen name="explore" options={{ title: t('nav.explore') }} />
      <Tabs.Screen name="watch" options={{ title: t('nav.watch') }} />
      <Tabs.Screen name="chat" options={{ title: t('nav.chat') }} />
      <Tabs.Screen name="apps" options={{ title: t('nav.tools') }} />
      <Tabs.Screen name="notifications" options={{ title: t('nav.alerts'), href: null }} />
      <Tabs.Screen name="you" options={{ title: t('nav.you') }} />
    </Tabs>
    <PushPromptGate />
    <DateOfBirthGate />
    </>
  );
}
