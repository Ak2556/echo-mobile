import { useEffect } from 'react';
import { Linking } from 'react-native';
import { useNavigationContainerRef, usePathname, useRouter } from 'expo-router';
import type { Session } from '@supabase/supabase-js';
import { supabase } from '../supabase';
import { useAppStore } from '../../store/useAppStore';
import { identify, resetIdentity, track } from '../core/analytics';
import { identifyUser, clearUser, captureException } from '../core/monitoring';
import { isSupabaseRemote } from '../core/remoteConfig';
import { fetchRemoteBlocks, fetchRemoteMutes, fetchAndApplyRemoteSettings } from '../supabaseEchoApi';
import { loadPersonaProfile } from '../ai/persona';
import { syncNotificationProfile } from '../ai/personalNudges';
import { ONBOARDED_USER_KEY, resumableStatus, statusForProfile } from './onboardingStatus';
import { persistGet, persistSet } from '../../store/persist';
import { useAuthStore } from './store';
import { destinationFor } from './destination';
import { clearLocalUserData } from '../core/localDataReset';
import { outbox } from '../../store/outbox';
import type { AuthProfile, AuthStatus } from './types';
import { consumeAuthCallbackUrl, hasAuthCallbackPayload, parseAuthCallbackUrl } from './callback';
import { withAuthTimeout } from './timeout';
import { ensureDeviceRegistered } from '../e2ee/deviceKeys';
import { clearMessageCache } from '../e2ee/cache';
import { makeAuthStateCallback } from './authStateCallback';
import { useNavigationReady } from './useNavigationReady';
import { TRUSTED_WEB_HOSTS } from '../routing/publicHost';

/**
 * THE single auth listener.
 *
 * Mounted once at the root of the app via <AuthListenerProvider />.
 * Responsibilities:
 *   1. Cold-start session check → set status to 'signed-out' | 'needs-onboarding' | 'ready'
 *   2. Subscribe to onAuthStateChange — hydrate store + analytics on SIGNED_IN,
 *      clear on SIGNED_OUT.
 *   3. Listen for deep links — both Universal Links (<public host>/e/<id>) and
 *      auth callbacks (echo://auth/callback?code=…).
 *
 * No other file should call supabase.auth.getSession() or subscribe to
 * onAuthStateChange. Read auth state via useAuth() from lib/auth.
 */

// Which user's block/mute lists we've already hydrated this session — prevents
// the cold-start double-hydrate from applying the server lists twice.
let blocksHydratedFor: string | null = null;

async function fetchProfile(userId: string): Promise<AuthProfile | null> {
  try {
    const { data, error } = await supabase
      .from('profiles')
      .select('id, username, onboarded_at, display_name, bio, avatar_color, avatar_url, is_private, dm_privacy, activity_status, online_status, read_receipts, sensitive_content_filter, personalized_notifications')
      .eq('id', userId)
      .maybeSingle();
    if (error) return null;
    return data;
  } catch {
    return null;
  }
}

