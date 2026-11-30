import { persistGet, persistSet, storage } from '../persist';
import type { EchoAIModel } from '../../lib/ai/api';
import type { CurrencyCode } from '../../lib/mini-apps/currency';
import { DEFAULT_TARGET_CATEGORY_ID, getTargetCategory } from '../../lib/retention/targetCategories';
import type { FontStyleName } from '../../lib/ui/fontPresets';
import { DEFAULT_APP_LANGUAGE, detectDeviceLanguage, normalizeAppLanguage, type AppLanguageCode } from '../../lib/i18n/languages';
import type { ThemeName } from '../../lib/ui/theme';
import { initialAppearance, type AppearanceMode } from '../../lib/ui/appearance';

/** Empty = the theme's own accent: white on dark, black on light (the Mono palette, 2026-11-28). */
const DEFAULT_ACCENT_COLOR = '';
/** Earlier defaults nobody chose on purpose: ember until 2026-09, olive until 2026-11-28. */
const FORMER_DEFAULT_ACCENTS = ['#E06030', '#7A8B4E'];

export function getAccentColor(): string {
  const value = persistGet<string>('accentColor', DEFAULT_ACCENT_COLOR);
  const migrated = persistGet('accentColorMonoMigrated', false);
  if (!migrated) {
    persistSet('accentColorMonoMigrated', true);
    if (FORMER_DEFAULT_ACCENTS.includes((value || '').toUpperCase())) {
      persistSet('accentColor', DEFAULT_ACCENT_COLOR);
      return DEFAULT_ACCENT_COLOR;
    }
  }
  return value;
}

