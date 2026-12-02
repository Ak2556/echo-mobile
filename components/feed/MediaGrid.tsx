import React, { useCallback, useState } from 'react';
import { ICON_SIZE } from '../../lib/ui/icons';
import {
  View, Pressable, Text, StyleSheet, FlatList, useWindowDimensions,
  type NativeScrollEvent, type NativeSyntheticEvent, type StyleProp, type ViewStyle,
} from 'react-native';
import { Image } from 'expo-image';
import { ImageSquare, MagnifyingGlassPlus } from 'phosphor-react-native';
import { useTheme } from '../../lib/ui/theme';
import { ZoomableImageViewer } from '../ui/ZoomableImageViewer';
import { MEDIA_FADE_MS, mediaPlaceholderTint } from './mediaPlaceholder';
import { carouselPage, isTabletPortrait, knownPhotoAspect, PHONE_MEDIA_HEIGHT, PHOTO_CROP_POSITION, rememberPhotoAspect, singlePhotoFrame } from '../../lib/media/mediaFrame';
import { useDataSaverPhoto } from '../../lib/media/dataSaverImages';
import { useAppStore } from '../../store/useAppStore';
import { ttx } from '../../lib/i18n/i18n';
import { useA11ySignals } from '../../lib/ui/a11ySignals';
import { photoLabel } from '../../lib/media/altText';
import { useEchoAltTexts } from '../../hooks/queries/useEchoAltTexts';

interface MediaGridProps {
  uris: string[];
  /** Fill this exact height instead of the default aspect heights (e.g. the
   *  full-bleed hero card). Multi-image grids split it across their rows. */
  height?: number;
  /** Whether the author permits their media to be saved to a device. */
  allowDownloads?: boolean;
  /** The post these photos belong to, so a screen reader can be told what they show. */
  echoId?: string;
}

/**
 * Every image in the grid, so the loading props are declared once.
 *
 * They were repeated across six call sites, which is how `recyclingKey` came to
 * be missing from all of them: a prop added to one branch is not added to the
 * other five. The three that matter are invisible until they are wrong —
 * without `recyclingKey` a recycled row shows the previous post's photo until
 * the new one decodes, and without a tint and a `transition` the image pops in
 * against grey.
 */
function GridImage({ uri, onSize }: { uri: string; onSize?: (width: number, height: number) => void }) {
  const dataSaver = useAppStore(s => s.dataSaver);
  const { held, load } = useDataSaverPhoto(uri, dataSaver);
  // Data Saver: nothing is downloaded until the person asks for this photo.
  if (held) return <HeldPhoto uri={uri} onLoad={load} />;
  return (
    <Image
      source={{ uri }}
      style={{ width: '100%', height: '100%', backgroundColor: mediaPlaceholderTint(uri) }}
      contentFit="cover"
      // Upper-third crop, so a portrait photo keeps the face rather than the chest.
      contentPosition={PHOTO_CROP_POSITION}
      onLoad={onSize ? e => onSize(e.source.width, e.source.height) : undefined}
      cachePolicy="memory-disk"
      // Ties the decoded bitmap to this URI rather than to the recycled view,
      // so a cell that scrolls back into place cannot briefly show its
      // predecessor.
      recyclingKey={uri}
      transition={MEDIA_FADE_MS}
    />
  );
}

/**
 * The tile a photo shows under Data Saver. A tap loads it in place; a second
 * tap opens the viewer. It is a Pressable of its own so the first tap is not
 * taken by the card around it.
 */
function HeldPhoto({ uri, onLoad }: { uri: string; onLoad: () => void }) {
  return (
    <Pressable
      onPress={onLoad}
      accessibilityRole="button"
      accessibilityLabel={ttx('Load photo')}
      style={{ width: '100%', height: '100%', backgroundColor: mediaPlaceholderTint(uri), alignItems: 'center', justifyContent: 'center', gap: 6 }}
    >
      <ImageSquare color="rgba(255,255,255,0.85)" size={26} weight="duotone" />
      <Text style={{ color: 'rgba(255,255,255,0.9)', fontSize: 13, fontWeight: '600' }}>{ttx('Tap to load photo')}</Text>
      <Text style={{ color: 'rgba(255,255,255,0.7)', fontSize: 11 }}>{ttx('Data Saver is on')}</Text>
    </Pressable>
  );
}

