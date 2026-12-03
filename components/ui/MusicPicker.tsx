import React, { useState, useEffect, useRef } from 'react';
import { ICON_SIZE } from '../../lib/ui/icons';
import { View, Text, Modal, Pressable, FlatList, StyleSheet, TextInput, ActivityIndicator } from 'react-native';
import { X, MagnifyingGlass, MusicNote, WarningCircle, SpotifyLogo } from 'phosphor-react-native';
import { useTheme } from '../../lib/ui/theme';
import { searchSpotify, SpotifyTrack } from '../../lib/mini-apps/spotify';
import { SPOTIFY_GREEN, songLine, spotifyTrackId, spotifyTrackUrl } from '../../lib/media/spotifyLink';
import { fetchSpotifyOEmbed } from '../../lib/media/spotifyCover';
import { Image } from 'expo-image';
import { ttx } from '../../lib/i18n/i18n';

export interface Song {
  title: string;
  artist: string;
  url: string;
  /** Album art, shown on the composer's music card. */
  coverArt?: string;
}

/** The one song a pasted Spotify link points at, or none when Spotify does not know it. */
async function trackFromLink(trackId: string): Promise<SpotifyTrack[]> {
  const info = await fetchSpotifyOEmbed(trackId);
  if (!info?.title) return [];
  return [{ id: trackId, title: info.title, artist: '', url: spotifyTrackUrl(trackId), coverArt: info.cover ?? '' }];
}

interface MusicPickerProps {
  visible: boolean;
  onClose: () => void;
  onSelect: (song: Song) => void;
}

