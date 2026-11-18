import React, { useEffect, useState } from 'react';
import { ICON_SIZE } from '../lib/ui/icons';
import { View, Text, ScrollView } from 'react-native';
import { ResponsiveScreen } from '../components/ui/ResponsiveScreen';
import { useRouter } from 'expo-router';
import Animated, { FadeInUp } from 'react-native-reanimated';
import { LinearGradient } from 'expo-linear-gradient';
import { ChartLineUp, Flame, Heart, Confetti } from 'phosphor-react-native';
import { AnimatedPressable } from '../components/ui/AnimatedPressable';
import { ScreenHeader } from '../components/ui/ScreenHeader';
import { useTheme } from '../lib/ui/theme';
import { GRADIENTS } from '../lib/ui/accentDesign';
import { fetchOrComputeYearWrap, type YearWrap } from '../lib/supabaseEchoApi';
import { V2FeatureGuard } from '../components/common/V2FeatureGuard';
import { ttx } from '../lib/i18n/i18n';
import { ON_MEDIA } from '../lib/ui/fixedColors';
import { LoadingState } from '../components/common/LoadingState';

/**
 * Year in Echo — Spotify-Wrapped-style recap of your year.
 * Lazy-computed on first open by aggregating the viewer's own echoes
 * from this calendar year.
 */