export { isTabletPortrait };

/**
 * The photos of a post. While a screen reader is running the photos' descriptions
 * are fetched and read; for everyone else this renders the grid directly and asks
 * for nothing.
 */
export function MediaGrid(props: MediaGridProps) {
  const { screenReaderEnabled } = useA11ySignals();
  return screenReaderEnabled && props.echoId ? <MediaGridWithAlt {...props} /> : <MediaGridView {...props} />;
}

function MediaGridWithAlt(props: MediaGridProps) {
  const alts = useEchoAltTexts(props.echoId);
  return <MediaGridView {...props} alts={alts} />;
}

function MediaGridView({ uris, height, allowDownloads = false, alts }: MediaGridProps & { alts?: string[] }) {
  const { radius } = useTheme();
  const { width: winW, height: winH } = useWindowDimensions();
  const [viewerIndex, setViewerIndex] = useState<number | null>(null);
  const count = uris.length;

  const open = (idx: number) => setViewerIndex(idx);
  // What a screen reader says for each photo: the author's description when there is
  // one, otherwise at least which photo of how many.
  const label = (idx: number) => photoLabel(alts?.[idx], idx, count, ttx('Photo'));
  const photoProps = (idx: number) => ({
    accessibilityRole: 'imagebutton' as const,
    accessibilityLabel: label(idx),
    accessibilityHint: ttx('Opens the photo full screen'),
  });
  const close = () => setViewerIndex(null);

  // A single photo takes its own shape once it has loaded. Keyed by URI, so a
  // recycled cell never keeps the previous post's shape.
  const [loaded, setLoaded] = useState<{ uri: string; aspect: number } | null>(null);
  const singleAspect = loaded && loaded.uri === uris[0] ? loaded.aspect : knownPhotoAspect(uris[0]);
  const learnSize = (width: number, height: number) => {
    const uri = uris[0];
    const aspect = rememberPhotoAspect(uri, width, height);
    if (aspect !== undefined && (loaded?.uri !== uri || loaded.aspect !== aspect)) setLoaded({ uri, aspect });
  };

  // One frame for one photo or many: the first photo's own shape once it has loaded
  // (or the fixed height before), a requested height when the card asks for one.
  const frame = height ? { height } : singlePhotoFrame(winW, winH, singleAspect);
  const frameStyle = [{ borderRadius: height ? 0 : radius.card, overflow: 'hidden' as const }, frame];

  return (
    <>
      {/* 1 image */}
      {count === 1 && (
        <Pressable {...photoProps(0)} onPress={() => open(0)} style={frameStyle}>
          <GridImage uri={uris[0]} onSize={height ? undefined : learnSize} />
          <ZoomHint />
        </Pressable>
      )}

      {/* 2 or more: one photo at a time, swiped sideways. */}
      {count >= 2 && (
        <PhotoCarousel
          uris={uris}
          frameStyle={frameStyle}
          fallbackHeight={height ?? PHONE_MEDIA_HEIGHT}
          onSize={height ? undefined : learnSize}
          onOpen={open}
          photoProps={photoProps}
        />
      )}

      <ZoomableImageViewer
        visible={viewerIndex !== null}
        uris={uris}
        initialIndex={viewerIndex ?? 0}
        canDownload={allowDownloads}
        altTexts={alts}
        onClose={close}
      />
    </>
  );
}

/**
 * Two or more photos, one at a time, swiped sideways, with a counter and dots as in
 * any photo app. It replaced a tile collage that drew at most four photos and hid
 * the rest behind "+N", so a post of six could not be browsed from the feed.
 *
 * The page size is the frame's own laid-out size. Until that is measured the pages
 * use the window width and the fallback height, which is also what renders where
 * layout events do not fire (the test renderer). The list is windowed so a post of
 * six does not decode six photos before anyone has swiped.
 */
