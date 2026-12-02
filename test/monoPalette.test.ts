import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// Mono palette, 2026-11-28: the theme's own accent (white on dark, black on
// light) is the default; tool icons share one neutral plate; no orange gradient.
const read = (p: string) => readFileSync(p, 'utf8');

const store = new Map<string, unknown>();
vi.mock('../store/persist', () => ({
  persistGet: (k: string, d: unknown) => (store.has(k) ? store.get(k) : d),
  persistSet: (k: string, v: unknown) => { store.set(k, v); },
  storage: {},
}));

describe('default accent', () => {
  beforeEach(() => { store.clear(); vi.resetModules(); });
  const load = async () => (await import('../store/slices/settingsSlice')).getAccentColor();

  it('is empty (the theme accent) on a fresh install', async () => {
    expect(await load()).toBe('');
  });

  it('moves the former olive and ember defaults to the theme accent once', async () => {
    store.set('accentColor', '#7A8B4E');
    expect(await load()).toBe('');
    store.clear(); vi.resetModules();
    store.set('accentColor', '#e06030');
    expect(await load()).toBe('');
  });

  it('keeps an accent someone picked that was never a default', async () => {
    store.set('accentColor', '#6E5E8B');
    expect(await load()).toBe('#6E5E8B');
  });
});

