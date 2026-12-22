import React from 'react';
import {
  Image,
  NativeSyntheticEvent,
  Platform,
  Pressable,
  requireNativeComponent,
  StyleProp,
  StyleSheet,
  UIManager,
  ViewStyle,
} from 'react-native';
import { ReadingDirection, ZoomFitMode } from '../types/models';

export interface ZoomSingleTapEvent {
  xFraction: number;
  yFraction: number;
}

export interface ZoomPageSwipeEvent {
  delta: number;
}

export interface ZoomChangeEvent {
  scale: number;
  minScale: number;
  maxScale: number;
  relativeScale: number;
  isZoomed: boolean;
}

export interface ZoomImageLoadEvent {
  width: number;
  height: number;
  tiled: boolean;
}

export interface ZoomImageErrorEvent {
  message: string;
}

interface NativeXpiderZoomPageProps {
  sourceUri: string;
  fitMode?: ZoomFitMode;
  readingDirection?: ReadingDirection;
  doubleTapZoomScale?: number;
  maxZoomScale?: number;
  keepZoomLevel?: boolean;
  initialZoomRatio?: number;
  resetToken?: number;
  style?: StyleProp<ViewStyle>;
  onSingleTap?: (e: NativeSyntheticEvent<ZoomSingleTapEvent>) => void;
  onPageSwipe?: (e: NativeSyntheticEvent<ZoomPageSwipeEvent>) => void;
  onZoomChange?: (e: NativeSyntheticEvent<ZoomChangeEvent>) => void;
  onImageLoad?: (e: NativeSyntheticEvent<ZoomImageLoadEvent>) => void;
  onImageError?: (e: NativeSyntheticEvent<ZoomImageErrorEvent>) => void;
}

const NATIVE_VIEW_NAME = 'XpiderZoomPage';

function isNativeZoomViewAvailable(): boolean {
  if (Platform.OS !== 'android') {
    return false;
  }
  try {
    return UIManager.getViewManagerConfig?.(NATIVE_VIEW_NAME) != null;
  } catch {
    return false;
  }
}

const HAS_NATIVE_ZOOM_VIEW = isNativeZoomViewAvailable();

const NativeXpiderZoomPage = HAS_NATIVE_ZOOM_VIEW
  ? requireNativeComponent<NativeXpiderZoomPageProps>(NATIVE_VIEW_NAME)
  : null;

export interface ZoomableComicPageProps {
  sourceUri: string;
  fitMode: ZoomFitMode;
  readingDirection: ReadingDirection;
  doubleTapZoomScale: number;
  maxZoomScale?: number;
  keepZoomLevel: boolean;
  initialZoomRatio?: number;
  resetToken: number;
  style?: StyleProp<ViewStyle>;
  onSingleTap: (event: ZoomSingleTapEvent) => void;
  onPageSwipe: (delta: number) => void;
  onZoomChange: (event: ZoomChangeEvent) => void;
  onImageLoad?: (event: ZoomImageLoadEvent) => void;
  onImageError?: (message: string) => void;
}

/**
 * Industry-level native tiled comic page viewer (BitmapRegionDecoder + UI-thread gestures).
 * Gracefully falls back to standard <Image> if running inside an older native binary.
 */
export function ZoomableComicPage({
  sourceUri,
  fitMode,
  readingDirection,
  doubleTapZoomScale,
  maxZoomScale = 5.0,
  keepZoomLevel,
  initialZoomRatio = 1.0,
  resetToken,
  style,
  onSingleTap,
  onPageSwipe,
  onZoomChange,
  onImageLoad,
  onImageError,
}: ZoomableComicPageProps) {
  const fallbackWidthRef = React.useRef(1);

  if (!NativeXpiderZoomPage) {
    return (
      <Pressable
        style={[styles.fill, style]}
        onLayout={e => {
          fallbackWidthRef.current = Math.max(1, e.nativeEvent.layout.width);
        }}
        onPress={e => {
          onSingleTap({
            xFraction: Math.min(
              1,
              Math.max(0, e.nativeEvent.locationX / fallbackWidthRef.current),
            ),
            yFraction: 0.5,
          });
        }}
      >
        <Image
          source={{ uri: sourceUri }}
          style={styles.fill}
          resizeMode="contain"
          onError={() => onImageError?.('Could not display this page image.')}
        />
      </Pressable>
    );
  }

  return (
    <NativeXpiderZoomPage
      sourceUri={sourceUri}
      fitMode={fitMode}
      readingDirection={readingDirection}
      doubleTapZoomScale={doubleTapZoomScale}
      maxZoomScale={maxZoomScale}
      keepZoomLevel={keepZoomLevel}
      initialZoomRatio={initialZoomRatio}
      resetToken={resetToken}
      style={[styles.fill, style]}
      onSingleTap={e => onSingleTap(e.nativeEvent)}
      onPageSwipe={e => onPageSwipe(e.nativeEvent.delta)}
      onZoomChange={e => onZoomChange(e.nativeEvent)}
      onImageLoad={e => onImageLoad?.(e.nativeEvent)}
      onImageError={e => onImageError?.(e.nativeEvent.message)}
    />
  );
}

const styles = StyleSheet.create({
  fill: {
    flex: 1,
    width: '100%',
    height: '100%',
  },
});
