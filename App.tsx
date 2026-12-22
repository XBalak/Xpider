import React, { useEffect } from 'react';
import {
  Alert,
  AppState,
  BackHandler,
  DeviceEventEmitter,
  Pressable,
  StatusBar,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import {
  SafeAreaProvider,
  useSafeAreaInsets,
} from 'react-native-safe-area-context';
import { ThemeProvider, useTheme } from './src/theme/ThemeContext';
import { useXpiderStore } from './src/store/useXpiderStore';
import { AppTab, FileEntryDescriptor } from './src/types/models';
import { EXTERNAL_FILE_ERROR_EVENT, EXTERNAL_FILE_EVENT } from './src/native';
import { LibraryScreen } from './src/screens/LibraryScreen';
import { ReaderScreen } from './src/screens/ReaderScreen';
import { SettingsScreen } from './src/screens/SettingsScreen';
import { EyeComfortOverlay } from './src/components/EyeComfortOverlay';

const TABS: Array<{ id: AppTab; label: string; glyph: string }> = [
  { id: 'LIBRARY', label: 'Library', glyph: '◫' },
  { id: 'SETTINGS', label: 'Settings', glyph: '⚙' },
];

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

class AppErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  state: ErrorBoundaryState = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error?.message || 'Unexpected error occurred.',
    };
  }

  render() {
    if (this.state.hasError) {
      return (
        <View style={styles.errorRoot}>
          <Text style={styles.errorTitle}>Something went wrong</Text>
          <Text style={styles.errorCopy}>{this.state.message}</Text>
          <Pressable
            onPress={() => this.setState({ hasError: false, message: '' })}
            style={styles.errorBtn}
          >
            <Text style={styles.errorBtnText}>Reload App</Text>
          </Pressable>
        </View>
      );
    }
    return this.props.children;
  }
}

