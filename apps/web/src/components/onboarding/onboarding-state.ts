export type OnboardingProgress = Partial<Record<'welcome' | 'platform' | 'formulas' | 'forms' | 'builder' | 'code-editor', 'completed' | 'skipped'>>;

export function shouldShowWelcome(progress: OnboardingProgress | null): boolean {
  return progress !== null && !progress.welcome;
}
