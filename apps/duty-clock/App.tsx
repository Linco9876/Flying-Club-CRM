import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import type { Session } from '@supabase/supabase-js';
import { supabase } from './src/lib/supabase';
import { LoginScreen } from './src/components/LoginScreen';
import { AppThemeProvider, type AppColours, useAppTheme } from './src/theme';

const DutyScreen = lazy(() => import('./src/components/DutyScreen').then(module => ({ default: module.DutyScreen })));

const AppContent = () => {
  const { colours, isDark } = useAppTheme();
  const styles = useMemo(() => createStyles(colours), [colours]);
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    void supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      setLoading(false);
    });
    const { data } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      setSession(nextSession);
      setLoading(false);
    });
    return () => data.subscription.unsubscribe();
  }, []);

  const renderLoading = (message: string) => (
    <View role="main" style={styles.loading}>
      <View style={styles.card}>
        <ActivityIndicator size="small" color={colours.blue} />
        <Text style={styles.title}>Duty Clock</Text>
        <Text style={styles.detail} accessibilityLiveRegion="polite">{message}</Text>
      </View>
    </View>
  );

  return (
    <SafeAreaProvider>
      <StatusBar style={isDark ? 'light' : 'dark'} />
      {loading ? (
        renderLoading('Checking your session')
      ) : session?.user ? (
        <Suspense fallback={renderLoading('Opening your duty clock')}><DutyScreen user={session.user} /></Suspense>
      ) : (
        <LoginScreen />
      )}
    </SafeAreaProvider>
  );
};

export default function App() {
  return <AppThemeProvider><AppContent /></AppThemeProvider>;
}

const createStyles = (colours: AppColours) => StyleSheet.create({
  loading: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colours.background, padding: 24 },
  card: { alignItems: 'center', gap: 8, width: '100%', maxWidth: 320, padding: 24, borderWidth: 1, borderRadius: 20, borderColor: colours.border, backgroundColor: colours.surface },
  title: { color: colours.ink, fontSize: 20, fontWeight: '700' },
  detail: { color: colours.muted, fontSize: 14 },
});