function AppShell() {
  const { theme } = useTheme();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();

  const activeTab = useXpiderStore(state => state.activeTab);
  const setActiveTab = useXpiderStore(state => state.setActiveTab);
  const activeReaderItemId = useXpiderStore(state => state.activeReaderItemId);
  const hydrate = useXpiderStore(state => state.hydrate);
  const checkPendingExternalFile = useXpiderStore(
    state => state.checkPendingExternalFile,
  );
  const handleExternalFile = useXpiderStore(state => state.handleExternalFile);
  const setNoticeMessage = useXpiderStore(state => state.setNoticeMessage);
  const recheckStoragePermissionAndScan = useXpiderStore(
    state => state.recheckStoragePermissionAndScan,
  );

  useEffect(() => {
    hydrate().catch(() => {});
    const eventSub = DeviceEventEmitter.addListener(
      EXTERNAL_FILE_EVENT,
      (file: FileEntryDescriptor) => {
        if (file && file.uri) {
          handleExternalFile(file);
        }
      },
    );
    const errorEventSub = DeviceEventEmitter.addListener(
      EXTERNAL_FILE_ERROR_EVENT,
      (message: string) => {
        if (message) {
          setNoticeMessage(message);
          Alert.alert('Unsupported File', message);
        }
      },
    );
    const appStateSub = AppState.addEventListener('change', nextState => {
      if (nextState === 'active') {
        checkPendingExternalFile().catch(() => {});
        recheckStoragePermissionAndScan().catch(() => {});
      }
    });
    const backSub = BackHandler.addEventListener('hardwareBackPress', () => {
      const state = useXpiderStore.getState();
      if (state.activeReaderItemId) {
        state.closeReader();
        return true;
      }
      if (state.activeTab !== 'LIBRARY') {
        state.setActiveTab('LIBRARY');
        return true;
      }
      if (state.searchOpen || state.searchQuery.length > 0) {
        state.setSearchQuery('');
        state.setSearchOpen(false);
        return true;
      }
      return false;
    });
    return () => {
      eventSub.remove();
      errorEventSub.remove();
      appStateSub.remove();
      backSub.remove();
    };
  }, [
    hydrate,
    checkPendingExternalFile,
    handleExternalFile,
    setNoticeMessage,
    recheckStoragePermissionAndScan,
  ]);

  const useSideRail = width >= 840;

  return (
    <View style={[styles.root, { backgroundColor: theme.background }]}>
      <StatusBar barStyle={theme.isDark ? 'light-content' : 'dark-content'} />

      {activeReaderItemId ? (
        <ReaderScreen />
      ) : (
        <View
          style={[
            styles.shell,
            useSideRail ? styles.shellRow : styles.shellColumn,
            { paddingTop: insets.top },
          ]}
        >
          {useSideRail ? (
            <View
              style={[
                styles.sideRail,
                {
                  backgroundColor: theme.surface,
                  borderRightColor: theme.border,
                  paddingBottom: insets.bottom + 16,
                },
              ]}
            >
              {TABS.map(tab => {
                const active = activeTab === tab.id;
                return (
                  <Pressable
                    key={tab.id}
                    onPress={() => setActiveTab(tab.id)}
                    style={[
                      styles.railItem,
                      active && { backgroundColor: theme.accentSoft },
                    ]}
                  >
                    <Text
                      style={[
                        styles.tabGlyph,
                        { color: active ? theme.accent : theme.textSecondary },
                      ]}
                    >
                      {tab.glyph}
                    </Text>
                    <Text
                      style={[
                        styles.tabLabel,
                        { color: active ? theme.accent : theme.textSecondary },
                      ]}
                    >
                      {tab.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          ) : null}

          <View style={styles.screenHost}>
            {activeTab === 'LIBRARY' ? <LibraryScreen /> : <SettingsScreen />}
          </View>

          {!useSideRail ? (
            <View
              style={[
                styles.bottomBar,
                {
                  backgroundColor: theme.surface,
                  borderTopColor: theme.border,
                  paddingBottom: Math.max(insets.bottom, 8),
                },
              ]}
            >
              {TABS.map(tab => {
                const active = activeTab === tab.id;
                return (
                  <Pressable
                    key={tab.id}
                    onPress={() => setActiveTab(tab.id)}
                    style={styles.tabBtn}
                  >
                    <Text
                      style={[
                        styles.tabGlyph,
                        { color: active ? theme.accent : theme.textSecondary },
                      ]}
                    >
                      {tab.glyph}
                    </Text>
                    <Text
                      style={[
                        styles.tabLabel,
                        {
                          color: active ? theme.accent : theme.textSecondary,
                          fontWeight: active ? '700' : '500',
                        },
                      ]}
                    >
                      {tab.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          ) : null}
        </View>
      )}

      <EyeComfortOverlay />
    </View>
  );
}

function App() {
  return (
    <AppErrorBoundary>
      <SafeAreaProvider>
        <ThemeProvider>
          <AppShell />
        </ThemeProvider>
      </SafeAreaProvider>
    </AppErrorBoundary>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  shell: {
    flex: 1,
  },
  shellColumn: {
    flexDirection: 'column',
  },
  shellRow: {
    flexDirection: 'row',
  },
  screenHost: {
    flex: 1,
  },
  bottomBar: {
    flexDirection: 'row',
    borderTopWidth: 1,
    paddingTop: 8,
  },
  tabBtn: {
    flex: 1,
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
    paddingVertical: 6,
  },
  sideRail: {
    width: 84,
    borderRightWidth: 1,
    paddingTop: 24,
    paddingHorizontal: 8,
    gap: 10,
  },
  railItem: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 12,
    borderRadius: 14,
    gap: 4,
  },
  tabGlyph: {
    fontSize: 18,
    lineHeight: 22,
    includeFontPadding: true,
  },
  tabLabel: {
    fontSize: 11,
    lineHeight: 16,
    includeFontPadding: true,
  },
  errorRoot: {
    flex: 1,
    backgroundColor: '#1A1E24',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
    gap: 12,
  },
  errorTitle: {
    color: '#F4EFE4',
    fontSize: 20,
    fontWeight: '700',
  },
  errorCopy: {
    color: '#B8BFC9',
    fontSize: 13,
    textAlign: 'center',
  },
  errorBtn: {
    backgroundColor: '#C26D4A',
    paddingHorizontal: 22,
    paddingVertical: 11,
    borderRadius: 999,
  },
  errorBtnText: {
    color: '#FBF8F1',
    fontWeight: '700',
  },
});

export default App;
