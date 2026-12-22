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
  const safeProgress = Number.isFinite(progress) ? progress : 0;
  const clamped = Math.max(0, Math.min(1, safeProgress));
  const pct = Math.round(clamped * 100);
  const half = size / 2;
  const stroke = Math.max(0, Math.min(strokeWidth, half));

  const rightAngle = Math.min(clamped, 0.5) * 360 - 135;
  const leftAngle = Math.max(0, clamped - 0.5) * 360 - 135;

  const ringGeometry = {
    width: size,
    height: size,
    borderRadius: half,
    borderWidth: stroke,
  };

  return (
    <View style={[styles.container, { width: size, height: size }]}>
      {/* Background track ring rendered as a sibling so absolute children align to (0, 0) */}
      <View
        pointerEvents="none"
        style={[styles.ring, ringGeometry, { borderColor: theme.border }]}
      />

      {clamped >= 1 ? (
        <View
          pointerEvents="none"
          style={[styles.ring, ringGeometry, { borderColor: theme.accent }]}
        />
      ) : (
        <>
          {/* Right half arc (0% - 50%) */}
          {clamped > 0 ? (
            <View
              pointerEvents="none"
              style={[styles.halfClip, { left: half, right: 0 }]}
            >
              <View
                style={[
                  styles.arcCircle,
                  ringGeometry,
                  {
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

          {/* Left half arc (50% - 100%) */}
          {clamped > 0.5 ? (
            <View
              pointerEvents="none"
              style={[styles.halfClip, { left: 0, width: half }]}
            >
              <View
                style={[
                  styles.arcCircle,
                  ringGeometry,
                  {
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
        </>
      )}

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
    flexShrink: 0,
  },
  ring: {
    position: 'absolute',
    top: 0,
    left: 0,
  },
  halfClip: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    overflow: 'hidden',
  },
  arcCircle: {
    position: 'absolute',
    top: 0,
  },
  label: {
    fontWeight: '600',
    fontVariant: ['tabular-nums'],
    textAlign: 'center',
    includeFontPadding: false,
  },
});