export function MusicPickerModal({ visible, onClose, onSelect }: MusicPickerProps) {
  const { colors, fontSizes, font } = useTheme();
  const [query, setQuery] = useState('');
  const [tracks, setTracks] = useState<SpotifyTrack[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  // Each search gets a number; only the latest may write results. A slow
  // earlier search used to land after a newer one and replace its results.
  const searchSeq = useRef(0);

  // No default search. It used to search "Top Hits" on every open: a text
  // search presented as trending, which spent the person's search budget each
  // time and replaced whatever they had found before.
  useEffect(() => {
    if (!visible) return;
    const seq = ++searchSeq.current;
    const timeoutId = setTimeout(async () => {
      if (!query.trim()) {
        setTracks([]);
        setError('');
        setLoading(false);
        return;
      }
      setLoading(true);
      setError('');
      try {
        // A pasted Spotify song link needs no search: oEmbed names it. This also
        // keeps adding a song possible when the search API is refused.
        const linkedId = spotifyTrackId(query);
        const results = linkedId ? await trackFromLink(linkedId) : await searchSpotify(query);
        if (seq === searchSeq.current) setTracks(results);
      } catch {
        // The raw message was shown before ("Edge Function returned a non-2xx
        // status code"). The cause is logged server-side; people need to know
        // it is not them and what to do.
        if (seq === searchSeq.current) setError(ttx("Music search isn't working right now. You can paste a Spotify song link instead."));
      } finally {
        if (seq === searchSeq.current) setLoading(false);
      }
    }, 500); // 500ms debounce
    return () => clearTimeout(timeoutId);
  }, [query, visible]);

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={[styles.overlay, { backgroundColor: 'rgba(0,0,0,0.6)' }]}>
        <View style={[styles.content, { backgroundColor: colors.surface, borderColor: colors.border }]}>
          <View style={[styles.handle, { backgroundColor: colors.border }]} />
          <View style={styles.header}>
            <View>
              <Text style={[font.bodyBold, { color: colors.text, fontSize: fontSizes.title }]}>{ttx("Add music")}</Text>
              {/* Spotify's metadata and covers are shown with its logo (Developer Policy II.4). */}
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: 2 }}>
                <SpotifyLogo color={SPOTIFY_GREEN} size={14} weight="fill" />
                <Text style={{ color: colors.textMuted, fontSize: fontSizes.caption }}>{ttx("Search by Spotify")}</Text>
              </View>
            </View>
            <Pressable onPress={onClose} hitSlop={10} accessibilityRole="button" accessibilityLabel={ttx("Close")}>
              <X color={colors.textSecondary} size={ICON_SIZE.md} />
            </Pressable>
          </View>

          <View style={[styles.searchContainer, { backgroundColor: colors.surfaceHover, borderColor: colors.border }]}>
            <MagnifyingGlass color={colors.textMuted} size={ICON_SIZE.md} />
            <TextInput
              value={query}
              onChangeText={setQuery}
              placeholder={ttx("Search songs or artists")}
              placeholderTextColor={colors.textMuted}
              style={[styles.searchInput, { color: colors.text, fontSize: fontSizes.body }]}
              autoCapitalize="none"
              autoCorrect={false}
            />
          </View>
          
          {loading ? (
            <View style={{ padding: 40, alignItems: 'center' }}>
              <ActivityIndicator color={colors.accent} />
            </View>
          ) : error ? (
            <View style={{ paddingVertical: 36, paddingHorizontal: 24, alignItems: 'center', gap: 10 }}>
              <WarningCircle color={colors.textMuted} size={ICON_SIZE.xl} />
              <Text style={{ color: colors.textSecondary, textAlign: 'center', fontSize: fontSizes.small, lineHeight: 20 }}>{error}</Text>
            </View>
          ) : !query.trim() ? (
            <View style={{ paddingVertical: 36, paddingHorizontal: 24, alignItems: 'center', gap: 10 }}>
              <MusicNote color={colors.textMuted} size={ICON_SIZE.xl} />
              <Text style={{ color: colors.textSecondary, textAlign: 'center', fontSize: fontSizes.small, lineHeight: 20 }}>{ttx("Search for a song or artist, or paste a Spotify song link. It shows on your post with a link to Spotify.")}</Text>
            </View>
          ) : tracks.length === 0 ? (
            <View style={{ paddingVertical: 36, alignItems: 'center' }}>
              <Text style={{ color: colors.textMuted, fontSize: fontSizes.small }}>{ttx("No songs match that search")}</Text>
            </View>
          ) : (
            <FlatList
              data={tracks}
              keyExtractor={(item) => item.id}
              showsVerticalScrollIndicator={false}
              // With the keyboard up, the first tap on a song only closed the keyboard.
              keyboardShouldPersistTaps="handled"
              renderItem={({ item }) => (
                // A style function on Pressable loses flex props in release
                // builds, which stacked cover, title and artist vertically.
                <Pressable
                  // The link is rebuilt from the track id. The search's own `url`
                  // was a preview MP3 when Spotify still sent one: not a link to
                  // the song, and not allowed to play over a post anyway.
                  onPress={() => onSelect({ title: item.title, artist: item.artist, url: spotifyTrackUrl(item.id) ?? '', coverArt: item.coverArt || undefined })}
                  accessibilityRole="button"
                  accessibilityLabel={songLine(item.title, item.artist)}
                >
                  {({ pressed }) => (
                  <View style={[styles.songItem, { backgroundColor: pressed ? colors.surfaceHover : 'transparent', borderBottomColor: colors.border }]}>
                  <View style={[styles.iconContainer, { backgroundColor: colors.surface }]}>
                    {item.coverArt ? (
                      <Image source={{ uri: item.coverArt }} style={{ width: '100%', height: '100%', borderRadius: 8 }} />
                    ) : (
                      <MusicNote color={colors.accent} size={ICON_SIZE.md} weight="fill" />
                    )}
                  </View>
                  <View style={styles.songTextContainer}>
                    <Text style={[font.bodySemibold, { color: colors.text, fontSize: fontSizes.body }]} numberOfLines={1}>{item.title}</Text>
                    {!!item.artist && <Text style={{ color: colors.textMuted, fontSize: fontSizes.caption }} numberOfLines={1}>{item.artist}</Text>}
                  </View>
                  </View>
                  )}
                </Pressable>
              )}
            />
          )}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  content: {
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 32,
    maxHeight: '80%',
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    borderWidth: StyleSheet.hairlineWidth,
  },
  handle: {
    alignSelf: 'center',
    width: 36,
    height: 4,
    borderRadius: 2,
    marginBottom: 12,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 16,
  },
  songItem: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 10,
    paddingHorizontal: 4,
    borderRadius: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  iconContainer: {
    width: 44,
    height: 44,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  songTextContainer: {
    flex: 1,
  },
  searchContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    borderRadius: 12,
    borderWidth: 1,
    marginBottom: 16,
    height: 44,
  },
  searchInput: {
    flex: 1,
    marginLeft: 8,
    height: '100%',
  }
});
