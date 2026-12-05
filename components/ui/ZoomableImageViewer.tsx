import React from 'react';
import { ICON_SIZE } from '../../lib/ui/icons';
import { Modal, Pressable, Text, View, useWindowDimensions } from 'react-native';
import { Image } from 'expo-image';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { CaretLeft, CaretRight, DownloadSimple, X } from 'phosphor-react-native';
import { Gesture, GestureDetector, GestureHandlerRootView } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, useSharedValue, withSpring, withTiming } from 'react-native-reanimated';
import { saveMediaToDevice } from '../../lib/media/mediaDownload';
import { showToast } from './Toast';
import { photoLabel } from '../../lib/media/altText';

interface ZoomableImageViewerProps {
  visible: boolean;
  uris: string[];
  initialIndex?: number;
  title?: string;
  /**
   * Offer to save the image being viewed.
   *
   * Opt-in, and off by default, because this viewer is also used for avatars
   * and other chrome — only posted media the author permits saving should
   * carry the action. Callers pass the author's allowDownloads.
   */
  canDownload?: boolean;
  /** What each photo shows, by position. Read aloud by a screen reader; never drawn. */
  altTexts?: readonly (string | undefined)[];
  onClose: () => void;
}

export function ZoomableImageViewer({
  visible,
  uris,
  initialIndex = 0,
  title,
  canDownload = false,
  altTexts,
  onClose,
}: ZoomableImageViewerProps) {
  const insets = useSafeAreaInsets();
  const [index, setIndex] = React.useState(initialIndex);
  const [saving, setSaving] = React.useState(false);

  React.useEffect(() => {
    if (visible) setIndex(initialIndex);
  }, [initialIndex, visible]);

  const handleSave = React.useCallback(async () => {
    if (saving) return;
    setSaving(true);
    // currentUri, not uris[0]: with up to four photos on a post, the only
    // unambiguous thing to save is the one actually on screen.
    const result = await saveMediaToDevice(uris[Math.min(index, uris.length - 1)]);
    setSaving(false);
    if (!result.ok) showToast(result.reason);
  }, [saving, uris, index]);

  if (!uris.length) return null;

  const currentUri = uris[Math.min(index, uris.length - 1)];
  const canPrev = index > 0;
  const canNext = index < uris.length - 1;

  return (
    <Modal visible={visible} transparent animationType="fade" statusBarTranslucent onRequestClose={onClose}>
      {/* Solid: at 0.97 the screen under it showed through, so "Edit Profile"
          sat beside the viewer's own title and the form showed under the photo.
          A GestureHandlerRootView, not a View: on Android a Modal is its own native window, so the app's
          root view does not reach inside it and every gesture in here (pinch, drag, double-tap) was dead.
          iOS shares one hierarchy, which is why it only showed on Android. */}
      <GestureHandlerRootView style={{ flex: 1, backgroundColor: '#000000' }}>
        <View style={{
          position: 'absolute',
          top: insets.top + 10,
          left: 16,
          right: 16,
          zIndex: 20,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
        }}>
          <Pressable onPress={onClose} hitSlop={14} style={controlStyle} accessibilityRole="button" accessibilityLabel="Close photo">
            <X color="#fff" size={ICON_SIZE.md} weight="bold" />
          </Pressable>
          <View style={{ alignItems: 'center', flex: 1, paddingHorizontal: 12 }}>
            {title ? (
              <Text style={{ color: '#fff', fontSize: 13, fontWeight: '800' }} numberOfLines={1}>{title}</Text>
            ) : null}
            {uris.length > 1 ? (
              <Text style={{ color: 'rgba(255,255,255,0.6)', fontSize: 12, fontWeight: '700', marginTop: title ? 2 : 0 }}>
                {index + 1} / {uris.length}
              </Text>
            ) : null}
          </View>
          {canDownload ? (
            <Pressable
              onPress={handleSave}
              hitSlop={14}
              disabled={saving}
              accessibilityRole="button"
              accessibilityLabel={saving ? 'Saving photo' : 'Save photo to your device'}
              style={[controlStyle, { opacity: saving ? 0.5 : 1 }]}
            >
              <DownloadSimple color="#fff" size={ICON_SIZE.md} weight="bold" />
            </Pressable>
          ) : (
            <View style={{ width: 40 }} />
          )}
        </View>

        <ZoomableImage
          uri={currentUri}
          resetKey={currentUri}
          alt={photoLabel(altTexts?.[Math.min(index, uris.length - 1)], Math.min(index, uris.length - 1), uris.length)}
        />

        {uris.length > 1 ? (
          <>
            {canPrev ? (
              <Pressable
                onPress={() => setIndex(value => Math.max(0, value - 1))}
                hitSlop={12}
                accessibilityRole="button"
                accessibilityLabel="Previous photo"
                style={[controlStyle, { position: 'absolute', left: 14, top: '50%', zIndex: 15 }]}
              >
                <CaretLeft color="#fff" size={22} weight="bold" />
              </Pressable>
            ) : null}
            {canNext ? (
              <Pressable
                onPress={() => setIndex(value => Math.min(uris.length - 1, value + 1))}
                hitSlop={12}
                accessibilityRole="button"
                accessibilityLabel="Next photo"
                style={[controlStyle, { position: 'absolute', right: 14, top: '50%', zIndex: 15 }]}
              >
                <CaretRight color="#fff" size={22} weight="bold" />
              </Pressable>
            ) : null}
            <View style={{ position: 'absolute', bottom: insets.bottom + 28, left: 0, right: 0, flexDirection: 'row', justifyContent: 'center', gap: 7 }}>
              {uris.map((_, dotIndex) => (
                <Pressable key={dotIndex} onPress={() => setIndex(dotIndex)} hitSlop={8} accessibilityRole="button" accessibilityLabel={`Go to photo ${dotIndex + 1} of ${uris.length}`}>
                  <View style={{
                    width: dotIndex === index ? 20 : 7,
                    height: 7,
                    borderRadius: 4,
                    backgroundColor: dotIndex === index ? '#fff' : 'rgba(255,255,255,0.35)',
                  }} />
                </Pressable>
              ))}
            </View>
          </>
        ) : null}
      </GestureHandlerRootView>
    </Modal>
  );
}