function YearInEchoScreenInner() {
  const router = useRouter();
  const { colors, radius, fontSizes } = useTheme();
  const [wrap, setWrap] = useState<YearWrap | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    void (async () => {
      try {
        const w = await fetchOrComputeYearWrap();
        setWrap(w);
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  const year = new Date().getFullYear();

  return (
    <ResponsiveScreen>
      <ScreenHeader title={`Year in EchoX ${year}`} />

      {loading ? (
        <LoadingState message={ttx("Computing your year…")} />
      ) : !wrap || wrap.total_echoes === 0 ? (
        <View style={{ flex: 1, padding: 32, alignItems: 'center', justifyContent: 'center' }}>
          <Confetti color={colors.textMuted} size={48} />
          <Text style={{ color: colors.text, fontSize: 17, fontWeight: '600', marginTop: 16, textAlign: 'center' }}>
            {ttx("Your year is just getting started")}
          </Text>
          <Text style={{ color: colors.textMuted, fontSize: fontSizes.label, marginTop: 8, textAlign: 'center', lineHeight: 20 }}>
            {"Publish a few posts and come back. We'll roll up your stats, top topics, and most-loved post."}
          </Text>
        </View>
      ) : (
        <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 48 }}>
          {/* Hero gradient card */}
          <Animated.View entering={FadeInUp.duration(220)} style={{ marginBottom: 16 }}>
            <LinearGradient
              colors={GRADIENTS.achievement}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 1 }}
              style={{ padding: 24, borderRadius: 24, alignItems: 'center' }}
            >
              <Confetti color={ON_MEDIA} size={32} weight="fill" />
              <Text style={{ color: ON_MEDIA, fontSize: 38, fontWeight: '800', marginTop: 8 }}>{wrap.total_echoes}</Text>
              <Text style={{ color: ON_MEDIA, fontSize: fontSizes.label, opacity: 0.9, marginTop: 4, fontWeight: '600' }}>{ttx("posts published in")} {year}</Text>
            </LinearGradient>
          </Animated.View>

          {/* Stat grid */}
          <View style={{ flexDirection: 'row', gap: 10, marginBottom: 16 }}>
            <Animated.View entering={FadeInUp.delay(100).duration(220)} style={{ flex: 1 }}>
              <StatCard
                icon={<Heart color={colors.danger} size={ICON_SIZE.md} weight="fill" />}
                value={wrap.total_likes_received}
                label={ttx("hearts")}
              />
            </Animated.View>
            <Animated.View entering={FadeInUp.delay(150).duration(220)} style={{ flex: 1 }}>
              <StatCard
                icon={<ChartLineUp color={colors.success} size={ICON_SIZE.md} weight="fill" />}
                value={wrap.total_reactions}
                label={ttx("reactions")}
              />
            </Animated.View>
            <Animated.View entering={FadeInUp.delay(200).duration(220)} style={{ flex: 1 }}>
              <StatCard
                icon={<Flame color={colors.warning} size={ICON_SIZE.md} weight="fill" />}
                value={wrap.longest_streak}
                label={ttx("longest streak")}
              />
            </Animated.View>
          </View>

          {/* Top topics */}
          {wrap.top_topics.length > 0 && (
            <Animated.View entering={FadeInUp.delay(250).duration(220)} style={{ marginBottom: 16 }}>
              <Text style={{ color: colors.text, fontWeight: '700', fontSize: fontSizes.body, marginBottom: 10, marginLeft: 4 }}>
                {ttx("Top Topics")}
              </Text>
              <View style={{ backgroundColor: colors.surface, borderRadius: radius.lg, padding: 14, borderWidth: 1, borderColor: colors.border }}>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                  {wrap.top_topics.map((tag, i) => (
                    <View
                      key={tag}
                      style={{
                        paddingHorizontal: 12,
                        paddingVertical: 6,
                        borderRadius: radius.full,
                        backgroundColor: colors.accent + (i === 0 ? '44' : i === 1 ? '33' : '22'),
                        borderWidth: 1,
                        borderColor: colors.accent + '55',
                      }}
                    >
                      <Text style={{ color: colors.accent, fontWeight: '700', fontSize: fontSizes.small }}>{tag}</Text>
                    </View>
                  ))}
                </View>
              </View>
            </Animated.View>
          )}

          {/* Top echo */}
          {wrap.top_echo_prompt && (
            <Animated.View entering={FadeInUp.delay(300).duration(220)}>
              <Text style={{ color: colors.text, fontWeight: '700', fontSize: fontSizes.body, marginBottom: 10, marginLeft: 4 }}>
                {ttx("Most-loved post")}
              </Text>
              <AnimatedPressable
                onPress={() => wrap.top_echo_id && router.push(`/thread/${wrap.top_echo_id}`)}
                style={{
                  backgroundColor: colors.surface,
                  borderRadius: radius.lg,
                  padding: 16,
                  borderWidth: 1,
                  borderColor: colors.accent + '55',
                  borderLeftWidth: 4,
                  borderLeftColor: colors.accent,
                }}
                scaleValue={0.98}
                haptic="light"
              >
                <Text style={{ color: colors.accent, fontSize: fontSizes.caption, fontWeight: '700', letterSpacing: 0.5, marginBottom: 6 }}>
                  {ttx("YOUR HIT OF THE YEAR")}
                </Text>
                <Text style={{ color: colors.text, fontSize: fontSizes.body, lineHeight: 22, fontWeight: '600' }}>
                  {wrap.top_echo_prompt}
                </Text>
              </AnimatedPressable>
            </Animated.View>
          )}
        </ScrollView>
      )}
    </ResponsiveScreen>
  );
}

function StatCard({ icon, value, label }: { icon: React.ReactNode; value: number; label: string }) {
  const { colors, radius, fontSizes } = useTheme();
  return (
    <View
      style={{
        backgroundColor: colors.surface,
        borderRadius: radius.lg,
        padding: 14,
        borderWidth: 1,
        borderColor: colors.border,
        alignItems: 'center',
      }}
    >
      {icon}
      <Text style={{ color: colors.text, fontSize: 24, fontWeight: '800', marginTop: 4 }}>{value}</Text>
      <Text style={{ color: colors.textMuted, fontSize: fontSizes.caption, marginTop: 2, textAlign: 'center' }}>{label}</Text>
    </View>
  );
}

export default function YearInEchoScreen() { return <V2FeatureGuard flag="yearInEcho"><YearInEchoScreenInner /></V2FeatureGuard>; }
