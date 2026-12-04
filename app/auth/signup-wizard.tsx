import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { ICON_SIZE } from '../../lib/ui/icons';
import { useVoiceScreenActions } from '../../lib/voice/useVoiceScreenActions';
import { saveMyDateOfBirth, syncInterests } from '../../lib/supabaseEchoApi';
import { cleanUsername } from '../../lib/social/username';
import {
  View, Text, TextInput, ScrollView, useWindowDimensions, ActivityIndicator, Image, Alert,
} from 'react-native';
import { KeyboardAvoidingView } from '../../components/ui/KeyboardAvoidingView';
import * as ImagePicker from 'expo-image-picker';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import Animated, {
  useSharedValue, useAnimatedStyle, withSpring, withTiming,
  withRepeat, withSequence, withDecay,
} from 'react-native-reanimated';
import { Check, At, Brain, UsersThree, Plus, Camera } from 'phosphor-react-native';
import { ARCHETYPE_QUESTIONS, ARCHETYPES, ThinkingArchetype, scoreArchetype } from '../../lib/ai/thinkingArchetype';
import { supabase } from '../../lib/supabase';
import { isUsernameTaken, setRemoteFollow, uploadAvatar } from '../../lib/supabaseEchoApi';
import { isSupabaseRemote } from '../../lib/core/remoteConfig';
import { useSuggestedUsers } from '../../hooks/queries/useSuggestedUsers';
import { refreshAuthSession, useAuth, sendEmailOtp, verifyEmailOtp } from '../../lib/auth';
import { useAppStore } from '../../store/useAppStore';
import { AnimatedPressable } from '../../components/ui/AnimatedPressable';
import { showToast } from '../../components/ui/Toast';
import { track, identify } from '../../lib/core/analytics';
import { captureException } from '../../lib/core/monitoring';
import { signupSaveOutcome } from '../../lib/auth/signupSaveError';
import { useTheme } from '../../lib/ui/theme';
import { useResponsiveLayout } from '../../lib/ui/responsive';
import { WARM_AVATAR_COLORS } from '../../lib/social/avatarPalette';
import { MINIMUM_AGE, checkDateOfBirth, ageRejectionMessage } from '../../constants/legal/ageGate';
import { LAUNCH_LANGUAGES } from '../../lib/i18n/languages';
import { useI18n } from '../../lib/i18n/i18n';
import { personName } from '../../lib/social/personName';
import { BackButton } from '../../components/ui/BackButton';
import { BRAND, DARK, STATUS } from '../../lib/ui/fixedColors';

const ACCENT = BRAND.ember;
const SPRING = { damping: 24, stiffness: 300 };

// Named panel indices — the wizard is an animated horizontal "tape" of panels.
// Deriving the tape width / progress / counter from these constants (instead of
// magic numbers) keeps the flow correct as steps are added or reordered.
const STEP = { EMAIL: 0, OTP: 1, NAME: 2, DOB: 3, AVATAR: 4, BIO: 5, INTERESTS: 6, ARCHETYPE: 7, FOLLOW: 8, CONFIRM: 9 } as const;
const PANEL_COUNT = 10;
const NUMBERED_STEPS = 9; // input steps 0..8; CONFIRM is the celebratory outro

// Warm editorial identity palette — single source: lib/social/avatarPalette.ts.
const AVATAR_COLORS = [...WARM_AVATAR_COLORS];

const INTERESTS = [
  // thinking & knowledge
  { id: 'philosophy', label: 'Philosophy' }, { id: 'science', label: 'Science' },
  { id: 'psychology', label: 'Psychology' }, { id: 'economics', label: 'Economics' },
  { id: 'history', label: 'History' }, { id: 'politics', label: 'Politics' },
  // creative & culture
  { id: 'writing', label: 'Writing' }, { id: 'art', label: 'Art' },
  { id: 'film', label: 'Film' }, { id: 'music', label: 'Music' },
  { id: 'books', label: 'Books' }, { id: 'design', label: 'Design' },
  // world & society
  { id: 'technology', label: 'Technology' }, { id: 'startups', label: 'Startups' },
  { id: 'climate', label: 'Climate' }, { id: 'education', label: 'Education' },
  { id: 'culture', label: 'Culture' }, { id: 'media', label: 'Media' },
  // life & wellbeing
  { id: 'health', label: 'Health' }, { id: 'mental-health', label: 'Mental Health' },
  { id: 'fitness', label: 'Fitness' }, { id: 'spirituality', label: 'Spirituality' },
  { id: 'nature', label: 'Nature' },
  // everyday life
  { id: 'career', label: 'Career' }, { id: 'finance', label: 'Finance' },
  { id: 'relationships', label: 'Relationships' }, { id: 'parenting', label: 'Parenting' },
  { id: 'travel', label: 'Travel' }, { id: 'food', label: 'Food' },
  // fun & play
  { id: 'gaming', label: 'Gaming' }, { id: 'sports', label: 'Sports' },
  { id: 'fashion', label: 'Fashion' },
];

// Confetti stays inside the brand's warm range — a rainbow burst here was the
// one moment the app looked like a template.
const CONFETTI_COLORS = [ACCENT, ...WARM_AVATAR_COLORS.slice(0, 7)];

function SwatchItem({ color, selected, onPress }: {
  color: string; selected: boolean; onPress: () => void;
}) {
  const scale = useSharedValue(1);

  useEffect(() => {
    scale.value = withSpring(selected ? 1.08 : 1, { damping: 18, stiffness: 400 });
  }, [selected, scale]);

  const animStyle = useAnimatedStyle(() => ({
    transform: [{ scale: scale.value }],
  }));

  return (
    <AnimatedPressable
      onPress={onPress}
      scaleValue={1}
      haptic="light"
      style={{ padding: 4 }}
      accessibilityRole="radio"
      accessibilityLabel={color}
      accessibilityState={{ checked: selected }}
    >
      <Animated.View style={[{
        width: 52, height: 52, borderRadius: 14,
        backgroundColor: color,
        alignItems: 'center', justifyContent: 'center',
        borderWidth: selected ? 3 : 0,
        borderColor: 'rgba(255,255,255,0.9)',
      }, animStyle]}>
        {selected && <Check color={DARK.text} size={ICON_SIZE.md} weight="bold" />}
      </Animated.View>
    </AnimatedPressable>
  );
}

function InterestChip({ label, selected, onPress }: {
  label: string; selected: boolean; onPress: () => void;
}) {
  const scale = useSharedValue(1);

  const handlePress = () => {
    scale.value = withSequence(
      withSpring(0.92, { damping: 20, stiffness: 400 }),
      withSpring(1, { damping: 15, stiffness: 300 }),
    );
    onPress();
  };

  const animStyle = useAnimatedStyle(() => ({
    transform: [{ scale: scale.value }],
  }));

  return (
    <AnimatedPressable
      onPress={handlePress}
      scaleValue={1}
      haptic="light"
      style={{ margin: 4 }}
      accessibilityRole="checkbox"
      accessibilityLabel={label}
      accessibilityState={{ checked: selected }}
    >
      <Animated.View style={[{
        paddingHorizontal: 14, paddingVertical: 9,
        borderRadius: 20,
        backgroundColor: selected ? ACCENT : DARK.raised,
        borderWidth: 1,
        borderColor: selected ? ACCENT : DARK.lineStrong,
      }, animStyle]}>
        <Text style={{ color: selected ? DARK.text : DARK.soft, fontWeight: '600', fontSize: 14 }}>
          {label}
        </Text>
      </Animated.View>
    </AnimatedPressable>
  );
}

