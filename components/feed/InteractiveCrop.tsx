import React, { useEffect, useState } from 'react';
import { View, Text, Pressable, type LayoutChangeEvent } from 'react-native';
import { Image } from 'expo-image';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, useSharedValue, type SharedValue } from 'react-native-reanimated';
import { ttx } from '../../lib/i18n/i18n';
import {
  containFit,
  CROP_INSET,
  insetArea,
  moveRectInside,
  resizeRectInside,
  type CropEdges,
  type Rect,
  type Size,
  type ViewTransform,
} from '../../lib/media/cropGeometry';

/**
 * Interactive crop.
 *
 * Two ways to frame a shot, because people reach for both:
 *   · drag a corner or an edge to reshape the box, or drag its middle to move it
 *   · pinch or drag the photo behind the box to zoom and reposition it
 *
 * Nothing is committed while the box is dragged around, which is the difference
 * between this and the ratio buttons, where one tap crops immediately. The editor
 * applies the framed crop when Apply is pressed, when Done is, and when the person
 * leaves the Crop tab or turns the photo; Reset puts the box back over the whole photo.
 *
 * The arithmetic that turns the box into a pixel rectangle lives in
 * lib/cropGeometry and is unit-tested; this file is only gestures and drawing.
 */

const MIN_SIZE = 56;
/** A finger needs about 44 pt. The visible knob is smaller; this is the part that answers touches. */
const HIT = 44;

interface Props {
  uri: string;
  /** True pixel dimensions of the image. */
  image: { width: number; height: number };
  /** Puts the box back over the whole photo. The parent does it by remounting this component. */
  onReset: () => void;
  /** `area` is the size the crop was drawn in, which the rectangle and the view transform are relative to. */
  onApply: (rect: Rect, view: ViewTransform, area: Size) => void | Promise<unknown>;
  /** Filled with a function that applies the crop as it is framed, so the editor's own Done can do it too. */
  pendingRef?: { current: (() => void | Promise<unknown>) | null };
}

/**
 * Measures the area it is drawn in, and draws the crop in that. It was handed the editor's preview size
 * instead, but the photo is laid out inside the preview's padding and above the Apply bar, so the box
 * and the picture disagreed and the saved crop was shifted from the one framed.
 */
export function InteractiveCrop({ uri, image, onReset, onApply, pendingRef }: Props) {
  const [area, setArea] = useState<Size | null>(null);
  // Cleared by `apply` below; kept so Apply can report which area the rectangle belongs to.
  const [applyRef] = useState<{ current: (() => void | Promise<unknown>) | null }>({ current: null });
  useEffect(() => () => { if (pendingRef) pendingRef.current = null; }, [pendingRef]);

  return (
    // alignSelf/width: the editor centres its children, which would otherwise shrink this to its content.
    <View style={{ flex: 1, alignSelf: 'stretch', width: '100%' }} collapsable={false}>
      <View
        style={{ flex: 1 }}
        collapsable={false}
        onLayout={(e: LayoutChangeEvent) => {
          const { width, height } = e.nativeEvent.layout;
          setArea(prev => (prev && prev.width === width && prev.height === height ? prev : { width, height }));
        }}
      >
        {area && area.width > 0 && area.height > 0 ? (
          <CropSurface key={`${area.width}x${area.height}`} uri={uri} box={area} image={image} register={fn => { applyRef.current = fn; if (pendingRef) pendingRef.current = fn; }} onApply={onApply} />
        ) : null}
      </View>

      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 24, paddingVertical: 16 }}>
        <Pressable onPress={onReset} accessibilityRole="button" accessibilityLabel={ttx('Reset the crop')} hitSlop={14}>
          <Text style={{ color: 'rgba(255,255,255,0.75)', fontSize: 15, fontWeight: '600' }}>{ttx('Reset')}</Text>
        </Pressable>
        {/* The hint gives way (two lines, shrinking) so that Apply stays inside the bar at a large system font size. */}
        <Text style={{ flexShrink: 1, color: 'rgba(255,255,255,0.45)', fontSize: 11, textAlign: 'center', paddingHorizontal: 8 }} numberOfLines={2}>
          {ttx('Drag a corner or edge, or pinch the photo')}
        </Text>
        <Pressable onPress={() => applyRef.current?.()} accessibilityRole="button" accessibilityLabel={ttx('Apply the crop')} hitSlop={14}>
          <Text style={{ color: '#fff', fontSize: 15, fontWeight: '800' }}>{ttx('Apply')}</Text>
        </Pressable>
      </View>
    </View>
  );
}

interface HandleSpec {
  key: string;
  edges: CropEdges;
  /** Where on the box it sits, as a fraction of its width and height. */
  ax: number;
  ay: number;
  kind: 'corner' | 'h' | 'v';
}

