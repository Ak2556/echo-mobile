import React, { useEffect, useState } from 'react';
import { openRoute } from '../lib/routing/openRoute';
import { ICON_SIZE } from '../lib/ui/icons';
import { View, Text, ScrollView, Switch, Alert, Modal, Platform, StyleSheet, Linking } from 'react-native';
import { contactCardEnabled, contactCardSupported, enableContactCard } from '../lib/social/contactCard';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { useIncomingFollowRequests } from '../hooks/queries/useFollowRequests';
import Animated, { FadeInDown, FadeIn } from 'react-native-reanimated';
import { BlurView } from 'expo-blur';
import {
  CaretRight, Bell, Vibrate, Lock, UserPlus, Moon, SpeakerHigh,
  Shield, Info, Question, SignOut, Trash, Eye, EyeSlash,
  ChatTeardropDots, Lightning, Translate, WifiSlash, ShieldCheck,
  Palette, TextT, SquaresFour, Star, Robot, FloppyDisk,
  ChatCircle, Broadcast, Database, Eraser, BookmarkSimple,
  BellSlash, Rectangle, FileText,
  Check, DeviceMobile, Envelope, SunHorizon, UserCircle, Brain, Heartbeat,
  Warning, ListChecks, Globe, Gavel, PencilSimple, Target, SlidersHorizontal,
  BellRinging, Drop, MapTrifold, Microphone,
  AddressBook, DownloadSimple,
  Gauge, ChatCircleText, Prohibit, SpeakerSlash, TextAa, Rows, DotsThree, HandHeart,
} from 'phosphor-react-native';
import { AnimatedPressable } from '../components/ui/AnimatedPressable';
import { GlassPanel } from '../components/ui/GlassPanel';
import { IconBadge } from '../components/ui/IconBadge';
import { showToast } from '../components/ui/Toast';
import { useAppStore } from '../store/useAppStore';
import { useTutorialStore } from '../store/tutorialStore';
import { useOutbox } from '../store/outbox';
import { setForcedOffline, isForcedOffline } from '../lib/core/net';
import { drainOutbox } from '../lib/core/outboxProcessor';
import { useTheme, THEMES, ThemeName, getPairedTheme } from '../lib/ui/theme';
import { signOut } from '../lib/auth';
import { deleteRemoteAIConversations, updateRemoteProfile, fetchCurrentUserProfile } from '../lib/supabaseEchoApi';
import { syncNotificationProfile } from '../lib/ai/personalNudges';
import { clearPushToken, registerForPush } from '../lib/notifications/push';
import { useResponsiveLayout } from '../lib/ui/responsive';
import { isSupabaseRemote } from '../lib/core/remoteConfig';
import { captureException } from '../lib/core/monitoring';
import { setPersonaEnabled } from '../lib/ai/persona';
import { initAnalytics, stopAnalytics, track } from '../lib/core/analytics';
import { getAnalyticsConsent, setAnalyticsConsentAsync } from '../lib/privacy/consent';
import { isSafeExternalUrl } from '../lib/routing/urlSafety';
import { ProfileAvatar } from '../components/ui/ProfileAvatar';
import { FONT_STYLE_OPTIONS, fontStyleLabel } from '../lib/ui/fontPresets';
import { LAUNCH_LANGUAGES, CONTENT_LANGUAGE_OPTIONS, languageLabel, type AppLanguageCode } from '../lib/i18n/languages';
import { useI18n , ttx } from '../lib/i18n/i18n';
import { speak } from '../lib/mini-apps/tts';
import { useAiConsent } from '../lib/privacy/aiConsent';
import { useHealthConsent } from '../lib/privacy/healthConsent';
import { deleteRemoteFitness } from '../lib/mini-apps/fitnessRemote';
import { BackButton } from '../components/ui/BackButton';
import { WARM, ON_MEDIA, ON_STATUS, SWITCH_THUMB } from '../lib/ui/fixedColors';
import { confirmAction } from '../lib/ui/confirm';
import Constants from 'expo-constants';

const SUPPORT_EMAIL = process.env.EXPO_PUBLIC_SUPPORT_EMAIL || 'support@downloadecho.com';
const DSA_EMAIL = process.env.EXPO_PUBLIC_DSA_EMAIL || 'dsa@downloadecho.com';
type SettingsGroup = 'all' | 'essentials' | 'privacy' | 'display' | 'feed' | 'ai' | 'data' | 'support';

function openTrustedExternalUrl(url: string): void {
  if (!isSafeExternalUrl(url)) return;
  void Linking.openURL(url);
}

function SettingsRow({ icon: Icon, iconColor, label, subtitle, right, onPress, destructive, theme }: {
  icon: any; label: string; iconColor?: string; subtitle?: string;
  right?: React.ReactNode; onPress?: () => void; destructive?: boolean;
  theme: ReturnType<typeof useTheme>;
}) {
  const { colors, radius, fontSizes, font } = theme;
  const resolvedIconColor = destructive ? colors.danger : (iconColor || colors.textSecondary);
  return (
    <AnimatedPressable
      onPress={onPress}
      scaleValue={0.98}
      haptic="light"
      style={{
        minHeight: 62,
        flexDirection: 'row',
        alignItems: 'center',
        paddingVertical: 11,
        paddingHorizontal: 4,
      }}
    >
      <IconBadge
        color={resolvedIconColor}
        size={38}
        radius={radius.md}
        muted={!destructive}
        style={{ marginRight: 12 }}
      >
        <Icon color={destructive ? ON_STATUS : resolvedIconColor} size={18} weight={iconColor || destructive ? 'bold' : 'regular'} />
      </IconBadge>
      <View style={{ flex: 1, minWidth: 0, marginRight: 10 }}>
        <Text style={[font.bodySemibold, { color: destructive ? colors.danger : colors.text, fontSize: fontSizes.body }]} numberOfLines={1}>{label}</Text>
        {/* Never truncated: several of these say what a consent switch shares, and
            "…" cut off the end of what people were agreeing to (2026-11-27). */}
        {subtitle && <Text style={{ color: colors.textMuted, fontSize: fontSizes.caption, marginTop: 2 }}>{subtitle}</Text>}
      </View>
      {right || (onPress && <CaretRight color={colors.textMuted} size={18} />)}
    </AnimatedPressable>
  );
}

