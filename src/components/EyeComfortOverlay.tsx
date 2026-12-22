import React from 'react';
import { StyleSheet, View } from 'react-native';
import { useTheme } from '../theme/ThemeContext';

/**
 * Global non-interactive warmth (amber blue-light filter) and
 * sub-minimum screen dimness overlays for continuous night reading.
 */
export function EyeComfortOverlay() {
  const { warmthLevel, dimnessLevel } = useTheme();

  if (warmthLevel <= 0 && dimnessLevel <= 0) {
    return null;
  }

  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      {warmthLevel > 0 ? (
        <View
          style={[
            StyleSheet.absoluteFill,
            { backgroundColor: `rgba(255, 166, 72, ${warmthLevel.toFixed(3)})` },
          ]}
        />
      ) : null}
      {dimnessLevel > 0 ? (
        <View
          style={[
            StyleSheet.absoluteFill,
            { backgroundColor: `rgba(8, 10, 14, ${dimnessLevel.toFixed(3)})` },
          ]}
        />
      ) : null}
    </View>
  );
}