function SuggestedFollowRow({ user, selected, onToggle }: {
  user: { id: string; username: string; displayName: string; avatarColor: string; bio?: string; followerCount?: number };
  selected: boolean;
  onToggle: () => void;
}) {
  const { tt } = useI18n();
  const initial = (user.displayName || user.username || '?').charAt(0).toUpperCase();
  return (
    <AnimatedPressable
      onPress={onToggle}
      scaleValue={0.98}
      haptic="light"
      style={{
        flexDirection: 'row', alignItems: 'center', gap: 12,
        paddingVertical: 10, paddingHorizontal: 12, marginBottom: 8,
        borderRadius: 14, borderWidth: 1,
        borderColor: selected ? ACCENT : DARK.line,
        backgroundColor: selected ? `${ACCENT}1A` : DARK.raised,
      }}
      accessibilityRole="checkbox"
      accessibilityState={{ checked: selected }}
      accessibilityLabel={`${tt("Follow")} ${personName(user)}`}
    >
      <View style={{
        width: 44, height: 44, borderRadius: 22,
        backgroundColor: user.avatarColor || BRAND.indigo,
        alignItems: 'center', justifyContent: 'center',
      }}>
        <Text style={{ color: DARK.text, fontSize: 18, fontWeight: '800' }}>{initial}</Text>
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text numberOfLines={1} style={{ color: DARK.text, fontSize: 15, fontWeight: '700' }}>{personName(user)}</Text>
        <Text numberOfLines={1} style={{ color: DARK.faint, fontSize: 13 }}>
          @{user.username}{user.followerCount ? ` · ${user.followerCount} ${tt("followers")}` : ''}
        </Text>
      </View>
      <View style={{
        width: 30, height: 30, borderRadius: 15,
        alignItems: 'center', justifyContent: 'center',
        backgroundColor: selected ? ACCENT : 'transparent',
        borderWidth: selected ? 0 : 1.5, borderColor: DARK.lineStrong,
      }}>
        {selected ? <Check color={DARK.text} size={ICON_SIZE.sm} weight="bold" /> : <Plus color={DARK.soft} size={ICON_SIZE.sm} weight="bold" />}
      </View>
    </AnimatedPressable>
  );
}

