import React, { useState } from 'react';
import { Pressable, View, Text } from 'react-native';
import { Image } from 'expo-image';
import { SealCheck } from 'phosphor-react-native';
import { useTheme } from '../../lib/ui/theme';
import { warmAvatarColor } from '../../lib/social/avatarPalette';
import { ttx } from '../../lib/i18n/i18n';
import { ZoomableImageViewer } from './ZoomableImageViewer';

interface ProfileAvatarProps {
  displayName: string;
  avatarColor: string;
  avatarUrl?: string;
  size?: number;
  showHalo?: boolean;
  isVerified?: boolean;
}

export function ProfileAvatar({
  displayName,
  avatarColor: rawAvatarColor,
  avatarUrl,
  size = 74,
  showHalo = true,
  isVerified = false,
}: ProfileAvatarProps) {
  const { colors } = useTheme();
  const avatarColor = warmAvatarColor(rawAvatarColor, displayName);
  const [imgError, setImgError] = useState(false);
  const [viewerOpen, setViewerOpen] = useState(false);
  const haloSize = size + 20;
  const ringSize = size + 8;
  const initial = (displayName || '?').charAt(0).toUpperCase();

  return (
    <View style={{ width: haloSize, height: haloSize, alignItems: 'center', justifyContent: 'center' }}>
      {showHalo && (
        <View
          style={{
            position: 'absolute',
            width: haloSize,
            height: haloSize,
            borderRadius: haloSize / 2,
            backgroundColor: avatarColor + '28',
          }}
        />
      )}
      <View
        style={{
          width: ringSize,
          height: ringSize,
          borderRadius: ringSize / 2,
          borderWidth: 2.5,
          borderColor: avatarColor,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        {avatarUrl && !imgError ? (
          <Pressable
            onPress={(event) => {
              event.stopPropagation?.();
              setViewerOpen(true);
            }}
            // This press opens the photo full screen. Without a label TalkBack announced it as just "button"
            // (the 104 dp avatar at the top of Profile, found in the Android walk of 2026-12-04). Role `button`
            // rather than `imagebutton`: react-native-web has no HTML role for the latter, and Echo ships on web.
            accessibilityRole="button"
            accessibilityLabel={displayName ? `${displayName}, ${ttx('Profile photo')}` : ttx('Profile photo')}
            accessibilityHint={ttx('Opens the photo full screen')}
            style={{ width: size, height: size, borderRadius: size / 2, overflow: 'hidden' }}
          >
            <Image
              source={{ uri: avatarUrl }}
              style={{
                width: size,
                height: size,
                borderRadius: size / 2,
              }}
              contentFit="cover"
              cachePolicy="memory-disk"
              transition={200}
              onError={() => setImgError(true)}
            />
          </Pressable>
        ) : (
          <View
            style={{
              width: size,
              height: size,
              borderRadius: size / 2,
              backgroundColor: avatarColor,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Text style={{ color: '#fff', fontSize: size * 0.43, fontWeight: '700' }} maxFontSizeMultiplier={1}>
              {initial}
            </Text>
          </View>
        )}
      </View>
      {isVerified && (
        <View style={{ position: 'absolute', bottom: 2, right: 2 }}>
          <SealCheck size={18} weight="fill" color={colors.accent} />
        </View>
      )}
      {avatarUrl && !imgError ? (
        <ZoomableImageViewer
          visible={viewerOpen}
          uris={[avatarUrl]}
          title={displayName}
          onClose={() => setViewerOpen(false)}
        />
      ) : null}
    </View>
  );
}
