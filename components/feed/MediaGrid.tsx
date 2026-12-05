import React, { useMemo, useState } from 'react';
import { ICON_SIZE } from '../../lib/ui/icons';
import {
  View, Pressable, Text, ScrollView, useWindowDimensions,
  type LayoutChangeEvent, type NativeScrollEvent, type NativeSyntheticEvent,
} from 'react-native';
import { Image } from 'expo-image';
import { ArrowClockwise, ImageSquare, MagnifyingGlassPlus } from 'phosphor-react-native';
import { useTheme } from '../../lib/ui/theme';
import { ZoomableImageViewer } from '../ui/ZoomableImageViewer';
import { MEDIA_FADE_MS, mediaPlaceholderTint } from './mediaPlaceholder';
import { isTabletPortrait, knownPhotoAspect, rememberPhotoAspect, singlePhotoFrame } from '../../lib/media/mediaFrame';
import { STAGE } from '../../lib/ui/fixedColors';
import { useDataSaverPhoto } from '../../lib/media/dataSaverImages';
import { usePhotoRetry } from '../../lib/media/usePhotoRetry';
import { useAppStore } from '../../store/useAppStore';
import { ttx } from '../../lib/i18n/i18n';
import { useA11ySignals } from '../../lib/ui/a11ySignals';
import { photoLabel } from '../../lib/media/altText';
import { isPhotoCarousel, pageIndexFromOffset, shouldLoadPage } from '../../lib/media/carouselPage';
import { useEchoAltTexts } from '../../hooks/queries/useEchoAltTexts';
import type { MediaItem } from '../../types';
import { VideoTile } from './VideoTile';

