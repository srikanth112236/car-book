import { router } from 'expo-router';
import { Component, type ErrorInfo, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { captureSentryException } from '../lib/sentry';
import { colors, fonts, radii, spacing } from '../theme/tokens';

const p = colors.light;

type Props = {
  children: ReactNode;
};

type State = {
  hasError: boolean;
  errorMessage: string | null;
};

export class AppErrorBoundary extends Component<Props, State> {
  state: State = {
    hasError: false,
    errorMessage: null,
  };

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      errorMessage: error?.message || 'Unexpected screen error.',
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    captureSentryException(error, { componentStack: info.componentStack ?? '' });
  }

  private handleRetry = () => {
    this.setState({ hasError: false, errorMessage: null });
  };

  private handleGoHome = () => {
    this.setState({ hasError: false, errorMessage: null }, () => {
      try {
        router.replace('/(tabs)/home');
      } catch {
        /* router may not be mounted yet */
      }
    });
  };

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <View style={styles.container} accessibilityRole="alert">
        <Text style={styles.title}>Something went wrong</Text>
        <Text style={styles.body}>
          We hit an unexpected issue while displaying this screen. Your active ride and payments are safe.
        </Text>
        {__DEV__ && this.state.errorMessage ? (
          <Text style={styles.devDetail} numberOfLines={4}>
            {this.state.errorMessage}
          </Text>
        ) : null}
        <View style={styles.actions}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Try again"
            onPress={this.handleRetry}
            style={styles.primaryBtn}
          >
            <Text style={styles.primaryBtnText}>Try again</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Go home"
            onPress={this.handleGoHome}
            style={styles.secondaryBtn}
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
    backgroundColor: p.background,
    padding: spacing.pageMargin,
    justifyContent: 'center',
    gap: spacing.md,
  },
  title: {
    fontFamily: fonts.extrabold,
    fontSize: 24,
    color: p.onSurface,
  },
  body: {
    fontFamily: fonts.regular,
    fontSize: 15,
    lineHeight: 22,
    color: p.onSurfaceVariant,
  },
  devDetail: {
    fontFamily: fonts.medium,
    fontSize: 12,
    lineHeight: 18,
    color: p.error,
    backgroundColor: p.errorContainer,
    padding: spacing.sm,
    borderRadius: radii.md,
  },
  actions: {
    gap: spacing.sm,
    marginTop: spacing.sm,
  },
  primaryBtn: {
    minHeight: 48,
    borderRadius: radii.full,
    backgroundColor: p.primary,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.lg,
  },
  primaryBtnText: {
    fontFamily: fonts.extrabold,
    fontSize: 15,
    color: p.onPrimary,
  },
  secondaryBtn: {
    minHeight: 48,
    borderRadius: radii.full,
    borderWidth: 1,
    borderColor: p.outlineVariant,
    backgroundColor: p.surfaceContainerLowest,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.lg,
  },
  secondaryBtnText: {
    fontFamily: fonts.bold,
    fontSize: 15,
    color: p.onSurface,
  },
});
