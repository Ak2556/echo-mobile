// The words a post is embedded from (embed-echo and backfill-embeddings).
//
// Kept free of Deno globals so it can be unit-tested from the main vitest suite.
//
// A photo or video posted without a caption has no title, prompt or response. Until
// 2026-12 the app saved such posts with the caption 'Photo post' / 'Video post', and
// that text is what they were embedded from. The app now saves an empty caption (the
// placeholder was shown everywhere as if the author had written it), so without a
// fallback these posts got no embedding at all: never in get_similar_echoes, out of the
// personal feed's semantic source, and counted in backfill's `remaining` forever.
// The fallback is the post's alt text when the author wrote some, and otherwise the
// same words the post used to carry, so it keeps the vector it always had.

export interface EmbeddingSource {
  title: string | null;
  prompt: string;
  response: string;
  conversation_snapshot?: { content?: string | null }[] | null;
  media_alt?: (string | null)[] | null;
  media_urls?: string[] | null;
}

/** Cap at ~6k chars to stay well under the embedContent token limit. */
const MAX_CHARS = 6000;

/** Video containers and streaming manifests (as embed-echo/mediaKinds.ts). */
const VIDEO_URL = /\.(mp4|mov|m4v|webm|avi|mkv|m3u8)(\?|#|$)/i;

export function embeddingTextFor(row: EmbeddingSource): string {
  const parts: string[] = [];
  if (row.title) parts.push(row.title);
  parts.push(row.prompt, row.response);
  if (Array.isArray(row.conversation_snapshot)) {
    for (const m of row.conversation_snapshot) {
      if (m?.content) parts.push(m.content);
    }
  }
  const text = parts.join("\n\n");
  if (text.trim()) return text.slice(0, MAX_CHARS);

  const alt = (row.media_alt ?? []).map((a) => (a ?? "").trim()).filter(Boolean);
  if (alt.length) return alt.join("\n\n").slice(0, MAX_CHARS);

  const urls = (row.media_urls ?? []).filter(Boolean);
  if (urls.length === 0) return "";
  // A post of photos (or photos and a video) was saved as 'Photo post'; only a video alone as 'Video post'.
  return urls.every((u) => VIDEO_URL.test(u)) ? "Video post" : "Photo post";
}
