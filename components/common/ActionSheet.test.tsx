import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render } from '@testing-library/react';

vi.mock('../../lib/ui/theme', () => ({
  useTheme: () => ({
    colors: { surface: '#fff', border: '#ddd', text: '#000', textMuted: '#777', textSecondary: '#555', danger: '#f00', bg: '#fff', isDark: false, glassBorder: '#ddd', accent: '#00f' },
    radius: { xl: 24, card: 16, md: 12 },
    font: { body: {}, bodyBold: {}, bodySemibold: {} },
    reduceAnimations: true,
  }),
}));
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }));
vi.mock('../../lib/ui/haptics', () => ({ tap: vi.fn() }));
vi.mock('../ui/GlassPanel', () => ({ GlassPanel: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));

import { ActionSheet } from './ActionSheet';

describe('ActionSheet runs an action after the sheet has closed', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('closes first; the action follows, not in the same tick', () => {
    const order: string[] = [];
    const { getByText } = render(
      <ActionSheet visible onClose={() => order.push('close')} actions={[{ key: 'x', label: 'Delete note', onPress: () => order.push('action') }]} />,
    );
    fireEvent.click(getByText('Delete note'));
    expect(order).toEqual(['close']);
    vi.runAllTimers();
    expect(order).toEqual(['close', 'action']);
  });

  it('an immediate action runs before the close, so a confirm sheet answers yes, not no', () => {
    const order: string[] = [];
    const { getByText } = render(
      <ActionSheet visible onClose={() => order.push('close')} actions={[{ key: 'x', label: 'Delete', immediate: true, onPress: () => order.push('action') }]} />,
    );
    fireEvent.click(getByText('Delete'));
    expect(order).toEqual(['action', 'close']);
  });
});