function SettingsHero({
  theme,
  displayName,
  username,
  avatarColor,
  avatarUrl,
  profilePhotoVisible,
  notificationsEnabled,
  privateAccount,
  onEditProfile,
  onTarget,
  onAiMemory,
}: {
  theme: ReturnType<typeof useTheme>;
  displayName: string;
  username: string;
  avatarColor: string;
  avatarUrl?: string;
  profilePhotoVisible: boolean;
  notificationsEnabled: boolean;
  privateAccount: boolean;
  onEditProfile: () => void;
  onTarget: () => void;
  onAiMemory: () => void;
}) {
  const { colors, radius, font } = theme;
  const { t } = useI18n();
  const visibleAvatar = profilePhotoVisible ? avatarUrl : undefined;
  const quickActions = [
    { label: t('settings.editProfile'), subtitle: ttx('Name, photo, bio'), icon: PencilSimple, onPress: onEditProfile },
    { label: t('settings.targetTools'), subtitle: ttx('Progress'), icon: Target, onPress: onTarget },
    // Was the model name ("Flash"), which said nothing about memory.
    { label: t('settings.aiMemory'), subtitle: ttx('Memories'), icon: Brain, onPress: onAiMemory },
  ];

  return (
    <View style={{ overflow: 'visible', backgroundColor: 'transparent', marginBottom: 28 }}>
      {/* No wash behind the header: it began on a hard line under the title. */}
      <View style={{ padding: 18, gap: 16 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
          <ProfileAvatar
            displayName={displayName || username || 'EchoX'}
            avatarColor={avatarColor}
            avatarUrl={visibleAvatar}
            size={62}
            showHalo
          />
          <View style={{ flex: 1, minWidth: 0 }}>
            {/* The account, not a second "Settings" under the screen title. */}
            <Text style={[font.display, { color: colors.text, fontSize: 24, lineHeight: 30 }]} numberOfLines={1}>
              {displayName}
            </Text>
            <Text style={[font.body, { color: colors.textMuted, fontSize: 14, lineHeight: 19, marginTop: 2 }]} numberOfLines={1}>
              @{username}
            </Text>
          </View>
        </View>

        {}

        <View style={{ flexDirection: 'row', gap: 10 }}>
          {quickActions.map(action => {
            const Icon = action.icon;
            return (
              <AnimatedPressable
                key={action.label}
                onPress={action.onPress}
                style={{
                  flex: 1,
                  minHeight: 86,
                  borderRadius: radius.lg,
                  backgroundColor: colors.isDark ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.03)',
                  padding: 12,
                  justifyContent: 'space-between',
                }}
                scaleValue={0.96}
                haptic="light"
              >
                {/* Flat, like every row below; the glossy filled tiles were the
                    only ones on the screen. */}
                <IconBadge color={colors.accent} size={36} radius={13} muted>
                  <Icon color={colors.accent} size={18} weight="bold" />
                </IconBadge>
                <View>
                  <Text style={[font.bodyBold, { color: colors.text, fontSize: 13 }]} numberOfLines={1}>{action.label}</Text>
                  <Text style={[font.body, { color: colors.textMuted, fontSize: 11, marginTop: 2 }]} numberOfLines={1}>{action.subtitle}</Text>
                </View>
              </AnimatedPressable>
            );
          })}
        </View>
      </View>
    </View>
  );
}

function SettingsCategoryRail({
  active,
  onChange,
  theme,
}: {
  active: SettingsGroup;
  onChange: (group: SettingsGroup) => void;
  theme: ReturnType<typeof useTheme>;
}) {
  const { colors, font } = theme;
  const { t } = useI18n();
  const groups: { key: SettingsGroup; label: string; icon: any }[] = [
    { key: 'all', label: t('settings.groups.all'), icon: SlidersHorizontal },
    { key: 'essentials', label: t('settings.groups.essentials'), icon: Bell },
    { key: 'privacy', label: t('settings.groups.privacy'), icon: ShieldCheck },
    { key: 'display', label: t('settings.groups.display'), icon: Palette },
    { key: 'feed', label: t('settings.groups.feed'), icon: SquaresFour },
    { key: 'ai', label: t('settings.groups.ai'), icon: Robot },
    { key: 'data', label: t('settings.groups.data'), icon: Database },
    { key: 'support', label: t('settings.groups.support'), icon: Question },
  ];

  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={{ gap: 8, paddingBottom: 16 }}
    >
      {groups.map(group => {
        const activeGroup = active === group.key;
        const Icon = group.icon;
        return (
          <AnimatedPressable
            key={group.key}
            onPress={() => onChange(group.key)}
            style={{
              minHeight: 40,
              borderRadius: 999,
              paddingHorizontal: 13,
              flexDirection: 'row',
              alignItems: 'center',
              gap: 7,
              backgroundColor: activeGroup ? colors.accent : colors.surface,
              borderWidth: StyleSheet.hairlineWidth,
              borderColor: activeGroup ? colors.accent : colors.border,
            }}
            scaleValue={0.95}
            haptic="light"
            accessibilityRole="button"
            accessibilityState={{ selected: activeGroup }}
          >
            <Icon color={activeGroup ? colors.onAccent : colors.textSecondary} size={16} weight={activeGroup ? 'bold' : 'regular'} />
            <Text style={[font.bodyBold, { color: activeGroup ? colors.onAccent : colors.textSecondary, fontSize: 13 }]}>{group.label}</Text>
          </AnimatedPressable>
        );
      })}
    </ScrollView>
  );
}

function OptionPicker<T extends string>({ title, options, value, onChange, onClose, theme }: {
  title: string; options: { label: string; value: T; desc?: string }[];
  value: T; onChange: (v: T) => void; onClose: () => void;
  theme: ReturnType<typeof useTheme>;
}) {
  const { colors, radius, fontSizes, animation } = theme;
  return (
    <Modal transparent animationType="slide" onRequestClose={onClose}>
      <View style={StyleSheet.absoluteFill}>
        {Platform.OS === 'ios' && (
          <BlurView intensity={18} tint="dark" style={StyleSheet.absoluteFill} />
        )}
        <View style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(0,0,0,0.55)' }]} />
      </View>
      <AnimatedPressable
        onPress={onClose}
        scaleValue={1}
        haptic="none"
        style={{ flex: 1, justifyContent: 'flex-end' }}
      >
        <Animated.View
          entering={animation(FadeIn.duration(80))}
          style={{
            overflow: 'hidden',
            borderTopLeftRadius: radius.xl,
            borderTopRightRadius: radius.xl,
            borderTopWidth: StyleSheet.hairlineWidth,
            borderColor: colors.glassBorder,
          }}
        >
          {Platform.OS === 'ios' ? (
            <>
              <BlurView intensity={80} tint={colors.isDark ? 'dark' : 'extraLight'} style={StyleSheet.absoluteFill} />
              <View style={[StyleSheet.absoluteFill, { backgroundColor: colors.glassHeavyFill ?? 'rgba(255,255,255,0.1)' }]} />
            </>
          ) : (
            <View style={[StyleSheet.absoluteFill, { backgroundColor: colors.surface }]} />
          )}
          <View style={{ paddingHorizontal: 16, paddingBottom: 40, paddingTop: 16, maxHeight: '82%' }}>
            <View style={{ width: 40, height: 4, borderRadius: 2, alignSelf: 'center', backgroundColor: colors.glassBorder, marginBottom: 16 }} />
            <Text style={{ color: colors.text, fontSize: fontSizes.title, fontWeight: '700', marginBottom: 16, marginLeft: 4 }}>{title}</Text>
            <ScrollView showsVerticalScrollIndicator={false} automaticallyAdjustKeyboardInsets keyboardShouldPersistTaps="handled">
              {options.map(opt => {
                const active = value === opt.value;
                return (
                  <AnimatedPressable
                    key={opt.value}
                    onPress={() => { onChange(opt.value); onClose(); }}
                    style={{
                      minHeight: opt.desc ? 62 : 52,
                      flexDirection: 'row',
                      alignItems: 'center',
                      paddingVertical: 10,
                      paddingHorizontal: 16,
                      marginBottom: 7,
                      borderRadius: radius.md,
                      backgroundColor: active ? colors.accentMuted : (colors.isDark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.04)'),
                      borderWidth: active ? 1 : StyleSheet.hairlineWidth,
                      borderColor: active ? colors.accent : colors.glassBorder,
                    }}
                    scaleValue={0.97}
                    haptic="light"
                  >
                    <View style={{ flex: 1, minWidth: 0, justifyContent: 'center' }}>
                      <Text style={{ color: colors.text, fontSize: fontSizes.body, fontWeight: '700' }} numberOfLines={1}>
                        {opt.label ? ttx(opt.label) : String(opt.value)}
                      </Text>
                      {opt.desc && (
                        <Text style={{ color: colors.textSecondary, fontSize: fontSizes.caption, marginTop: 3 }} numberOfLines={1}>
                          {ttx(opt.desc)}
                        </Text>
                      )}
                    </View>
                    {active && <Check color={colors.accent} size={ICON_SIZE.md} />}
                  </AnimatedPressable>
                );
              })}
            </ScrollView>
          </View>
        </Animated.View>
      </AnimatedPressable>
    </Modal>
  );
}



const ACCENT_COLORS = [
  // '' = the theme's own accent (white on dark, black on light): the default.
  { color: '', name: 'Default' },
  { color: WARM.terracotta, name: 'Terracotta' },
  { color: WARM.ochre, name: 'Ochre' },
  { color: WARM.olive, name: 'Olive' },
  { color: WARM.sage, name: 'Sage' },
  { color: WARM.steel, name: 'Steel' },
  { color: WARM.dusk, name: 'Dusk' },
  { color: WARM.plum, name: 'Plum' },
  { color: WARM.roseClay, name: 'Rose' },
  { color: WARM.brick, name: 'Brick' },
  { color: WARM.caramel, name: 'Caramel' },
];

