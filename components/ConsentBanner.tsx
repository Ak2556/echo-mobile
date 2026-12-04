import React, { useEffect, useState } from 'react';
import { usePathname } from 'expo-router';
import { consentBannerAllowedOn } from '../lib/routing/consentBannerRoutes';
import { View, Text, Pressable, StyleSheet } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import Animated, { FadeInDown, FadeOut } from 'react-native-reanimated';
import { useTheme } from '../lib/ui/theme';
import {
  getAnalyticsConsentAsync,
  setAnalyticsConsentAsync,
} from '../lib/privacy/consent';
import { initAnalytics, track } from '../lib/core/analytics';
import { ttx } from '../lib/i18n/i18n';

/**
 * GDPR-style analytics consent banner shown on first launch.
 *
 * Non-blocking: it's a bottom card the user can act on at their own pace.
 * Until the user accepts, PostHog is never initialised, so no events
 * are sent. On accept we call initAnalytics() and emit consent_accepted
 * (which becomes the first tracked event). On decline we just persist
 * the choice and never call initAnalytics() for this install.
 */
export function ConsentBanner() {
  const { colors, radius, font } = useTheme();
  const [visible, setVisible] = useState(false);
  // Not on the sign-in screens, where it covered Log in (lib/consentBannerRoutes).
  const pathname = usePathname();

  useEffect(() => {
    let mounted = true;
    void getAnalyticsConsentAsync().then(status => {
      if (!mounted) return;
      if (status === 'accepted') initAnalytics();
      setVisible(status === 'unknown');
    });
    return () => { mounted = false; };
  }, []);

  if (!visible || !consentBannerAllowedOn(pathname)) return null;

  const handleAccept = () => {
    setVisible(false);
    void setAnalyticsConsentAsync('accepted').then(() => {
      initAnalytics();
      track('consent_accepted');
    });
  };

  const handleDecline = () => {
    setVisible(false);
    void setAnalyticsConsentAsync('declined');
  };

  return (
    <SafeAreaView
      edges={['bottom']}
      pointerEvents="box-none"
      style={styles.wrapper}
    >
      <Animated.View
        entering={FadeInDown.duration(220)}
        exiting={FadeOut.duration(140)}
        style={[
          styles.card,
          {
            backgroundColor: colors.surface,
            borderColor: colors.border,
            borderRadius: radius.card,
          },
        ]}
        accessibilityRole="alert"
        accessibilityLabel={ttx("Analytics consent prompt")}
      >
        <Text
          style={[
            font.bodySemibold,
            { color: colors.text, fontSize: 15, marginBottom: 6 },
          ]}
        >
          {ttx("Help us improve EchoX")}
        </Text>
        <Text
          style={[
            font.body,
            { color: colors.textSecondary, fontSize: 13, lineHeight: 19, marginBottom: 14 },
          ]}
        >
          {ttx("We use analytics to understand what works in EchoX. They are tied to an account ID, not to your name, messages or posts. You can change this any time in Settings → Privacy & Safety.")}
        </Text>

        <View style={styles.row}>
          <Pressable
            onPress={handleDecline}
            accessibilityRole="button"
            accessibilityLabel={ttx("Decline analytics")}
            accessibilityHint={ttx("EchoX will not collect any usage analytics")}
          >
            {({ pressed }) => (
              // Layout lives on this inner View, not the Pressable: layout
              // props on a Pressable's style are dropped in release builds
              // (NativeWind interop), which clipped this label to "No thank".
              <View
                style={[
                  styles.btn,
                  {
                    borderColor: colors.border,
                    borderWidth: StyleSheet.hairlineWidth,
                    backgroundColor: pressed ? colors.surfaceHover : 'transparent',
                  },
                ]}
              >
                <Text style={[font.bodySemibold, { color: colors.textSecondary, fontSize: 14 }]}>
                  {ttx("No thanks")}
                </Text>
              </View>
            )}
          </Pressable>

          <Pressable
            onPress={handleAccept}
            accessibilityRole="button"
            accessibilityLabel={ttx("Accept analytics")}
            accessibilityHint={ttx("EchoX will collect usage analytics tied to an account ID")}
          >
            {({ pressed }) => (
              <View style={[styles.btn, { backgroundColor: pressed ? colors.accentMuted : colors.accent }]}>
                <Text style={[font.bodySemibold, { color: colors.onAccent, fontSize: 14 }]}>
                  {ttx("Accept")}
                </Text>
              </View>
            )}
          </Pressable>
        </View>
      </Animated.View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    paddingHorizontal: 16,
    paddingBottom: 12,
  },
  card: {
    borderWidth: StyleSheet.hairlineWidth,
    padding: 16,
    shadowColor: '#000',
    shadowOpacity: 0.18,
    shadowOffset: { width: 0, height: 6 },
    shadowRadius: 16,
    elevation: 6,
  },
  row: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    gap: 10,
  },
  btn: {
    paddingHorizontal: 18,
    paddingVertical: 10,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
    minWidth: 96,
  },
});
