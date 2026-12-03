/* eslint-disable @typescript-eslint/no-require-imports */
import React, {
  useEffect, useMemo, useRef, useState, forwardRef, useImperativeHandle,
} from 'react';
import { ICON_SIZE } from '../../lib/ui/icons';
import {
  Modal, View, Text, Pressable, ActivityIndicator, Image as RNImage, ScrollView, LayoutChangeEvent, TextInput,
  AccessibilityInfo, Platform,
} from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { Image } from 'expo-image';
import {
  X, Check, ArrowClockwise, ArrowCounterClockwise, FlipHorizontal, FlipVertical, Crop,
  SlidersHorizontal, MagicWand, ArrowUUpLeft, Cube, Sun, SunDim, CircleHalf, Drop, Thermometer, DropHalf, Cloud,
  Palette, Coffee, CornersIn, ScribbleLoop, PaintBucket, Eraser, TextT
} from 'phosphor-react-native';
import { useTheme } from '../../lib/ui/theme';
import { accentOnStage } from '../../lib/ui/accentOnStage';
import { showToast } from '../ui/Toast';
import { Slider } from '../ui/Slider';
import {
  finalMatrix, hasAdjustments, FILTER_PRESETS, NO_ADJUST, IDENTITY, type Adjustments,
} from '../../lib/media/photoFilters';
import { ttx } from '../../lib/i18n/i18n';
import { InteractiveCrop } from './InteractiveCrop';
import { boxOverlapsImage, coversWholeImage, screenRectToImageCrop, type Rect as CropRect, type ViewTransform } from '../../lib/media/cropGeometry';
import { EDITOR_MAX_EDGE, editingResize } from '../../lib/media/editorInput';
import { downsampledJpeg } from '../../lib/media/imageUploadPrep';

type OptionalManipulator = {
  manipulateAsync: (uri: string, actions: unknown[], options: { compress?: number; format?: unknown }) => Promise<{ uri: string; width: number; height: number }>;
  SaveFormat: { JPEG: unknown };
  FlipType: { Horizontal: unknown; Vertical: unknown };
};

type OptionalFileSystem = {
  cacheDirectory?: string | null;
  EncodingType: { Base64: string };
  writeAsStringAsync: (fileUri: string, contents: string, options: { encoding: string }) => Promise<void>;
};

// ── Lazy natives (OTA-safe: never touched at module load on builds lacking them) ──
function getManipulator(): OptionalManipulator | null {
  try { return require('expo-image-manipulator') as OptionalManipulator; } catch { return null; }
}
let Sk: any = null;
try { Sk = require('@shopify/react-native-skia'); } catch { Sk = null; }
const SKIA_OK = !!Sk;
function getFileSystem(): OptionalFileSystem | null {
  try { return require('expo-file-system/legacy') as OptionalFileSystem; } catch { return null; }
}

type WorkingCopy = { uri: string; w: number; h: number };

const offPhotoNotice = () => ttx('The crop box is not over the photo, so nothing was cropped.');

/** The pixel size of an edited photo, handed back with its uri so the caller can show it in its real shape. */
export type EditedSize = { width: number; height: number };

/** What the Skia bake hands back: the file, and the size it was drawn at. */
type BakedPhoto = EditedSize & { uri: string };

/** The size of a working copy, or none when it is only the placeholder `readSize` gives for a file it cannot read. */
function sizeOf(copy: WorkingCopy): EditedSize | undefined {
  return copy.w > 1 && copy.h > 1 ? { width: copy.w, height: copy.h } : undefined;
}

function readSize(uri: string): Promise<WorkingCopy> {
  return new Promise(resolve => {
    RNImage.getSize(uri, (w, h) => resolve({ uri, w, h }), () => resolve({ uri, w: 1, h: 1 }));
  });
}

/**
 * A JPEG, at most EDITOR_MAX_EDGE on its longest side, of whatever was picked.
 * The picker passes HEIC through untouched and Skia cannot decode it (see
 * lib/media/editorInput.ts). Without the manipulator (an old build) the original
 * is used as before.
 */
async function prepareForEditing(uri: string): Promise<WorkingCopy> {
  const original = await readSize(uri);
  const m = getManipulator();
  if (!m) return original;
  const encode = async (resize: ReturnType<typeof editingResize>): Promise<WorkingCopy> => {
    const r = await m.manipulateAsync(uri, resize ? [resize] : [], { compress: 0.92, format: m.SaveFormat.JPEG });
    return { uri: r.uri, w: r.width, h: r.height };
  };
  // `readSize` gives 1x1 for a file it could not measure, which for a camera original means it is too big to decode whole.
  const measured = original.w > 1 || original.h > 1;
  if (measured) {
    try { return await encode(editingResize(original.w, original.h)); } catch { /* too big to decode whole: the downsampled route */ }
  }
  // Decoded at the working size to begin with, so a 150 MP original needs no more memory than a 12 MP one. Without this the editor
  // kept the full-size file, cropped it at full size, and the post went up as a 12240 px, 7.9 MB photo (2026-12-03).
  const small = await downsampledJpeg(uri, EDITOR_MAX_EDGE, 0.92);
  if (small) return { uri: small.uri, w: small.width, h: small.height };
  if (!measured) {
    // Nothing smaller was possible: re-encode as before, so a HEIC the size reader could not open is still a JPEG.
    try { return await encode(null); } catch { /* the original is all there is */ }
  }
  return original;
}

interface PhotoEditorProps {
  visible: boolean;
  uri: string | null;
  /** The edited photo's file, and its size when that is known: a crop changes the shape the caller should show. */
  onDone: (uri: string, size?: EditedSize) => void;
  onCancel: () => void;
}

type Mode = 'transform' | 'adjust' | 'filter' | 'draw' | 'text';

export type DrawPoint = { x: number; y: number };
export type DrawPath = { points: DrawPoint[]; color: string; strokeWidth: number };