interface MediaGridProps {
  /** The photos. For a post that also has a video, just the photos: see `items`. */
  uris: string[];
  /**
   * Set when the post mixes photos and a video: every page in display order. The
   * carousel then shows them all, a video page being a still frame with a play
   * button (never a player) that calls `onOpenVideo`.
   */
  items?: MediaItem[];
  /** Opens a video page's clip; the card sends it to the Watch tab. */
  onOpenVideo?: (uri: string) => void;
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
function GridImage({ uri, onSize, priority }: {
  uri: string;
  onSize?: (width: number, height: number) => void;
  /** Which of the downloads waiting for a turn goes first; the page on screen is high, its neighbours low. */
  priority?: 'low' | 'normal' | 'high';
}) {
  const dataSaver = useAppStore(s => s.dataSaver);
  const { held, load } = useDataSaverPhoto(uri, dataSaver);
  // expo-image asks once and leaves a failed photo as its background tint for good; this asks again.
  const retry = usePhotoRetry(uri);
  // The tint is what a photo loads against. Once it is in, anything the photo does not cover (a page
  // of another shape than the frame, a very tall or wide shot) is black, as behind the viewer.
  const [loadedUri, setLoadedUri] = useState<string | null>(null);
  // Data Saver: nothing is downloaded until the person asks for this photo.
  if (held) return <HeldPhoto uri={uri} onLoad={load} />;
  if (retry.failed) return <FailedPhoto uri={uri} onRetry={retry.retry} />;
  return (
    <Image
      // A retry is a new view, hence a new request: the same view told the same source would not ask again.
      key={retry.generation}
      source={{ uri }}
      style={{ width: '100%', height: '100%', backgroundColor: loadedUri === uri ? STAGE : mediaPlaceholderTint(uri) }}
      // The whole photo, in the shape it was uploaded. The frame takes the photo's own shape
      // (see singlePhotoFrame), so an ordinary photo fills it; one outside the frame's limits, or a
      // later page of a carousel that is a different shape from the first, sits inside it centred
      // with black either side. It used to be `cover`, which cut those photos down to the frame.
      contentFit="contain"
      onLoad={e => { setLoadedUri(uri); retry.onLoad(); onSize?.(e.source.width, e.source.height); }}
      onError={retry.onError}
      priority={priority}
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

/**
 * The tile a photo shows once its downloads have failed and the quiet retries are used up. A tap asks
 * again, and so does the connection coming back. It is a Pressable of its own, like HeldPhoto, so the
 * tap is not taken by the card around it.
 */
function FailedPhoto({ uri, onRetry }: { uri: string; onRetry: () => void }) {
  return (
    <Pressable
      onPress={onRetry}
      accessibilityRole="button"
      accessibilityLabel={ttx("Couldn't load photo. Tap to try again")}
      style={{ width: '100%', height: '100%', backgroundColor: mediaPlaceholderTint(uri), alignItems: 'center', justifyContent: 'center', gap: 6 }}
    >
      <ArrowClockwise color="rgba(255,255,255,0.85)" size={26} weight="bold" />
      <Text style={{ color: 'rgba(255,255,255,0.9)', fontSize: 13, fontWeight: '600' }}>{ttx("Couldn't load photo")}</Text>
      <Text style={{ color: 'rgba(255,255,255,0.7)', fontSize: 11 }}>{ttx('Tap to try again')}</Text>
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

function MediaGridView({ uris, items, onOpenVideo, height, allowDownloads = false, alts }: MediaGridProps & { alts?: string[] }) {
  const { radius } = useTheme();
  const { width: winW, height: winH } = useWindowDimensions();
  const [viewerIndex, setViewerIndex] = useState<number | null>(null);
  // Photos only: the viewer, the descriptions and "Photo 2 of 5" all count these.
  const count = uris.length;
  // Everything the carousel pages through: the photos, plus a video when there is one.
  const pages = useMemo<MediaItem[]>(
    () => items ?? uris.map(uri => ({ kind: 'photo' as const, uri })),
    [items, uris],
  );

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

  const frame = height ? { height } : singlePhotoFrame(winW, winH, singleAspect);

  return (
    <>
      {/* 1 image */}
      {pages.length === 1 && count === 1 && (
        <Pressable {...photoProps(0)} onPress={() => open(0)}
          style={[
            { borderRadius: height ? 0 : radius.card, overflow: 'hidden' },
            frame,
          ]}
        >
          <GridImage uri={uris[0]} onSize={height ? undefined : learnSize} />
          <ZoomHint />
        </Pressable>
      )}

      {/* 2 or more: one page per photo, swiped sideways. A page is a photo or the post's
          video. It takes the first photo's frame, as a single photo does, so a post is the
          same height either way. A later photo of another shape is shown whole inside that
          frame, not cut to it. */}
      {isPhotoCarousel(pages.length) && (
        <PhotoCarousel
          pages={pages}
          frame={frame}
          borderRadius={height ? 0 : radius.card}
          fallbackWidth={winW}
          onOpenPhoto={open}
          onOpenVideo={onOpenVideo}
          photoProps={photoProps}
          onFirstSize={height ? undefined : learnSize}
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

type PhotoPressProps = {
  accessibilityRole: 'imagebutton';
  accessibilityLabel: string;
  accessibilityHint: string;
};

/**
 * The photos of a post as pages you swipe through, not a collage laid out by how
 * many there are. The card around it must not also slide under the same drag:
 * FeedCard turns its own swipe off for these posts (see isPhotoCarousel).
 */
function PhotoCarousel({ pages, frame, borderRadius, fallbackWidth, onOpenPhoto, onOpenVideo, photoProps, onFirstSize }: {
  pages: MediaItem[];
  frame: object;
  borderRadius: number;
  fallbackWidth: number;
  /** Called with the photo's position among the photos, which is what the viewer indexes by. */
  onOpenPhoto: (photoIndex: number) => void;
  onOpenVideo?: (uri: string) => void;
  photoProps: (photoIndex: number) => PhotoPressProps;
  onFirstSize?: (width: number, height: number) => void;
}) {
  const count = pages.length;
  // A page's place among the photos (-1 for the video), for the viewer and the
  // descriptions; and the first photo page, whose size sets the frame's shape.
  const photoIndexes = useMemo(() => {
    let n = 0;
    return pages.map(p => (p.kind === 'photo' ? n++ : -1));
  }, [pages]);
  const firstPhotoPage = photoIndexes.indexOf(0);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const [page, setPage] = useState(0);
  // Until the first layout the window width is a close guess (a card is nearly
  // full width), so the first frame already draws photos rather than nothing.
  const pageW = size?.w ?? fallbackWidth;

  const onLayout = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    if (width > 0 && height > 0 && (size?.w !== width || size.h !== height)) setSize({ w: width, h: height });
  };
  // On every scroll event, not only when it comes to rest: the pages either side of the one in view
  // are the ones that load, so a swipe has to move that window as it goes. setPage bails out when
  // the page has not changed, so most events cost nothing.
  const trackPage = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    setPage(pageIndexFromOffset(e.nativeEvent.contentOffset.x, pageW, count));
  };

  return (
    <View onLayout={onLayout} style={[frame, { borderRadius, overflow: 'hidden' }]}>
      <ScrollView
        testID="photo-carousel"
        horizontal
        pagingEnabled
        nestedScrollEnabled
        showsHorizontalScrollIndicator={false}
        decelerationRate="fast"
        onScroll={trackPage}
        scrollEventThrottle={64}
        onMomentumScrollEnd={trackPage}
        style={{ flex: 1 }}
      >
        {pages.map((p, i) =>
          p.kind === 'video' ? (
            // A still frame and a play button, never a player: a post's video costs nothing
            // to scroll past, and its frame is only taken once its page is the one on show.
            <View key={`${p.uri}-${i}`} style={{ width: pageW, height: size?.h ?? '100%' }}>
              <VideoTile
                uri={p.uri}
                borderRadius={0}
                fill
                posterEnabled={i === page}
                onPress={() => onOpenVideo?.(p.uri)}
              />
            </View>
          ) : (
            <Pressable
              key={`${p.uri}-${i}`}
              {...photoProps(photoIndexes[i])}
              onPress={() => onOpenPhoto(photoIndexes[i])}
              style={{ width: pageW, height: size?.h ?? '100%' }}
            >
              {shouldLoadPage(i, page, count) ? (
                <GridImage uri={p.uri} onSize={i === firstPhotoPage ? onFirstSize : undefined} priority={i === page ? 'high' : 'low'} />
              ) : (
                // Out of reach of the next swipe: the tint alone, and no download yet.
                <View style={{ flex: 1, backgroundColor: mediaPlaceholderTint(p.uri) }} />
              )}
            </Pressable>
          ),
        )}
      </ScrollView>

      {/* Where you are in the post. Decoration: each photo already tells a screen
          reader which one of how many it is. */}
      <View
        pointerEvents="none"
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={{ position: 'absolute', top: 10, right: 10, backgroundColor: 'rgba(0,0,0,0.55)', borderRadius: 12, paddingHorizontal: 9, paddingVertical: 4 }}
      >
        <Text style={{ color: '#fff', fontSize: 12, fontWeight: '700', fontVariant: ['tabular-nums'] }}>{`${page + 1}/${count}`}</Text>
      </View>
      <View
        pointerEvents="none"
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={{ position: 'absolute', left: 0, right: 0, bottom: 10, flexDirection: 'row', justifyContent: 'center', gap: 6 }}
      >
        {pages.map((p, i) => (
          <View
            key={`${p.uri}-${i}`}
            testID="photo-dot"
            style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: i === page ? '#fff' : 'rgba(255,255,255,0.5)' }}
          />
        ))}
      </View>
    </View>
  );
}

function ZoomHint() {
  return (
    <View style={{ position: 'absolute', bottom: 8, right: 8, backgroundColor: 'rgba(0,0,0,0.45)', borderRadius: 12, padding: 5 }}>
      <MagnifyingGlassPlus color="#fff" size={ICON_SIZE.xs} />
    </View>
  );
}