function ConfettiPiece({ startX, color, velocity, xDrift, rotDeg, w, h }: {
  startX: number; color: string; velocity: number;
  xDrift: number; rotDeg: number; w: number; h: number;
}) {
  const ty = useSharedValue(0);
  const tx = useSharedValue(0);
  const rot = useSharedValue(0);
  const opacity = useSharedValue(1);

  useEffect(() => {
    ty.value = withDecay({ velocity, deceleration: 0.998 });
    tx.value = withTiming(xDrift, { duration: 2800 });
    rot.value = withTiming(rotDeg, { duration: 2800 });
    opacity.value = withSequence(
      withTiming(1, { duration: 200 }),
      withTiming(0, { duration: 2600 }),
    );
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const style = useAnimatedStyle(() => ({
    transform: [
      { translateY: ty.value },
      { translateX: tx.value },
      { rotate: `${rot.value}deg` },
    ],
    opacity: opacity.value,
  }));

  return (
    <Animated.View style={[{
      position: 'absolute',
      top: 50,
      left: startX,
      width: w,
      height: h,
      borderRadius: 2,
      backgroundColor: color,
    }, style]} />
  );
}

export default function SignupWizard() {
  const router = useRouter();
  // tt, not ttx: this screen switches language in place, and the React Compiler
  // caches the global ttx per mount, so its labels would stay in the old language.
  const { tt } = useI18n();
  // Colours here are deliberately fixed to the branded backdrop, but the
  // typography must still follow the Font Style setting like everywhere else.
  const { font, radius, fontSizes } = useTheme();
  const { session, status } = useAuth();
  const { width: screenWidth } = useWindowDimensions();

  // Leave immediately if this account has already onboarded.
  //
  // Nothing used to stop an established user walking in here — "Sign up with
  // Email" routes to this screen directly, without consulting auth status — and
  // step 3 asks for a display name and username, then upserts them over the
  // ones the account already has. Signing in through a signup entry point
  // should not be able to rename you.
  //
  // The ref is what keeps this from fighting the finish handler: completing the
  // wizard flips status to 'ready' on purpose, and without it this effect would
  // race /welcome and win.
  const finishing = useRef(false);
  useEffect(() => {
    if (finishing.current) return;
    if (status === 'ready') router.replace('/(tabs)/home');
  }, [status, router]);
  const layout = useResponsiveLayout();
  const stepWidth = Math.min(screenWidth, layout.contentMaxWidth);
  const confettiData = useMemo(() => Array.from({ length: 40 }, (_, i) => ({
    id: i,
    startX: Math.random() * stepWidth,
    color: CONFETTI_COLORS[i % CONFETTI_COLORS.length],
    velocity: 300 + Math.random() * 400,
    xDrift: (Math.random() - 0.5) * 80,
    rotDeg: (Math.random() - 0.5) * 720,
    w: Math.round(5 + Math.random() * 7),
    h: Math.round(7 + Math.random() * 9),
  })), [stepWidth]);
  const {
    setUsername,
    setDisplayName: storeSetDisplayName,
    setBio: storeSetBio,
    setAvatarColor: storeSetAvatarColor,
    setInterests,
    setThinkingStyle,
    setHasSeenOnboarding,
    setHasCompletedProductOnboarding,
    setOnboardingDraftCreated,
    reduceAnimations,
    appLanguage,
    setAppLanguage,
    setAvatarUrl,
  } = useAppStore();

  const [currentStep, setCurrentStep] = useState<number>(session ? STEP.NAME : STEP.EMAIL);

  // ── date of birth (STEP.DOB) ──────────────────────────────────────────────
  // Three plain numeric fields rather than a native picker: the picker differs
  // per platform, defaults to today (which is never a valid answer), and is
  // awkward for someone scrolling back 25 years.
  const [dobDay, setDobDay] = useState('');
  const [dobMonth, setDobMonth] = useState('');
  const [dobYear, setDobYear] = useState('');

  const dobResult = useMemo(() => {
    if (dobDay.length < 1 || dobMonth.length < 1 || dobYear.length < 4) return null;
    const d = Number(dobDay), m = Number(dobMonth), y = Number(dobYear);
    if (!d || !m || !y) return null;
    const parsed = new Date(Date.UTC(y, m - 1, d));
    // Reject dates the calendar rolled over, e.g. 31 February.
    if (parsed.getUTCMonth() !== m - 1 || parsed.getUTCDate() !== d) {
      return { ok: false as const, reason: 'implausible' as const, age: null };
    }
    return checkDateOfBirth(parsed);
  }, [dobDay, dobMonth, dobYear]);

  const dobIso = useMemo(() => {
    if (!dobResult?.ok) return null;
    const pad = (n: string) => n.padStart(2, '0');
    return `${dobYear}-${pad(dobMonth)}-${pad(dobDay)}`;
  }, [dobResult, dobDay, dobMonth, dobYear]);
  const [displayName, setDisplayNameLocal] = useState('');
  const [usernameRaw, setUsernameRaw] = useState('');

  const [email, setEmail] = useState('');
  const [otp, setOtp] = useState('');
  const [authLoading, setAuthLoading] = useState(false);
  const [authCooldown, setAuthCooldown] = useState(0);

  useEffect(() => {
    if (authCooldown <= 0) return;
    const t = setInterval(() => setAuthCooldown(c => Math.max(0, c - 1)), 1000);
    return () => clearInterval(t);
  }, [authCooldown]);

  const trimmedEmail = email.trim().toLowerCase();
  const canSendOtp = trimmedEmail.length > 3 && /\S+@\S+\.\S+/.test(trimmedEmail) && !authLoading && authCooldown === 0;
  const canVerifyOtp = otp.length === 6 && !authLoading;

  const handleSendOtp = async () => {
    if (!canSendOtp) return;
    setAuthLoading(true);
    try {
      const { error } = await sendEmailOtp(trimmedEmail);
      setAuthLoading(false);
      if (error) { showToast(error, tt('Error')); return; }
      setAuthCooldown(30);
      goToStep(STEP.OTP);
    } catch (e) {
      setAuthLoading(false);
      showToast(e instanceof Error ? e.message : 'Failed to send', tt('Error'));
    }
  };

  const handleVerifyOtp = async () => {
    if (!canVerifyOtp) return;
    setAuthLoading(true);
    try {
      const { error } = await verifyEmailOtp(trimmedEmail, otp);
      setAuthLoading(false);
      if (error) { showToast(error, tt('Error')); return; }
      goToStep(STEP.NAME);
    } catch (e) {
      setAuthLoading(false);
      showToast(e instanceof Error ? e.message : 'Failed to verify', tt('Error'));
    }
  };

  useEffect(() => { track('signup_started'); }, []);
  const [avatarColor, setAvatarColorLocal] = useState<string>(ACCENT);
  const [avatarUrl, setAvatarUrlLocal] = useState('');
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [bioText, setBioText] = useState('');

  // Voice dictation appends here, so a bio can be spoken in pieces. It fills
  // the field and never submits: the user reads back what was heard before it
  // goes anywhere.
  useVoiceScreenActions({
    composeText: (spoken) => {
      setBioText((prev) => (prev ? `${prev} ${spoken}` : spoken));
      return true;
    },
  });

  // Optional profile photo. Mirrors edit-profile: pick → (remote) upload to
  // Supabase storage → keep the public URL; offline just previews the local URI.
  const handlePickAvatar = async () => {
    const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (status !== 'granted') {
      Alert.alert(tt('Permission needed'), tt('Photo library access is required to add a profile picture.'));
      return;
    }
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'], allowsEditing: true, aspect: [1, 1], quality: 0.72, base64: true,
    });
    if (result.canceled) return;
    const asset = result.assets[0];
    if (!isSupabaseRemote()) {
      setAvatarUrlLocal(asset.uri);
      return;
    }
    setUploadingAvatar(true);
    try {
      const publicUrl = await uploadAvatar({
        uri: asset.uri, base64: asset.base64, mimeType: asset.mimeType, fileName: asset.fileName,
      });
      setAvatarUrlLocal(publicUrl);
    } catch (e) {
      Alert.alert(tt('Upload failed'), (e as Error).message);
    } finally {
      setUploadingAvatar(false);
    }
  };
  const [selectedInterests, setSelectedInterests] = useState<string[]>([]);
  const [archetypeAnswers, setArchetypeAnswers] = useState<Record<string, ThinkingArchetype>>({});
  const { data: suggested = [], isLoading: suggestedLoading } = useSuggestedUsers();
  const [followIds, setFollowIds] = useState<string[]>([]);
  // Pre-select all suggestions once they load so a brand-new user's feed is
  // populated by default; they can deselect any before continuing.
  const followInit = useRef(false);
  useEffect(() => {
    if (!followInit.current && suggested.length > 0) {
      followInit.current = true;
      setFollowIds(suggested.map(u => u.id));
    }
  }, [suggested]);
  const toggleFollow = (id: string) =>
    setFollowIds(prev => (prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]));
  const [saving, setSaving] = useState(false);
  const [usernameStatus, setUsernameStatus] = useState<'idle' | 'checking' | 'available' | 'taken'>('idle');

  const usernameClean = cleanUsername(usernameRaw);
  const firstName = displayName.trim().split(' ')[0] || 'you';
  const canStep0 =
    displayName.trim().length >= 1 &&
    usernameClean.length >= 3 &&
    usernameStatus !== 'taken' &&
    usernameStatus !== 'checking';

  useEffect(() => {
    if (usernameClean.length < 3) {
      setUsernameStatus('idle');
      return;
    }

    setUsernameStatus('checking');
    // A stale answer (the field changed while this was in flight) is dropped.
    // The API layer caches and shares requests, so retyping a name is instant.
    let live = true;

    const debounce = setTimeout(async () => {
      try {
        const taken = await isUsernameTaken(usernameClean);
        if (live) setUsernameStatus(taken ? 'taken' : 'available');
      } catch {
        if (live) setUsernameStatus('idle');
      }
    }, 300);

    return () => {
      live = false;
      clearTimeout(debounce);
    };
  }, [usernameClean]);

  const nameInputRef = useRef<TextInput>(null);
  const prevColorRef = useRef(avatarColor);

  const tapeOffset = useSharedValue(0);
  const progressBarWidth = useSharedValue(0);
  const avatarRingOpacity = useSharedValue(0.3);
  const ctaRingOpacity = useSharedValue(0);
  const backOpacity = useSharedValue(0);
  const counterOpacity = useSharedValue(1);

  const tapeStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: tapeOffset.value }],
  }));

  const progressBarStyle = useAnimatedStyle(() => ({
    width: progressBarWidth.value,
  }));

  const avatarRingStyle = useAnimatedStyle(() => ({
    opacity: avatarRingOpacity.value,
  }));

  const ctaRingStyle = useAnimatedStyle(() => ({
    opacity: ctaRingOpacity.value,
  }));

  const backOpacityStyle = useAnimatedStyle(() => ({
    opacity: backOpacity.value,
  }));

  const counterOpacityStyle = useAnimatedStyle(() => ({
    opacity: counterOpacity.value,
  }));

  useEffect(() => {
    progressBarWidth.value = withSpring((currentStep / (PANEL_COUNT - 1)) * screenWidth, SPRING);
  }, [currentStep, progressBarWidth, screenWidth]);

  useEffect(() => {
    if (currentStep === STEP.CONFIRM) {
      ctaRingOpacity.value = withRepeat(
        withSequence(
          withTiming(0.7, { duration: 1000 }),
          withTiming(0.3, { duration: 1000 }),
        ),
        -1,
        true,
      );
    }
  }, [currentStep, ctaRingOpacity]);

  useEffect(() => {
    if (currentStep === STEP.NAME) {
      const t = setTimeout(() => nameInputRef.current?.focus(), 300);
      return () => clearTimeout(t);
    }
  }, [currentStep]);

  useEffect(() => {
    if (prevColorRef.current !== avatarColor) {
      prevColorRef.current = avatarColor;
      avatarRingOpacity.value = withSequence(
        withTiming(0.8, { duration: 150 }),
        withSpring(0.3, { damping: 15, stiffness: 200 }),
      );
    }
  }, [avatarColor, avatarRingOpacity]);

  const goToStep = useCallback((n: number, instant = false) => {
    setCurrentStep(n);
    const backHiddenStep = n === STEP.NAME || n === STEP.CONFIRM;
    backOpacity.value = withTiming(backHiddenStep ? 0 : 1, { duration: 200 });
    // Hide the "Step X of N" counter on the long archetype quiz and the outro.
    counterOpacity.value = withTiming(n === STEP.ARCHETYPE || n === STEP.CONFIRM ? 0 : 1, { duration: 200 });
    if (instant || reduceAnimations) {
      tapeOffset.value = -n * stepWidth;
    } else {
      tapeOffset.value = withSpring(-n * stepWidth, SPRING);
    }
  }, [reduceAnimations, backOpacity, counterOpacity, stepWidth, tapeOffset]);

  useEffect(() => {
    tapeOffset.value = -currentStep * stepWidth;
  }, [currentStep, stepWidth, tapeOffset]);

  const toggleInterest = (id: string) => {
    setSelectedInterests(prev =>
      prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]
    );
  };

  const handleSave = async () => {
    if (saving) return;
    if (!session) {
      showToast('Session expired', 'Error');
      router.replace('/auth/login');
      return;
    }
    setSaving(true);
    // From here on, a status change to 'ready' is this handler's own doing —
    // don't let the guard above bounce us to the feed instead of /welcome.
    finishing.current = true;

    // The birthday goes first, by plain UPDATE, never inside the upsert below.
    // An upsert is INSERT ... ON CONFLICT DO UPDATE, and Postgres needs SELECT
    // on every column the DO UPDATE writes; clients may not read date_of_birth
    // (age gate), so a birthday in the upsert failed the save with "permission
    // denied for table profiles": no new account finished 2026-09-30..11-19.
    // personalized_notifications travels with it so the minors trigger sees the
    // birthday (adults keep it on, minors are forced off). First, so a refused
    // birthday stops here and onboarding is never marked done without one.
    let error: { code?: string; message: string } | null = null;
    if (dobIso) {
      try {
        await saveMyDateOfBirth(dobIso);
      } catch (e) {
        error = e as { code?: string; message: string };
      }
    }

    if (!error) {
      const saved = await supabase.from('profiles').upsert({
        id: session.user.id,
        username: usernameClean,
        display_name: displayName.trim(),
        avatar_color: avatarColor,
        avatar_url: avatarUrl || null,
        // NOT NULL, default ''. null failed the save for anyone who skipped the bio.
        bio: bioText.trim(),
        // What makes lib/auth/listener.ts stop routing here. Written in the same
        // statement as the rest, so onboarding is only ever marked complete if
        // the profile it describes actually landed.
        onboarded_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      });
      error = saved.error;
    }

    if (error) {
      // Plain words for the person, the real error for monitoring. This used to
      // show error.message, which is how "permission denied for table profiles"
      // reached a tester's screen while signup was broken for seven weeks.
      const outcome = signupSaveOutcome(error);
      if (outcome.report) {
        captureException(error, { tags: { area: 'signup', step: 'profile_save', code: String(error.code ?? '') } });
        track('signup_save_failed', { code: String(error.code ?? 'unknown') });
      }
      showToast(outcome.message, 'Error');
      if (outcome.clearUsername) setUsernameRaw('');
      if (outcome.goTo) goToStep(outcome.goTo === 'bio' ? STEP.BIO : STEP.NAME, true);
      setSaving(false);
      return;
    }

    storeSetDisplayName(displayName.trim());
    setUsername(usernameClean);
    storeSetAvatarColor(avatarColor);
    if (avatarUrl) setAvatarUrl(avatarUrl);
    storeSetBio(bioText.trim());
    setInterests(selectedInterests);
    // Interests are ranking input: they seed the taste vector server-side.
    void syncInterests(selectedInterests);
    if (Object.keys(archetypeAnswers).length > 0) {
      setThinkingStyle(scoreArchetype(archetypeAnswers));
    }
    setHasSeenOnboarding(true);
    setHasCompletedProductOnboarding(false);
    setOnboardingDraftCreated(false);

    // Seed the feed: follow the people the user kept selected. Done here (after
    // the profile upsert) so the follows.follower_id FK is satisfied. Best-effort
    // — a failed follow never blocks finishing onboarding.
    if (followIds.length > 0) {
      await Promise.allSettled(followIds.map(id => setRemoteFollow(id, true)));
      track('onboarding_follows', { count: followIds.length });
    }

    // The account id only: the consent text says analytics are not tied to a name.
    identify(session.user.id);
    track('signup_completed', { interests_count: selectedInterests.length });

    await refreshAuthSession();
    // Cast: the typed-routes manifest regenerates to include /welcome on build.
    router.replace('/welcome' as never);
  };

  const backHidden = currentStep === STEP.EMAIL || currentStep === STEP.NAME || currentStep === STEP.CONFIRM;

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: DARK.bg }}>
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior="padding"
      >
        <View style={{ height: 3, backgroundColor: DARK.raised, width: '100%' }}>
          <Animated.View style={[{ height: 3, backgroundColor: ACCENT }, progressBarStyle]} />
        </View>

        <View style={[layout.contentStyle, {
          flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
          paddingHorizontal: 16, paddingVertical: 14,
        }]}>
          <Animated.View style={backOpacityStyle}>
            <BackButton onPress={() => goToStep(currentStep - 1)} disabled={backHidden} />
          </Animated.View>

          <Animated.Text style={[{
            color: DARK.faint, fontSize: fontSizes.small, fontWeight: '600',
          }, counterOpacityStyle]}>
            {tt("Step")} {currentStep + 1} {tt("of")} {NUMBERED_STEPS}
          </Animated.Text>

          <View style={{ width: 30 }} />
        </View>

        <View style={[layout.contentStyle, { flex: 1, overflow: 'hidden' }]}>
          <Animated.View style={[{
            position: 'absolute',
            top: 0, bottom: 0, left: 0,
            width: stepWidth * PANEL_COUNT,
            flexDirection: 'row',
          }, tapeStyle]}>

            {/* STEP 0: EMAIL */}
            <View style={{ width: stepWidth, height: '100%', paddingHorizontal: 24 }}>
              <View style={{ flex: 1, paddingTop: 8 }}>
                <Text style={{ color: DARK.text, fontSize: fontSizes.heading, ...font.displayBlack, letterSpacing: -0.5, marginBottom: 6 }}>
                  {tt("What's your email?")}
                </Text>
                <Text style={{ color: DARK.faint, fontSize: 15, marginBottom: 28 }}>
                  {tt("We'll send you a secure code.")}
                </Text>
                <TextInput
                  value={email}
                  onChangeText={setEmail}
                  placeholder="you@example.com"
                  placeholderTextColor={DARK.lineStrong}
                  keyboardType="email-address"
                  autoCapitalize="none"
                  returnKeyType="send"
                  onSubmitEditing={handleSendOtp}
                  style={{ fontSize: fontSizes.title, color: DARK.text, backgroundColor: DARK.raised, borderRadius: radius.lg, borderWidth: 1, borderColor: email ? DARK.lineStrong : DARK.line, paddingHorizontal: 16, paddingVertical: 14, marginBottom: 20 }}
                />
              </View>
              <View style={{ paddingBottom: 16 }}>
                <AnimatedPressable
                  onPress={handleSendOtp}
                  disabled={!canSendOtp}
                  scaleValue={0.97} haptic="medium"
                  style={{ backgroundColor: canSendOtp ? ACCENT : DARK.line, opacity: canSendOtp ? 1 : 0.5, borderRadius: radius.lg, paddingVertical: 16, alignItems: 'center' }}
                >
                  {authLoading ? <ActivityIndicator color={DARK.text} /> : <Text style={{ color: DARK.text, fontWeight: '700', fontSize: fontSizes.body }}>{authCooldown > 0 ? tt("Wait") + " " + authCooldown + "s" : tt("Send Code")}</Text>}
                </AnimatedPressable>
              </View>
            </View>

            {/* STEP 1: OTP */}
            <View style={{ width: stepWidth, height: '100%', paddingHorizontal: 24 }}>
              <View style={{ flex: 1, paddingTop: 8 }}>
                <Text style={{ color: DARK.text, fontSize: fontSizes.heading, ...font.displayBlack, letterSpacing: -0.5, marginBottom: 6 }}>
                  {tt("Enter the code")}
                </Text>
                <Text style={{ color: DARK.faint, fontSize: 15, marginBottom: 28 }}>
                  {tt("Sent to")} {trimmedEmail}
                </Text>
                <TextInput
                  value={otp}
                  onChangeText={(t) => setOtp(t.replace(/\D/g, '').slice(0, 6))}
                  placeholder="000000"
                  placeholderTextColor={DARK.lineStrong}
                  keyboardType="number-pad"
                  returnKeyType="done"
                  onSubmitEditing={handleVerifyOtp}
                  style={{ fontSize: 32, letterSpacing: 12, textAlign: 'center', color: DARK.text, backgroundColor: DARK.raised, borderRadius: radius.lg, borderWidth: 1, borderColor: otp.length === 6 ? ACCENT : DARK.line, paddingVertical: 20, marginBottom: 20 }}
                  maxLength={6}
                />
              </View>
              <View style={{ paddingBottom: 16 }}>
                <AnimatedPressable
                  onPress={handleVerifyOtp}
                  disabled={!canVerifyOtp}
                  scaleValue={0.97} haptic="medium"
                  style={{ backgroundColor: canVerifyOtp ? ACCENT : DARK.line, opacity: canVerifyOtp ? 1 : 0.5, borderRadius: radius.lg, paddingVertical: 16, alignItems: 'center' }}
                >
                  {authLoading ? <ActivityIndicator color={DARK.text} /> : <Text style={{ color: DARK.text, fontWeight: '700', fontSize: fontSizes.body }}>{tt("Verify")}</Text>}
                </AnimatedPressable>
              </View>
            </View>

            {/* STEP 2: NAME */}
            <View style={{ width: stepWidth, height: '100%', paddingHorizontal: 24 }}>
              <View style={{ flex: 1, paddingTop: 8 }}>
                <Text style={{
                  color: DARK.text, fontSize: fontSizes.heading, ...font.displayBlack, letterSpacing: -0.5,
                  marginBottom: 6,
                }}>
                  {tt("Welcome to EchoX")}
                </Text>
                <Text style={{ color: DARK.faint, fontSize: 15, marginBottom: 20 }}>
                  {tt("The social network for thinking out loud. Let's set up your account.")}
                </Text>

                {/* Pick a language up front — the whole flow switches instantly
                    (the wizard subscribes to the store, so tt() re-renders). */}
                <Text style={{
                  color: DARK.soft, fontSize: fontSizes.meta, fontWeight: '700',
                  letterSpacing: 0.8, marginBottom: 8,
                }}>
                  {tt("LANGUAGE")}
                </Text>
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  keyboardShouldPersistTaps="handled"
                  contentContainerStyle={{ gap: 8, paddingRight: 8 }}
                  style={{ marginBottom: 22, flexGrow: 0 }}
                >
                  {LAUNCH_LANGUAGES.map(lang => {
                    const selected = appLanguage === lang.code;
                    return (
                      <AnimatedPressable
                        key={lang.code}
                        onPress={() => setAppLanguage(lang.code)}
                        scaleValue={0.96}
                        haptic="light"
                        accessibilityRole="button"
                        accessibilityState={{ selected }}
                        accessibilityLabel={lang.englishName}
                      >
                        {/* Box on an inner View (not the touchable) so it sizes to
                            its label inside the horizontal ScrollView. */}
                        <View style={{
                          paddingHorizontal: 14, paddingVertical: 9,
                          borderRadius: 20,
                          backgroundColor: selected ? ACCENT : DARK.raised,
                          borderWidth: 1,
                          borderColor: selected ? ACCENT : DARK.lineStrong,
                        }}>
                          <Text style={{ color: selected ? DARK.text : DARK.soft, fontWeight: '600', fontSize: fontSizes.label }}>
                            {lang.nativeName}
                          </Text>
                        </View>
                      </AnimatedPressable>
                    );
                  })}
                </ScrollView>

                <Text style={{
                  color: DARK.soft, fontSize: fontSizes.meta, fontWeight: '700',
                  letterSpacing: 0.8, marginBottom: 8,
                }}>
                  {tt("DISPLAY NAME")}
                </Text>
                <TextInput
                  ref={nameInputRef}
                  value={displayName}
                  onChangeText={setDisplayNameLocal}
                  placeholder={tt("Your name")}
                  placeholderTextColor={DARK.lineStrong}
                  returnKeyType="next"
                  style={{
                    fontSize: fontSizes.title, color: DARK.text, fontWeight: '600',
                    backgroundColor: DARK.raised,
                    borderRadius: radius.lg, borderWidth: 1,
                    borderColor: displayName ? DARK.lineStrong : DARK.line,
                    paddingHorizontal: 16, paddingVertical: 14,
                    marginBottom: 20,
                  }}
                />

                <Text style={{
                  color: DARK.soft, fontSize: fontSizes.meta, fontWeight: '700',
                  letterSpacing: 0.8, marginBottom: 8,
                }}>
                  {tt("USERNAME")}
                </Text>
                <View style={{
                  flexDirection: 'row', alignItems: 'center',
                  backgroundColor: DARK.raised, borderRadius: radius.lg, borderWidth: 1,
                  borderColor:
                    usernameStatus === 'taken' ? STATUS.danger
                    : usernameStatus === 'available' ? STATUS.success
                    : usernameRaw ? DARK.lineStrong : DARK.line,
                  paddingHorizontal: 14, marginBottom: 8,
                }}>
                  <At color={DARK.faint} size={18} style={{ marginRight: 8 }} />
                  <TextInput
                    value={usernameRaw}
                    onChangeText={setUsernameRaw}
                    placeholder={tt("username")}
                    placeholderTextColor={DARK.lineStrong}
                    autoCapitalize="none"
                    autoCorrect={false}
                    returnKeyType="done"
                    style={{
                      flex: 1, fontSize: fontSizes.body, color: DARK.text,
                      paddingVertical: 14,
                    }}
                  />
                  {usernameStatus === 'checking' && (
                    <ActivityIndicator color={DARK.faint} size="small" style={{ marginLeft: 8 }} />
                  )}
                  {usernameStatus === 'available' && (
                    <Check color={STATUS.success} size={18} weight="bold" style={{ marginLeft: 8 }} />
                  )}
                </View>
                {usernameClean.length > 0 && (
                  <View style={{ marginLeft: 2, gap: 2 }}>
                    <Text style={{
                      color:
                        usernameStatus === 'taken' ? STATUS.danger
                        : usernameStatus === 'available' ? STATUS.success
                        : DARK.faint,
                      fontSize: fontSizes.small,
                    }}>
                      {usernameStatus === 'taken'
                        ? `@${usernameClean} is taken`
                        : usernameStatus === 'available'
                          ? `@${usernameClean} is yours`
                          : `@${usernameClean}`}
                    </Text>
                    {usernameClean.length < 3 && (
                      <Text style={{ color: DARK.lineStrong, fontSize: fontSizes.meta }}>
                        {tt("At least 3 characters")}
                      </Text>
                    )}
                    {usernameRaw !== usernameClean && (
                      <Text style={{ color: DARK.lineStrong, fontSize: fontSizes.meta }}>
                        {tt("letters, numbers & _ only")}
                      </Text>
                    )}
                  </View>
                )}
              </View>

              <View style={{ paddingBottom: 16 }}>
                <AnimatedPressable
                  onPress={() => canStep0 && goToStep(STEP.DOB)}
                  disabled={!canStep0}
                  scaleValue={0.97}
                  haptic="medium"
                  style={{
                    backgroundColor: canStep0 ? ACCENT : DARK.line,
                    borderRadius: radius.lg, paddingVertical: 16,
                    alignItems: 'center', justifyContent: 'center',
                    opacity: canStep0 ? 1 : 0.5,
                    shadowColor: ACCENT,
                    shadowOpacity: canStep0 ? 0.4 : 0,
                    shadowRadius: 12, shadowOffset: { width: 0, height: 4 },
                  }}
                >
                  <Text style={{ color: DARK.text, fontWeight: '700', fontSize: fontSizes.body }}>{tt("Continue")}</Text>
                </AnimatedPressable>
              </View>
            </View>

            {/* ── STEP.DOB — age assurance ─────────────────────────────────
                Required before an account can exist: the Terms set a minimum
                age, and India's DPDP Act treats under-18s as children who must
                not be profiled or advertised to. Enforced again in Postgres
                (20260822140000_age_gate.sql) — this panel is the explanation,
                not the guarantee. */}
            <View style={{ width: stepWidth, height: '100%', paddingHorizontal: 24 }}>
              <View style={{ flex: 1, paddingTop: 8 }}>
                <Text style={{
                  color: DARK.text, fontSize: fontSizes.heading, ...font.displayBlack,
                  letterSpacing: -0.5, marginBottom: 6,
                }}>
                  {tt("When were you born?")}
                </Text>
                <Text style={{ color: DARK.faint, fontSize: 15, marginBottom: 24 }}>
                  {tt("We ask once, to check you're old enough and to keep ads and tracking away from younger accounts. It never appears on your profile.")}
                </Text>

                <View style={{ flexDirection: 'row', gap: 10 }}>
                  {([
                    { key: 'day',   label: tt('DAY'),   value: dobDay,   set: setDobDay,   max: 2, flex: 1 },
                    { key: 'month', label: tt('MONTH'), value: dobMonth, set: setDobMonth, max: 2, flex: 1 },
                    { key: 'year',  label: tt('YEAR'),  value: dobYear,  set: setDobYear,  max: 4, flex: 1.4 },
                  ] as const).map(f => (
                    <View key={f.key} style={{ flex: f.flex }}>
                      <Text style={{
                        color: DARK.soft, fontSize: fontSizes.meta, fontWeight: '700',
                        letterSpacing: 0.8, marginBottom: 8,
                      }}>
                        {f.label}
                      </Text>
                      <TextInput
                        value={f.value}
                        onChangeText={(t: string) => f.set(t.replace(/[^0-9]/g, '').slice(0, f.max))}
                        keyboardType="number-pad"
                        maxLength={f.max}
                        placeholder={'0'.repeat(f.max)}
                        placeholderTextColor={DARK.lineStrong}
                        accessibilityLabel={f.label}
                        style={{
                          fontSize: fontSizes.title, color: DARK.text, backgroundColor: DARK.raised,
                          borderRadius: radius.lg, borderWidth: 1,
                          borderColor: f.value ? DARK.lineStrong : DARK.line,
                          paddingHorizontal: 16, paddingVertical: 14, textAlign: 'center',
                        }}
                      />
                    </View>
                  ))}
                </View>

                {dobResult && !dobResult.ok && (
                  <Text style={{ color: STATUS.danger, fontSize: fontSizes.small, marginTop: 14 }}>
                    {ageRejectionMessage(dobResult.reason)}
                  </Text>
                )}
                {dobResult?.ok && !dobResult.isAdult && (
                  <Text style={{ color: DARK.soft, fontSize: fontSizes.small, marginTop: 14, lineHeight: 19 }}>
                    {tt("You'll get EchoX without advertising or personalised tracking.")}
                  </Text>
                )}
              </View>

              <View style={{ paddingBottom: 16 }}>
                <AnimatedPressable
                  onPress={() => dobResult?.ok && goToStep(STEP.AVATAR)}
                  disabled={!dobResult?.ok}
                  scaleValue={0.97}
                  haptic="medium"
                  style={{
                    backgroundColor: dobResult?.ok ? ACCENT : DARK.line,
                    borderRadius: radius.lg, paddingVertical: 16,
                    alignItems: 'center', justifyContent: 'center',
                    opacity: dobResult?.ok ? 1 : 0.5,
                    shadowColor: ACCENT,
                    shadowOpacity: dobResult?.ok ? 0.4 : 0,
                    shadowRadius: 12, shadowOffset: { width: 0, height: 4 },
                  }}
                >
                  <Text style={{ color: DARK.text, fontWeight: '700', fontSize: fontSizes.body }}>{tt("Continue")}</Text>
                </AnimatedPressable>
                <Text style={{ color: DARK.lineStrong, fontSize: fontSizes.meta, textAlign: 'center', marginTop: 12 }}>
                  {tt("You must be at least")} {MINIMUM_AGE} {tt("to use EchoX.")}
                </Text>
              </View>
            </View>

            <View style={{ width: stepWidth, height: '100%', paddingHorizontal: 24 }}>
              <View style={{ flex: 1, paddingTop: 8 }}>
                <Text style={{
                  color: DARK.text, fontSize: fontSizes.heading, ...font.displayBlack, letterSpacing: -0.5,
                  marginBottom: 6,
                }}>
                  {tt("Make it yours")}
                </Text>
                <Text style={{ color: DARK.faint, fontSize: 15, marginBottom: 28 }}>
                  {tt("Add a photo, or pick a color that represents you.")}
                </Text>

                <View style={{ alignItems: 'center', marginBottom: 18 }}>
                  <AnimatedPressable
                    onPress={handlePickAvatar}
                    scaleValue={0.96}
                    haptic="light"
                    disabled={uploadingAvatar}
                    accessibilityRole="button"
                    accessibilityLabel={avatarUrl ? tt('Change photo') : tt('Add photo')}
                    style={{ width: 120, height: 120, alignItems: 'center', justifyContent: 'center' }}
                  >
                    <Animated.View style={[{
                      position: 'absolute',
                      top: -8, left: -8, right: -8, bottom: -8,
                      borderRadius: 68,
                      backgroundColor: avatarColor,
                    }, avatarRingStyle]} />
                    <View style={{
                      width: 100, height: 100, borderRadius: 50,
                      backgroundColor: avatarColor,
                      alignItems: 'center', justifyContent: 'center',
                      overflow: 'hidden',
                    }}>
                      {uploadingAvatar ? (
                        <ActivityIndicator color={DARK.text} />
                      ) : avatarUrl ? (
                        <Image source={{ uri: avatarUrl }} style={{ width: 100, height: 100 }} />
                      ) : (
                        <Text style={{ color: DARK.text, fontSize: 40, fontWeight: '800' }}>
                          {displayName ? displayName[0].toUpperCase() : '?'}
                        </Text>
                      )}
                    </View>
                    {/* Camera badge */}
                    <View style={{
                      position: 'absolute', right: 6, bottom: 6,
                      width: 34, height: 34, borderRadius: 17,
                      backgroundColor: DARK.raised, borderWidth: 2, borderColor: DARK.bg,
                      alignItems: 'center', justifyContent: 'center',
                    }}>
                      <Camera color={DARK.text} size={ICON_SIZE.sm} weight="fill" />
                    </View>
                  </AnimatedPressable>
                  <AnimatedPressable
                    onPress={handlePickAvatar}
                    scaleValue={0.97}
                    haptic="light"
                    disabled={uploadingAvatar}
                    style={{ marginTop: 10, paddingVertical: 4 }}
                  >
                    <Text style={{ color: ACCENT, fontSize: fontSizes.label, fontWeight: '700' }}>
                      {avatarUrl ? tt('Change photo') : tt('Add a photo')}
                    </Text>
                  </AnimatedPressable>
                </View>

                <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center' }}>
                  {AVATAR_COLORS.map(color => (
                    <SwatchItem
                      key={color}
                      color={color}
                      selected={avatarColor === color}
                      onPress={() => setAvatarColorLocal(color)}
                    />
                  ))}
                </View>
              </View>

              <View style={{ paddingBottom: 16 }}>
                <AnimatedPressable
                  onPress={() => goToStep(STEP.BIO)}
                  scaleValue={0.97}
                  haptic="medium"
                  style={{
                    backgroundColor: ACCENT, borderRadius: radius.lg, paddingVertical: 16,
                    alignItems: 'center', justifyContent: 'center',
                    shadowColor: ACCENT, shadowOpacity: 0.4,
                    shadowRadius: 12, shadowOffset: { width: 0, height: 4 },
                  }}
                >
                  <Text style={{ color: DARK.text, fontWeight: '700', fontSize: fontSizes.body }}>{tt("Continue")}</Text>
                </AnimatedPressable>
              </View>
            </View>

            <View style={{ width: stepWidth, height: '100%', paddingHorizontal: 24 }}>
              <View style={{ flex: 1, paddingTop: 8 }}>
                <Text style={{
                  color: DARK.text, fontSize: fontSizes.heading, ...font.displayBlack, letterSpacing: -0.5,
                  marginBottom: 6,
                }}>
                  {tt("Your story")}
                </Text>
                <Text style={{ color: DARK.faint, fontSize: 15, marginBottom: 24 }}>
                  {tt("Tell the world a little about yourself.")}
                </Text>

                <View style={{
                  backgroundColor: DARK.raised, borderRadius: 16, borderWidth: 1,
                  borderColor: DARK.line, padding: 16, marginBottom: 6,
                }}>
                  <TextInput
                    value={bioText}
                    onChangeText={setBioText}
                    placeholder={tt("What's on your mind?")}
                    placeholderTextColor={DARK.lineStrong}
                    multiline
                    maxLength={150}
                    textAlignVertical="top"
                    style={{
                      color: DARK.text, fontSize: fontSizes.body, lineHeight: 24,
                      minHeight: 100, maxHeight: 160,
                    }}
                  />
                </View>
                <Text style={{
                  color: bioText.length >= 100 ? ACCENT : DARK.faint,
                  fontSize: fontSizes.meta, textAlign: 'right',
                }}>
                  {bioText.length}/150
                </Text>
              </View>

              <View style={{ paddingBottom: 16, gap: 12 }}>
                <AnimatedPressable
                  onPress={() => goToStep(STEP.INTERESTS)}
                  scaleValue={0.97}
                  haptic="medium"
                  style={{
                    backgroundColor: ACCENT, borderRadius: radius.lg, paddingVertical: 16,
                    alignItems: 'center', justifyContent: 'center',
                    shadowColor: ACCENT, shadowOpacity: 0.4,
                    shadowRadius: 12, shadowOffset: { width: 0, height: 4 },
                  }}
                >
                  <Text style={{ color: DARK.text, fontWeight: '700', fontSize: fontSizes.body }}>{tt("Continue")}</Text>
                </AnimatedPressable>

                <AnimatedPressable
                  onPress={() => goToStep(STEP.INTERESTS)}
                  scaleValue={0.97}
                  haptic="light"
                  style={{ alignItems: 'center', paddingVertical: 8 }}
                >
                  <Text style={{ color: DARK.faint, fontSize: fontSizes.label, fontWeight: '600' }}>{tt("Skip for now")}</Text>
                </AnimatedPressable>
              </View>
            </View>

            <View style={{ width: stepWidth, height: '100%' }}>
              <View style={{ paddingHorizontal: 24, paddingTop: 8 }}>
                <Text style={{
                  color: DARK.text, fontSize: fontSizes.heading, ...font.displayBlack, letterSpacing: -0.5,
                  marginBottom: 6,
                }}>
                  {tt("What lights you up?")}
                </Text>
                <Text style={{ color: DARK.faint, fontSize: 15, marginBottom: 4 }}>
                  {tt("Pick topics that interest you.")}
                </Text>
                <Text style={{
                  color: selectedInterests.length >= 3 ? ACCENT : DARK.faint,
                  fontSize: fontSizes.small, fontWeight: '600', marginBottom: 14,
                }}>
                  {selectedInterests.length} {tt("selected")}
                  {selectedInterests.length < 3 ? ' · pick at least 3' : ''}
                </Text>
              </View>

              <ScrollView
                style={{ flex: 1 }}
                contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 8 }}
                showsVerticalScrollIndicator={false}
              >
                <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
                  {INTERESTS.map(i => (
                    <InterestChip
                      key={i.id}
                      label={i.label}
                      selected={selectedInterests.includes(i.id)}
                      onPress={() => toggleInterest(i.id)}
                    />
                  ))}
                </View>
              </ScrollView>

              <View style={{ paddingHorizontal: 24, paddingBottom: 16, gap: 12 }}>
                <AnimatedPressable
                  onPress={() => {
                    if (selectedInterests.length < 3) {
                      showToast(`Pick ${3 - selectedInterests.length} more to continue`, 'More');
                    } else {
                      goToStep(STEP.ARCHETYPE);
                    }
                  }}
                  scaleValue={0.97}
                  haptic="medium"
                  style={{
                    backgroundColor: selectedInterests.length >= 3 ? ACCENT : DARK.line,
                    borderRadius: radius.lg, paddingVertical: 16,
                    alignItems: 'center', justifyContent: 'center',
                    opacity: selectedInterests.length >= 3 ? 1 : 0.5,
                    shadowColor: ACCENT,
                    shadowOpacity: selectedInterests.length >= 3 ? 0.4 : 0,
                    shadowRadius: 12, shadowOffset: { width: 0, height: 4 },
                  }}
                >
                  <Text style={{ color: DARK.text, fontWeight: '700', fontSize: fontSizes.body }}>{tt("Continue")}</Text>
                </AnimatedPressable>

                <AnimatedPressable
                  onPress={() => goToStep(STEP.ARCHETYPE)}
                  scaleValue={0.97}
                  haptic="light"
                  style={{ alignItems: 'center', paddingVertical: 8 }}
                >
                  <Text style={{ color: DARK.faint, fontSize: fontSizes.label, fontWeight: '600' }}>{tt("Skip for now")}</Text>
                </AnimatedPressable>
              </View>
            </View>

            {/* Step 4: Thinking Archetype quiz */}
            <View style={{ width: stepWidth, height: '100%' }}>
              <ScrollView
                style={{ flex: 1 }}
                contentContainerStyle={{ paddingHorizontal: 24, paddingTop: 8, paddingBottom: 8 }}
                showsVerticalScrollIndicator={false}
              >
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 10 }}>
                  <Brain color={ACCENT} size={22} weight="fill" />
                  <Text style={{ color: ACCENT, fontSize: fontSizes.meta, fontWeight: '800', letterSpacing: 1 }}>{tt("THINKING ARCHETYPE")}</Text>
                </View>
                <Text style={{ color: DARK.text, fontSize: 26, ...font.displayBlack, letterSpacing: -0.5, marginBottom: 6 }}>
                  {tt("How do you think?")}
                </Text>
                <Text style={{ color: DARK.faint, fontSize: fontSizes.label, marginBottom: 20, lineHeight: 20 }}>
                  {tt("3 quick questions to find your intellectual style. It shapes how EchoX introduces you.")}
                </Text>
                {ARCHETYPE_QUESTIONS.map((q, qi) => (
                  <View key={q.id} style={{ marginBottom: 22 }}>
                    <Text style={{ color: DARK.soft, fontSize: fontSizes.meta, fontWeight: '700', letterSpacing: 0.5, marginBottom: 8 }}>
                      {qi + 1} {tt("of")} {ARCHETYPE_QUESTIONS.length}
                    </Text>
                    <Text style={{ color: DARK.text, fontSize: fontSizes.body, fontWeight: '700', lineHeight: 22, marginBottom: 10 }}>
                      {q.question}
                    </Text>
                    {q.options.map((opt) => {
                      const selected = archetypeAnswers[q.id] === opt.archetype;
                      const info = ARCHETYPES[opt.archetype];
                      return (
                        <AnimatedPressable
                          key={opt.archetype}
                          onPress={() => setArchetypeAnswers(prev => ({ ...prev, [q.id]: opt.archetype }))}
                          scaleValue={0.97}
                          haptic="light"
                          style={{
                            marginBottom: 8,
                            borderRadius: 12,
                            borderWidth: 1.5,
                            borderColor: selected ? info.color : DARK.line,
                            backgroundColor: selected ? info.dimColor : DARK.raised,
                            paddingHorizontal: 14,
                            paddingVertical: 12,
                          }}
                        >
                          <Text style={{ color: selected ? info.color : DARK.soft, fontSize: fontSizes.label, fontWeight: selected ? '700' : '500', lineHeight: 20 }}>
                            {opt.label}
                          </Text>
                        </AnimatedPressable>
                      );
                    })}
                  </View>
                ))}
                {/* Preview archetype if all answered */}
                {Object.keys(archetypeAnswers).length === ARCHETYPE_QUESTIONS.length && (() => {
                  const archetype = ARCHETYPES[scoreArchetype(archetypeAnswers)];
                  return (
                    <View style={{ borderRadius: 16, borderWidth: 1.5, borderColor: archetype.color + '66', backgroundColor: archetype.dimColor, padding: 16, marginBottom: 16 }}>
                      <Text style={{ color: archetype.color, fontSize: fontSizes.caption, fontWeight: '800', letterSpacing: 1, marginBottom: 4 }}>{tt("YOUR ARCHETYPE")}</Text>
                      <Text style={{ color: DARK.text, fontSize: 19, fontWeight: '800', marginBottom: 4 }}>{archetype.label}</Text>
                      <Text style={{ color: DARK.soft, fontSize: fontSizes.small, lineHeight: 19 }}>{archetype.description}</Text>
                    </View>
                  );
                })()}
              </ScrollView>
              <View style={{ paddingHorizontal: 24, paddingBottom: 16, gap: 12 }}>
                <AnimatedPressable
                  onPress={() => goToStep(STEP.FOLLOW)}
                  scaleValue={0.97}
                  haptic="medium"
                  style={{
                    backgroundColor: Object.keys(archetypeAnswers).length === ARCHETYPE_QUESTIONS.length ? ACCENT : DARK.line,
                    borderRadius: radius.lg, paddingVertical: 16,
                    alignItems: 'center', justifyContent: 'center',
                    opacity: Object.keys(archetypeAnswers).length === ARCHETYPE_QUESTIONS.length ? 1 : 0.5,
                    shadowColor: ACCENT,
                    shadowOpacity: Object.keys(archetypeAnswers).length === ARCHETYPE_QUESTIONS.length ? 0.4 : 0,
                    shadowRadius: 12, shadowOffset: { width: 0, height: 4 },
                  }}
                >
                  <Text style={{ color: DARK.text, fontWeight: '700', fontSize: fontSizes.body }}>
                    {Object.keys(archetypeAnswers).length === ARCHETYPE_QUESTIONS.length ? 'Continue' : `${ARCHETYPE_QUESTIONS.length - Object.keys(archetypeAnswers).length} questions left`}
                  </Text>
                </AnimatedPressable>
                <AnimatedPressable
                  onPress={() => goToStep(STEP.FOLLOW)}
                  scaleValue={0.97}
                  haptic="light"
                  style={{ alignItems: 'center', paddingVertical: 8 }}
                >
                  <Text style={{ color: DARK.faint, fontSize: fontSizes.label, fontWeight: '600' }}>{tt("Skip")}</Text>
                </AnimatedPressable>
              </View>
            </View>

            {/* Step 5: Follow a few people (seed the feed) */}
            <View style={{ width: stepWidth, height: '100%' }}>
              <View style={{ paddingHorizontal: 24, paddingTop: 8 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 10 }}>
                  <UsersThree color={ACCENT} size={22} weight="fill" />
                  <Text style={{ color: ACCENT, fontSize: fontSizes.meta, fontWeight: '800', letterSpacing: 1 }}>{tt("FILL YOUR FEED")}</Text>
                </View>
                <Text style={{ color: DARK.text, fontSize: 26, ...font.displayBlack, letterSpacing: -0.5, marginBottom: 6 }}>
                  {tt("Follow a few people")}
                </Text>
                <Text style={{ color: DARK.faint, fontSize: fontSizes.label, marginBottom: 16, lineHeight: 20 }}>
                  {tt("We picked a few voices to get your feed started. Tap to remove any you don't want.")}
                </Text>
              </View>

              <ScrollView
                style={{ flex: 1 }}
                contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 8 }}
                showsVerticalScrollIndicator={false}
              >
                {suggestedLoading ? (
                  <View style={{ paddingTop: 32, alignItems: 'center' }}>
                    <ActivityIndicator color={ACCENT} />
                  </View>
                ) : suggested.length === 0 ? (
                  <View style={{ paddingTop: 24, paddingHorizontal: 4 }}>
                    <Text style={{ color: DARK.faint, fontSize: fontSizes.label, lineHeight: 20 }}>
                      {tt("No suggestions yet. You can find people to follow from Explore once you're in.")}
                    </Text>
                  </View>
                ) : (
                  suggested.map(user => (
                    <SuggestedFollowRow
                      key={user.id}
                      user={user}
                      selected={followIds.includes(user.id)}
                      onToggle={() => toggleFollow(user.id)}
                    />
                  ))
                )}
              </ScrollView>

              <View style={{ paddingHorizontal: 24, paddingBottom: 16, gap: 12 }}>
                <AnimatedPressable
                  onPress={() => goToStep(STEP.CONFIRM)}
                  scaleValue={0.97}
                  haptic="medium"
                  style={{
                    backgroundColor: ACCENT, borderRadius: radius.lg, paddingVertical: 16,
                    alignItems: 'center', justifyContent: 'center',
                    shadowColor: ACCENT, shadowOpacity: 0.4,
                    shadowRadius: 12, shadowOffset: { width: 0, height: 4 },
                  }}
                >
                  <Text style={{ color: DARK.text, fontWeight: '700', fontSize: fontSizes.body }}>
                    {followIds.length > 0 ? `${tt("Follow")} ${followIds.length} & ${tt("continue")}` : tt("Continue")}
                  </Text>
                </AnimatedPressable>
                <AnimatedPressable
                  onPress={() => { setFollowIds([]); goToStep(STEP.CONFIRM); }}
                  scaleValue={0.97}
                  haptic="light"
                  style={{ alignItems: 'center', paddingVertical: 8 }}
                >
                  <Text style={{ color: DARK.faint, fontSize: fontSizes.label, fontWeight: '600' }}>{tt("Skip for now")}</Text>
                </AnimatedPressable>
              </View>
            </View>

            {/* Step 6: Confirmation */}
            <View style={{
              width: stepWidth, height: '100%',
              paddingHorizontal: 24, alignItems: 'center',
            }}>
              <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
                <View style={{
                  width: 120, height: 120, borderRadius: 60,
                  backgroundColor: avatarColor,
                  alignItems: 'center', justifyContent: 'center',
                  marginBottom: 24,
                  overflow: 'hidden',
                  shadowColor: avatarColor, shadowOpacity: 0.6,
                  shadowRadius: 24, shadowOffset: { width: 0, height: 8 },
                }}>
                  {avatarUrl ? (
                    <Image source={{ uri: avatarUrl }} style={{ width: 120, height: 120 }} />
                  ) : (
                    <Text style={{ color: DARK.text, fontSize: 48, fontWeight: '800' }}>
                      {displayName ? displayName[0].toUpperCase() : '?'}
                    </Text>
                  )}
                </View>

                <Text style={{
                  color: DARK.text, fontSize: 26, fontWeight: '800',
                  letterSpacing: -0.5, textAlign: 'center', marginBottom: 10,
                }}>
                  {tt("Welcome to EchoX,")} {firstName}!
                </Text>
                <Text style={{
                  color: DARK.faint, fontSize: 15, textAlign: 'center',
                  lineHeight: 22,
                }}>
                  {tt("Your profile is ready. Next, make your first post.")}
                </Text>
              </View>

              <View style={{ width: '100%', paddingBottom: 16 }}>
                <View style={{ position: 'relative' }}>
                  <Animated.View style={[{
                    position: 'absolute',
                    top: -8, left: -8, right: -8, bottom: -8,
                    borderRadius: 22,
                    backgroundColor: ACCENT,
                  }, ctaRingStyle]} />
                  <AnimatedPressable
                    onPress={handleSave}
                    disabled={saving}
                    scaleValue={0.97}
                    haptic="medium"
                    style={{
                      backgroundColor: ACCENT,
                      borderRadius: radius.lg, paddingVertical: 16,
                      alignItems: 'center', justifyContent: 'center',
                      shadowColor: ACCENT, shadowOpacity: 0.5,
                      shadowRadius: 16, shadowOffset: { width: 0, height: 6 },
                    }}
                  >
                    {saving
                      ? <ActivityIndicator color={DARK.text} />
                      : <Text style={{ color: DARK.text, fontWeight: '700', fontSize: fontSizes.body }}>{tt("Continue")}</Text>}
                  </AnimatedPressable>
                </View>
              </View>
            </View>

          </Animated.View>
        </View>

        {!reduceAnimations && currentStep === STEP.CONFIRM && (
          <View
            pointerEvents="none"
            style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }}
          >
            {confettiData.map(c => (
              <ConfettiPiece key={c.id} {...c} />
            ))}
          </View>
        )}

      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