const HANDLES: HandleSpec[] = [
  { key: 'top', edges: { top: true }, ax: 0.5, ay: 0, kind: 'h' },
  { key: 'bottom', edges: { bottom: true }, ax: 0.5, ay: 1, kind: 'h' },
  { key: 'left', edges: { left: true }, ax: 0, ay: 0.5, kind: 'v' },
  { key: 'right', edges: { right: true }, ax: 1, ay: 0.5, kind: 'v' },
  // Corners last, so they sit above the edges where the two overlap on a small box.
  { key: 'tl', edges: { left: true, top: true }, ax: 0, ay: 0, kind: 'corner' },
  { key: 'tr', edges: { right: true, top: true }, ax: 1, ay: 0, kind: 'corner' },
  { key: 'bl', edges: { left: true, bottom: true }, ax: 0, ay: 1, kind: 'corner' },
  { key: 'br', edges: { right: true, bottom: true }, ax: 1, ay: 1, kind: 'corner' },
];

/**
 * One handle: a touch target of at least HIT points, kept inside the preview so it can always be reached
 * (a handle half off the edge answers nothing on Android), with the small visible knob at the true corner.
 */
function CropHandle({ spec, x, y, w, h, box, gesture }: {
  spec: HandleSpec;
  x: SharedValue<number>; y: SharedValue<number>; w: SharedValue<number>; h: SharedValue<number>;
  box: Size;
  gesture: ReturnType<typeof Gesture.Pan>;
}) {
  const hitW = spec.kind === 'h' ? HIT + 28 : HIT;
  const hitH = spec.kind === 'v' ? HIT + 28 : HIT;
  const clampTo = (v: number, size: number, max: number) => {
    'worklet';
    return Math.min(Math.max(v - size / 2, 0), Math.max(0, max - size));
  };
  const hitStyle = useAnimatedStyle(() => ({
    left: clampTo(x.value + spec.ax * w.value, hitW, box.width),
    top: clampTo(y.value + spec.ay * h.value, hitH, box.height),
  }));
  const knobW = spec.kind === 'h' ? 26 : spec.kind === 'v' ? 4 : 14;
  const knobH = spec.kind === 'h' ? 4 : spec.kind === 'v' ? 26 : 14;
  const knobStyle = useAnimatedStyle(() => ({
    left: x.value + spec.ax * w.value - knobW / 2,
    top: y.value + spec.ay * h.value - knobH / 2,
  }));
  return (
    <>
      <Animated.View
        pointerEvents="none"
        style={[{ position: 'absolute', width: knobW, height: knobH, borderRadius: spec.kind === 'corner' ? 3 : 2, backgroundColor: '#fff' }, knobStyle]}
      />
      <GestureDetector gesture={gesture}>
        <Animated.View collapsable={false} style={[{ position: 'absolute', width: hitW, height: hitH }, hitStyle]} />
      </GestureDetector>
    </>
  );
}