const ASPECTS = [
  { key: 'square', label: '1:1', ratio: 1 },
  { key: 'portrait', label: '4:5', ratio: 4 / 5 },
  { key: 'landscape', label: '5:4', ratio: 5 / 4 },
  { key: 'story', label: '9:16', ratio: 9 / 16 },
  { key: 'wide', label: '16:9', ratio: 16 / 9 },
  { key: 'classic', label: '3:2', ratio: 3 / 2 },
];

export function PhotoEditor({ visible, uri, onDone, onCancel }: PhotoEditorProps) {
  const { colors } = useTheme();
  // The editor is a black stage in every theme. The theme's own accent can be
  // near-black (the light theme's is), which made "Done", the active tab and the
  // chosen filter's name invisible there; this is the accent on that stage.
  const stageAccent = accentOnStage(colors.accent);
  const [cur, setCur] = useState<{ uri: string; w: number; h: number } | null>(null);
  const [mode, setMode] = useState<Mode>('transform');
  const [adjust, setAdjust] = useState<Adjustments>(NO_ADJUST);
  const [preset, setPreset] = useState('none');
  const [activeAdjustTool, setActiveAdjustTool] = useState<keyof Adjustments>('exposure');
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [box, setBox] = useState({ w: 0, h: 0 });
  // The crop is open whenever the Crop tab is (`cropOn` below). `showRatios` is the "More" row under it;
  // `cropEpoch` puts the box back over the whole photo by remounting the crop.
  const [showRatios, setShowRatios] = useState(false);
  const [cropEpoch, setCropEpoch] = useState(0);
  // Done was pressed on the Crop tab with colour edits pending: the Skia preview that bakes them is
  // mounted out of sight until it has, and the editor finishes then.
  const [finishing, setFinishing] = useState(false);
  // What the editor has to tell the person while it stays open. The app's toast cannot do it: it is drawn
  // in the app's own window, which this full-screen Modal covers (a toast raised here was never seen).
  const [notice, setNotice] = useState<string | null>(null);
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [showOriginal, setShowOriginal] = useState(false);
  const [drawPaths, setDrawPaths] = useState<DrawPath[]>([]);
  const [currentPath, setCurrentPath] = useState<DrawPoint[] | null>(null);
  const [activeDrawColor, setActiveDrawColor] = useState('#EF4444');
  const [activeStrokeWidth, setActiveStrokeWidth] = useState(0.015);
  const [overlayText, setOverlayText] = useState('');
  const [textPos, setTextPos] = useState({ x: 0.5, y: 0.5 });
  const [textColor, setTextColor] = useState('#FFFFFF');
  const skiaRef = useRef<{ bake: () => Promise<BakedPhoto | null> }>(null);
  // Applies the crop that is framed right now; set while the crop is open, so Done can apply it too.
  const pendingCrop = useRef<(() => void | Promise<unknown>) | null>(null);
  // Set when the last framed crop was refused because the box was over none of the photo.
  const boxMissed = useRef(false);

  const matrix = useMemo(() => finalMatrix(preset, adjust), [preset, adjust]);
  const displayMatrix = showOriginal ? IDENTITY : matrix;
  const colorDirty = preset !== 'none' || hasAdjustments(adjust) || drawPaths.length > 0 || overlayText.length > 0;
  // Free crop is the default: the crop is on screen whenever the Crop tab is, with no button to press first.
  const cropOn = mode === 'transform' && !!cur;

  // The prepared copy of the picked photo, so Reset returns to it without
  // re-encoding the original again.
  const baseRef = useRef<WorkingCopy | null>(null);

  // Counts the photos the editor has been opened on. A transform or a bake that was started for one
  // finds it changed when it finishes, and drops its result: it must not write into the next photo, and
  // Cancel pressed while it ran must not be followed by an onDone.
  const session = useRef(0);

  // Says something while the editor stays open: shown for a few seconds, and announced to a screen reader
  // (TalkBack reads the live region on the notice itself; VoiceOver needs the announcement).
  const tell = (message: string) => {
    if (noticeTimer.current) clearTimeout(noticeTimer.current);
    setNotice(message);
    noticeTimer.current = setTimeout(() => { noticeTimer.current = null; setNotice(null); }, 4500);
    if (Platform.OS === 'ios') AccessibilityInfo.announceForAccessibility(message);
  };
  useEffect(() => () => { if (noticeTimer.current) clearTimeout(noticeTimer.current); }, []);

  useEffect(() => {
    session.current += 1;
    // The Crop tab is where it opens, and nothing of the last photo's crop, ratios or finishing carries over.
    if (!visible || !uri) { baseRef.current = null; setCur(null); setMode('transform'); setAdjust(NO_ADJUST); setPreset('none'); setDrawPaths([]); setOverlayText(''); setDirty(false); setShowRatios(false); setCropEpoch(0); setFinishing(false); setBusy(false); setNotice(null); return; }
    let live = true;
    void prepareForEditing(uri).then(copy => {
      if (!live) return;
      baseRef.current = copy;
      setCur(copy);
    });
    return () => { live = false; };
  }, [visible, uri]);

  // Geometry ops bake into the file eagerly via expo-image-manipulator. Resolves to the new working
  // copy, or to null when nothing changed. `source` is the photo to work on when it is not `cur`: a
  // transform that follows a framed crop works on the cropped copy, which `cur` does not hold yet
  // in the render that started it.
  const runTransform = async (build: (m: NonNullable<ReturnType<typeof getManipulator>>) => unknown[], source: WorkingCopy | null = cur): Promise<WorkingCopy | null> => {
    if (!source || busy) return null;
    const m = getManipulator();
    if (!m) { tell(ttx('Editing needs the latest app version')); return null; }
    const mine = session.current;
    setBusy(true);
    try {
      const r = await m.manipulateAsync(source.uri, build(m) as never, { compress: 0.9, format: m.SaveFormat.JPEG });
      if (mine !== session.current) return null; // closed, or opened on another photo, while it ran
      const next = { uri: r.uri, w: r.width, h: r.height };
      setCur(next);
      setDirty(true);
      return next;
    } catch {
      // Keep the photo as it was, and say so: a crop that quietly does nothing is what "not applied" looks like.
      // Not for a photo that has been closed since: the notice would land on the next one.
      if (mine === session.current) tell(ttx("That edit couldn't be applied. Try again, or use Reset."));
      return null;
    } finally {
      // Likewise the flag: a reopened editor may have started work of its own, which this must not end.
      if (mine === session.current) setBusy(false);
    }
  };

  const cropTo = (ratio: number, source: WorkingCopy | null = cur) => {
    if (!source) return;
    const a = source.w / source.h;
    let cw = source.w, ch = source.h, ox = 0, oy = 0;
    if (a > ratio) { cw = Math.round(source.h * ratio); ox = Math.round((source.w - cw) / 2); }
    else { ch = Math.round(source.w / ratio); oy = Math.round((source.h - ch) / 2); }
    return runTransform(() => [{ crop: { originX: ox, originY: oy, width: cw, height: ch } }], source);
  };

  /**
   * The free crop, which is what the Crop tab shows. cropTo() above is the one-tap ratio crop, kept under
   * "More". Resolves to the copy the crop produced, or to the current one when the box has not been
   * touched: that is the whole photo, and re-encoding it for nothing would cost a little quality each time.
   */
  const applyInteractiveCrop = async (rect: CropRect, view: ViewTransform, area: { width: number; height: number }): Promise<WorkingCopy | null> => {
    if (!cur || area.width === 0) return cur;
    const image = { width: cur.w, height: cur.h };
    if (!boxOverlapsImage(rect, area, image, view)) {
      // The box is over a bar or past the photo's edge: it frames none of the photo, and the crop it maps to
      // is a one-pixel strip. Keep the photo whole, and say so rather than looking as if Apply did nothing.
      // handleDone raises it as a toast too, because the editor closes at once there.
      boxMissed.current = true;
      tell(offPhotoNotice());
      return cur;
    }
    const pixels = screenRectToImageCrop(rect, area, image, view);
    if (coversWholeImage(pixels, image)) return cur;
    return runTransform(() => [{
      crop: { originX: pixels.x, originY: pixels.y, width: pixels.width, height: pixels.height },
    }]);
  };

  /**
   * Applies the crop as it is framed, so that nothing the person did to the box is lost on the way to
   * something else (another tab, a turn of the photo, Done). Resolves to the copy to carry on with.
   */
  const flushCrop = async (): Promise<WorkingCopy | null> => {
    boxMissed.current = false;
    if (!cropOn || !pendingCrop.current) return cur;
    // null means the framed crop could not be applied (it has said so). Whoever asked stays where it is, with
    // the box as it was, rather than carrying on with a photo that is not the one that was framed.
    return ((await pendingCrop.current()) as WorkingCopy | null | undefined) ?? null;
  };

  // A turn, a flip or a ratio acts on the photo as framed: the crop goes in first, then the change.
  const afterCrop = async (act: (source: WorkingCopy) => unknown) => {
    if (busy || finishing) return;
    const mine = session.current;
    const source = await flushCrop();
    if (mine === session.current && source) act(source);
  };

  const goToMode = async (next: Mode) => {
    if (next === mode || finishing) return;
    if (mode === 'transform') {
      if (busy) return;
      const mine = session.current;
      const flushed = await flushCrop();
      if (mine !== session.current || (cur && !flushed)) return;
      setShowRatios(false);
    }
    setMode(next);
  };

  const patchAdjust = (k: keyof Adjustments, v: number) => { setAdjust(a => ({ ...a, [k]: v })); setDirty(true); };
  const resetColor = () => { setAdjust(NO_ADJUST); setPreset('none'); setDrawPaths([]); setOverlayText(''); };
  
  // Back to the photo as picked, and the box back over all of it. The epoch matters when the photo has
  // not been changed yet: its uri is then the same, and the crop would not remount on its own.
  const resetTransform = () => {
    // Not while a transform is running: its result would land after the reset and undo it.
    if (!baseRef.current || busy || finishing) return;
    setCur(baseRef.current);
    setCropEpoch(e => e + 1);
    setDirty(true);
  };

  // Bakes the colour, drawing and text edits from the Skia preview and hands the result on. When the bake
  // gives nothing the working copy goes on without those edits (the crop and turns are still in it), and
  // the person is told: Done used to drop them without a word.
  const bakeAndFinish = async () => {
    if (!cur) return;
    const mine = session.current;
    setBusy(true);
    let baked: BakedPhoto | null = null;
    try {
      baked = (await skiaRef.current?.bake()) ?? null;
    } catch { baked = null; } finally {
      // Not for a closed photo: a reopened editor may be busy or finishing for itself by now.
      if (mine === session.current) { setBusy(false); setFinishing(false); }
    }
    if (mine !== session.current) return; // Cancel was pressed while it baked
    if (baked) { onDone(baked.uri, { width: baked.width, height: baked.height }); return; }
    showToast(ttx("The colour, drawing and text edits couldn't be applied. Saved without them."), 'Error');
    onDone(cur.uri, sizeOf(cur));
  };

  const handleDone = async () => {
    if (!cur || busy || finishing) return;
    if (cropOn) {
      // A crop that is framed but not applied is not in the photo yet. Done applies it and goes on.
      const mine = session.current;
      const work = await flushCrop();
      if (mine !== session.current || !work) return; // closed meanwhile, or the crop failed and said so
      // The editor is about to close, which takes its notice with it: say it as a toast, which shows over the composer.
      if (boxMissed.current) showToast(offPhotoNotice(), 'Crop');
      if (colorDirty && SKIA_OK && Sk) {
        // The colour edits are baked from the Skia preview, which is not on screen on the Crop tab.
        // Mount it out of sight; the effect below finishes once it can bake.
        setFinishing(true);
        return;
      }
      if (colorDirty) showToast(ttx('Color edits need the latest app build'), 'Applied crop only');
      onDone(work.uri, sizeOf(work));
      return;
    }
    // Bake color via Skia if any was applied and Skia is available.
    if (colorDirty && SKIA_OK && skiaRef.current) { await bakeAndFinish(); return; }
    if (colorDirty && !SKIA_OK) showToast(ttx('Color edits need the latest app build'), 'Applied crop only');
    onDone(cur.uri, sizeOf(cur));
  };

  // The hidden preview is mounted in the same commit that sets `finishing`, so its handle is there by now.
  // If it somehow is not, the bake finds nothing and the editor finishes without the edits, with a toast,
  // rather than staying shut to every button.
  useEffect(() => {
    if (finishing) void bakeAndFinish();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [finishing]);

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onCancel}>
      {/* RN Modals are a separate window, so the app's safe-area context doesn't
          reach them — nest a provider so the header clears the status bar. */}
      <SafeAreaProvider>
        <GestureHandlerRootView style={{ flex: 1 }}>
          <SafeAreaView style={{ flex: 1, backgroundColor: '#000' }} edges={['top', 'bottom']}>
        {/* Header */}
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, paddingVertical: 16 }}>
          <Pressable onPress={onCancel} hitSlop={10} accessibilityRole="button" accessibilityLabel={ttx("Cancel edits")}>
            <Text style={{ color: '#fff', fontSize: 17, fontWeight: '400' }}>{ttx("Cancel")}</Text>
          </Pressable>
          <Text style={{ color: '#fff', fontSize: 16, fontWeight: '700', letterSpacing: 0.5 }}>{ttx("EDIT")}</Text>
          <Pressable onPress={handleDone} hitSlop={10} disabled={!cur || busy || finishing} accessibilityRole="button" accessibilityLabel={ttx("Apply edits")}>
            <Text style={{ color: dirty ? stageAccent : '#fff', fontSize: 17, fontWeight: '600', opacity: (!cur || busy || finishing) ? 0.5 : 1 }}>{ttx("Done")}</Text>
          </Pressable>
        </View>

        {/* Preview */}
        <Pressable
          style={{ flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 12 }}
          onLayout={(e: LayoutChangeEvent) => setBox({ w: e.nativeEvent.layout.width, h: e.nativeEvent.layout.height })}
          // Hold to peek at the original. Not while cropping: every touch of a handle would re-render the
          // crop mid-drag, and there is no edit on screen to compare with.
          onPressIn={cropOn ? undefined : () => setShowOriginal(true)}
          onPressOut={cropOn ? undefined : () => setShowOriginal(false)}
        >
          {!cur ? (
            <ActivityIndicator color="#fff" />
          ) : cropOn ? (
            // Keyed by the working photo: a turn, a flip or a ratio crop makes a new file of a new shape, and
            // the crop seeds its box from the photo it is first shown. The epoch is Reset.
            <InteractiveCrop
              key={`${cur.uri}:${cropEpoch}`}
              uri={cur.uri}
              image={{ width: cur.w, height: cur.h }}
              onReset={() => setCropEpoch(e => e + 1)}
              onApply={applyInteractiveCrop}
              pendingRef={pendingCrop}
            />
          ) : SKIA_OK && Sk ? (
            // Keyed by the working photo: Skia's useImage keeps showing (and baking) the previous file until the
            // new one has decoded, so a new file gets a new preview that has no image until it is the right one.
            <SkiaColorPreview key={cur.uri} ref={skiaRef} uri={cur.uri} matrix={displayMatrix} vignette={adjust.vignette} boxW={box.w} boxH={box.h} skia={Sk}
              drawPaths={drawPaths}
              currentPath={currentPath}
              activeDrawColor={activeDrawColor}
              activeStrokeWidth={activeStrokeWidth}
              isDrawingMode={mode === 'draw'}
              isTextMode={mode === 'text'}
              overlayText={overlayText}
              textPos={textPos}
              textColor={textColor}
              onTextDrag={pt => { setTextPos(pt); setDirty(true); }}
              onDrawStart={pt => setCurrentPath([pt])}
              onDrawMove={pt => setCurrentPath(p => [...(p || []), pt])}
              onDrawEnd={() => {
                if (currentPath && currentPath.length > 0) {
                  setDrawPaths(p => [...p, { points: currentPath, color: activeDrawColor, strokeWidth: activeStrokeWidth }]);
                  setDirty(true);
                }
                setCurrentPath(null);
              }}
            />
          ) : (
            <Image source={{ uri: cur.uri }} style={{ flex: 1, width: '100%' }} contentFit="contain" transition={120} />
          )}
          {finishing && cur && SKIA_OK && Sk ? (
            // Done on the Crop tab with colour edits pending: the preview that bakes them, out of sight.
            <View pointerEvents="none" style={{ position: 'absolute', width: 1, height: 1, opacity: 0, overflow: 'hidden' }}>
              <SkiaColorPreview
                key={cur.uri}
                ref={skiaRef}
                uri={cur.uri}
                matrix={matrix}
                vignette={adjust.vignette}
                boxW={box.w}
                boxH={box.h}
                skia={Sk}
                drawPaths={drawPaths}
                overlayText={overlayText}
                textPos={textPos}
                textColor={textColor}
              />
            </View>
          ) : null}
          {busy && (
            <View style={{ position: 'absolute', inset: 0, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(0,0,0,0.35)' }}>
              <ActivityIndicator color="#fff" />
            </View>
          )}
          {notice ? (
            // Over the top of the preview and out of the way of touches. Nothing moves in or out.
            <View pointerEvents="none" style={{ position: 'absolute', top: 8, left: 24, right: 24, alignItems: 'center' }}>
              <View style={{ backgroundColor: 'rgba(28,28,30,0.94)', borderWidth: 1, borderColor: 'rgba(255,255,255,0.2)', borderRadius: 14, paddingHorizontal: 14, paddingVertical: 9 }}>
                <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={{ color: '#fff', fontSize: 13, fontWeight: '600', textAlign: 'center' }}>
                  {notice}
                </Text>
              </View>
            </View>
          ) : null}
        </Pressable>

        {/* Mode controls */}
        <View style={{ minHeight: 150, borderTopWidth: 1, borderTopColor: 'rgba(255,255,255,0.1)', paddingTop: 12 }}>
          {mode === 'transform' && (
            <>
              <View style={{ flexDirection: 'row', justifyContent: 'center', gap: 16, paddingBottom: 20 }}>
                <ToolBtn label={ttx('Rotate left')} icon={<ArrowCounterClockwise color="#fff" size={ICON_SIZE.md} weight="bold" />} onPress={() => void afterCrop(src => runTransform(() => [{ rotate: -90 }], src))} />
                <ToolBtn label={ttx('Rotate right')} icon={<ArrowClockwise color="#fff" size={ICON_SIZE.md} weight="bold" />} onPress={() => void afterCrop(src => runTransform(() => [{ rotate: 90 }], src))} />
                <ToolBtn label={ttx('Flip horizontally')} icon={<FlipHorizontal color="#fff" size={ICON_SIZE.md} weight="bold" />} onPress={() => void afterCrop(src => runTransform(m => [{ flip: m.FlipType.Horizontal }], src))} />
                <ToolBtn label={ttx('Flip vertically')} icon={<FlipVertical color="#fff" size={ICON_SIZE.md} weight="bold" />} onPress={() => void afterCrop(src => runTransform(m => [{ flip: m.FlipType.Vertical }], src))} />
                <ToolBtn label={ttx('Reset the photo')} icon={<ArrowUUpLeft color="#fff" size={ICON_SIZE.md} weight="bold" />} onPress={resetTransform} />
              </View>
              {/* Free crop is what the Crop tab is: the box is on the photo above. A particular shape is under
                  More. The row keeps one height open or shut, because a taller one would resize the preview and
                  the crop above it would start its box over. */}
              <View style={{ flexDirection: 'row', alignItems: 'center', height: 44, paddingHorizontal: 20, gap: 12 }}>
                {showRatios ? (
                  <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flex: 1 }} contentContainerStyle={{ gap: 10, alignItems: 'center' }}>
                    {ASPECTS.map(a => (
                      <Pressable key={a.key} onPress={() => { setShowRatios(false); void afterCrop(src => cropTo(a.ratio, src)); }} hitSlop={{ top: 4, bottom: 4 }} accessibilityRole="button" accessibilityLabel={`${ttx('Crop')} ${a.label}`}
                        style={({ pressed }) => ({ paddingHorizontal: 16, paddingVertical: 10, borderRadius: 20, backgroundColor: pressed ? 'rgba(255,255,255,0.15)' : 'rgba(255,255,255,0.08)' })}>
                        <Text style={{ color: '#fff', fontSize: 13, fontWeight: '600', letterSpacing: 0.5 }}>{a.label}</Text>
                      </Pressable>
                    ))}
                  </ScrollView>
                ) : (
                  // A label, not a control: a lone icon in a toolbar was read as a button and tapped.
                  <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 6 }} accessible={false} importantForAccessibility="no-hide-descendants">
                    <Crop color="rgba(255,255,255,0.6)" size={ICON_SIZE.md} weight="bold" />
                    <Text style={{ color: 'rgba(255,255,255,0.6)', fontSize: 12, fontWeight: '700', letterSpacing: 0.6 }}>
                      {ttx('Crop')}
                    </Text>
                  </View>
                )}
                <Pressable
                  onPress={() => setShowRatios(v => !v)}
                  hitSlop={{ top: 4, bottom: 4 }}
                  accessibilityRole="button"
                  // The name carries the word that is on the button, so that voice control can say "Less" as well as "More".
                  accessibilityLabel={showRatios ? ttx('Less crop options: aspect ratios') : ttx('More crop options: aspect ratios')}
                  accessibilityState={{ expanded: showRatios }}
                  style={({ pressed }) => ({
                    paddingHorizontal: 16,
                    paddingVertical: 10,
                    borderRadius: 20,
                    backgroundColor: showRatios ? 'rgba(255,255,255,0.16)' : pressed ? 'rgba(255,255,255,0.15)' : 'rgba(255,255,255,0.08)',
                  })}
                >
                  <Text style={{ color: '#fff', fontSize: 13, fontWeight: '600', letterSpacing: 0.5 }}>{showRatios ? ttx('Less') : ttx('More')}</Text>
                </Pressable>
              </View>
            </>
          )}

          {mode === 'adjust' && (
            <View style={{ paddingHorizontal: 16, paddingBottom: 16 }}>
              {!SKIA_OK && (
                <Text style={{ color: 'rgba(255,255,255,0.5)', fontSize: 11, marginBottom: 8, textAlign: 'center' }}>{ttx("Color edits apply once the app is rebuilt with the editor engine.")}</Text>
              )}
              
              <View style={{ height: 60, justifyContent: 'center' }}>
                <Slider 
                  label={ttx(activeAdjustTool.charAt(0).toUpperCase() + activeAdjustTool.slice(1))} 
                  value={adjust[activeAdjustTool]} 
                  onChange={v => patchAdjust(activeAdjustTool, v)} 
                  accent={stageAccent} 
                />
              </View>

              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 24, paddingTop: 20, paddingHorizontal: 12 }}>
                {[
                  { key: 'exposure', label: 'Exposure', icon: <Sun color={activeAdjustTool === 'exposure' ? '#fff' : 'rgba(255,255,255,0.7)'} size={ICON_SIZE.lg} weight={activeAdjustTool === 'exposure' ? 'fill' : 'regular'} /> },
                  { key: 'brightness', label: 'Brightness', icon: <SunDim color={activeAdjustTool === 'brightness' ? '#fff' : 'rgba(255,255,255,0.7)'} size={ICON_SIZE.lg} weight={activeAdjustTool === 'brightness' ? 'fill' : 'regular'} /> },
                  { key: 'contrast', label: 'Contrast', icon: <CircleHalf color={activeAdjustTool === 'contrast' ? '#fff' : 'rgba(255,255,255,0.7)'} size={ICON_SIZE.lg} weight={activeAdjustTool === 'contrast' ? 'fill' : 'regular'} /> },
                  { key: 'saturation', label: 'Saturation', icon: <Drop color={activeAdjustTool === 'saturation' ? '#fff' : 'rgba(255,255,255,0.7)'} size={ICON_SIZE.lg} weight={activeAdjustTool === 'saturation' ? 'fill' : 'regular'} /> },
                  { key: 'warmth', label: 'Warmth', icon: <Thermometer color={activeAdjustTool === 'warmth' ? '#fff' : 'rgba(255,255,255,0.7)'} size={ICON_SIZE.lg} weight={activeAdjustTool === 'warmth' ? 'fill' : 'regular'} /> },
                  { key: 'tint', label: 'Tint', icon: <DropHalf color={activeAdjustTool === 'tint' ? '#fff' : 'rgba(255,255,255,0.7)'} size={ICON_SIZE.lg} weight={activeAdjustTool === 'tint' ? 'fill' : 'regular'} /> },
                  { key: 'fade', label: 'Fade', icon: <Cloud color={activeAdjustTool === 'fade' ? '#fff' : 'rgba(255,255,255,0.7)'} size={ICON_SIZE.lg} weight={activeAdjustTool === 'fade' ? 'fill' : 'regular'} /> },
                  { key: 'hue', label: 'Hue', icon: <Palette color={activeAdjustTool === 'hue' ? '#fff' : 'rgba(255,255,255,0.7)'} size={ICON_SIZE.lg} weight={activeAdjustTool === 'hue' ? 'fill' : 'regular'} /> },
                  { key: 'sepia', label: 'Sepia', icon: <Coffee color={activeAdjustTool === 'sepia' ? '#fff' : 'rgba(255,255,255,0.7)'} size={ICON_SIZE.lg} weight={activeAdjustTool === 'sepia' ? 'fill' : 'regular'} /> },
                  { key: 'vignette', label: 'Vignette', icon: <CornersIn color={activeAdjustTool === 'vignette' ? '#fff' : 'rgba(255,255,255,0.7)'} size={ICON_SIZE.lg} weight={activeAdjustTool === 'vignette' ? 'fill' : 'regular'} /> },
                  { key: 'red', label: 'Red', icon: <Drop color={activeAdjustTool === 'red' ? '#EF4444' : 'rgba(239, 68, 68, 0.5)'} size={ICON_SIZE.lg} weight={activeAdjustTool === 'red' ? 'fill' : 'regular'} /> },
                  { key: 'green', label: 'Green', icon: <Drop color={activeAdjustTool === 'green' ? '#22C55E' : 'rgba(34, 197, 94, 0.5)'} size={ICON_SIZE.lg} weight={activeAdjustTool === 'green' ? 'fill' : 'regular'} /> },
                  { key: 'blue', label: 'Blue', icon: <Drop color={activeAdjustTool === 'blue' ? '#3B82F6' : 'rgba(59, 130, 246, 0.5)'} size={ICON_SIZE.lg} weight={activeAdjustTool === 'blue' ? 'fill' : 'regular'} /> },
                ].map(tool => (
                  <Pressable key={tool.key} onPress={() => setActiveAdjustTool(tool.key as keyof Adjustments)} style={{ alignItems: 'center', gap: 8 }}>
                    <View style={{ width: 48, height: 48, borderRadius: 24, backgroundColor: activeAdjustTool === tool.key ? 'rgba(255,255,255,0.15)' : 'transparent', alignItems: 'center', justifyContent: 'center' }}>
                      {tool.icon}
                    </View>
                    <Text style={{ color: activeAdjustTool === tool.key ? '#fff' : 'rgba(255,255,255,0.5)', fontSize: 11, fontWeight: '600' }}>
                      {ttx(tool.label)}
                    </Text>
                  </Pressable>
                ))}
              </ScrollView>
            </View>
          )}

          {mode === 'filter' && (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: 12, gap: 10, paddingBottom: 8 }}>
              {FILTER_PRESETS.map(p => (
                <Pressable key={p.key} onPress={() => { setPreset(p.key); setDirty(true); }} accessibilityRole="button" accessibilityLabel={p.label}
                  style={{ alignItems: 'center', gap: 6 }}>
                  <View style={{ width: 64, height: 64, borderRadius: 12, backgroundColor: 'rgba(255,255,255,0.06)', borderWidth: 2, borderColor: preset === p.key ? stageAccent : 'transparent', overflow: 'hidden' }}>
                    {cur ? (
                      SKIA_OK && Sk ? (
                        <View pointerEvents="none" style={{ flex: 1 }}>
                          <SkiaColorPreview uri={cur.uri} matrix={p.matrix} vignette={adjust.vignette} boxW={64} boxH={64} skia={Sk} cover />
                        </View>
                      ) : (
                        <Image source={{ uri: cur.uri }} style={{ width: '100%', height: '100%' }} contentFit="cover" />
                      )
                    ) : null}
                  </View>
                  <Text style={{ color: preset === p.key ? stageAccent : 'rgba(255,255,255,0.7)', fontSize: 11, fontWeight: '600' }}>{p.label}</Text>
                </Pressable>
              ))}
            </ScrollView>
          )}

          {mode === 'draw' && (
            <View style={{ paddingHorizontal: 16, paddingBottom: 16, alignItems: 'center' }}>
              <View style={{ flexDirection: 'row', gap: 16, marginBottom: 24 }}>
                <ToolBtn icon={<ArrowUUpLeft color={drawPaths.length > 0 ? '#fff' : 'rgba(255,255,255,0.3)'} size={ICON_SIZE.md} />} onPress={() => { setDrawPaths(p => p.slice(0, -1)); setDirty(true); }} />
                <ToolBtn icon={<Eraser color={drawPaths.length > 0 ? '#fff' : 'rgba(255,255,255,0.3)'} size={ICON_SIZE.md} />} onPress={() => { setDrawPaths([]); setDirty(true); }} />
              </View>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 16, paddingHorizontal: 12 }}>
                {['#FFFFFF', '#000000', '#EF4444', '#22C55E', '#3B82F6', '#F59E0B', '#A855F7', '#EC4899'].map(c => (
                  <Pressable key={c} onPress={() => setActiveDrawColor(c)} style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: c, borderWidth: 3, borderColor: activeDrawColor === c ? '#888' : 'transparent', shadowColor: '#000', shadowOpacity: 0.5, shadowRadius: 4 }} />
                ))}
              </ScrollView>
            </View>
          )}

          {mode === 'text' && (
            <View style={{ paddingHorizontal: 16, paddingBottom: 16, alignItems: 'center', width: '100%' }}>
              <TextInput
                value={overlayText}
                onChangeText={(t) => { setOverlayText(t); setDirty(true); }}
                placeholder="Type here..."
                placeholderTextColor="rgba(255,255,255,0.3)"
                style={{
                  backgroundColor: 'rgba(255,255,255,0.1)',
                  color: '#fff',
                  width: '100%',
                  padding: 12,
                  borderRadius: 8,
                  fontSize: 16,
                  marginBottom: 16,
                  textAlign: 'center',
                }}
              />
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 16, paddingHorizontal: 12 }}>
                {['#FFFFFF', '#000000', '#EF4444', '#22C55E', '#3B82F6', '#F59E0B', '#A855F7', '#EC4899'].map(c => (
                  <Pressable key={c} onPress={() => setTextColor(c)} style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: c, borderWidth: 3, borderColor: textColor === c ? '#888' : 'transparent', shadowColor: '#000', shadowOpacity: 0.5, shadowRadius: 4 }} />
                ))}
              </ScrollView>
            </View>
          )}
        </View>

        {/* Mode tabs */}
        <View style={{ flexDirection: 'row', justifyContent: 'center', paddingVertical: 16, gap: 24, flexWrap: 'wrap' }}>
          <ModeTab label={ttx("DRAW")} active={mode === 'draw'} onPress={() => void goToMode('draw')} accent={stageAccent} />
          <ModeTab label={ttx("TEXT")} active={mode === 'text'} onPress={() => void goToMode('text')} accent={stageAccent} />
          <ModeTab label={ttx("ADJUST")} active={mode === 'adjust'} onPress={() => void goToMode('adjust')} accent={stageAccent} />
          <ModeTab label={ttx("FILTERS")} active={mode === 'filter'} onPress={() => void goToMode('filter')} accent={stageAccent} />
          <ModeTab label={ttx("CROP")} active={mode === 'transform'} onPress={() => void goToMode('transform')} accent={stageAccent} />
          {/* Not on the Crop tab: it resets colour edits, which that tab does not show, and where the tab row wraps
              (narrow phones) its appearing or going would resize the preview and start a framed box over. */}
          {colorDirty && mode !== 'transform' && (
            <ModeTab label={ttx("RESET")} active={false} onPress={resetColor} accent={stageAccent} />
          )}
        </View>
      </SafeAreaView>
        </GestureHandlerRootView>
      </SafeAreaProvider>
    </Modal>
  );
}

