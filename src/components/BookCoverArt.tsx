import React, { useEffect, useState } from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';
import { ComicItem } from '../types/models';
import { RADII, TYPOGRAPHY } from '../theme/tokens';
import { normalizeFileUri } from '../services/mediaCache';
import { useXpiderStore } from '../store/useXpiderStore';

interface BookCoverArtProps {
  item: ComicItem;
  compact?: boolean;
}

/**
 * Renders the cached `.cbr` cover thumbnail when extracted, falling back
 * to calm geometric artwork while loading.
 */
export function BookCoverArt({
  item,
  compact = false,
}: BookCoverArtProps) {
  const [failedUri, setFailedUri] = useState<string | null>(null);
  const recoverMissingCover = useXpiderStore(
    state => state.recoverMissingCover,
  );
  const coverUri = item.coverCachePath
    ? normalizeFileUri(item.coverCachePath)
    : null;
  const showImage = Boolean(coverUri && coverUri !== failedUri);

  useEffect(() => {
    if (!coverUri && failedUri !== null) {
      setFailedUri(null);
    }
  }, [coverUri, failedUri]);

  const [base, mid, dark] = item.coverPalette;
  const isLightBase = isColorLight(base);
  const titleColor = isLightBase ? dark : '#F4EFE4';

  return (
    <View
      style={[
        styles.cover,
        compact ? styles.compactCover : styles.fullCover,
        { backgroundColor: base },
      ]}
    >
      {showImage && coverUri ? (
        <Image
          source={{ uri: coverUri }}
          style={StyleSheet.absoluteFill}
          resizeMode="cover"
          onError={() => {
            setFailedUri(coverUri);
            recoverMissingCover(item.id);
          }}
        />
      ) : (
        <>
          <View
            style={[
              styles.horizonBand,
              { backgroundColor: mid, opacity: 0.72 },
            ]}
          />
          <View
            style={[
              styles.lowerRidge,
              { backgroundColor: dark, opacity: 0.85 },
            ]}
          />
          <View
            style={[
              styles.sunOrb,
              compact ? styles.sunOrbCompact : styles.sunOrbFull,
              { backgroundColor: isLightBase ? '#FBF8F1' : mid, opacity: 0.42 },
            ]}
          />
          {!compact ? (
            <View style={styles.titleBlock}>
              <Text
                numberOfLines={2}
                style={[styles.coverTitle, { color: titleColor }]}
              >
                {item.title}
              </Text>
            </View>
          ) : null}
        </>
      )}
    </View>
  );
}

function isColorLight(hex: string): boolean {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) {
    return true;
  }
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return (r * 299 + g * 587 + b * 114) / 1000 > 155;
}

const styles = StyleSheet.create({
  cover: {
    overflow: 'hidden',
    position: 'relative',
    justifyContent: 'space-between',
  },
  fullCover: {
    width: '100%',
    aspectRatio: 0.72,
    borderRadius: RADII.md,
    padding: 12,
  },
  compactCover: {
    width: 44,
    height: 58,
    borderRadius: RADII.sm,
  },
  horizonBand: {
    position: 'absolute',
    left: -18,
    right: -18,
    bottom: '22%',
    height: '44%',
    borderTopLeftRadius: 90,
    borderTopRightRadius: 48,
    transform: [{ rotate: '-5deg' }],
  },
  lowerRidge: {
    position: 'absolute',
    left: -12,
    right: -24,
    bottom: -16,
    height: '38%',
    borderTopLeftRadius: 56,
    borderTopRightRadius: 96,
    transform: [{ rotate: '4deg' }],
  },
  sunOrb: {
    position: 'absolute',
    borderRadius: 999,
  },
  sunOrbFull: {
    width: 38,
    height: 38,
    right: 16,
    top: '32%',
  },
  sunOrbCompact: {
    width: 12,
    height: 12,
    right: 6,
    top: 10,
  },
  titleBlock: {
    zIndex: 2,
  },
  coverTitle: {
    fontFamily: TYPOGRAPHY.serifFamily,
    fontSize: 16,
    fontWeight: '700',
    lineHeight: 20,
    letterSpacing: -0.2,
  },
});