function CropSurface({ uri, box, image, register, onApply }: {
  uri: string;
  box: Size;
  image: { width: number; height: number };
  register: (apply: () => void | Promise<unknown>) => void;
  onApply: Props['onApply'];
}) {
  // The photo is fitted inside the inset, not flush against the area: a handle on the outer edge of the
  // box needs room on both sides of it for its touch target (see CROP_INSET). The box and the handles
  // are in coordinates of the whole area; the box starts as the whole picture.
  const inner = insetArea(box, CROP_INSET);
  const fit = containFit(inner, image);

  const x = useSharedValue(CROP_INSET + fit.x);
  const y = useSharedValue(CROP_INSET + fit.y);
  const w = useSharedValue(fit.width);
  const h = useSharedValue(fit.height);

  // The photo behind it.
  const zoom = useSharedValue(1);
  const tx = useSharedValue(0);
  const ty = useSharedValue(0);

  // Where each gesture began, so a drag is relative rather than absolute.
  const startX = useSharedValue(0);
  const startY = useSharedValue(0);
  const startW = useSharedValue(0);
  const startH = useSharedValue(0);
  const startZoom = useSharedValue(1);
  const startTx = useSharedValue(0);
  const startTy = useSharedValue(0);

  // The box stays inside the inset, which is not the photo's edge: the photo may be panned behind it.
  const moveBox = Gesture.Pan()
    .onStart(() => {
      startX.value = x.value;
      startY.value = y.value;
    })
    .onUpdate(e => {
      const next = moveRectInside(
        { x: startX.value, y: startY.value, width: w.value, height: h.value },
        e.translationX, e.translationY, box, CROP_INSET,
      );
      x.value = next.x;
      y.value = next.y;
    });

  /** One handle. Each edge it drags is clamped on its own, see resizeRect. */
  const handleGesture = (edges: CropEdges) =>
    Gesture.Pan()
      .onStart(() => {
        startX.value = x.value;
        startY.value = y.value;
        startW.value = w.value;
        startH.value = h.value;
      })
      .onUpdate(e => {
        const next = resizeRectInside(
          { x: startX.value, y: startY.value, width: startW.value, height: startH.value },
          e.translationX, e.translationY, edges, box, MIN_SIZE, CROP_INSET,
        );
        x.value = next.x;
        y.value = next.y;
        w.value = next.width;
        h.value = next.height;
      });

  const pinchPhoto = Gesture.Pinch()
    .onStart(() => { startZoom.value = zoom.value; })
    .onUpdate(e => {
      // Below 1 the photo would pull away from its own letterbox; above 8 it is
      // a handful of pixels filling the screen.
      zoom.value = Math.min(Math.max(startZoom.value * e.scale, 1), 8);
    });

  const panPhoto = Gesture.Pan()
    .minPointers(2)
    .onStart(() => {
      startTx.value = tx.value;
      startTy.value = ty.value;
    })
    .onUpdate(e => {
      tx.value = startTx.value + e.translationX;
      ty.value = startTy.value + e.translationY;
    });

  const photoGesture = Gesture.Simultaneous(pinchPhoto, panPhoto);

  const photoStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: tx.value },
      { translateY: ty.value },
      { scale: zoom.value },
    ],
  }));

  const boxStyle = useAnimatedStyle(() => ({
    left: x.value,
    top: y.value,
    width: w.value,
    height: h.value,
  }));

  // The dimmed surround, drawn as four bands so the crop stays clear.
  const shadeTop = useAnimatedStyle(() => ({ left: 0, right: 0, top: 0, height: y.value }));
  const shadeBottom = useAnimatedStyle(() => ({ left: 0, right: 0, top: y.value + h.value, bottom: 0 }));
  const shadeLeft = useAnimatedStyle(() => ({ left: 0, top: y.value, width: x.value, height: h.value }));
  const shadeRight = useAnimatedStyle(() => ({ left: x.value + w.value, top: y.value, right: 0, height: h.value }));

  // Reported inside the inset, which is the area the photo was fitted in.
  const apply = () =>
    onApply(
      { x: x.value - CROP_INSET, y: y.value - CROP_INSET, width: w.value, height: h.value },
      { zoom: zoom.value, translateX: tx.value, translateY: ty.value },
      inner,
    );
  register(apply);

  return (
    // collapsable={false} throughout: these views are pure layout, and a
    // flattened view takes its gesture target with it.
    <GestureDetector gesture={photoGesture}>
      <Animated.View style={{ flex: 1 }} collapsable={false}>
        <Animated.View style={[{ flex: 1, padding: CROP_INSET }, photoStyle]} collapsable={false}>
          <Image source={{ uri }} style={{ flex: 1, width: '100%' }} contentFit="contain" />
        </Animated.View>

        <Animated.View pointerEvents="none" style={[{ position: 'absolute', backgroundColor: 'rgba(0,0,0,0.55)' }, shadeTop]} />
        <Animated.View pointerEvents="none" style={[{ position: 'absolute', backgroundColor: 'rgba(0,0,0,0.55)' }, shadeBottom]} />
        <Animated.View pointerEvents="none" style={[{ position: 'absolute', backgroundColor: 'rgba(0,0,0,0.55)' }, shadeLeft]} />
        <Animated.View pointerEvents="none" style={[{ position: 'absolute', backgroundColor: 'rgba(0,0,0,0.55)' }, shadeRight]} />

        <GestureDetector gesture={moveBox}>
          <Animated.View
            collapsable={false}
            style={[
              { position: 'absolute', borderWidth: 1.5, borderColor: '#fff' },
              boxStyle,
            ]}
          >
            {/* Rule of thirds, the usual framing aid. */}
            <View pointerEvents="none" style={{ position: 'absolute', left: '33.33%', top: 0, bottom: 0, width: 1, backgroundColor: 'rgba(255,255,255,0.35)' }} />
            <View pointerEvents="none" style={{ position: 'absolute', left: '66.66%', top: 0, bottom: 0, width: 1, backgroundColor: 'rgba(255,255,255,0.35)' }} />
            <View pointerEvents="none" style={{ position: 'absolute', top: '33.33%', left: 0, right: 0, height: 1, backgroundColor: 'rgba(255,255,255,0.35)' }} />
            <View pointerEvents="none" style={{ position: 'absolute', top: '66.66%', left: 0, right: 0, height: 1, backgroundColor: 'rgba(255,255,255,0.35)' }} />
          </Animated.View>
        </GestureDetector>

        {/* Handles are siblings of the box, not children: a child outside its parent's bounds gets no touches on Android. */}
        {HANDLES.map(spec => (
          <CropHandle key={spec.key} spec={spec} x={x} y={y} w={w} h={h} box={box} gesture={handleGesture(spec.edges)} />
        ))}
      </Animated.View>
    </GestureDetector>
  );
}
