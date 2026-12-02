import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Owner report 2026-12-02: holding the heart did not show who liked a post. The long press
// was wired only for the author's own posts, so on anyone else's post there was no way to
// reach the list at all. Likes are readable by anyone who can see the post (RLS on
// echo_likes follows the post), so the list is not an author-only screen.
const card = readFileSync('components/feed/FeedCard.tsx', 'utf8');

/** The source of one ActionButton, from its label to its closing tag. */
function actionButton(label: string): string {
  const at = card.indexOf(`label="${label}"`);
  expect(at, `ActionButton "${label}" not found`).toBeGreaterThan(-1);
  return card.slice(at, card.indexOf('/>', card.indexOf('accessibilityLabel=', at)));
}

describe('who liked this post', () => {
  it('holding the heart opens the likers list on any post, not only your own', () => {
    const like = actionButton('Like');
    expect(like).toMatch(/onLongPress=\{\(e\) => \{[^}]*openLikers\(\)/);
    // No author check anywhere on the button, or the next person's post has no way in.
    expect(like).not.toMatch(/currentUserId|userId\s*===/);
  });

  it('the post menu offers the same list to everyone, so a gesture is never the only way in', () => {
    const key = card.indexOf("key: 'likes'");
    expect(key).toBeGreaterThan(-1);
    const entry = card.slice(card.lastIndexOf('...(', key), key);
    expect(entry).toContain('likeCount > 0');
    expect(entry).not.toContain('currentUserId');
  });

  it('both routes open the likers screen for this post', () => {
    expect(card).toMatch(/const openLikers = \(\) => router\.push\(`\/likes\/\$\{item\.id\}`/);
    expect(card).toMatch(/onPress: openLikers/);
    const screen = readFileSync('app/likes/[id].tsx', 'utf8');
    expect(screen).toContain('useEchoLikers(id)');
  });

  it('the card steps aside for the action row, or its share long press takes the hold', () => {
    // The card's own long press (share) starts at 320 ms; the heart's starts at 500 ms.
    // Without this exclusion the card always wins and the heart never sees the hold.
    expect(card).toMatch(/<View ref=\{actionsRef\} collapsable=\{false\}/);
    expect(card).toMatch(/<GestureCard[^>]*longPressExcludeRef=\{actionsRef\}/);
  });
});

describe('the likers list', () => {
  const screen = readFileSync('app/likes/[id].tsx', 'utf8');

  it('does not pin the row on screen, which hid every liker newer than the cached list', () => {
    // Seen on a device 2026-12-02: the list opens from the cache, the refetch puts newer
    // likers above the first row, and FlashList's default keep-position scrolled them out of
    // view. "Likes (3)" sat over two rows and the missing one was the newest like.
    expect(screen).toMatch(/<FlashList[\s\S]*?maintainVisibleContentPosition=\{\{\s*disabled:\s*true\s*\}\}/);
  });
});