async function hydrateFromSession(session: Session | null): Promise<void> {
  const auth = useAuthStore.getState();
  const app = useAppStore.getState();

  if (!session) {
    auth.setAuth({ status: 'signed-out', session: null, profile: null });
    return;
  }

  // A returning, fully onboarded user is let in now rather than after the
  // profile round-trip (see resumableStatus). Only from 'checking': it never
  // overrides a status something else already settled.
  const early = resumableStatus(persistGet<string>(ONBOARDED_USER_KEY, ''), session.user.id);
  if (early && useAuthStore.getState().status === 'checking') {
    auth.setAuth({ status: early, session });
    app.setUserId(session.user.id);
  }

  const profile = await fetchProfile(session.user.id);

  const status = statusForProfile(profile);
  auth.setAuth({
    // See lib/auth/onboardingStatus.ts — this used to be
    // `Boolean(profile?.username)`, which handle_new_user() makes always true.
    status,
    session,
    profile,
  });
  // Remember a server-confirmed onboarded user for the next cold start. Only a
  // real profile counts: a failed fetch (null) says nothing about onboarding.
  if (profile && status === 'ready') persistSet(ONBOARDED_USER_KEY, session.user.id);

  // Mirror identity bits into useAppStore so the rest of the app — which
  // still reads from it — stays consistent. New code should read from
  // useAuth(); this mirroring is the migration bridge.
  app.setUserId(session.user.id);
  // Publish this device's E2EE key. Not awaited: hydrate runs inside the auth
  // callback, and a failure here must never block sign-in. A later send retries
  // registration and fails the send if it still cannot register.
  if (isSupabaseRemote()) {
    void ensureDeviceRegistered(session.user.id).catch(error =>
      captureException(error, { tags: { source: 'e2ee_register' } }),
    );
  }
  app.setPersonaLearningEnabled(loadPersonaProfile(session.user.id).enabled);
  if (profile?.username) {
    app.setUsername(profile.username);
    app.setDisplayName(profile.display_name ?? '');
    app.setBio(profile.bio ?? '');
    app.setAvatarColor(profile.avatar_color ?? '#6366F1');
    if (profile.avatar_url || app.profilePhotoVisible) {
      app.setAvatarUrl(profile.avatar_url ?? '');
    }
    app.setHasSeenOnboarding(true);

    if (profile.is_private !== undefined) app.setPrivateAccount(profile.is_private);
    if (profile.dm_privacy) app.setDmPrivacy(profile.dm_privacy);
    if (profile.sensitive_content_filter !== undefined) app.setSensitiveContentFilter(profile.sensitive_content_filter);
    if (profile.personalized_notifications !== undefined) app.setPersonalizedNotifications(profile.personalized_notifications);
  }

  // Hydrate block/mute lists + cross-device settings in the background — non-fatal.
  // Guarded to run once per user: hydrateFromSession fires twice on cold start
  // (getSession + the INITIAL_SESSION event), and applying the lists via the
  // toggle (a flip) used to race and silently UN-block/UN-mute people. Set the
  // guard before the async work so the concurrent second call skips it.
  if (isSupabaseRemote() && blocksHydratedFor !== session.user.id) {
    blocksHydratedFor = session.user.id;
    Promise.all([fetchRemoteBlocks(), fetchRemoteMutes(), fetchAndApplyRemoteSettings()])
      .then(([blockedIds, mutedIds]) => {
        const s = useAppStore.getState();
        // Idempotent union — safe under concurrent runs, no flip. (Server-only
        // removals don't propagate here; a full reconcile is a separate concern.)
        s.setBlockedIds([...s.blockedIds, ...blockedIds]);
        s.setMutedIds([...s.mutedIds, ...mutedIds]);
        // Now that remote consent is applied, sync (or clear) the server-side
        // notification profile for personalized fan-out. Gated on consent.
        void syncNotificationProfile(s.personalizedNotifications);
      })
      .catch(() => { blocksHydratedFor = null; });
  }
}

export async function refreshAuthSession(): Promise<AuthStatus> {
  const { data: { session }, error } = await withAuthTimeout(supabase.auth.getSession());

  // A timeout is not a logout.
  //
  // withAuthTimeout resolves with { session: null, error } rather than
  // rejecting, so that a stalled call cannot strand a loading flag. But null is
  // also how "no session" is spelled, and hydrateFromSession treats it as
  // signed-out — which would throw an established user back to the login screen
  // because one request took longer than fifteen seconds. The session is still
  // valid and still on disk; nothing about it changed.
  //
  // So leave the store alone and hand back the status we already had. Callers
  // see neither 'ready' nor 'needs-onboarding' and show their own error, which
  // is the honest outcome: we do not know, and saying "signed out" would be a
  // guess that costs the user their session.
  if (error) return useAuthStore.getState().status;

  await hydrateFromSession(session);
  return useAuthStore.getState().status;
}

async function handleDeepLink(url: string): Promise<void> {
  // Universal Links → in-app navigation. Don't touch auth.
  try {
    const parsed = new URL(url);
    if (TRUSTED_WEB_HOSTS.has(parsed.hostname.toLowerCase())) {
      // The root layout handles route push for universal links.
      return;
    }
  } catch { /* fall through */ }

  if (!hasAuthCallbackPayload(url)) return;

  const params = parseAuthCallbackUrl(url);
  const result = await consumeAuthCallbackUrl(url);

  if (result.status === 'error') {
    captureException(new Error(`auth callback ${params.type}: ${result.error}`), { tags: { source: 'auth_callback' } });
    return;
  }
  // On success, onAuthStateChange fires SIGNED_IN and the subscription
  // below picks it up. Nothing else to do here.
}

/**
 * Apply destinationFor. Called on mount and whenever the route or the status
 * moves, so a screen that arrives after the status has settled is routed too.
 * Idempotent: destinationFor returns null when the user is already right.
 */
function routeFor(
  router: ReturnType<typeof useRouter>,
  pathname: string,
  status: AuthStatus,
): void {
  const destination = destinationFor(pathname, status);
  if (!destination) return;
  try {
    router.replace(destination);
  } catch (error) {
    // Readiness is checked first, so this should be unreachable. If a new
    // way to navigate too early appears, report it rather than throw into
    // the tree: an uncaught error here lands the user on the error screen,
    // and the effect retries when the route or status next moves.
    captureException(error, { tags: { source: 'auth_route' } });
  }
}