function ZoomableImage({ uri, resetKey, alt }: { uri: string; resetKey: string; alt: string }) {
  const { width, height } = useWindowDimensions();
  const scale = useSharedValue(1);
  const savedScale = useSharedValue(1);
  const translateX = useSharedValue(0);
  const translateY = useSharedValue(0);
  const savedX = useSharedValue(0);
  const savedY = useSharedValue(0);

  React.useEffect(() => {
    scale.value = 1;
    savedScale.value = 1;
    translateX.value = 0;
    translateY.value = 0;
    savedX.value = 0;
    savedY.value = 0;
  }, [resetKey, savedScale, savedX, savedY, scale, translateX, translateY]);

  const reset = () => {
    'worklet';
    scale.value = withSpring(1);
    savedScale.value = 1;
    translateX.value = withSpring(0);
    translateY.value = withSpring(0);
    savedX.value = 0;
    savedY.value = 0;
  };

  const pinch = Gesture.Pinch()
    .onUpdate(event => {
      const nextScale = Math.max(1, Math.min(savedScale.value * event.scale, 4));
      scale.value = nextScale;
    })
    .onEnd(() => {
      if (scale.value <= 1.02) {
        reset();
      } else {
        savedScale.value = scale.value;
      }
    });

  const pan = Gesture.Pan()
    .onUpdate(event => {
      if (scale.value <= 1) return;
      translateX.value = savedX.value + event.translationX;
      translateY.value = savedY.value + event.translationY;
    })
    .onEnd(() => {
      if (scale.value <= 1.02) {
        reset();
        return;
      }
      savedX.value = translateX.value;
      savedY.value = translateY.value;
    });

  const doubleTap = Gesture.Tap()
    .numberOfTaps(2)
    .onEnd(() => {
      if (scale.value > 1.05) {
        reset();
        return;
      }
      scale.value = withTiming(2.4, { duration: 180 });
      savedScale.value = 2.4;
    });

  const gesture = Gesture.Simultaneous(pinch, pan, doubleTap);
  const animatedStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: translateX.value },
      { translateY: translateY.value },
      { scale: scale.value },
    ],
  }));

  return (
    <GestureDetector gesture={gesture}>
      <Animated.View style={[{ flex: 1, alignItems: 'center', justifyContent: 'center' }, animatedStyle]}>
        <Image
          source={{ uri }}
          style={{ width, height: height * 0.82 }}
          contentFit="contain"
          cachePolicy="memory-disk"
          accessible
          accessibilityRole="image"
          accessibilityLabel={alt}
        />
      </Animated.View>
    </GestureDetector>
  );
}

const controlStyle = {
  width: 40,
  height: 40,
  borderRadius: 20,
  backgroundColor: 'rgba(255,255,255,0.13)',
  alignItems: 'center' as const,
  justifyContent: 'center' as const,
};
