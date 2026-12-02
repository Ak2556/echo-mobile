import * as React from 'react';
import { View, type ViewProps } from 'react-native';

/**
 * expo-image stub for the `ui` vitest project.
 *
 * expo-image imports expo-modules-core at module load, which reaches for the
 * Expo native runtime and throws under jsdom ("Cannot read properties of
 * undefined (reading 'EventEmitter')"). Any component that renders an image —
 * which is most of them — is untestable without this.
 *
 * `source` is kept on the element so tests can assert which image was rendered,
 * and so are the loading props. Those are the ones that regress invisibly: a
 * missing `recyclingKey` shows the previous row's photo for a frame in a
 * recycled list, and a missing `transition` pops the image in against grey.
 * Neither is visible in a snapshot, so they have to be assertable directly.
 */
export interface ImageProps extends ViewProps {
  source?: unknown;
  contentFit?: string;
  transition?: number;
  placeholder?: unknown;
  cachePolicy?: string;
  recyclingKey?: string;
  tintColor?: string;
  contentPosition?: unknown;
  priority?: string;
  onLoad?: (event: { source: { width: number; height: number } }) => void;
  onError?: (event: { error: string }) => void;
}

/**
 * The images currently mounted, with the handlers they were last given, so a test can make one load or
 * fail the way the native view would. `mounts` counts views created per URI: a retry that remounts the
 * image (a new request) is a second mount, where the same view told the same source again would not be.
 */
interface Mounted { uri: string | undefined; onLoad?: ImageProps['onLoad']; onError?: ImageProps['onError'] }
const live = new Set<Mounted>();
const mounts = new Map<string, number>();
export const imageStub = {
  /** Mounted images showing `uri`, oldest first. */
  mounted: (uri: string): Mounted[] => [...live].filter(m => m.uri === uri),
  mountCount: (uri: string): number => mounts.get(uri) ?? 0,
  /** What the native view does when a download fails or an image decodes. */
  fail: (uri: string, error = 'Network request failed'): void => { imageStub.mounted(uri).at(-1)?.onError?.({ error }); },
  load: (uri: string, width = 1000, height = 800): void => { imageStub.mounted(uri).at(-1)?.onLoad?.({ source: { width, height } }); },
  reset: (): void => { live.clear(); mounts.clear(); },
};

function sourceUri(source: unknown): string | undefined {
  if (typeof source === 'string') return source;
  if (source && typeof source === 'object' && 'uri' in source) {
    const uri = (source as { uri?: unknown }).uri;
    return typeof uri === 'string' ? uri : undefined;
  }
  return undefined;
}

function placeholderLabel(placeholder: unknown): string | undefined {
  if (placeholder == null) return undefined;
  if (typeof placeholder === 'string') return placeholder;
  if (typeof placeholder === 'object') {
    const p = placeholder as Record<string, unknown>;
    for (const key of ['blurhash', 'thumbhash', 'uri']) {
      if (typeof p[key] === 'string') return p[key] as string;
    }
  }
  return String(placeholder);
}

/**
 * react-native-web drops unknown props rather than forwarding them to the DOM,
 * so a bare `data-*` attribute never survives the render. `dataSet` is the
 * channel it does forward — {imageSource: 'x'} arrives as data-image-source="x".
 */
export const Image = React.forwardRef<unknown, ImageProps>(
  ({ source, contentFit, transition, placeholder, cachePolicy, recyclingKey, tintColor, contentPosition, priority, onLoad, onError, children, ...rest }, ref) => {
    const uri = sourceUri(source);
    const me = React.useRef<Mounted>({ uri, onLoad, onError }).current;
    me.uri = uri; me.onLoad = onLoad; me.onError = onError; // the latest handlers, as the native view would call them
    React.useEffect(() => {
      live.add(me);
      if (uri) mounts.set(uri, (mounts.get(uri) ?? 0) + 1);
      return () => { live.delete(me); };
      // Once per mounted view. A view that is handed another source is the same mount, as on a device.
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
    return React.createElement(
      View,
      {
        ...rest,
        ref,
        dataSet: {
          imageSource: uri,
          contentFit,
          transition: transition == null ? undefined : String(transition),
          placeholder: placeholderLabel(placeholder),
          cachePolicy,
          recyclingKey,
          tintColor,
          contentPosition: contentPosition == null ? undefined : JSON.stringify(contentPosition),
          priority,
        },
      } as never,
      children,
    );
  },
);
Image.displayName = 'Image(Stub)';

export const ImageBackground = Image;
export function useImage() { return null; }

export default { Image, ImageBackground, useImage };
