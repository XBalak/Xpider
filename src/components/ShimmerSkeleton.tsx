import React, { useEffect, useRef } from 'react';
import { Animated, Easing, StyleSheet, View } from 'react-native';
import { useTheme } from '../theme/ThemeContext';
import { RADII } from '../theme/tokens';
import { ViewMode } from '../types/models';

interface LibraryShimmerSkeletonProps {
  viewMode: ViewMode;
  numColumns: number;
  cardWidth: number;
  gridGap: number;
  count?: number;
}

/**
 * Calm editorial shimmering skeleton placeholders shown while Xpider scans
 * device storage for supported books and comics.
 */
export function LibraryShimmerSkeleton({
  viewMode,
  numColumns,
  cardWidth,
  gridGap,
  count,
}: LibraryShimmerSkeletonProps) {
  const { theme } = useTheme();
  const shimmer = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(shimmer, {
          toValue: 1,
          duration: 750,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
        Animated.timing(shimmer, {
          toValue: 0,
          duration: 750,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: true,
        }),
      ]),
    );
    loop.start();
    return () => {
      loop.stop();
    };
  }, [shimmer]);

  const pulseOpacity = shimmer.interpolate({
    inputRange: [0, 1],
    outputRange: [0.42, 0.92],
  });

  const itemCount = count ?? (viewMode === 'GRID' ? numColumns * 3 : 6);
  const placeholders = Array.from({ length: itemCount }, (_, i) => i);

  if (viewMode === 'LIST') {
    return (
      <View style={styles.listStack}>
        {placeholders.map(idx => (
          <View
            key={idx}
            style={[
              styles.listCard,
              {
                backgroundColor: theme.surface,
                borderColor: theme.border,
              },
            ]}
          >
            <Animated.View
              style={[
                styles.listCover,
                {
                  backgroundColor: theme.surfaceElevated,
                  opacity: pulseOpacity,
                },
              ]}
            />
            <View style={styles.listCopy}>
              <Animated.View
                style={[
                  styles.lineTitle,
                  {
                    backgroundColor: theme.surfaceElevated,
                    opacity: pulseOpacity,
                  },
                ]}
              />
              <Animated.View
                style={[
                  styles.lineShort,
                  {
                    backgroundColor: theme.surfaceElevated,
                    opacity: pulseOpacity,
                  },
                ]}
              />
              <Animated.View
                style={[
                  styles.lineMeta,
                  {
                    backgroundColor: theme.surfaceElevated,
                    opacity: pulseOpacity,
                  },
                ]}
              />
            </View>
          </View>
        ))}
      </View>
    );
  }

  return (
    <View style={[styles.gridWrap, { gap: gridGap }]}>
      {placeholders.map(idx => (
        <View
          key={idx}
          style={[
            styles.gridCard,
            {
              width: cardWidth,
              backgroundColor: theme.surface,
              borderColor: theme.border,
            },
          ]}
        >
          <Animated.View
            style={[
              styles.gridCover,
              {
                backgroundColor: theme.surfaceElevated,
                opacity: pulseOpacity,
              },
            ]}
          />
          <View style={styles.gridInfo}>
            <Animated.View
              style={[
                styles.gridTitleLine,
                {
                  backgroundColor: theme.surfaceElevated,
                  opacity: pulseOpacity,
                },
              ]}
            />
            <Animated.View
              style={[
                styles.gridBarLine,
                {
                  backgroundColor: theme.surfaceElevated,
                  opacity: pulseOpacity,
                },
              ]}
            />
          </View>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  gridWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
  gridCard: {
    borderRadius: RADII.lg,
    borderWidth: 1,
    padding: 8,
    marginBottom: 4,
  },
  gridCover: {
    width: '100%',
    aspectRatio: 0.72,
    borderRadius: RADII.md,
  },
  gridInfo: {
    paddingTop: 8,
    paddingHorizontal: 2,
    gap: 6,
  },
  gridTitleLine: {
    height: 12,
    width: '78%',
    borderRadius: 6,
  },
  gridBarLine: {
    height: 6,
    width: '48%',
    borderRadius: 4,
  },
  listStack: {
    gap: 10,
  },
  listCard: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: RADII.lg,
    borderWidth: 1,
    padding: 12,
    gap: 12,
  },
  listCover: {
    width: 44,
    height: 58,
    borderRadius: RADII.sm,
  },
  listCopy: {
    flex: 1,
    gap: 7,
  },
  lineTitle: {
    height: 13,
    width: '68%',
    borderRadius: 6,
  },
  lineShort: {
    height: 10,
    width: '28%',
    borderRadius: 5,
  },
  lineMeta: {
    height: 9,
    width: '46%',
    borderRadius: 5,
  },
});