function PhotoCarousel({ uris, frameStyle, fallbackHeight, onSize, onOpen, photoProps }: {
  uris: string[];
  frameStyle: StyleProp<ViewStyle>;
  fallbackHeight: number;
  onSize?: (width: number, height: number) => void;
  onOpen: (index: number) => void;
  photoProps: (index: number) => { accessibilityRole: 'imagebutton'; accessibilityLabel: string; accessibilityHint: string };
}) {
  const { width: winW } = useWindowDimensions();
  const [box, setBox] = useState<{ w: number; h: number } | null>(null);
  const [page, setPage] = useState(0);
  const count = uris.length;
  const w = box?.w ?? winW;
  const h = box?.h ?? fallbackHeight;

  const onScroll = useCallback((e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const next = carouselPage(e.nativeEvent.contentOffset.x, w, count);
    setPage(prev => (prev === next ? prev : next));
  }, [w, count]);

  return (
    <View
      style={frameStyle}
      onLayout={e => {
        const { width, height } = e.nativeEvent.layout;
        setBox(prev => (prev && prev.w === width && prev.h === height ? prev : { w: width, h: height }));
      }}
    >
      <FlatList
        // A new width (first measure, rotation) remounts the list at the photo on show.
        key={w}
        data={uris}
        horizontal
        pagingEnabled
        showsHorizontalScrollIndicator={false}
        overScrollMode="never"
        decelerationRate="fast"
        keyExtractor={(uri, i) => `${i}:${uri}`}
        getItemLayout={(_, i) => ({ length: w, offset: w * i, index: i })}
        initialScrollIndex={page}
        initialNumToRender={2}
        windowSize={3}
        maxToRenderPerBatch={2}
        // Android's clipped-subview detaching (on by default) pulled the off-screen second
        // page out at mount, and its image never drew after it came back. The list already
        // renders only the pages near the one on show, and a post has at most six.
        removeClippedSubviews={false}
        onScroll={onScroll}
        scrollEventThrottle={16}
        style={{ width: w, height: h }}
        renderItem={({ item, index }) => (
          <Pressable {...photoProps(index)} onPress={() => onOpen(index)} style={{ width: w, height: h }}>
            <GridImage uri={item} onSize={index === 0 ? onSize : undefined} />
          </Pressable>
        )}
      />
      {/* Counter and dots are decoration for sighted people; each photo already says "Photo 2 of 5". */}
      <View
        pointerEvents="none"
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={styles.counter}
      >
        <Text style={styles.counterText}>{page + 1}/{count}</Text>
      </View>
      <View
        pointerEvents="none"
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={styles.dotsHost}
      >
        <View style={styles.dotsPill}>
          {uris.map((uri, i) => (
            <View key={`${i}:${uri}`} style={[styles.dot, i === page && styles.dotActive]} />
          ))}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  counter: {
    position: 'absolute', top: 10, right: 10,
    backgroundColor: 'rgba(0,0,0,0.55)', borderRadius: 12,
    paddingHorizontal: 9, paddingVertical: 3,
  },
  counterText: { color: '#fff', fontSize: 12, fontWeight: '600', fontVariant: ['tabular-nums'] },
  dotsHost: { position: 'absolute', bottom: 10, left: 0, right: 0, alignItems: 'center' },
  dotsPill: {
    flexDirection: 'row', alignItems: 'center', gap: 5,
    backgroundColor: 'rgba(0,0,0,0.35)', borderRadius: 10,
    paddingHorizontal: 8, paddingVertical: 5,
  },
  dot: { width: 6, height: 6, borderRadius: 3, backgroundColor: 'rgba(255,255,255,0.5)' },
  dotActive: { backgroundColor: '#fff' },
});

function ZoomHint() {
  return (
    <View style={{ position: 'absolute', bottom: 8, right: 8, backgroundColor: 'rgba(0,0,0,0.45)', borderRadius: 12, padding: 5 }}>
      <MagnifyingGlassPlus color="#fff" size={ICON_SIZE.xs} />
    </View>
  );
}