function ToolBtn({ icon, onPress, label }: { icon: React.ReactNode; onPress: () => void; label?: string }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: 'rgba(255,255,255,0.1)', alignItems: 'center', justifyContent: 'center' }}>
      {icon}
    </Pressable>
  );
}

function ModeTab({ label, active, onPress, accent }: { label: string; active: boolean; onPress: () => void; accent: string }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} style={{ alignItems: 'center', paddingVertical: 8 }}>
      <Text style={{ color: active ? accent : 'rgba(255,255,255,0.5)', fontSize: 12, fontWeight: active ? '700' : '600', letterSpacing: 0.5 }}>{label}</Text>
      {active && <View style={{ width: 4, height: 4, borderRadius: 2, backgroundColor: accent, marginTop: 4 }} />}
    </Pressable>
  );
}

// ── Skia live preview + full-res bake (only mounted when Skia is available) ──
interface SkiaPreviewProps {
  uri: string;
  matrix: number[];
  vignette?: number;
  boxW: number;
  boxH: number;
  skia: any;
  cover?: boolean;
  drawPaths?: DrawPath[];
  currentPath?: DrawPoint[] | null;
  activeDrawColor?: string;
  activeStrokeWidth?: number;
  isDrawingMode?: boolean;
  isTextMode?: boolean;
  overlayText?: string;
  textPos?: { x: number; y: number };
  textColor?: string;
  onTextDrag?: (pt: { x: number; y: number }) => void;
  onDrawStart?: (pt: DrawPoint) => void;
  onDrawMove?: (pt: DrawPoint) => void;
  onDrawEnd?: () => void;
}
function buildSvgPath(pts: DrawPoint[], w: number, h: number) {
  if (!pts || pts.length === 0) return '';
  return pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x * w} ${p.y * h}`).join(' ');
}
const SkiaColorPreview = forwardRef<{ bake: () => Promise<BakedPhoto | null> }, SkiaPreviewProps>(
  function SkiaColorPreview({ uri, matrix, vignette, boxW, boxH, skia, cover, drawPaths, currentPath, activeDrawColor, activeStrokeWidth, isDrawingMode, isTextMode, overlayText, textPos, textColor, onTextDrag, onDrawStart, onDrawMove, onDrawEnd }, ref) {
    const { useImage, Canvas, Image: SkImageComp, ColorMatrix, drawAsImage, ImageFormat, RadialGradient, vec, Rect, Group, Path, Text: SkText, useFont } = skia;
    // useImage resolves to null, with no other signal, when Skia cannot decode
    // the file. Without this the preview waited on it forever.
    const [failedUri, setFailedUri] = useState<string | null>(null);
    const img = useImage(uri, () => setFailedUri(uri));

    // We require the font statically for Metro, then use it in Skia
    const fontPreview = useFont(require('@expo-google-fonts/inter/900Black/Inter_900Black.ttf'), 48);

    // What bake() works from. The handle below is made once per image, matrix and vignette, so reading the
    // props through its closure baked whatever drawing and text there were when it was made: text typed
    // since, or a stroke drawn, never reached the saved photo. A ref refreshed after every render is
    // always current when bake() runs.
    const failed = !img && failedUri === uri;
    const live = useRef({ img, failed, matrix, vignette, drawPaths, overlayText, textPos, textColor, boxW, fontPreview });
    useEffect(() => {
      live.current = { img, failed, matrix, vignette, drawPaths, overlayText, textPos, textColor, boxW, fontPreview };
    });

    useImperativeHandle(ref, () => ({
      async bake() {
        // A preview that has just been mounted (the editor is finishing from the Crop tab) has no photo or
        // font yet. Wait for them, a few seconds at most, instead of baking nothing or baking without the
        // text, which would hand back the photo without the edits that were asked for. A file Skia cannot
        // decode will never arrive, so that stops the wait.
        const deadline = Date.now() + 4000;
        const notReady = () => !live.current.img || (!!live.current.overlayText && !live.current.fontPreview);
        while (notReady() && !live.current.failed && Date.now() < deadline) await new Promise<void>(r => setTimeout(r, 40));
        const { img, matrix, vignette, drawPaths, overlayText, textPos, textColor, boxW, fontPreview } = live.current;
        if (!img) return null;
        let w = img.width(), h = img.height();
        // Cap export dimensions to 1920 to prevent JS thread hanging and OOM crashes on 48MP+ images
        const MAX_DIM = 1920;
        if (w > MAX_DIM || h > MAX_DIM) {
          const ratio = w / h;
          if (ratio > 1) { w = MAX_DIM; h = Math.round(MAX_DIM / ratio); }
          else { h = MAX_DIM; w = Math.round(MAX_DIM * ratio); }
        }
        const rendered = await drawAsImage(
          <Group>
            <SkImageComp image={img} x={0} y={0} width={w} height={h} fit="cover">
              <ColorMatrix matrix={matrix} />
            </SkImageComp>
            {!!vignette && vignette > 0 && (
              <Rect x={0} y={0} width={w} height={h} blendMode="multiply">
                <RadialGradient c={vec(w / 2, h / 2)} r={Math.max(w, h) * (1 - vignette * 0.4)} colors={['transparent', 'rgba(0,0,0,0.8)']} />
              </Rect>
            )}
            {drawPaths?.map((p, i) => (
               <Path key={i} path={buildSvgPath(p.points, w, h)} color={p.color} style="stroke" strokeWidth={p.strokeWidth * Math.min(w, h)} strokeCap="round" strokeJoin="round" />
            ))}
            {!!overlayText && fontPreview && textPos && textColor && (
              <Group transform={[{ translateX: textPos.x * w }, { translateY: textPos.y * h }, { scale: w / boxW }]}>
                <SkText x={-fontPreview.getTextWidth(overlayText) / 2} y={fontPreview.getSize() / 2} text={overlayText} font={fontPreview} color={textColor} />
              </Group>
            )}
          </Group>,
          { width: w, height: h },
        );
        const b64 = rendered.encodeToBase64(ImageFormat.JPEG, 90);
        const FS = getFileSystem();
        if (!FS?.cacheDirectory) return null;
        const out = `${FS.cacheDirectory}echo-edit-${Date.now()}.jpg`;
        await FS.writeAsStringAsync(out, b64, { encoding: FS.EncodingType.Base64 });
        return { uri: out, width: w, height: h };
      },
    }), [drawAsImage, SkImageComp, ColorMatrix, ImageFormat, Group, Rect, RadialGradient, vec, Path, SkText]);

    if (!img && failedUri === uri) {
      // Crop, rotate and Done still work on the file; only the live colour
      // preview needs Skia.
      return <Image source={{ uri }} style={{ flex: 1, width: '100%' }} contentFit="contain" />;
    }
    if (!img || boxW < 1 || boxH < 1) return <ActivityIndicator color="#fff" />;
    
    let dw = boxW, dh = boxH;
    if (!cover) {
      const ar = img.width() / img.height();
      dh = boxW / ar;
      if (dh > boxH) { dh = boxH; dw = boxH * ar; }
    }

    return (
      <View
        style={{ width: dw, height: dh }}
        onStartShouldSetResponder={() => !!isDrawingMode || !!isTextMode}
        onResponderGrant={(e) => {
          if (isDrawingMode) onDrawStart?.({ x: e.nativeEvent.locationX / dw, y: e.nativeEvent.locationY / dh });
          if (isTextMode) onTextDrag?.({ x: e.nativeEvent.locationX / dw, y: e.nativeEvent.locationY / dh });
        }}
        onResponderMove={(e) => {
          if (isDrawingMode) onDrawMove?.({ x: e.nativeEvent.locationX / dw, y: e.nativeEvent.locationY / dh });
          if (isTextMode) onTextDrag?.({ x: e.nativeEvent.locationX / dw, y: e.nativeEvent.locationY / dh });
        }}
        onResponderRelease={() => isDrawingMode && onDrawEnd?.()}
      >
        <Canvas style={{ flex: 1 }} pointerEvents="none">
          <SkImageComp image={img} x={0} y={0} width={dw} height={dh} fit={cover ? "cover" : "contain"}>
            <ColorMatrix matrix={matrix} />
          </SkImageComp>
          {!!vignette && vignette > 0 && (
            <Rect x={0} y={0} width={dw} height={dh} blendMode="multiply">
              <RadialGradient c={vec(dw / 2, dh / 2)} r={Math.max(dw, dh) * (1 - vignette * 0.4)} colors={['transparent', 'rgba(0,0,0,0.8)']} />
            </Rect>
          )}
          {drawPaths?.map((p, i) => (
             <Path key={i} path={buildSvgPath(p.points, dw, dh)} color={p.color} style="stroke" strokeWidth={p.strokeWidth * Math.min(dw, dh)} strokeCap="round" strokeJoin="round" />
          ))}
          {currentPath && currentPath.length > 0 && activeDrawColor && activeStrokeWidth && (
             <Path path={buildSvgPath(currentPath, dw, dh)} color={activeDrawColor} style="stroke" strokeWidth={activeStrokeWidth * Math.min(dw, dh)} strokeCap="round" strokeJoin="round" />
          )}
          {!!overlayText && fontPreview && textPos && textColor && (
            <Group transform={[{ translateX: textPos.x * dw }, { translateY: textPos.y * dh }]}>
              <SkText x={-fontPreview.getTextWidth(overlayText) / 2} y={fontPreview.getSize() / 2} text={overlayText} font={fontPreview} color={textColor} />
            </Group>
          )}
        </Canvas>
      </View>
    );
  },
);
