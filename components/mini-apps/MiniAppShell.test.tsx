import React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { render } from '@testing-library/react';
import { MiniAppShell } from './MiniAppShell';
import { MiniAppEmbedContext } from '../../lib/mini-apps/miniAppEmbed';

vi.mock('../../lib/ui/theme', () => ({
  useTheme: () => ({
    colors: { bg: '#000', text: '#fff', textMuted: '#888', textSecondary: '#aaa', surface: '#111', glassBorder: '#222', accent: '#e06030', isDark: true },
    radius: { xl: 24, card: 16, md: 12, sm: 8, full: 999 },
    font: { displayBlack: {}, body: {}, bodyBold: {}, bodySemibold: {} },
    reduceAnimations: true,
  }),
}));
vi.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 47, bottom: 34, left: 0, right: 0 }) }));
vi.mock('expo-router', () => ({ usePathname: () => '/mini-apps/tasks' }));
vi.mock('../ui/BackButton', () => ({ BackButton: () => null }));
vi.mock('./MiniAppIcon', () => ({ MiniAppIcon: () => null }));
vi.mock('../../lib/mini-apps/miniAppCatalog', () => ({ miniAppByRoute: () => undefined }));
vi.mock('../../lib/ui/scrollActivity', () => ({ noteScroll: () => {} }));
vi.mock('../../lib/ui/responsive', () => ({
  useResponsiveLayout: () => ({ gutter: 16, contentMaxWidth: 600, isDesktop: false, isTablet: false, bottomChromePadding: 0, height: 852, width: 393, contentWidth: 393 }),
}));

// In the floating panel the panel supplies the header, and the shell drops its own, which
// is where headerRight was drawn. So every app's header action vanished there: Tasks,
// Shopping, Habits, World Clock and Notes had no way to add anything, and Dice, Markdown
// and Bill Split lost clear and share.
const Action = <button>Add task</button>;

function shell(embedded: boolean, props: Partial<React.ComponentProps<typeof MiniAppShell>> = {}) {
  return render(
    <MiniAppEmbedContext.Provider value={embedded}>
      <MiniAppShell title="Tasks" headerRight={Action} {...props}>
        <div>content</div>
      </MiniAppShell>
    </MiniAppEmbedContext.Provider>,
  );
}

describe('MiniAppShell header actions', () => {
  it('shows the header action when the app is floated in the panel', () => {
    const { getAllByText } = shell(true);
    expect(getAllByText('Add task')).toHaveLength(1);
  });

  it('shows it for the apps that do not scroll too (Calculator, Markdown, Money)', () => {
    const { getAllByText } = shell(true, { scrollable: false });
    expect(getAllByText('Add task')).toHaveLength(1);
  });

  it('puts it above the content, so it never covers or hides what the app shows', () => {
    for (const scrollable of [true, false]) {
      const { getByText, unmount } = shell(true, { scrollable });
      const action = getByText('Add task');
      const content = getByText('content');
      expect(action.compareDocumentPosition(content) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      unmount();
    }
  });

  it('shows it once, in the header, on the full-screen route, as before', () => {
    const { getAllByText } = shell(false);
    expect(getAllByText('Add task')).toHaveLength(1);
  });

  it('adds nothing when the app has no header action', () => {
    for (const scrollable of [true, false]) {
      const { getByText, queryByText, unmount } = shell(true, { headerRight: undefined, scrollable });
      expect(getByText('content')).toBeTruthy();
      expect(queryByText('Add task')).toBeNull();
      unmount();
    }
  });
});