function AccentColorPicker({ value, onChange, onClose, theme }: {
  value: string; onChange: (v: string) => void; onClose: () => void;
  theme: ReturnType<typeof useTheme>;
}) {
  const { colors, radius, fontSizes, animation } = theme;
  return (
    <Modal transparent animationType="slide" onRequestClose={onClose}>
      <View style={StyleSheet.absoluteFill}>
        {Platform.OS === 'ios' && (
          <BlurView intensity={18} tint="dark" style={StyleSheet.absoluteFill} />
        )}
        <View style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(0,0,0,0.55)' }]} />
      </View>
      <AnimatedPressable
        onPress={onClose}
        scaleValue={1}
        haptic="none"
        style={{ flex: 1, justifyContent: 'flex-end' }}
      >
        <Animated.View
          entering={animation(FadeIn.duration(80))}
          style={{
            overflow: 'hidden',
            borderTopLeftRadius: radius.xl,
            borderTopRightRadius: radius.xl,
            borderTopWidth: StyleSheet.hairlineWidth,
            borderColor: colors.glassBorder,
          }}
        >
          {Platform.OS === 'ios' ? (
            <>
              <BlurView intensity={80} tint={colors.isDark ? 'dark' : 'extraLight'} style={StyleSheet.absoluteFill} />
              <View style={[StyleSheet.absoluteFill, { backgroundColor: colors.glassHeavyFill ?? 'rgba(255,255,255,0.1)' }]} />
            </>
          ) : (
            <View style={[StyleSheet.absoluteFill, { backgroundColor: colors.surface }]} />
          )}
          <View style={{ paddingHorizontal: 16, paddingBottom: 40, paddingTop: 16 }}>
          <View style={{ width: 40, height: 4, borderRadius: 2, alignSelf: 'center', backgroundColor: colors.glassBorder, marginBottom: 16 }} />
          <Text style={{ color: colors.text, fontSize: fontSizes.title, fontWeight: '700', marginBottom: 8, marginLeft: 4 }}>{ttx("Accent Color")}</Text>
          <Text style={{ color: colors.textSecondary, fontSize: fontSizes.small, marginBottom: 16, marginLeft: 4 }}>{ttx("Choose the accent color used throughout the app")}</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12, justifyContent: 'center' }}>
            {ACCENT_COLORS.map(c => (
              <AnimatedPressable style={{ alignItems: 'center' }}
                key={c.color}
                onPress={() => { onChange(c.color); onClose(); showToast(`Accent: ${c.name}`, 'Accent'); }}
                scaleValue={0.85}
                haptic="medium"
              >
                <View
                  style={[{ width: 48, height: 48, borderRadius: theme.radius.full, alignItems: 'center', justifyContent: 'center' }, {
                    backgroundColor: c.color || colors.text,
                    borderWidth: value === c.color ? 2 : (c.color ? 0 : StyleSheet.hairlineWidth),
                    borderColor: value === c.color ? (c.color ? colors.text : colors.accent) : colors.border,
                  }]}
                >
                  {value === c.color && <Check color={c.color ? ON_MEDIA : colors.bg} size={ICON_SIZE.md} />}
                </View>
                <Text style={{ color: colors.textSecondary, fontSize: 10, marginTop: 6 }}>{c.name}</Text>
              </AnimatedPressable>
            ))}
          </View>
          </View>
        </Animated.View>
      </AnimatedPressable>
    </Modal>
  );
}


function ThemePicker({ value, onChange, onClose, theme }: {
  value: ThemeName; onChange: (v: ThemeName) => void; onClose: () => void;
  theme: ReturnType<typeof useTheme>;
}) {
  const { colors, radius, fontSizes, animation } = theme;
  const themeOrder: ThemeName[] = ['midnight', 'amoled', 'tokyonight', 'rosepine', 'nord'];

  return (
    <Modal transparent animationType="slide" onRequestClose={onClose}>
      <View style={StyleSheet.absoluteFill}>
        {Platform.OS === 'ios' && (
          <BlurView intensity={18} tint="dark" style={StyleSheet.absoluteFill} />
        )}
        <View style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(0,0,0,0.55)' }]} />
      </View>
      <AnimatedPressable
        onPress={onClose}
        scaleValue={1}
        haptic="none"
        style={{ flex: 1, justifyContent: 'flex-end' }}
      >
        <Animated.View
          entering={animation(FadeIn.duration(80))}
          style={{
            overflow: 'hidden',
            borderTopLeftRadius: radius.xl,
            borderTopRightRadius: radius.xl,
            borderTopWidth: StyleSheet.hairlineWidth,
            borderColor: colors.glassBorder,
          }}
        >
          {Platform.OS === 'ios' ? (
            <>
              <BlurView intensity={80} tint={colors.isDark ? 'dark' : 'extraLight'} style={StyleSheet.absoluteFill} />
              <View style={[StyleSheet.absoluteFill, { backgroundColor: colors.glassHeavyFill ?? 'rgba(255,255,255,0.1)' }]} />
            </>
          ) : (
            <View style={[StyleSheet.absoluteFill, { backgroundColor: colors.surface }]} />
          )}
          <View style={{ paddingHorizontal: 16, paddingBottom: 40, paddingTop: 16, maxHeight: '82%' }}>
            <View style={{ width: 40, height: 4, borderRadius: 2, alignSelf: 'center', backgroundColor: colors.glassBorder, marginBottom: 16 }} />
            <Text style={{ color: colors.text, fontSize: fontSizes.title, fontWeight: '700', marginBottom: 8, marginLeft: 4 }}>{ttx("Choose Theme")}</Text>
            <Text style={{ color: colors.textSecondary, fontSize: fontSizes.small, marginBottom: 16, marginLeft: 4 }}>{ttx("Pick a color palette that matches your taste")}</Text>

            <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between' }}>
              {themeOrder.map(key => {
                const t = getPairedTheme(key, theme.colors.isDark);
                const active = value === key;
                return (
                  <AnimatedPressable
                    key={key}
                    onPress={() => { onChange(key); onClose(); showToast(`Theme: ${THEMES[key].name}`, 'Theme'); }}
                    scaleValue={0.95}
                    haptic="medium"
                    style={{
                      width: '48%',
                      marginBottom: 12,
                    }}
                  >
                    <View style={{ 
                      backgroundColor: t.bg, 
                      padding: 12,
                      borderRadius: radius.card,
                      overflow: 'hidden',
                      borderWidth: 2,
                      borderColor: active ? t.accent : 'transparent',
                    }}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 12 }}>
                        <View style={{ backgroundColor: t.accent, width: 24, height: 24, borderRadius: 999, marginRight: 8 }} />
                        <Text style={{ color: t.text, fontWeight: '700', fontSize: fontSizes.body, flex: 1 }}>{THEMES[key].name}</Text>
                        {active && <Check color={t.accent} size={18} />}
                      </View>

                      <View style={{ backgroundColor: t.surface, padding: 8, borderRadius: 8, marginBottom: 6, borderWidth: 1, borderColor: t.border }}>
                        <View style={{ backgroundColor: t.textSecondary, height: 4, borderRadius: 2, marginBottom: 4, width: '80%' }} />
                        <View style={{ backgroundColor: t.textMuted, height: 3, borderRadius: 2, width: '60%' }} />
                      </View>

                      <View style={{ flexDirection: 'row', gap: 6 }}>
                        <View style={{ backgroundColor: t.accent, height: 6, borderRadius: 3, flex: 2 }} />
                        <View style={{ backgroundColor: t.danger, height: 6, borderRadius: 3, flex: 1 }} />
                        <View style={{ backgroundColor: t.success, height: 6, borderRadius: 3, flex: 1 }} />
                      </View>
                    </View>
                  </AnimatedPressable>
                );
              })}
            </ScrollView>
          </View>
        </Animated.View>
      </AnimatedPressable>
    </Modal>
  );
}


