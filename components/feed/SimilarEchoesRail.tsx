import React from 'react';
import { View, Text, Pressable, ScrollView, StyleSheet, ActivityIndicator } from 'react-native';
import { useRouter } from 'expo-router';
import { Image } from 'expo-image';
import { GitBranch, Play } from 'phosphor-react-native';
import { useVideoPoster } from '../../lib/media/videoPoster';
import { videoContentKind } from '../../lib/media/videoMedia';
import { useSimilarEchoes } from '../../hooks/useFeed';
import { isSupabaseRemote } from '../../lib/core/remoteConfig';
import { feedbackHaptic } from '../../lib/ui/accentDesign';
import { useAppStore } from '../../store/useAppStore';
import { useTheme } from '../../lib/ui/theme';
import { ttx } from '../../lib/i18n/i18n';
import { countLabel } from '../../lib/ui/a11yCount';

interface SimilarEchoesRailProps {
  echoId: string;
  limit?: number;
}

/**
 * Horizontal rail that surfaces semantically-similar echoes (pgvector
 * cosine distance) under the current thread. Powers the "more like this"
 * discovery loop — meaningful even when the author has no other followers.
 */
export function SimilarEchoesRail({ echoId, limit = 8 }: SimilarEchoesRailProps) {
  const router = useRouter();
  const { colors } = useTheme();
  const hapticEnabled = useAppStore(s => s.hapticEnabled);
  const remote = isSupabaseRemote();
  const { data, isLoading } = useSimilarEchoes(echoId, limit);

  if (!remote) return null;
  if (!isLoading && (!data || data.length === 0)) return null;

  return (
    <View style={{ marginTop: 22, marginBottom: 8 }}>
      <Text style={[styles.headingText, { color: colors.textMuted }]}>{ttx("Similar conversations")}</Text>

      {isLoading ? (
        <View style={styles.loadingWrap}>
          <ActivityIndicator size="small" color={colors.textMuted} />
        </View>
      ) : (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={{ paddingHorizontal: 16, gap: 12 }}
          decelerationRate="fast"
        >
          {(data ?? []).map(item => {
            // A plain post has no editorial title and no response, so title
            // and preview both fell back to the prompt and the card (and the
            // screen reader) said the same thing twice.
            const title = item.editorialTitle || item.prompt;
            const preview = [item.response, item.prompt].find(text => !!text && text !== title);
            return (
            <Pressable
              key={item.id}
              onPress={() => {
                if (hapticEnabled) void feedbackHaptic('tap');
                router.push({ pathname: '/thread/[id]', params: { id: item.id } });
              }}
              accessibilityRole="button"
            >
              {/* Layout on an inner View: box props on a Pressable drop out in release builds. */}
              <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
              <Text style={[styles.author, { color: colors.textMuted }]} numberOfLines={1}>
                @{item.username}
              </Text>
              {title ? (
                <Text style={[styles.title, { color: colors.text }]} numberOfLines={3}>
                  {title}
                </Text>
              ) : (
                // An uncaptioned photo or video has no words to show; the card showed a blank
                // middle (and before that the 'Photo post' placeholder). Show the media instead.
                <UncaptionedMedia id={item.id} photo={item.mediaUris?.[0]} clip={item.videoUri} />
              )}
              {preview ? (
                <Text style={[styles.preview, { color: colors.textSecondary }]} numberOfLines={3}>
                  {preview}
                </Text>
              ) : null}
              <View style={styles.statsRow}>
                <Text style={[styles.stat, { color: colors.textMuted }]}>{countLabel(item.likes, ttx('like'), ttx('likes'))}</Text>
                {(item.remixCount ?? 0) > 0 && (
                  <View style={styles.remixChip}>
                    <GitBranch color={colors.textMuted} size={11} />
                    <Text style={[styles.remixChipText, { color: colors.textMuted }]}>{item.remixCount}</Text>
                  </View>
                )}
              </View>
              </View>
            </Pressable>
            );
          })}
        </ScrollView>
      )}
    </View>
  );
}

/**
 * The picture of a post with no caption: its first photo, or a frame of its clip (as the feed's
 * video tile reads one, lib/media/videoPoster.ts), or, while that loads or when the clip gives
 * none (an HLS playlist has no frame to read), a dark tile with a play mark so the card still
 * says what it is. Its own component because the frame comes from a hook.
 */
function UncaptionedMedia({ id, photo, clip }: { id: string; photo?: string; clip?: string }) {
  const { colors } = useTheme();
  const frameSource = !photo && clip && videoContentKind(clip) !== 'hls' ? clip : undefined;
  const poster = useVideoPoster(frameSource);
  if (photo) {
    return (
      <Image
        source={{ uri: photo }}
        style={[styles.thumb, { backgroundColor: colors.surfaceHover }]}
        contentFit="cover"
        recyclingKey={id}
        accessible={false}
      />
    );
  }
  if (!clip) return null;
  return (
    <View style={[styles.thumb, styles.videoThumb]} accessible={false}>
      {poster ? <Image source={poster} style={StyleSheet.absoluteFill} contentFit="cover" recyclingKey={id} /> : null}
      <View style={styles.playMark}>
        <Play color="#fff" size={14} weight="fill" />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  videoThumb: {
    backgroundColor: '#0B0B0F',
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  playMark: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(0,0,0,0.5)',
  },
  loadingWrap: {
    paddingVertical: 24,
    alignItems: 'center',
  },
  headingText: {
    fontSize: 13,
    fontWeight: '700',
    paddingHorizontal: 16,
    marginBottom: 10,
  },
  card: {
    width: 220,
    minHeight: 156,
    padding: 14,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
  },
  author: {
    fontWeight: '600',
    fontSize: 11,
    marginBottom: 6,
  },
  title: {
    fontWeight: '700',
    fontSize: 15,
    lineHeight: 19,
    marginBottom: 6,
  },
  thumb: {
    height: 84,
    borderRadius: 10,
    marginBottom: 6,
  },
  preview: {
    fontSize: 12,
    lineHeight: 17,
  },
  statsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 12,
  },
  stat: {
    fontSize: 12,
    fontWeight: '600',
  },
  remixChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  remixChipText: {
    fontWeight: '700',
    fontSize: 11,
    fontVariant: ['tabular-nums'],
  },
});
