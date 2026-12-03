import React from 'react';
import { View, Text, Pressable } from 'react-native';
import { Image } from 'expo-image';
import { MusicNote, SpotifyLogo } from 'phosphor-react-native';
import { useTheme } from '../../lib/ui/theme';
import { ttx } from '../../lib/i18n/i18n';
import { SPOTIFY_GREEN, songLine, spotifyTrackId, spotifyTrackUrl } from '../../lib/media/spotifyLink';
import { useSpotifyCover } from '../../lib/media/spotifyCover';
import { openExternalUrl } from '../../lib/routing/openExternalUrl';

type Props = {
  title: string;
  artist?: string;
  /** The stored link. Opened only as a rebuilt open.spotify.com track link. */
  url?: string;
  /** Cover the caller already has (the composer's search result). */
  coverUrl?: string;
};

/**
 * The song on a post. Spotify does not allow its audio over a post, so the song
 * is shown the way its design guidelines ask for linked content: uncropped cover
 * art, the Spotify logo, and "Listen on Spotify" opening the track there (the
 * web link hands off to the app where it is installed). A song with no Spotify
 * link shows title and artist only and does nothing on tap.
 */
export function MusicSticker({ title, artist, url, coverUrl }: Props) {
  const { colors, fontSizes } = useTheme();
  const trackId = spotifyTrackId(url);
  const link = trackId ? spotifyTrackUrl(trackId) : null;
  const cover = useSpotifyCover(trackId, coverUrl);
  const line = songLine(title, artist);
  const listen = ttx('Listen on Spotify');

  return (
    // The row's layout lives on the inner View: a style function on Pressable
    // loses flex props in release builds (see MusicPicker's song rows).
    <Pressable
      onPress={link ? (e) => { e.stopPropagation?.(); void openExternalUrl(link); } : undefined}
      disabled={!link}
      accessibilityRole={link ? 'link' : 'text'}
      accessibilityLabel={link ? `${line}. ${listen}` : line}
      hitSlop={4}
    >
      {({ pressed }) => (
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 10,
            minHeight: 52,
            paddingVertical: 6,
            paddingLeft: 6,
            paddingRight: 10,
            borderRadius: 12,
            backgroundColor: colors.surfaceHover,
            opacity: pressed ? 0.75 : 1,
          }}
        >
          <View style={{ width: 40, height: 40, borderRadius: 4, overflow: 'hidden', alignItems: 'center', justifyContent: 'center', backgroundColor: colors.surface }}>
            {cover
              ? <Image source={{ uri: cover }} style={{ width: 40, height: 40 }} contentFit="contain" accessibilityIgnoresInvertColors />
              : <MusicNote color={colors.textSecondary} size={18} weight="fill" />}
          </View>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={{ color: colors.text, fontSize: fontSizes.small, fontWeight: '600' }} numberOfLines={1}>{title}</Text>
            {!!artist && (
              <Text style={{ color: colors.textSecondary, fontSize: fontSizes.caption, marginTop: 1 }} numberOfLines={1}>{artist}</Text>
            )}
          </View>
          {link && (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5, flexShrink: 0 }}>
              <SpotifyLogo color={SPOTIFY_GREEN} size={20} weight="fill" />
              <Text style={{ color: colors.text, fontSize: fontSizes.caption, fontWeight: '700', letterSpacing: 0.4 }}>
                {listen.toUpperCase()}
              </Text>
            </View>
          )}
        </View>
      )}
    </Pressable>
  );
}
