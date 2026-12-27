import { router } from 'expo-router';
import { Component, type ErrorInfo, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { captureException } from '../lib/sentry';
import { colors, fonts, radii, spacing } from '../theme/tokens';

const p = colors.light;

type Props = {
  children: ReactNode;
};

type State = {
  hasError: boolean;
  message: string;
};

/**
 * Root React ErrorBoundary for Kwiqdo Pilot.
 * Reports render crashes to Sentry/GlitchTip (no-op when DSN is unset)
 * and provides high-contrast, 48px+ recovery actions.
 */
export class AppErrorBoundary extends Component<Props, State> {
  state: State = {
    hasError: false,
    message: '',
  };

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      message: error?.message || 'An unexpected error occurred.',
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    captureException(error, { componentStack: info.componentStack ?? '' });
    if (__DEV__) {
      console.error('[AppErrorBoundary]', error, info.componentStack);
    }
  }

  private handleRetry = (): void => {
    this.setState({ hasError: false, message: '' });
  };

  private handleGoHome = (): void => {
    this.setState({ hasError: false, message: '' });
    try {
      router.replace('/(tabs)/home');
    } catch {
      /* router may not be mounted yet */
    }
  };

  render(): ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <View style={styles.container} accessibilityRole="alert">
        <View style={styles.card}>
          <Text style={styles.title}>Something went wrong</Text>
          <Text style={styles.subtitle}>
            {this.state.message || 'Please try again or return to your home screen.'}
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Try again"
            onPress={this.handleRetry}
            style={({ pressed }) => [styles.primaryBtn, pressed && styles.pressed]}
          >
            <Text style={styles.primaryBtnText}>Try again</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Go home"
            onPress={this.handleGoHome}
            style={({ pressed }) => [styles.secondaryBtn, pressed && styles.pressed]}
          >
            <Text style={styles.secondaryBtnText}>Go home</Text>
          </Pressable>
        </View>
      </View>
    );
  }
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#071A14',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.pageMargin,
  },
  card: {
    width: '100%',
    maxWidth: 420,
    backgroundColor: '#FFFFFF',
    borderRadius: radii.xl,
    padding: 24,
    gap: 12,
  },
  title: {
    fontFamily: fonts.extrabold,
    fontSize: 20,
    color: p.onBackground,
  },
  subtitle: {
    fontFamily: fonts.medium,
    fontSize: 14,
    lineHeight: 20,
    color: p.onSurfaceVariant,
    marginBottom: 4,
  },
  primaryBtn: {
    minHeight: 52,
    borderRadius: radii.full,
    backgroundColor: p.primary,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 20,
  },
  primaryBtnText: {
    fontFamily: fonts.extrabold,
    fontSize: 15,
    color: '#FFFFFF',
  },
  secondaryBtn: {
    minHeight: 52,
    borderRadius: radii.full,
    backgroundColor: '#F1F5F2',
    borderWidth: 1,
    borderColor: '#D4E0D8',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 20,
  },
  secondaryBtnText: {
    fontFamily: fonts.bold,
    fontSize: 15,
    color: p.onBackground,
  },
  pressed: {
    opacity: 0.84,
  },
});
