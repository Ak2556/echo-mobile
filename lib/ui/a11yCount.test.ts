import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { countLabel } from './a11yCount';

const src = (p: string) => readFileSync(p, 'utf8');

describe('countLabel', () => {
  it('pluralises', () => {
    expect(countLabel(1, 'comment', 'comments')).toBe('1 comment');
    expect(countLabel(4, 'comment', 'comments')).toBe('4 comments');
    expect(countLabel(0, 'follower', 'followers')).toBe('0 followers');
    expect(countLabel(undefined, 'like', 'likes')).toBe('0 likes');
  });
});

// 2026-09-30 audit, low-severity items.
describe('audit fixes', () => {
  it('L2: the dismiss label is spelled right', () => {
    expect(src('lib/i18n/i18n.ts')).toMatch(/'home\.dismissThought': "Dismiss today's thought"/);
  });

  it('L3/L5: count buttons say what they count', () => {
    expect(src('components/feed/FeedCard.tsx')).not.toMatch(/Comment\. \$\{item\.commentCount \|\| 0\} comments/);
    expect(src('app/thread/[id].tsx')).toMatch(/countLabel\(item\.commentCount/);
    expect(src('app/user/[id].tsx')).toMatch(/countLabel\(user\.followerCount/);
  });

  it('L6: a similar-conversation card never repeats its title as the preview', () => {
    expect(src('components/feed/SimilarEchoesRail.tsx')).toMatch(/\.find\(text => !!text && text !== title\)/);
  });

  it('L12: story screens are behind the stories flag like the other flagged-off routes', () => {
    for (const p of ['app/story.tsx', 'app/create-story.tsx']) {
      expect(src(p)).toMatch(/<V2FeatureGuard flag="stories">/);
    }
  });

  it('L8: Explore search chips keep their 36pt height (layout on an inner View)', () => {
    const explore = src('app/(tabs)/explore.tsx');
    expect(explore).not.toMatch(/onPress=\{\(\) => setActiveTab\(tab\)\}\s+style=/);
    expect(explore).toMatch(/<View\s+style=\{\{\s+minHeight: 36,/);
  });

  it('N2: Flow cards clear the floating tab bar with the shared clearance', () => {
    // bottomBarClearance is the pill's height and offset plus a 12pt gap. bottomChromePadding is the
    // scroll-list padding and left an empty band under a full-screen card.
    expect(src('components/feed/FlowCard.tsx')).toMatch(/layout\.bottomBarClearance/);
  });
});
