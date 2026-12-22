import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useTheme } from '../theme/ThemeContext';

interface ProgressRingProps {
  progress: number; // 0.0 - 1.0
  size?: number;
  strokeWidth?: number;
  showLabel?: boolean;
}

/**
 * Pure React Native circular progress indicator (no SVG native dep needed).
 */
export function ProgressRing({
  progress,
  size = 34,
  strokeWidth = 2.5,
  showLabel = true,
}: ProgressRingProps) {
  const { theme } = useTheme();
  const clamped = Math.max(0, Math.min(1, progress));
  const pct = Math.round(clamped * 100);
  const half = size / 2;

  const rightAngle = Math.min(clamped, 0.5) * 360 - 135;
  const leftAngle = Math.max(0, clamped - 0.5) * 360 - 135;

  return (
    <View
      style={[
        styles.container,
        {
          width: size,
          height: size,
          borderRadius: half,
          borderWidth: strokeWidth,
          borderColor: theme.border,
        },
      ]}
    >
      {/* Right half arc */}
      {clamped > 0 ? (
        <View
          style={[
            styles.halfClip,
            { width: half, height: size, left: half },
          ]}
        >
          <View
            style={[
              styles.arcCircle,
              {
                width: size,
                height: size,
                borderRadius: half,
                borderWidth: strokeWidth,
                left: -half,
                borderTopColor: theme.accent,
                borderRightColor: theme.accent,
                borderBottomColor: 'transparent',
                borderLeftColor: 'transparent',
                transform: [{ rotate: `${rightAngle}deg` }],
              },
            ]}
          />
        </View>
      ) : null}

      {/* Left half arc */}
      {clamped > 0.5 ? (
        <View style={[styles.halfClip, { width: half, height: size, left: 0 }]}>
          <View
            style={[
              styles.arcCircle,
              {
                width: size,
                height: size,
                borderRadius: half,
                borderWidth: strokeWidth,
                left: 0,
                borderTopColor: 'transparent',
                borderRightColor: 'transparent',
                borderBottomColor: theme.accent,
                borderLeftColor: theme.accent,
                transform: [{ rotate: `${leftAngle}deg` }],
              },
            ]}
          />
        </View>
      ) : null}

      {showLabel ? (
        <Text
          style={[
            styles.label,
            { color: theme.textPrimary, fontSize: size <= 30 ? 8 : 9 },
          ]}
        >
          {pct}%
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  halfClip: {
    position: 'absolute',
    top: 0,
    overflow: 'hidden',
  },
  arcCircle: {
    position: 'absolute',
    top: 0,
  },
  label: {
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
  },
});