export interface SettingsSlice {
  // ── Core ──
  hapticEnabled: boolean;
  setHapticEnabled: (v: boolean) => void;
  notificationsEnabled: boolean;
  setNotificationsEnabled: (v: boolean) => void;
  privateAccount: boolean;
  setPrivateAccount: (v: boolean) => void;
  profilePhotoVisible: boolean;
  setProfilePhotoVisible: (v: boolean) => void;
  /** Legacy master switch. Kept for the voice commands; setting it also sets `appearance`. */
  darkMode: boolean;
  setDarkMode: (v: boolean) => void;
  /** 'system' (default) follows the device; 'light'/'dark' override it. */
  appearance: AppearanceMode;
  setAppearance: (v: AppearanceMode) => void;
  // ── Notification prefs ──
  notifyLikes: boolean; setNotifyLikes: (v: boolean) => void;
  notifyComments: boolean; setNotifyComments: (v: boolean) => void;
  notifyFollows: boolean; setNotifyFollows: (v: boolean) => void;
  notifyDMs: boolean; setNotifyDMs: (v: boolean) => void;
  notifyReposts: boolean; setNotifyReposts: (v: boolean) => void;
  notifyMentions: boolean; setNotifyMentions: (v: boolean) => void;
  soundEnabled: boolean; setSoundEnabled: (v: boolean) => void;
  // ── Privacy ──
  readReceipts: boolean; setReadReceipts: (v: boolean) => void;
  /** Whether others may save this user's posted media to their device. */
  allowDownloads: boolean; setAllowDownloads: (v: boolean) => void;
  onlineStatus: boolean; setOnlineStatus: (v: boolean) => void;
  /** DSA opt-in: behavioral profiling to personalize notification timing/content. Default off. */
  personalizedNotifications: boolean; setPersonalizedNotifications: (v: boolean) => void;
  /** Share only a coarse mood tone (gentle/playful/hype, 36h) so push copy matches the day. Default off; asked on first check-in. */
  moodToneSharing: boolean; setMoodToneSharing: (v: boolean) => void;
  dmPrivacy: 'everyone' | 'followers' | 'nobody';
  setDmPrivacy: (v: 'everyone' | 'followers' | 'nobody') => void;
  activityStatus: boolean; setActivityStatus: (v: boolean) => void;
  // ── Appearance ──
  theme: ThemeName;
  setTheme: (v: ThemeName) => void;
  fontStyle: FontStyleName; setFontStyle: (v: FontStyleName) => void;
  fontSize: 'small' | 'medium' | 'large'; setFontSize: (v: 'small' | 'medium' | 'large') => void;
  compactFeed: boolean; setCompactFeed: (v: boolean) => void;
  dismissedFirstEchoCoach: boolean; setDismissedFirstEchoCoach: (v: boolean) => void;
  reduceAnimations: boolean; setReduceAnimations: (v: boolean) => void;
  glassTheme: boolean; setGlassTheme: (v: boolean) => void;
  accentColor: string; setAccentColor: (v: string) => void;
  showAvatars: boolean; setShowAvatars: (v: boolean) => void;
  showPreviewCards: boolean; setShowPreviewCards: (v: boolean) => void;
  pureBlackBackground: boolean; setPureBlackBackground: (v: boolean) => void;
  /** Frosted glass on the floating tab pill (iOS). Off = the solid pill. */
  glassTabBar: boolean; setGlassTabBar: (v: boolean) => void;
  roundedCorners: 'small' | 'medium' | 'large'; setRoundedCorners: (v: 'small' | 'medium' | 'large') => void;
  // ── Chat & AI ──
  aiModel: EchoAIModel; setAiModel: (v: EchoAIModel) => void;
  autoSaveChats: boolean; setAutoSaveChats: (v: boolean) => void;
  chatBubbleStyle: 'modern' | 'classic' | 'minimal'; setChatBubbleStyle: (v: 'modern' | 'classic' | 'minimal') => void;
  showTypingIndicator: boolean; setShowTypingIndicator: (v: boolean) => void;
  streamResponses: boolean; setStreamResponses: (v: boolean) => void;
  personaLearningEnabled: boolean; setPersonaLearningEnabled: (v: boolean) => void;
  proactiveAiEnabled: boolean; setProactiveAiEnabled: (v: boolean) => void;
  /** ephemeral: a proactive check-in is waiting (drives the Chat-tab dot) */
  proactiveCheckinPending: boolean; setProactiveCheckinPending: (v: boolean) => void;
  // ── Content & Feed ──
  autoplayStories: boolean; setAutoplayStories: (v: boolean) => void;
  dataSaver: boolean; setDataSaver: (v: boolean) => void;
  sensitiveContentFilter: boolean; setSensitiveContentFilter: (v: boolean) => void;
  appLanguage: AppLanguageCode; setAppLanguage: (v: AppLanguageCode) => void;
  contentLanguage: string; setContentLanguage: (v: string) => void;
  feedSort: 'latest' | 'popular' | 'following'; setFeedSort: (v: 'latest' | 'popular' | 'following') => void;
  // ── Interests ──
  interests: string[];
  setInterests: (v: string[]) => void;
  // ── Thinking Archetype ──
  thinkingStyle: string;
  setThinkingStyle: (v: string) => void;
  // ── Personal target system ──
  targetCategory: string;
  setTargetCategory: (v: string) => void;
  targetOutcome: string;
  setTargetOutcome: (v: string) => void;
  targetMiniApps: string[];
  setTargetMiniApps: (v: string[]) => void;
  // ── Marketplace ──
  preferredCurrency: CurrencyCode;
  setPreferredCurrency: (v: CurrencyCode) => void;
  // ── Accessibility ──
  fontScale: number;
  setFontScale: (v: number) => void;
  speechRate: number; // read-aloud speed (0.5 slow – 1.5 fast)
  setSpeechRate: (v: number) => void;
  autoReadAiReplies: boolean; // speak each AI answer aloud as it finishes
  setAutoReadAiReplies: (v: boolean) => void;
  autoReadMessages: boolean; // speak incoming DMs aloud while a conversation is open
  setAutoReadMessages: (v: boolean) => void;
  voiceCaptions: boolean; // show the spoken transcript on-screen during voice sessions
  setVoiceCaptions: (v: boolean) => void;
  // ── First-run hints ──
  hasSeenChatTabHint: boolean;
  setHasSeenChatTabHint: (v: boolean) => void;
  /** Dismissal flag for the verbose "Best first chat" panel in the Chat
   *  empty state. Set true on the user's first message send. Suggestion
   *  chips remain visible — only the hint card disappears. */
  hasSeenChatEmptyHint: boolean;
  setHasSeenChatEmptyHint: (v: boolean) => void;
  hasSentFirstEcho: boolean;
  setHasSentFirstEcho: (v: boolean) => void;
  hasCompletedProductOnboarding: boolean;
  setHasCompletedProductOnboarding: (v: boolean) => void;
  onboardingDraftCreated: boolean;
  setOnboardingDraftCreated: (v: boolean) => void;
  /** Value-first first-run (/welcome) finished — gates whether a new user is
   *  sent through the daily-question value moment. */
  hasCompletedFirstRun: boolean;
  setHasCompletedFirstRun: (v: boolean) => void;
  /** Home coach-mark tour shown once. Also drives Settings' "Replay tour". */
  hasSeenHomeTutorial: boolean;
  setHasSeenHomeTutorial: (v: boolean) => void;
  /** The thought assigned to the current calendar day — pinned so the same day
   *  always shows the same one, personalized to the user's interests. */
  dailyThought: { dayKey: string; id: string } | null;
  setDailyThought: (v: { dayKey: string; id: string }) => void;
  /** Every thought id ever surfaced — so none repeats until the pool is spent. */
  seenThoughtIds: string[];
  setSeenThoughtIds: (v: string[]) => void;
  /** Calendar-day key (YYYY-MM-DD) of the last daily-thought the user dismissed.
   *  When it equals today's key the card is hidden; a new day surfaces a new one. */
  dailyThoughtDismissedOn: string | null;
  dismissDailyThought: (dayKey: string) => void;
  // ── Feed feedback signals ──
  notInterestedIds: string[];
  setNotInterestedIds: (v: string[]) => void;
  feedFeedback: Record<string, 'less' | 'more'>;
  setFeedFeedback: (v: Record<string, 'less' | 'more'>) => void;
  feedScope: 'semantic' | 'forYou' | 'following' | 'latest';
  setFeedScope: (v: 'semantic' | 'forYou' | 'following' | 'latest') => void;
  // ── Recent searches ──
  recentSearches: string[];
  setRecentSearches: (v: string[]) => void;
  // ── Data management ──
  clearAllBookmarks: () => void;
  clearNotifications: () => void;
  clearAllData: () => void;
  getCacheSize: () => string;
  /** Re-read persisted settings into the store (used after async-storage
   *  hydration when MMKV isn't available, so saved settings aren't lost). */
  rehydrate: () => void;
}

