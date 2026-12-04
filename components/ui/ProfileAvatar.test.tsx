import { describe, expect, it, vi } from 'vitest';
import { render } from '@testing-library/react';
import { ProfileAvatar } from './ProfileAvatar';

// vi.mock calls are hoisted above the imports, so ProfileAvatar sees these.
vi.mock('../../lib/ui/theme', () => ({
  useTheme: () => ({ colors: { accent: '#09090B', text: '#111', textMuted: '#6E6E77' } }),
}));
// The label text itself is looked up through ttx; the identity function keeps this about the structure.
vi.mock('../../lib/i18n/i18n', () => ({ ttx: (s: string) => s }));
// The viewer has its own tests and pulls in the gesture stack.
vi.mock('./ZoomableImageViewer', () => ({ ZoomableImageViewer: () => null }));

/**
 * The avatar at the top of Profile opens the photo full screen. It had no label and no role, so TalkBack read it
 * as just "button" (Android walk, 2026-12-04).
 */
describe('ProfileAvatar', () => {
  it('names the photo press for a screen reader, with the person it belongs to', () => {
    const { container } = render(
      <ProfileAvatar displayName="Akash" avatarColor="#E06030" avatarUrl="https://example.invalid/a.jpg" />,
    );
    const press = container.querySelector('[aria-label="Akash, Profile photo"]');
    expect(press).not.toBeNull();
  });

  it('still has a name when there is no display name', () => {
    const { container } = render(
      <ProfileAvatar displayName="" avatarColor="#E06030" avatarUrl="https://example.invalid/a.jpg" />,
    );
    expect(container.querySelector('[aria-label="Profile photo"]')).not.toBeNull();
  });

  it('is a pressable the screen reader can focus, not an unlabelled container', () => {
    const { container } = render(
      <ProfileAvatar displayName="Akash" avatarColor="#E06030" avatarUrl="https://example.invalid/a.jpg" />,
    );
    const press = container.querySelector('[aria-label="Akash, Profile photo"]') as HTMLElement;
    expect(press.getAttribute('role')).toBeTruthy();
    expect(press.getAttribute('tabindex')).toBe('0');
  });

  it('has nothing to press when there is no photo (initial letter only)', () => {
    const { container } = render(<ProfileAvatar displayName="Akash" avatarColor="#E06030" />);
    expect(container.querySelector('[aria-label$="Profile photo"]')).toBeNull();
  });
});