describe('Mono surfaces', () => {
  it('tool icons are a coloured glyph on a faint wash, not a full-colour gradient', () => {
    const icon = read('components/mini-apps/MiniAppIcon.tsx');
    expect(icon).not.toMatch(/LinearGradient/);
    expect(icon).toMatch(/backgroundColor: withAlpha\(tint, active \? 0\.3/);
  });

  it('each main tool has its own hue, none of them red or the logo ember', () => {
    // Read from source: importing the component pulls the store, which this file mocks.
    const block = read('components/mini-apps/MiniAppIcon.tsx').split('export const TOOL_TINT')[1].split('};')[0];
    const hues = [...block.matchAll(/'(#[0-9A-Fa-f]{6})'/g)].map(m => m[1].toUpperCase());
    expect(hues).toHaveLength(10);
    expect(new Set(hues).size).toBe(10);
    for (const h of hues) expect(['#EF4444', '#E06030', '#F0506E']).not.toContain(h);
  });

  it('the Daily Question and next-step cards on Home have no orange gradient', () => {
    expect(read('app/(tabs)/home.tsx')).not.toMatch(/BRAND\.emberFrom/);
  });

  it('buttons on the accent never hard-code white text (white accent = invisible)', () => {
    for (const f of [
      'components/common/ErrorState.tsx', 'components/ai/SessionsDrawer.tsx', 'components/ai/ToolCallCard.tsx',
      'components/consent/ConsentSheet.tsx', 'components/feed/AltTextSheet.tsx', 'components/feed/FollowingEmptyState.tsx',
      'components/onboarding/DateOfBirthGate.tsx', 'components/tutorial/TutorialOverlay.tsx', 'components/ConsentBanner.tsx',
      'components/auth/ReviewerSignInSheet.tsx',
    ]) {
      expect(read(f), f).toMatch(/colors\.onAccent/);
    }
    expect(read('components/ai/MessageBubble.tsx')).not.toMatch(/isUser \? '#fff'/);
  });
});

describe('text on an accent fill picks black or white by contrast', () => {
  it('shared chips, buttons and the solid icon button do not hard-code white', () => {
    const kit = read('components/mini-apps/MiniKit.tsx');
    expect(kit).not.toMatch(/active \? '#fff'/);
    expect(kit).not.toMatch(/filled \? '#fff'/);
    expect(read('components/ui/IconButton.tsx')).toMatch(/variant === 'solid' \? \(tint \? '#fff' : colors\.onAccent\)/);
    expect(read('components/ui/Polish.tsx')).not.toMatch(/active \? '#fff'/);
    expect(read('components/ai/ChatInput.tsx')).not.toMatch(/canSend \? '#fff'/);
  });
});

describe('navigation', () => {
  it('draws the open tab filled and the rest as outlines (phone tab bar and side rail)', () => {
    const layout = read('app/(tabs)/_layout.tsx');
    expect(layout).not.toMatch(/<IconComp color=\{color\} size=\{(18|iconSize)\} weight="regular" \/>/);
    // Side rail: three sites; floating pill: one shared icon element.
    expect(layout.match(/weight=\{isFocused \? 'fill' : 'regular'\}/g)?.length).toBe(3);
  });
});

describe('switches', () => {
  it('an on switch never draws a white thumb on the accent track', () => {
    for (const f of ['app/settings.tsx', 'app/persona.tsx', 'app/notification-prefs.tsx', 'app/mini-apps/pomodoro.tsx', 'app/mini-apps/fitness.tsx', 'app/mini-apps/learn.tsx', 'components/mini-apps/CompareSheet.tsx']) {
      const src = read(f);
      for (const m of src.matchAll(/<Switch[\s\S]*?\/>/g)) {
        expect(m[0], f).toMatch(/thumbColor=\{[^}]*\? (colors\.onAccent|readableOn\(accent\))/);
      }
    }
  });
});

describe('floating tab pill', () => {
  const layout = read('app/(tabs)/_layout.tsx');
  it('floats as a rounded pill; frosted glass on iOS only, solid on Android and under Reduce Transparency', () => {
    expect(layout).toMatch(/borderRadius: pillHeight \/ 2/);
    expect(layout).not.toMatch(/<EdgeGlass/);
    expect(layout).toMatch(/const frosted = Platform\.OS === 'ios' && glassTabBar && !reduceTransparency && !dataSaver;/);
    // iOS 26: interactive Liquid Glass for the pill and a clear pane for the open tab.
    expect(layout).toMatch(/glassEffectStyle: 'regular', isInteractive: true/);
    expect(layout).toMatch(/glassEffectStyle: 'clear', isInteractive: true/);
    expect(layout).toMatch(/\{frosted && !onVideoTab \? \(/);
  });
  it('marks the open tab with a bubble, and keeps every tab named for screen readers', () => {
    expect(layout).toMatch(/: onVideoTab \? 'rgba\(255,255,255,0\.16\)' : frosted \? withAlpha\(colors\.text, colors\.isDark \? 0\.14 : 0\.09\) : colors\.surfaceHover,/);
    expect(layout).toMatch(/accessibilityLabel=\{descriptors\[route\.key\]\?\.options\.title \?\? routeLabel\(route\.name, t\)\}/);
  });
});

describe('glass tab bar setting', () => {
  it('is on by default, persisted, and offered in Settings on iOS and Android', () => {
    expect(read('store/slices/settingsSlice.ts')).toMatch(/glassTabBar: b\('glassTabBar', true\), setGlassTabBar: s\(set, 'glassTabBar'\)/);
    expect(read('app/settings.tsx')).toMatch(/Platform\.OS !== 'web' && \([\s\S]{0,120}ttx\("Glass tab bar"\)/);
    expect(read('app/(tabs)/_layout.tsx')).toMatch(/const androidFrost = Platform\.OS === 'android' && glassTabBar && !reduceTransparency && !dataSaver;/);
  });
  it('the open tab carries the ember dot of the logo', () => {
    expect(read('app/(tabs)/_layout.tsx')).toMatch(/backgroundColor: BRAND\.ember \}\} \/>/);
  });
});

describe('floating tools panel', () => {
  const panel = read('components/mini-apps/FloatingMiniApp.tsx');
  it('the assistant card is neutral, Start in the accent, no ember glow', () => {
    expect(panel).toMatch(/const agentColor = colors\.text;/);
    expect(panel).toMatch(/backgroundColor: colors\.accent,\s*\}\}\s*>\s*<Text style=\{\[font\.bodySemibold, \{ color: colors\.onAccent/);
  });
  it('names tools as the Tools tab does (Money, not Expenses)', () => {
    expect(panel).toMatch(/return ttx\(CATALOG_BY_ID\.get\(app\.id\)\?\.name \?\? app\.name\);/);
  });
});