function b(key: string, def: boolean) { return persistGet(key, def); }
function s(set: (p: object) => void, key: string) {
  return (v: boolean) => { persistSet(key, v); set({ [key]: v }); };
}

function getAiModel(): EchoAIModel {
  const value = persistGet<string>('aiModel', 'gemini-2.5-flash');
  if (value === 'gemini-2.5-flash' || value === 'gemini-2.5-pro' || value === 'gemini-2.5-flash-lite') {
    return value;
  }
  persistSet('aiModel', 'gemini-2.5-flash');
  return 'gemini-2.5-flash';
}

export function createSettingsSlice(set: (partial: object) => void, _get: () => unknown): SettingsSlice {
  return {
    // Re-read every persisted setting by re-running this initializer against the
    // (now-hydrated) storage cache, then apply just the values (not the setters).
    // Keeps a single source of truth for defaults/keys — no duplicated list.
    rehydrate: () => {
      const fresh = createSettingsSlice(() => {}, _get) as unknown as Record<string, unknown>;
      const patch: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(fresh)) if (typeof v !== 'function') patch[k] = v;
      set(patch);
    },
    hapticEnabled: b('hapticEnabled', true), setHapticEnabled: s(set, 'hapticEnabled'),
    notificationsEnabled: b('notificationsEnabled', true), setNotificationsEnabled: s(set, 'notificationsEnabled'),
    privateAccount: b('privateAccount', false), setPrivateAccount: s(set, 'privateAccount'),
    profilePhotoVisible: b('profilePhotoVisible', true), setProfilePhotoVisible: s(set, 'profilePhotoVisible'),
    darkMode: b('darkMode', true),
    setDarkMode: (v) => {
      persistSet('darkMode', v);
      persistSet('appearance', v ? 'dark' : 'light');
      set({ darkMode: v, appearance: v ? 'dark' : 'light' });
    },
    appearance: initialAppearance(persistGet<unknown>('appearance', null), persistGet<boolean | null>('darkMode', null)),
    setAppearance: (v) => { persistSet('appearance', v); set({ appearance: v }); },
    notifyLikes: b('notifyLikes', true), setNotifyLikes: s(set, 'notifyLikes'),
    notifyComments: b('notifyComments', true), setNotifyComments: s(set, 'notifyComments'),
    notifyFollows: b('notifyFollows', true), setNotifyFollows: s(set, 'notifyFollows'),
    notifyDMs: b('notifyDMs', true), setNotifyDMs: s(set, 'notifyDMs'),
    notifyReposts: b('notifyReposts', true), setNotifyReposts: s(set, 'notifyReposts'),
    notifyMentions: b('notifyMentions', true), setNotifyMentions: s(set, 'notifyMentions'),
    soundEnabled: b('soundEnabled', true), setSoundEnabled: s(set, 'soundEnabled'),
    readReceipts: b('readReceipts', true), setReadReceipts: s(set, 'readReceipts'),
    allowDownloads: b('allowDownloads', true), setAllowDownloads: s(set, 'allowDownloads'),
    onlineStatus: b('onlineStatus', true), setOnlineStatus: s(set, 'onlineStatus'),
    personalizedNotifications: b('personalizedNotifications', true), setPersonalizedNotifications: s(set, 'personalizedNotifications'),
    moodToneSharing: b('moodToneSharing', false), setMoodToneSharing: s(set, 'moodToneSharing'),
    dmPrivacy: persistGet<'everyone' | 'followers' | 'nobody'>('dmPrivacy', 'everyone'),
    setDmPrivacy: (v) => { persistSet('dmPrivacy', v); set({ dmPrivacy: v }); },
    activityStatus: b('activityStatus', true), setActivityStatus: s(set, 'activityStatus'),
    theme: persistGet<ThemeName>('theme', 'midnight'),
    setTheme: (v) => { persistSet('theme', v); set({ theme: v }); },
    fontStyle: persistGet<FontStyleName>('fontStyle', 'editorial'),
    setFontStyle: (v) => { persistSet('fontStyle', v); set({ fontStyle: v }); },
    fontSize: persistGet<'small' | 'medium' | 'large'>('fontSize', 'medium'),
    setFontSize: (v) => { persistSet('fontSize', v); set({ fontSize: v }); },
    // Default on. This is not only card padding: FeedCard gates the full-bleed
    // hero card on `!compactFeed`, hides the @username line and cuts the body
    // from ten lines to four, so it decides how much of the feed a screen holds.
    // `b()` falls back only when the key is absent, so anyone who has already
    // chosen — in either direction — keeps their choice; this moves the people
    // who never opened the setting. Pinned in settingsSlice.test.ts.
    compactFeed: b('compactFeed', true), setCompactFeed: s(set, 'compactFeed'),
    dismissedFirstEchoCoach: b('dismissedFirstEchoCoach', false), setDismissedFirstEchoCoach: s(set, 'dismissedFirstEchoCoach'),
    reduceAnimations: b('reduceAnimations', false), setReduceAnimations: s(set, 'reduceAnimations'),
    // Default OFF (owner, 2026-10-01): performance first; glass is an opt-in
    // for phones that can afford it. Off selects the solid tier and the "hot"
    // profile (no blur, no press springs). It used to default on because the
    // solid bars were a 22% wash the feed read through; EdgeGlass now draws an
    // opaque bar when nothing blurs. An explicit choice either way is kept.
    // Pinned in settingsSlice.test.ts.
    glassTheme: b('glassTheme', false), setGlassTheme: s(set, 'glassTheme'),
    accentColor: getAccentColor(),
    setAccentColor: (v) => { persistSet('accentColor', v); set({ accentColor: v }); },
    showAvatars: b('showAvatars', true), setShowAvatars: s(set, 'showAvatars'),
    showPreviewCards: b('showPreviewCards', true), setShowPreviewCards: s(set, 'showPreviewCards'),
    pureBlackBackground: b('pureBlackBackground', true), setPureBlackBackground: s(set, 'pureBlackBackground'),
    glassTabBar: b('glassTabBar', true), setGlassTabBar: s(set, 'glassTabBar'),
    roundedCorners: persistGet<'small' | 'medium' | 'large'>('roundedCorners', 'medium'),
    setRoundedCorners: (v) => { persistSet('roundedCorners', v); set({ roundedCorners: v }); },
    aiModel: getAiModel(),
    setAiModel: (v) => { persistSet('aiModel', v); set({ aiModel: v }); },
    autoSaveChats: b('autoSaveChats', true), setAutoSaveChats: s(set, 'autoSaveChats'),
    chatBubbleStyle: persistGet<'modern' | 'classic' | 'minimal'>('chatBubbleStyle', 'modern'),
    setChatBubbleStyle: (v) => { persistSet('chatBubbleStyle', v); set({ chatBubbleStyle: v }); },
    showTypingIndicator: b('showTypingIndicator', true), setShowTypingIndicator: s(set, 'showTypingIndicator'),
    streamResponses: b('streamResponses', true), setStreamResponses: s(set, 'streamResponses'),
    personaLearningEnabled: b('personaLearningEnabled', true), setPersonaLearningEnabled: s(set, 'personaLearningEnabled'),
    proactiveAiEnabled: b('proactiveAiEnabled', true), setProactiveAiEnabled: s(set, 'proactiveAiEnabled'),
    // Not persisted — recomputed each session from proactiveCheckin.
    proactiveCheckinPending: false, setProactiveCheckinPending: (v: boolean) => set({ proactiveCheckinPending: v }),
    autoplayStories: b('autoplayStories', true), setAutoplayStories: s(set, 'autoplayStories'),
    dataSaver: b('dataSaver', false), setDataSaver: s(set, 'dataSaver'),
    sensitiveContentFilter: b('sensitiveContentFilter', true), setSensitiveContentFilter: s(set, 'sensitiveContentFilter'),
    // First run with no saved choice → follow the device language (so a Hindi
    // phone opens in Hindi). An explicit pick persists and always wins.
    appLanguage: normalizeAppLanguage(persistGet<AppLanguageCode>('appLanguage', detectDeviceLanguage())),
    setAppLanguage: (v) => { persistSet('appLanguage', normalizeAppLanguage(v)); set({ appLanguage: normalizeAppLanguage(v) }); },
    contentLanguage: persistGet('contentLanguage', 'English'),
    setContentLanguage: (v) => { persistSet('contentLanguage', v); set({ contentLanguage: v }); },
    feedSort: persistGet<'latest' | 'popular' | 'following'>('feedSort', 'latest'),
    setFeedSort: (v) => { persistSet('feedSort', v); set({ feedSort: v }); },
    interests: persistGet<string[]>('interests', []),
    setInterests: (v) => { persistSet('interests', v); set({ interests: v }); },
    thinkingStyle: persistGet<string>('thinkingStyle', ''),
    setThinkingStyle: (v) => { persistSet('thinkingStyle', v); set({ thinkingStyle: v }); },
    targetCategory: persistGet<string>('targetCategory', DEFAULT_TARGET_CATEGORY_ID),
    setTargetCategory: (v) => {
      const category = getTargetCategory(v);
      persistSet('targetCategory', category.id);
      persistSet('targetMiniApps', category.apps);
      set({ targetCategory: category.id, targetMiniApps: category.apps });
    },
    targetOutcome: persistGet<string>('targetOutcome', ''),
    setTargetOutcome: (v) => { persistSet('targetOutcome', v); set({ targetOutcome: v }); },
    targetMiniApps: persistGet<string[]>('targetMiniApps', getTargetCategory(DEFAULT_TARGET_CATEGORY_ID).apps),
    setTargetMiniApps: (v) => { persistSet('targetMiniApps', v); set({ targetMiniApps: v }); },
    preferredCurrency: persistGet<CurrencyCode>('preferredCurrency', 'INR'),
    setPreferredCurrency: (v) => { persistSet('preferredCurrency', v); set({ preferredCurrency: v }); },
    fontScale: persistGet<number>('fontScale', 1),
    setFontScale: (v) => { persistSet('fontScale', v); set({ fontScale: v }); },
    speechRate: persistGet<number>('speechRate', 1),
    setSpeechRate: (v) => { const r = Math.max(0.5, Math.min(1.5, v)); persistSet('speechRate', r); set({ speechRate: r }); },
    autoReadAiReplies: b('autoReadAiReplies', false), setAutoReadAiReplies: s(set, 'autoReadAiReplies'),
    autoReadMessages: b('autoReadMessages', false), setAutoReadMessages: s(set, 'autoReadMessages'),
    voiceCaptions: b('voiceCaptions', true), setVoiceCaptions: s(set, 'voiceCaptions'),
    hasSeenChatTabHint: b('hasSeenChatTabHint', false), setHasSeenChatTabHint: s(set, 'hasSeenChatTabHint'),
    hasSeenChatEmptyHint: b('hasSeenChatEmptyHint', false), setHasSeenChatEmptyHint: s(set, 'hasSeenChatEmptyHint'),
    hasSentFirstEcho: b('hasSentFirstEcho', false), setHasSentFirstEcho: s(set, 'hasSentFirstEcho'),
    hasCompletedProductOnboarding: b('hasCompletedProductOnboarding', false), setHasCompletedProductOnboarding: s(set, 'hasCompletedProductOnboarding'),
    onboardingDraftCreated: b('onboardingDraftCreated', false), setOnboardingDraftCreated: s(set, 'onboardingDraftCreated'),
    hasCompletedFirstRun: b('hasCompletedFirstRun', false), setHasCompletedFirstRun: s(set, 'hasCompletedFirstRun'),
    hasSeenHomeTutorial: b('hasSeenHomeTutorial', false), setHasSeenHomeTutorial: s(set, 'hasSeenHomeTutorial'),
    dailyThought: persistGet<{ dayKey: string; id: string } | null>('dailyThought', null),
    setDailyThought: (v) => { persistSet('dailyThought', v); set({ dailyThought: v }); },
    seenThoughtIds: persistGet<string[]>('seenThoughtIds', []),
    setSeenThoughtIds: (v) => { persistSet('seenThoughtIds', v); set({ seenThoughtIds: v }); },
    dailyThoughtDismissedOn: persistGet<string | null>('dailyThoughtDismissedOn', null),
    dismissDailyThought: (dayKey) => { persistSet('dailyThoughtDismissedOn', dayKey); set({ dailyThoughtDismissedOn: dayKey }); },
    notInterestedIds: persistGet<string[]>('notInterestedIds', []),
    setNotInterestedIds: (v) => { persistSet('notInterestedIds', v); set({ notInterestedIds: v }); },
    feedFeedback: persistGet<Record<string, 'less' | 'more'>>('feedFeedback', {}),
    setFeedFeedback: (v) => { persistSet('feedFeedback', v); set({ feedFeedback: v }); },
    feedScope: persistGet<'semantic' | 'forYou' | 'following' | 'latest'>('feedScope', 'forYou'),
    setFeedScope: (v) => { persistSet('feedScope', v); set({ feedScope: v }); },
    recentSearches: persistGet<string[]>('recentSearches', []),
    setRecentSearches: (v) => { persistSet('recentSearches', v.slice(0, 10)); set({ recentSearches: v.slice(0, 10) }); },
    clearAllBookmarks: () => { persistSet('bookmarkedIds', []); set({ bookmarkedIds: [] }); },
    clearNotifications: () => { persistSet('notifications', []); set({ notifications: [] }); },
    clearAllData: () => {
      storage.clearAll();
      set({
        sessions: [], messagesBySession: {}, currentSessionId: null,
        publishedEchoes: [], likedIds: [], bookmarkedIds: [], repostedIds: [],
        commentsByEcho: {}, followingIds: [], notifications: [],
        conversations: [], messagesByConversation: {},
        stories: [], blockedIds: [],
        hasSeenOnboarding: false, username: '', displayName: '', bio: '',
        avatarColor: '#3B82F6', interests: [],
        profilePhotoVisible: true,
        personaLearningEnabled: true,
        targetCategory: DEFAULT_TARGET_CATEGORY_ID,
        targetOutcome: '',
        targetMiniApps: getTargetCategory(DEFAULT_TARGET_CATEGORY_ID).apps,
        appLanguage: DEFAULT_APP_LANGUAGE,
        accentColor: DEFAULT_ACCENT_COLOR,
        hasCompletedProductOnboarding: false, onboardingDraftCreated: false,
        hasCompletedFirstRun: false, hasSeenHomeTutorial: false,
      });
    },
    getCacheSize: () => {
      const keys = ['sessions', 'messagesBySession', 'publishedEchoes', 'notifications',
        'conversations', 'messagesByConversation', 'commentsByEcho', 'stories'];
      let total = 0;
      for (const k of keys) {
        const raw = storage.getString(k);
        if (raw) total += raw.length;
      }
      if (total < 1024) return `${total} B`;
      if (total < 1048576) return `${(total / 1024).toFixed(1)} KB`;
      return `${(total / 1048576).toFixed(1)} MB`;
    },
  };
}