export default function SettingsScreen() {
  const router = useRouter();
  const incomingRequests = useIncomingFollowRequests();
  const pendingRequests = incomingRequests.data?.length ?? 0;
  const s = useAppStore();
  const theme = useTheme();
  const { t } = useI18n();
  
  const [forceOffline, setForceOfflineState] = useState(isForcedOffline());
  const outboxPending = useOutbox(o => o.ops.filter(op => op.status === 'pending').length);
  const { colors, radius, fontSizes, switchTrack, animation } = theme;
  const layout = useResponsiveLayout();

  const [isModerator, setIsModerator] = useState(false);

  useEffect(() => {
    if (!isSupabaseRemote()) return;
    let cancelled = false;
    
    
    const probe = (attempt: number) => {
      fetchCurrentUserProfile()
        .then(p => { if (!cancelled && p?.is_moderator) setIsModerator(true); })
        .catch(e => {
          if (cancelled) return;
          if (attempt === 0) setTimeout(() => probe(1), 1500);
          else captureException(e, { tags: { source: 'settings_moderator_probe' } });
        });
    };
    probe(0);
    return () => { cancelled = true; };
  }, []);

  const [showFontPicker, setShowFontPicker] = useState(false);

  const [showAppearancePicker, setShowAppearancePicker] = useState(false);
  const [showFontStylePicker, setShowFontStylePicker] = useState(false);
  const [showBubblePicker, setShowBubblePicker] = useState(false);
  const [showDmPicker, setShowDmPicker] = useState(false);
  const [showAppLanguagePicker, setShowAppLanguagePicker] = useState(false);
  const [showLanguagePicker, setShowLanguagePicker] = useState(false);
  const [showCornerPicker, setShowCornerPicker] = useState(false);
  const [showAccentPicker, setShowAccentPicker] = useState(false);
  const [showThemePicker, setShowThemePicker] = useState(false);
  const [activeGroup, setActiveGroup] = useState<SettingsGroup>('all');

  const handleSignOut = () => {
    void confirmAction({
      title: ttx('Sign Out'),
      message: ttx('Are you sure you want to sign out?'),
      confirmLabel: ttx('Sign Out'),
      destructive: true,
    }).then(async (confirmed) => {
      if (!confirmed) return;
      await signOut();
    });
  };

  const handleDeleteAccount = () => {
    
    
    router.push('/delete-account');
  };

  const handleClearCache = () => {
    void confirmAction({
      title: ttx('Clear Cache'),
      message: `${ttx('Current cache:')} ${s.getCacheSize()}\n\n${ttx('This will clear cached data but keep your account and settings.')}`,
      confirmLabel: ttx('Clear'),
      destructive: true,
    }).then(async (confirmed) => {
      if (!confirmed) return;
      s.clearChatHistory();
          s.clearNotifications();
          showToast('Cache cleared', 'Cleared');
    });
  };

  const handleClearChats = () => {
    void confirmAction({
      title: ttx('Clear Chat History'),
      message: ttx('Delete all {count} chat sessions and server-side AI conversations? This cannot be undone.').replace('{count}', String(s.sessions.length)),
      confirmLabel: ttx('Clear All'),
      destructive: true,
    }).then(async (confirmed) => {
      if (!confirmed) return;
      try {
            await deleteRemoteAIConversations();
            s.clearChatHistory();
            showToast(ttx('Chat history cleared'), ttx('Done'));
          } catch (e) {
            Alert.alert('Could not clear chat history', (e as Error).message);
          }
    });
  };

  const handleClearBookmarks = () => {
    void confirmAction({
      title: ttx('Clear Bookmarks'),
      message: ttx('Remove all {count} bookmarks?').replace('{count}', String(s.bookmarkedIds.length)),
      confirmLabel: ttx('Clear All'),
      destructive: true,
    }).then(async (confirmed) => {
      if (!confirmed) return;
      s.clearAllBookmarks();
          showToast(ttx('Bookmarks cleared'), '');
    });
  };

  const handleClearNotifications = () => {
    void confirmAction({
      title: ttx('Clear Notifications'),
      message: ttx('Remove all notifications?'),
      confirmLabel: ttx('Clear All'),
      destructive: true,
    }).then(async (confirmed) => {
      if (!confirmed) return;
      s.clearNotifications();
          showToast('Notifications cleared', '');
    });
  };

  const handlePushToggle = async (enabled: boolean) => {
    if (!enabled) {
      s.setNotificationsEnabled(false);
      showToast('Push notifications muted', '');
      void clearPushToken();
      return;
    }

    s.setNotificationsEnabled(true);
    const result = await registerForPush();
    if (!result.granted) {
      s.setNotificationsEnabled(false);
      showToast('Notifications permission denied', '');
    } else {
      showToast('Push notifications enabled', 'Done');
    }
  };

  const handleProfilePhotoVisibleToggle = async (visible: boolean) => {
    const previous = s.profilePhotoVisible;
    s.setProfilePhotoVisible(visible);

    if (!isSupabaseRemote()) {
      showToast(visible ? 'Profile photo visible' : 'Profile photo hidden', 'Profile');
      return;
    }

    try {
      await updateRemoteProfile({ avatar_url: visible ? (s.avatarUrl || null) : null });
      showToast(visible ? 'Profile photo visible' : 'Profile photo hidden', 'Profile');
    } catch (e) {
      s.setProfilePhotoVisible(previous);
      Alert.alert('Could not update profile photo visibility', (e as Error).message);
    }
  };

  const handlePrivateAccount = async (enabled: boolean) => {
    const prev = s.privateAccount;
    s.setPrivateAccount(enabled);
    if (!isSupabaseRemote()) return;
    try {
      await updateRemoteProfile({ is_private: enabled });
    } catch (e) {
      s.setPrivateAccount(prev);
      Alert.alert('Could not update private account', (e as Error).message);
    }
  };

  const handleActivityStatus = async (enabled: boolean) => {
    const prev = s.activityStatus;
    s.setActivityStatus(enabled);
    if (!isSupabaseRemote()) return;
    try {
      await updateRemoteProfile({ activity_status: enabled });
    } catch (e) {
      s.setActivityStatus(prev);
      Alert.alert('Could not update activity status', (e as Error).message);
    }
  };

  const handleOnlineStatus = async (enabled: boolean) => {
    const prev = s.onlineStatus;
    s.setOnlineStatus(enabled);
    if (!isSupabaseRemote()) return;
    try {
      await updateRemoteProfile({ online_status: enabled });
    } catch (e) {
      s.setOnlineStatus(prev);
      Alert.alert('Could not update online status', (e as Error).message);
    }
  };

  const handleAllowDownloads = async (enabled: boolean) => {
    const prev = s.allowDownloads;
    s.setAllowDownloads(enabled);
    if (!isSupabaseRemote()) return;
    try {
      await updateRemoteProfile({ allow_downloads: enabled });
    } catch (e) {
      s.setAllowDownloads(prev);
      Alert.alert('Could not update download permission', (e as Error).message);
    }
  };

  const handleReadReceipts = async (enabled: boolean) => {
    const prev = s.readReceipts;
    s.setReadReceipts(enabled);
    if (!isSupabaseRemote()) return;
    try {
      await updateRemoteProfile({ read_receipts: enabled });
    } catch (e) {
      s.setReadReceipts(prev);
      Alert.alert('Could not update read receipts', (e as Error).message);
    }
  };

  // The banner asks once; this is where the answer is changed, as the banner and the privacy policy say.
  const [analyticsOn, setAnalyticsOn] = useState(() => getAnalyticsConsent() === 'accepted');
  const handleAnalytics = (on: boolean) => {
    setAnalyticsOn(on);
    void setAnalyticsConsentAsync(on ? 'accepted' : 'declined').then(() => {
      if (on) {
        initAnalytics();
        track('consent_accepted');
      } else {
        stopAnalytics();
      }
    });
  };

  const aiConsentGranted = useAiConsent(c => c.answer === 'granted');
  const setAiConsent = useAiConsent(c => c.set);
  const setAiConsentGranted = (on: boolean) => setAiConsent(on ? 'granted' : 'declined');
  const healthConsentGranted = useHealthConsent(c => c.answer === 'granted');
  const setHealthConsent = useHealthConsent(c => c.set);
  const handleHealthConsent = (on: boolean) => {
    if (on) { setHealthConsent('granted'); return; }
    void confirmAction({
      title: ttx('Stop backing up health data?'),
      message: ttx('Your fitness data stays on this device. The copy on our servers is deleted, and other devices stop syncing it.'),
      confirmLabel: ttx('Delete server copy'),
      destructive: true,
    }).then(async (confirmed) => {
      if (!confirmed) return;
      const ok = await deleteRemoteFitness();
              if (ok) {
                setHealthConsent('declined');
                showToast(ttx('Health data removed from our servers'), '');
              } else {
                showToast(ttx('Could not delete. Check your connection and try again.'), '');
              }
    });
  };

  const handlePersonalizedNotifications = async (enabled: boolean) => {
    const prev = s.personalizedNotifications;
    s.setPersonalizedNotifications(enabled);
    if (!isSupabaseRemote()) return;
    try {
      await updateRemoteProfile({ personalized_notifications: enabled });
      
      void syncNotificationProfile(enabled);
    } catch (e) {
      s.setPersonalizedNotifications(prev);
      Alert.alert('Could not update setting', (e as Error).message);
    }
  };

  const handleMoodToneSharing = (enabled: boolean) => {
    s.setMoodToneSharing(enabled);
    // Re-syncing writes the tone when sharing is on and explicit nulls when it is
    // off, which is what removes a tone already stored on the server.
    void syncNotificationProfile(s.personalizedNotifications);
  };

  const handleDmPrivacy = async (v: 'everyone' | 'followers' | 'nobody') => {
    const prev = s.dmPrivacy;
    s.setDmPrivacy(v);
    if (!isSupabaseRemote()) { showToast(`DMs: ${v}`, 'DMs'); return; }
    try {
      await updateRemoteProfile({ dm_privacy: v });
      showToast(`DMs: ${v}`, 'DMs');
    } catch (e) {
      s.setDmPrivacy(prev);
      Alert.alert('Could not update DM privacy', (e as Error).message);
    }
  };

  const handlePersonaLearningToggle = (enabled: boolean) => {
    s.setPersonaLearningEnabled(enabled);
    setPersonaEnabled(enabled, s.userId);
    track(enabled ? 'persona_learning_started' : 'persona_learning_disabled');
  };

  const handleSensitiveContentFilter = async (enabled: boolean) => {
    const prev = s.sensitiveContentFilter;
    s.setSensitiveContentFilter(enabled);
    if (!isSupabaseRemote()) return;
    try { await updateRemoteProfile({ sensitive_content_filter: enabled }); }
    catch (e) { s.setSensitiveContentFilter(prev); Alert.alert('Could not update sensitive content filter', (e as Error).message); }
  };

  const handleContentLanguage = async (v: string) => {
    const prev = s.contentLanguage;
    s.setContentLanguage(v);
    if (!isSupabaseRemote()) { showToast(`Language: ${v}`, 'Language'); return; }
    try { await updateRemoteProfile({ content_language: v }); showToast(`Language: ${v}`, 'Language'); }
    catch (e) { s.setContentLanguage(prev); Alert.alert('Could not update content language', (e as Error).message); }
  };

  const handleAppLanguage = (v: AppLanguageCode) => {
    s.setAppLanguage(v);
    showToast(languageLabel(v), t('settings.languageChanged'));
  };

  const handleStreamResponses = async (enabled: boolean) => {
    const prev = s.streamResponses;
    s.setStreamResponses(enabled);
    if (!isSupabaseRemote()) return;
    try { await updateRemoteProfile({ stream_responses: enabled }); }
    catch (e) { s.setStreamResponses(prev); Alert.alert('Could not update stream responses', (e as Error).message); }
  };

  const handleAutoSaveChats = async (enabled: boolean) => {
    const prev = s.autoSaveChats;
    s.setAutoSaveChats(enabled);
    if (!isSupabaseRemote()) return;
    try { await updateRemoteProfile({ auto_save_chats: enabled }); }
    catch (e) { s.setAutoSaveChats(prev); Alert.alert('Could not update auto-save chats', (e as Error).message); }
  };

  const fontLabel = ttx({ small: 'Small', medium: 'Medium', large: 'Large' }[s.fontSize]);
  const fontStyleValue = s.fontStyle ?? 'editorial';
  const fontStyleText = ttx(fontStyleLabel(fontStyleValue));
  const bubbleLabel = ttx({ modern: 'Modern', classic: 'Classic', minimal: 'Minimal' }[s.chatBubbleStyle]);
  const dmLabel = ttx({ everyone: 'Everyone', followers: 'Followers Only', nobody: 'Nobody' }[s.dmPrivacy]);
  const cornerLabel = ttx({ small: 'Small', medium: 'Medium', large: 'Large' }[s.roundedCorners]);
  const themeLabel = ttx(THEMES[s.theme]?.name ?? 'Midnight');
  const appLanguageLabel = languageLabel(s.appLanguage);
  const RATE_STEPS = [0.75, 1, 1.25];
  const rateLabel = (r: number) => ttx(r <= 0.85 ? 'Slow' : r >= 1.15 ? 'Fast' : 'Normal');
  const cycleSpeechRate = () => {
    const idx = RATE_STEPS.findIndex((x) => Math.abs(x - s.speechRate) < 0.06);
    const next = RATE_STEPS[(idx + 1) % RATE_STEPS.length] ?? 1;
    s.setSpeechRate(next);
    
    speak(t('voice.sample'), { language: s.appLanguage, rate: next });
  };
  const showGroup = (...groups: SettingsGroup[]) => activeGroup === 'all' || groups.includes(activeGroup);

  const sectionHeaderStyle = {
    color: colors.textMuted,
    fontSize: 12,
    ...theme.font.bodySemibold,
    letterSpacing: 1.4,
    textTransform: 'uppercase' as const,
    marginBottom: 10,
    marginLeft: 4,
  };

  const divider = <View style={{ borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.glassBorder }} />;

  // Echo's row in the address book. Android only — iOS has no supported way
  // for an app to own a contact card row.
  const [inContacts, setInContacts] = useState(false);
  useEffect(() => { void contactCardEnabled().then(setInContacts); }, []);

  const handleContactCardToggle = async (next: boolean) => {
    if (!next) {
      Alert.alert(
        'Remove EchoX from contacts',
        'Turn off Contacts access for EchoX in Android settings, and the entry stops syncing.',
        [{ text: 'Cancel', style: 'cancel' }, { text: 'Open settings', onPress: () => void Linking.openSettings() }],
      );
      return;
    }
    const result = await enableContactCard();
    if (result === 'enabled') {
      setInContacts(true);
      // Honest: the sync adapter is the only thing allowed to write the row,
      // and it runs on Android's schedule. The next launch always triggers one.
      Alert.alert('EchoX is on its way', 'EchoX will appear in your contacts the next time you open the app.');
    } else if (result === 'blocked') {
      Alert.alert(
        'Contacts access is off',
        'Android has blocked the prompt. You can turn Contacts on for EchoX in system settings.',
        [{ text: 'Cancel', style: 'cancel' }, { text: 'Open settings', onPress: () => void Linking.openSettings() }],
      );
    }
  };

  const SwitchEl = (v: boolean, onChange: (val: boolean) => void) => (
    <Switch value={v} onValueChange={onChange} trackColor={switchTrack} thumbColor={v ? colors.onAccent : SWITCH_THUMB} />
  );

  const chevronValue = (label: string) => (
    <View style={{ flexDirection: 'row', alignItems: 'center' }}>
      <Text style={{ color: colors.textSecondary, fontSize: fontSizes.small, marginRight: 4 }}>{label}</Text>
      <CaretRight color={colors.textMuted} size={18} />
    </View>
  );

  const sectionGridStyle = layout.isDesktop
    ? { flexDirection: 'row' as const, flexWrap: 'wrap' as const, gap: 20 }
    : undefined;
  const sectionStyle = layout.isDesktop
    ? { flexBasis: 420, flexGrow: 1, flexShrink: 1 }
    : undefined;
  const scrollContentStyle = {
    width: '100%' as const,
    maxWidth: layout.isDesktop ? 1180 : layout.contentMaxWidth,
    alignSelf: 'center' as const,
    paddingHorizontal: layout.gutter,
    paddingTop: layout.isDesktop ? 22 : 16,
    paddingBottom: layout.bottomChromePadding,
  };

  return (
    <SafeAreaView edges={['top']} style={{ flex: 1, backgroundColor: colors.bg }}>
      <View style={{ backgroundColor: 'transparent', paddingBottom: 8 }}>
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            // Phone and iPad: the header shares the settings column, so on an iPad the back
            // arrow and title sit over the settings instead of at the screen's far edge. On a
            // phone the column is the screen and the 16pt gutter is the old padding.
            ...(layout.isDesktop
              ? { paddingLeft: layout.isMacDesktop ? 84 : 16, paddingRight: 16 }
              : { width: '100%' as const, maxWidth: layout.contentMaxWidth, alignSelf: 'center' as const, paddingHorizontal: layout.gutter }),
            paddingVertical: layout.isDesktop ? 14 : 12,
            gap: 12,
          }}
        >
          <BackButton />
          <Text style={{ color: colors.text, fontSize: layout.isPhone ? 32 : 36, ...theme.font.displayBlack, letterSpacing: -0.5 }}>{t('settings.title')}</Text>
        </View>
      </View>

      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={scrollContentStyle}>
        <SettingsHero
          theme={theme}
          displayName={s.displayName || s.username}
          username={s.username}
          avatarColor={s.avatarColor}
          avatarUrl={s.avatarUrl || undefined}
          profilePhotoVisible={s.profilePhotoVisible}
          notificationsEnabled={s.notificationsEnabled}
          privateAccount={s.privateAccount}
          onEditProfile={() => router.push('/edit-profile')}
          onTarget={() => router.push('/target-progress' as never)}
          onAiMemory={() => router.push('/ai-memory')}
        />
        <SettingsCategoryRail active={activeGroup} onChange={setActiveGroup} theme={theme} />
        <View style={sectionGridStyle}>
        {}
        {showGroup('essentials') && <Animated.View entering={animation(FadeInDown.delay(50).duration(220))} style={sectionStyle}>
          <Text style={sectionHeaderStyle}>{ttx("Essentials")}</Text>
          <GlassPanel borderRadius={radius.card} style={{ marginBottom: 20 }} contentStyle={{ paddingHorizontal: 16 }}>
            <SettingsRow theme={theme} icon={Bell} iconColor={colors.accent} label={ttx("Push notifications")} right={SwitchEl(s.notificationsEnabled, handlePushToggle)} />
            {divider}
            <SettingsRow theme={theme} icon={Vibrate} label={ttx("Haptic feedback")} subtitle={ttx("Vibration on interactions")} right={SwitchEl(s.hapticEnabled, s.setHapticEnabled)} />
            {divider}
            <SettingsRow theme={theme} icon={SpeakerHigh} label={ttx("Sound effects")} subtitle={ttx("Play sounds for actions")} right={SwitchEl(s.soundEnabled, s.setSoundEnabled)} />
            {contactCardSupported() ? (
              <>
                {divider}
                <SettingsRow
                  theme={theme}
                  icon={AddressBook}
                  iconColor={colors.accent}
                  label={ttx("EchoX in Contacts")}
                  subtitle={inContacts ? ttx("Reach EchoX like a person") : ttx("Add EchoX to your address book")}
                  right={SwitchEl(inContacts, (v) => { void handleContactCardToggle(v); })}
                />
              </>
            ) : null}
            {divider}
            <SettingsRow theme={theme} icon={Gauge} label={ttx("Read-aloud speed")} subtitle={ttx("How fast EchoX speaks content")} onPress={cycleSpeechRate} right={chevronValue(rateLabel(s.speechRate))} />
            {divider}
            <SettingsRow theme={theme} icon={Robot} label={ttx("Auto-read AI replies")} subtitle={ttx("Speak each answer aloud when it finishes")} right={SwitchEl(s.autoReadAiReplies, s.setAutoReadAiReplies)} />
            {divider}
            <SettingsRow theme={theme} icon={ChatCircleText} label={ttx("Auto-read messages")} subtitle={ttx("Read incoming DMs aloud while a chat is open")} right={SwitchEl(s.autoReadMessages, s.setAutoReadMessages)} />
            {divider}
            <SettingsRow theme={theme} icon={Microphone} label={ttx("Voice captions")} subtitle={ttx("Show what you said on screen after speaking")} right={SwitchEl(s.voiceCaptions, s.setVoiceCaptions)} />
            {divider}
            <SettingsRow theme={theme} icon={Bell} label={ttx("Notification preferences")} subtitle={ttx("Customize which notifications you receive")} onPress={() => router.push('/notification-prefs')} />
            {divider}
            <SettingsRow theme={theme} icon={Lock} iconColor={WARM.ochre} label={ttx("Private account")} subtitle={ttx("Only people you approve can see your posts")} right={SwitchEl(s.privateAccount, handlePrivateAccount)} />
            {(s.privateAccount || pendingRequests > 0) && divider}
            {(s.privateAccount || pendingRequests > 0) && (
              <SettingsRow theme={theme} icon={UserPlus} iconColor={WARM.ochre} label={ttx("Follow requests")} subtitle={pendingRequests > 0 ? `${pendingRequests} waiting` : ttx("Approve or decline people who ask to follow you")} onPress={() => router.push('/follow-requests' as never)} />
            )}
            {divider}
            <SettingsRow theme={theme} icon={ShieldCheck} iconColor={colors.success} label={ttx("Sensitive content filter")} subtitle={ttx("Filter potentially sensitive content")} right={SwitchEl(s.sensitiveContentFilter, handleSensitiveContentFilter)} />
          </GlassPanel>
        </Animated.View>}

        {}


        {showGroup('privacy') && <Animated.View entering={animation(FadeInDown.delay(100).duration(220))} style={sectionStyle}>
          <Text style={sectionHeaderStyle}>{ttx("Privacy & Safety")}</Text>
          <GlassPanel borderRadius={radius.card} style={{ marginBottom: 20 }} contentStyle={{ paddingHorizontal: 16 }}>
            <SettingsRow theme={theme} icon={Eye} label={ttx("Last active")} subtitle={ttx("Show roughly when you were last active, like 'Active today', to people who follow you back")} right={SwitchEl(s.activityStatus, handleActivityStatus)} />
            {divider}
            <SettingsRow theme={theme} icon={EyeSlash} label={ttx("Online status")} subtitle={ttx("Show a green dot to people who follow you back")} right={SwitchEl(s.onlineStatus, handleOnlineStatus)} />
            {divider}
            <SettingsRow
              theme={theme}
              icon={UserCircle}
              iconColor={colors.accent}
              label={ttx("Profile photo")}
              subtitle={s.profilePhotoVisible ? ttx('Visible on profile and feed') : ttx('Hidden from other users')}
              right={SwitchEl(s.profilePhotoVisible, handleProfilePhotoVisibleToggle)}
            />
            {divider}
            <SettingsRow theme={theme} icon={ChatCircle} label={ttx("Read receipts")} subtitle={ttx("Show when you've read messages")} right={SwitchEl(s.readReceipts, handleReadReceipts)} />
            {divider}
            <SettingsRow theme={theme} icon={DownloadSimple} label={ttx("Allow downloads")} subtitle={ttx("Let others save your photos and videos to their device. Turning this off hides the save option on everything you have posted.")} right={SwitchEl(s.allowDownloads, handleAllowDownloads)} />
            {divider}
            <SettingsRow theme={theme} icon={BellRinging} iconColor={colors.accent} label={ttx("Personalized notifications")} subtitle={ttx("EchoX learns when you usually open the app, and what you use most, to time reminders. Turn off anytime.")} right={SwitchEl(s.personalizedNotifications, handlePersonalizedNotifications)} />
            <SettingsRow theme={theme} icon={BellRinging} iconColor={colors.accent} label={ttx("Mood-based notification tone")} subtitle={ttx("Share only a tone (gentle, playful or hype) from your daily check-in so push notifications match your day. It expires in 36 hours. Turn off anytime.")} right={SwitchEl(s.moodToneSharing, handleMoodToneSharing)} />
            {divider}
            <SettingsRow theme={theme} icon={Heartbeat} iconColor={colors.accent} label={ttx("Back up health data")} subtitle={ttx("Store Fitness data (weight, meals, water, workouts) on EchoX's servers for sync and coaching. Off keeps it on this device only.")} right={SwitchEl(healthConsentGranted, handleHealthConsent)} />
            {divider}
            <SettingsRow theme={theme} icon={Robot} iconColor={colors.accent} label={ttx("AI features")} subtitle={ttx("Chat, voice commands, rewrites and coaching send what you give them to Google Gemini. Off stops those four. Safety checks on what you publish, recommendations and feed translation still use AI; see the Privacy Policy.")} right={SwitchEl(aiConsentGranted, setAiConsentGranted)} />
            {divider}
            <SettingsRow theme={theme} icon={Eye} label={ttx("Usage analytics")} subtitle={ttx("Help improve EchoX by sharing how you use it. Tied to an account ID, never your messages or posts.")} right={SwitchEl(analyticsOn, handleAnalytics)} />
            {divider}
            <SettingsRow theme={theme} icon={Envelope} label={ttx("Who can message you")} onPress={() => setShowDmPicker(true)} right={chevronValue(dmLabel)} />
            {divider}
            <SettingsRow theme={theme} icon={Prohibit} label={`${ttx('Blocked users')} (${s.blockedIds.length})`} subtitle={ttx("Manage users you've blocked")} onPress={() => router.push('/blocked-users')} />
            {divider}
            <SettingsRow theme={theme} icon={SpeakerSlash} label={`${ttx('Muted users')} (${s.mutedIds.length})`} subtitle={ttx("Hide their posts without notifying them")} onPress={() => router.push('/muted-users')} />
          </GlassPanel>
        </Animated.View>}

        {}
        {showGroup('display') && <Animated.View entering={animation(FadeInDown.delay(150).duration(220))} style={sectionStyle}>
          <Text style={sectionHeaderStyle}>{ttx("Accessibility & Display")}</Text>
          <GlassPanel borderRadius={radius.card} style={{ marginBottom: 20 }} contentStyle={{ paddingHorizontal: 16 }}>
            <SettingsRow
              theme={theme}
              icon={SunHorizon}
              iconColor={colors.accent}
              label={ttx("Theme")}
              subtitle={themeLabel}
              onPress={() => setShowThemePicker(true)}
              right={
                <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                  <View
                    style={{
                      width: 22,
                      height: 22,
                      borderRadius: 999,
                      marginRight: 8,
                      backgroundColor: THEMES[s.theme]?.bg ?? colors.bg,
                      borderWidth: 1,
                      borderColor: colors.border,
                    }}
                  >
                    <View style={{ position: 'absolute', top: 3, left: 3, width: 16, height: 16, borderRadius: 999, backgroundColor: THEMES[s.theme]?.accent ?? colors.accent }} />
                  </View>
                  <CaretRight color={colors.textMuted} size={18} />
                </View>
              }
            />
            {divider}
            <SettingsRow
              theme={theme}
              icon={Moon}
              iconColor={WARM.plum}
              label={ttx("Appearance")}
              subtitle={ttx("Match your device, or always light or dark")}
              onPress={() => setShowAppearancePicker(true)}
              right={chevronValue(ttx(s.appearance === 'system' ? 'System' : s.appearance === 'light' ? 'Light' : 'Dark'))}
            />
            {divider}
            <SettingsRow theme={theme} icon={DeviceMobile} label={ttx("Pure black background")} subtitle={ttx("True black for AMOLED screens")} right={SwitchEl(s.pureBlackBackground, s.setPureBlackBackground)} />
            {/* iOS: real frosted glass. Android: a lighter see-through pill without live blur. Off on either: solid. */}
            {Platform.OS !== 'web' && (
              <>
                {divider}
                <SettingsRow theme={theme} icon={DeviceMobile} label={ttx("Glass tab bar")} subtitle={ttx("See-through bar at the bottom. Off makes it solid.")} right={SwitchEl(s.glassTabBar, s.setGlassTabBar)} />
              </>
            )}
            {divider}
            <SettingsRow
              theme={theme}
              icon={Palette}
              iconColor={colors.accent}
              label={ttx("Accent color")}
              subtitle={ttx("Customize the app's accent color")}
              onPress={() => setShowAccentPicker(true)}
              right={
                <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                  <View style={{ width: 20, height: 20, borderRadius: 999, marginRight: 8, backgroundColor: colors.accent, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border }} />
                  <CaretRight color={colors.textMuted} size={18} />
                </View>
              }
            />
            {divider}
            <SettingsRow theme={theme} icon={TextT} label={ttx("Font size")} onPress={() => setShowFontPicker(true)} right={chevronValue(fontLabel)} />
            {divider}
            <SettingsRow
              theme={theme}
              icon={TextAa}
              iconColor={colors.accent}
              label={ttx("Font style")}
              subtitle={ttx("Choose the typography personality across EchoX")}
              onPress={() => setShowFontStylePicker(true)}
              right={chevronValue(fontStyleText)}
            />
            {divider}
            <SettingsRow theme={theme} icon={Rectangle} label={ttx("Corner radius")} onPress={() => setShowCornerPicker(true)} right={chevronValue(cornerLabel)} />
            {divider}
            <SettingsRow theme={theme} icon={Eye} label={ttx("Show avatars")} subtitle={ttx("Display user avatar icons")} right={SwitchEl(s.showAvatars, s.setShowAvatars)} />
            {divider}
            <SettingsRow theme={theme} icon={SquaresFour} label={ttx("Show preview cards")} subtitle={ttx("Show response previews in feed")} right={SwitchEl(s.showPreviewCards, s.setShowPreviewCards)} />
            {divider}
            <SettingsRow theme={theme} icon={Lightning} label={ttx("Reduce animations")} subtitle={ttx("Minimize motion effects")} right={SwitchEl(s.reduceAnimations, s.setReduceAnimations)} />
            <SettingsRow theme={theme} icon={Drop} label={ttx("Glass theme")} subtitle={ttx("Blurred backgrounds. Off is fastest; turn on if your phone stays smooth")} right={SwitchEl(s.glassTheme, s.setGlassTheme)} />
          </GlassPanel>
        </Animated.View>}

        {}
        {showGroup('feed') && <Animated.View entering={animation(FadeInDown.delay(200).duration(220))} style={sectionStyle}>
          <Text style={sectionHeaderStyle}>{ttx("Content & Feed")}</Text>
          <GlassPanel borderRadius={radius.card} style={{ marginBottom: 20 }} contentStyle={{ paddingHorizontal: 16 }}>
            <SettingsRow theme={theme} icon={Globe} iconColor={colors.accent} label={t('settings.appLanguage')} subtitle={t('settings.appLanguageSubtitle')} onPress={() => setShowAppLanguagePicker(true)} right={chevronValue(appLanguageLabel)} />
            {divider}
            <SettingsRow theme={theme} icon={Rows} label={ttx("Compact feed")} subtitle={ttx("Show smaller cards in the feed")} right={SwitchEl(s.compactFeed, s.setCompactFeed)} />
            {divider}
            <SettingsRow theme={theme} icon={Broadcast} label={ttx("Autoplay stories")} subtitle={ttx("Auto-advance through stories")} right={SwitchEl(s.autoplayStories, s.setAutoplayStories)} />
            {divider}
            <SettingsRow theme={theme} icon={Translate} label={t('settings.contentLanguage')} subtitle={t('settings.contentLanguageSubtitle')} onPress={() => setShowLanguagePicker(true)} right={chevronValue(s.contentLanguage)} />
            {divider}
            <SettingsRow theme={theme} icon={WifiSlash} label={ttx("Data saver")} subtitle={ttx("Pause videos and load photos only when you tap them")} right={SwitchEl(s.dataSaver, s.setDataSaver)} />
          </GlassPanel>
        </Animated.View>}

        {}
        {showGroup('ai') && <Animated.View entering={animation(FadeInDown.delay(250).duration(220))} style={sectionStyle}>
          <Text style={sectionHeaderStyle}>{ttx("Chat & AI")}</Text>
          <GlassPanel borderRadius={radius.card} style={{ marginBottom: 20 }} contentStyle={{ paddingHorizontal: 16 }}>
            <SettingsRow theme={theme} icon={Database} iconColor={colors.accent} label={ttx("AI memory")} subtitle={ttx("View and clear remembered preferences")} onPress={() => router.push('/ai-memory')} />
            {divider}
            <SettingsRow
              theme={theme}
              icon={Brain}
              iconColor={colors.accent}
              label={ttx("Personal persona")}
              subtitle={s.personaLearningEnabled ? ttx('Learn your voice over the first week') : ttx('Persona learning is paused')}
              onPress={() => router.push('/persona' as never)}
              right={
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                  {SwitchEl(s.personaLearningEnabled, handlePersonaLearningToggle)}
                  <CaretRight color={colors.textMuted} size={18} />
                </View>
              }
            />
            {divider}
            <SettingsRow theme={theme} icon={ChatTeardropDots} label={ttx("Chat bubble style")} onPress={() => setShowBubblePicker(true)} right={chevronValue(bubbleLabel)} />
            {divider}
            <SettingsRow theme={theme} icon={Star} label={ttx("Stream responses")} subtitle={ttx("Show AI responses as they're generated")} right={SwitchEl(s.streamResponses, handleStreamResponses)} />
            {divider}
            <SettingsRow theme={theme} icon={DotsThree} label={ttx("Typing indicator")} subtitle={ttx("Show dots while AI is thinking")} right={SwitchEl(s.showTypingIndicator, s.setShowTypingIndicator)} />
            {divider}
            <SettingsRow theme={theme} icon={FloppyDisk} label={ttx("Auto-save chats")} subtitle={ttx("Automatically save conversations")} right={SwitchEl(s.autoSaveChats, handleAutoSaveChats)} />
          </GlassPanel>
        </Animated.View>}

        {}
        {showGroup('data') && <Animated.View entering={animation(FadeInDown.delay(300).duration(220))} style={sectionStyle}>
          <Text style={sectionHeaderStyle}>{ttx("Advanced Data Controls")}</Text>
          <GlassPanel borderRadius={radius.card} style={{ marginBottom: 20 }} contentStyle={{ paddingHorizontal: 16 }}>
            <SettingsRow theme={theme} icon={Database} label={ttx("Storage used")} right={<Text style={{ color: colors.textSecondary, fontSize: fontSizes.small }}>{s.getCacheSize()}</Text>} />
            {divider}
            <SettingsRow theme={theme} icon={Eraser} label={ttx("Clear cache")} subtitle={ttx("Free up storage space")} onPress={handleClearCache} />
            {divider}
            <SettingsRow theme={theme} icon={ChatTeardropDots} label={`${ttx('Clear chat history')} (${s.sessions.length})`} subtitle={ttx("Delete local and server-side AI conversations")} onPress={handleClearChats} />
            {divider}
            <SettingsRow theme={theme} icon={BookmarkSimple} label={`${ttx('Clear bookmarks')} (${s.bookmarkedIds.length})`} subtitle={ttx("Remove all saved posts")} onPress={handleClearBookmarks} />
            {divider}
            <SettingsRow theme={theme} icon={BellSlash} label={ttx("Clear notifications")} subtitle={ttx("Remove all notifications")} onPress={handleClearNotifications} />
          </GlassPanel>
        </Animated.View>}

        {}
        {isModerator && showGroup('support') && (
          <Animated.View entering={animation(FadeInDown.delay(350).duration(220))} style={sectionStyle}>
            <Text style={sectionHeaderStyle}>{ttx("Moderation")}</Text>
            <GlassPanel borderRadius={radius.card} style={{ marginBottom: 20 }} contentStyle={{ paddingHorizontal: 16 }}>
              <SettingsRow theme={theme} icon={Gavel} label={ttx("Appeals Queue")} subtitle={ttx("Review DSA Art. 20 pending appeals")} onPress={() => router.push('/mod-appeals' as any)} />
            </GlassPanel>
          </Animated.View>
        )}

        {}
        {showGroup('support') && <Animated.View entering={animation(FadeInDown.delay(350).duration(220))} style={sectionStyle}>
          <Text style={sectionHeaderStyle}>{ttx("EU Digital Services Act")}</Text>
          <GlassPanel borderRadius={radius.card} style={{ marginBottom: 20 }} contentStyle={{ paddingHorizontal: 16 }}>
            <SettingsRow theme={theme} icon={Warning} label={ttx("My reports")} subtitle={ttx("Track the outcome of content reports you've filed")} onPress={() => router.push('/my-reports')} />
            {divider}
            <SettingsRow theme={theme} icon={Globe} label={ttx("DSA Contact")} subtitle={ttx("Contact us for DSA-related matters")} onPress={() => openTrustedExternalUrl(`mailto:${DSA_EMAIL}`)} />
            {divider}
            <SettingsRow theme={theme} icon={ListChecks} label={ttx("EU Legal Representative")} onPress={() => router.push('/legal/eu-rep')} />
          </GlassPanel>
        </Animated.View>}

        {}
        {showGroup('support') && <Animated.View entering={animation(FadeInDown.delay(400).duration(220))} style={sectionStyle}>
          <Text style={sectionHeaderStyle}>{ttx("About")}</Text>
          <GlassPanel borderRadius={radius.card} style={{ marginBottom: 20 }} contentStyle={{ paddingHorizontal: 16 }}>
            <SettingsRow theme={theme} icon={Shield} label={ttx("Privacy Policy")} onPress={() => router.push('/privacy')} />
            {divider}
            <SettingsRow theme={theme} icon={HandHeart} label={ttx("Child safety standards")} onPress={() => router.push('/legal/child-safety' as never)} />
            {divider}
            <SettingsRow theme={theme} icon={FileText} label={ttx("Terms of Service")} onPress={() => router.push('/terms')} />
            {divider}
            <SettingsRow theme={theme} icon={Question} label={ttx("Help and support")} onPress={() => openTrustedExternalUrl(`mailto:${SUPPORT_EMAIL}`)} />
            {divider}
            <SettingsRow theme={theme} icon={MapTrifold} label={t('settings.replayTour')} subtitle={t('settings.replayTourSubtitle')} onPress={() => { openRoute('/(tabs)/home'); setTimeout(() => useTutorialStore.getState().startTour('home'), 450); }} />
            {divider}
            {__DEV__ && (
              <SettingsRow
                theme={theme}
                icon={WifiSlash}
                label={ttx("Simulate offline (dev)")}
                subtitle={`Outbox pending: ${outboxPending}`}
                right={SwitchEl(forceOffline, (v: boolean) => { setForcedOffline(v); setForceOfflineState(v); if (!v) void drainOutbox(); })}
              />
            )}
            {__DEV__ && divider}
            <SettingsRow theme={theme} icon={Info} label={ttx("Version")} right={<Text style={{ color: colors.textMuted, fontSize: fontSizes.small }}>{Constants.expoConfig?.version ?? '1.0.0'}</Text>} />
          </GlassPanel>
        </Animated.View>}

        {}
        {showGroup('support', 'data') && <Animated.View entering={animation(FadeInDown.delay(400).duration(220))} style={sectionStyle}>
          <Text style={sectionHeaderStyle}>{ttx("Account")}</Text>
          <GlassPanel borderRadius={radius.card} style={{ marginBottom: 20 }} contentStyle={{ paddingHorizontal: 16 }}>
            <SettingsRow theme={theme} icon={SignOut} label={ttx("Sign out")} onPress={handleSignOut} />
            {divider}
            <SettingsRow theme={theme} icon={Trash} label={ttx("Delete account")} subtitle={ttx("Permanently delete all data")} onPress={handleDeleteAccount} destructive />
          </GlassPanel>
        </Animated.View>}
        </View>

        <View style={{ height: 32 }} />
      </ScrollView>

      {}
      {showThemePicker && (
        <ThemePicker value={s.theme} onChange={s.setTheme} onClose={() => setShowThemePicker(false)} theme={theme} />
      )}

      {showAppearancePicker && (
        <OptionPicker
          theme={theme}
          title={ttx("Appearance")}
          options={[
            { label: ttx('System'), value: 'system' as const, desc: ttx('Match your device (recommended)') },
            { label: ttx('Light'), value: 'light' as const },
            { label: ttx('Dark'), value: 'dark' as const, desc: ttx('Easier on OLED screens') },
          ]}
          value={s.appearance}
          onChange={(v) => s.setAppearance(v)}
          onClose={() => setShowAppearancePicker(false)}
        />
      )}

      {showFontPicker && (
        <OptionPicker
          theme={theme}
          title={ttx("Font Size")}
          options={[
            { label: 'Small', value: 'small' as const, desc: 'Fit more content on screen' },
            { label: 'Medium', value: 'medium' as const, desc: 'Default size (recommended)' },
            { label: 'Large', value: 'large' as const, desc: 'Easier to read' },
          ]}
          value={s.fontSize}
          onChange={(v) => { s.setFontSize(v); showToast(`Font size: ${v}`, 'Font'); }}
          onClose={() => setShowFontPicker(false)}
        />
      )}

      {showFontStylePicker && (
        <OptionPicker
          theme={theme}
          title={ttx("Font Style")}
          options={FONT_STYLE_OPTIONS}
          value={fontStyleValue}
          onChange={(v) => { s.setFontStyle(v); showToast(`Font style: ${fontStyleLabel(v)}`, 'Typography'); }}
          onClose={() => setShowFontStylePicker(false)}
        />
      )}

      {showBubblePicker && (
        <OptionPicker
          theme={theme}
          title={ttx("Chat Bubble Style")}
          options={[
            { label: 'Modern', value: 'modern' as const, desc: 'Rounded with accent colors' },
            { label: 'Classic', value: 'classic' as const, desc: 'Traditional message style' },
            { label: 'Minimal', value: 'minimal' as const, desc: 'Clean, no background' },
          ]}
          value={s.chatBubbleStyle}
          onChange={(v) => { s.setChatBubbleStyle(v); showToast(`Bubble style: ${v}`, 'Bubble'); }}
          onClose={() => setShowBubblePicker(false)}
        />
      )}

      {showDmPicker && (
        <OptionPicker
          theme={theme}
          title={ttx("Who Can Message You")}
          options={[
            { label: 'Everyone', value: 'everyone' as const, desc: 'Any user can send you a message' },
            { label: 'Followers Only', value: 'followers' as const, desc: 'Only people who follow you' },
            { label: 'Nobody', value: 'nobody' as const, desc: 'Disable direct messages' },
          ]}
          value={s.dmPrivacy}
          onChange={(v) => void handleDmPrivacy(v)}
          onClose={() => setShowDmPicker(false)}
        />
      )}

      {showAppLanguagePicker && (
        <OptionPicker
          theme={theme}
          title={t('settings.chooseAppLanguage')}
          options={LAUNCH_LANGUAGES.map(language => ({
            label: `${language.englishName} (${language.nativeName})`,
            value: language.code,
            desc: language.region === 'India' ? t('common.indianLanguage') : t('common.globalLanguage'),
          }))}
          value={s.appLanguage}
          onChange={handleAppLanguage}
          onClose={() => setShowAppLanguagePicker(false)}
        />
      )}

      {showLanguagePicker && (
        <OptionPicker
          theme={theme}
          title={t('settings.chooseContentLanguage')}
          options={CONTENT_LANGUAGE_OPTIONS}
          value={s.contentLanguage}
          onChange={(v) => void handleContentLanguage(v)}
          onClose={() => setShowLanguagePicker(false)}
        />
      )}

      {showCornerPicker && (
        <OptionPicker
          theme={theme}
          title={ttx("Corner Radius")}
          options={[
            { label: 'Small', value: 'small' as const, desc: 'Subtle rounded corners (8px)' },
            { label: 'Medium', value: 'medium' as const, desc: 'Default rounded corners (16px)' },
            { label: 'Large', value: 'large' as const, desc: 'Extra rounded corners (24px)' },
          ]}
          value={s.roundedCorners}
          onChange={(v) => { s.setRoundedCorners(v); showToast(`Corners: ${v}`, 'Corners'); }}
          onClose={() => setShowCornerPicker(false)}
        />
      )}

      {showAccentPicker && (
        <AccentColorPicker
          theme={theme}
          value={s.accentColor}
          onChange={s.setAccentColor}
          onClose={() => setShowAccentPicker(false)}
        />
      )}
    </SafeAreaView>
  );
}