/**
 * Mount this provider once at the root of the app. Idempotent — only the
 * first mount starts the subscription; subsequent mounts are no-ops.
 *
 * Also watches auth status and pushes navigation transitions. Without this,
 * a screen like /auth/phone that finishes verifyOtp would update the store
 * but never navigate — app/index.tsx is the only redirect surface and it's
 * not mounted while another auth screen is.
 */
let started = false;

export function AuthListenerProvider(): null {
  const router = useRouter();
  const pathname = usePathname();

  // Status-driven navigation. Runs whenever status changes — pushes the
  // current view to the right destination if it's stale.
  const status = useAuthStore(s => s.status);

  // This provider is mounted above <Stack> in app/_layout.tsx, so this effect
  // can run before the navigator exists. Navigating then throws "Attempted to
  // navigate before mounting the Root Layout component" and strands the user on
  // the error screen — reproduced by cold-starting from a launcher shortcut,
  // where the deep link delays the navigator while GoTrue's INITIAL_SESSION
  // still fires on time.
  //
  // It waits on the container itself, not useRootNavigationState()?.key: that
  // key lives in expo-router's module-level store and survives Android
  // recreating the activity in a live process, so it passed before the new
  // navigator existed (the same throw, seen on the release APK 2026-09-30).
  // See ./useNavigationReady.
  const navigationRef = useNavigationContainerRef();
  const navReady = useNavigationReady(navigationRef);

  useEffect(() => {
    if (!navReady || !navigationRef.isReady()) return;
    // Level-triggered, deliberately. This used to subscribe to the store and
    // act only when the status differed from the previous one, which loses
    // every case where the status settled before the screen asking about it
    // mounted — the Google callback being the one users hit. Reading the
    // current status as a hook re-runs this on arrival as well as on change,
    // so the question is answered whenever either side moves.
    routeFor(router, pathname, status);
  }, [navReady, navigationRef, router, pathname, status]);

  useEffect(() => {
    if (started) return;
    started = true;

    // Cold-start session check. Keep the auth store from staying in
    // 'checking' if the platform auth client never resolves.
    withAuthTimeout(supabase.auth.getSession()).then(({ data: { session } }) => {
      hydrateFromSession(session);
    }).catch(() => {
      useAuthStore.getState().setAuth({ status: 'signed-out', session: null, profile: null });
    });

    // The ONE onAuthStateChange subscription.
    //
    // The callback is deliberately NOT async. GoTrue awaits every subscriber
    // inside its auth lock, so awaiting a Supabase call here — hydrateFromSession
    // queries `profiles`, and every PostgREST call fetches the token through
    // getSession() — re-enters the lock this callback is holding and deadlocks
    // the client for the rest of the process. See ./authStateCallback.
    const { data: { subscription } } = supabase.auth.onAuthStateChange(
      makeAuthStateCallback(async (event, session) => {
      if (event === 'SIGNED_IN' && session) {
        track('signin_completed');
        identify(session.user.id);
        identifyUser(session.user.id);
        await hydrateFromSession(session);
      } else if (event === 'INITIAL_SESSION' || event === 'USER_UPDATED') {
        await hydrateFromSession(session);
      } else if (event === 'TOKEN_REFRESHED' && session) {
        useAuthStore.getState().setSession(session);
      } else if (event === 'SIGNED_OUT') {
        track('signout');
        resetIdentity();
        clearUser();
        blocksHydratedFor = null;
        useAuthStore.getState().reset();
        persistSet(ONBOARDED_USER_KEY, '');
        // Clear mirrored fields in useAppStore. The components that still
        // read from useAppStore will pick up empty strings and re-route.
        const app = useAppStore.getState();
        app.setUserId('');
        app.setUsername('');
        app.setDisplayName('');
        app.setBio('');
        app.setAvatarColor('#6366F1');
        app.setAvatarUrl('');
        app.setHasSeenOnboarding(false);
        app.setHasCompletedProductOnboarding(false);
        app.setMoodToneSharing(false);
        app.setOnboardingDraftCreated(false);
        app.resetSocialData();
        app.clearChatHistory();
        // The Zustand stores above are only half of it: the persisted query
        // cache and the offline message database outlive them, unencrypted,
        // and held the previous account's DMs until this was added.
        void clearLocalUserData();
        // Queued offline writes are the previous account's too. Left in place,
        // the next drain replays them with whoever signs in next.
        outbox.clearAll();
        // Decrypted E2EE messages live only in memory. signOut() clears them
        // too, but forced sign-outs and account deletion skip that path.
        clearMessageCache();
      }
      }),
    );

    // Deep-link handlers — cold-start + while-running.
    Linking.getInitialURL().then(url => { if (url) handleDeepLink(url); });
    const sub = Linking.addEventListener('url', ({ url }) => handleDeepLink(url));

    return () => {
      subscription.unsubscribe();
      sub.remove();
      started = false;
    };
  }, []);

  return null;
}
