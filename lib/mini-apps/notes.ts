import AsyncStorage from '@react-native-async-storage/async-storage';
import { pullMiniAppIfNewer, pushMiniApp } from './miniAppSync';

export const NOTES_KEY = 'mini:notes';

export interface Note {
  id: string;
  title: string;
  body: string;
  color: string;
  pinned?: boolean;
  favorite?: boolean;
  archived?: boolean;
  folder?: string;
  tags?: string[];
  kind?: 'note' | 'checklist' | 'meeting' | 'idea' | 'journal' | 'research';
  createdAt?: string;
  updatedAt: string;
}

// Warm editorial palette (lib/social/avatarPalette.ts) — steel, olive, ochre, brick,
// plum, sage, rose.
export const NOTE_COLORS = ['#4E7A8B', '#7A8B4E', '#B08536', '#A04E4E', '#8B5E7D', '#4E8B7A', '#B35D6B'];

// Legacy Tailwind hues -> their warm equivalents, so notes saved before the
// palette migration re-map to the new swatches (and the editor highlights them)
// instead of silently falling back to the first color.
const LEGACY_COLOR_MIGRATION: Record<string, string> = {
  '#6366F1': '#4E7A8B',
  '#10B981': '#7A8B4E',
  '#F59E0B': '#B08536',
  '#EF4444': '#A04E4E',
  '#8B5CF6': '#8B5E7D',
  '#06B6D4': '#4E8B7A',
  '#EC4899': '#B35D6B',
};

function migrateColor(color: string): string {
  return LEGACY_COLOR_MIGRATION[color] ?? color;
}

export async function loadNotes(): Promise<Note[]> {
  // Cloud copy wins when a newer device wrote it (cross-device sync);
  // otherwise fall through to the local collection.
  const remote = await pullMiniAppIfNewer('notes');
  if (Array.isArray(remote)) {
    const migrated = (remote as Note[]).map(n => ({ ...n, color: migrateColor(n.color) }));
    await AsyncStorage.setItem(NOTES_KEY, JSON.stringify(migrated));
    return migrated;
  }
  try {
    const raw = await AsyncStorage.getItem(NOTES_KEY);
    const parsed = JSON.parse(raw ?? '[]');
    if (!Array.isArray(parsed)) return [];
    return (parsed as Note[]).map(n => ({ ...n, color: migrateColor(n.color) }));
  } catch {
    return [];
  }
}

export async function saveNotes(notes: Note[]): Promise<void> {
  const sorted = sortNotes(notes);
  await AsyncStorage.setItem(NOTES_KEY, JSON.stringify(sorted));
  pushMiniApp('notes', sorted);
}

export async function createNote(input: {
  title?: string;
  body?: string;
  color?: string;
}): Promise<Note> {
  const now = new Date().toISOString();
  const note: Note = {
    id: `${Date.now()}`,
    title: input.title?.trim() || titleFromBody(input.body) || 'Untitled',
    body: input.body?.trim() ?? '',
    color: normalizeNoteColor(input.color),
    createdAt: now,
    updatedAt: now,
  };
  const notes = await loadNotes();
  await saveNotes([note, ...notes]);
  return note;
}

export async function updateNote(input: {
  id?: string;
  title?: string;
  matchTitle?: string;
  body?: string;
  color?: string;
  mode?: 'replace' | 'append';
}): Promise<Note> {
  const notes = await loadNotes();
  const match = findNote(notes, input);
  if (!match) {
    throw new Error('No matching note found');
  }

  const nextBody = input.body === undefined
    ? match.body
    : input.mode === 'append' && match.body.trim()
      ? `${match.body.trim()}\n${input.body.trim()}`
      : input.body.trim();

  const updated: Note = {
    ...match,
    title: input.title?.trim() || match.title,
    body: nextBody,
    color: input.color ? normalizeNoteColor(input.color) : match.color,
    updatedAt: new Date().toISOString(),
  };

  await saveNotes(notes.map(note => note.id === match.id ? updated : note));
  return updated;
}

export function formatNoteResult(action: 'create' | 'update', note: Note): string {
  return `${action === 'create' ? 'Created' : 'Updated'} "${note.title}"`;
}

function sortNotes(notes: Note[]): Note[] {
  return notes
    .slice()
    .sort((a, b) =>
      Number(!!b.pinned) - Number(!!a.pinned) ||
      new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
}

export function titleFromBody(body?: string): string {
  const firstLine = body?.trim().split(/\r?\n/)[0]?.trim() ?? '';
  if (!firstLine) return '';
  return firstLine.length > 48 ? `${firstLine.slice(0, 45)}...` : firstLine;
}

function normalizeNoteColor(color?: string): string {
  if (!color) return NOTE_COLORS[0];
  const normalized = color.trim();
  return NOTE_COLORS.includes(normalized) ? normalized : NOTE_COLORS[0];
}

function findNote(notes: Note[], input: { id?: string; matchTitle?: string; title?: string }): Note | undefined {
  if (input.id) {
    return notes.find(note => note.id === input.id);
  }

  const query = (input.matchTitle ?? input.title ?? '').trim().toLowerCase();
  if (!query) return notes[0];

  return notes.find(note => note.title.toLowerCase() === query)
    ?? notes.find(note => note.title.toLowerCase().includes(query))
    ?? notes.find(note => note.body.toLowerCase().includes(query));
}

const CHECK_LINE = /^(\s*[-*]\s+\[)([ xX])(\]\s+.*)$/;

/** Ticks or unticks the checkbox on line `index` (0-based, as split on newlines). A line that is not a checkbox is left alone. */
export function toggleChecklistLine(body: string, index: number): string {
  const lines = body.split(/\r?\n/);
  const m = CHECK_LINE.exec(lines[index] ?? '');
  if (!m) return body;
  lines[index] = `${m[1]}${m[2] === ' ' ? 'x' : ' '}${m[3]}`;
  return lines.join('\n');
}

export interface PreviewLine {
  text: string;
  /** Present for a checkbox line: which line it is, and whether it is ticked. */
  check?: { index: number; done: boolean };
}

/** The first few non-empty lines of a note for its card, with checkbox lines marked so they can be tapped. */
export function previewLines(body: string, max = 5): { lines: PreviewLine[]; more: number } {
  const lines: PreviewLine[] = [];
  let more = 0;
  body.split(/\r?\n/).forEach((raw, index) => {
    if (!raw.trim()) return;
    const check = /^\s*[-*]\s+\[([ xX])\]\s+(.*)$/.exec(raw);
    const line: PreviewLine = check
      ? { text: check[2], check: { index, done: check[1].toLowerCase() === 'x' } }
      : { text: raw.replace(/^\s*#{1,6}\s+/, '').replace(/^\s*[-*]\s+/, '• ').trim() };
    if (lines.length < max) lines.push(line); else more++;
  });
  return { lines, more };
}

/**
 * Return on a list line starts the next item (Keep and Apple Notes do): "- [ ] milk" + Enter
 * gives "- [ ] ", and Enter on an empty item ends the list. Only when typing at the end of the
 * text, where the cursor lands in the right place after the edit; anywhere else the text is
 * returned unchanged.
 */
export function continueList(prev: string, next: string): string {
  if (next.length !== prev.length + 1) return next;
  let i = 0;
  while (i < prev.length && prev[i] === next[i]) i++;
  if (next[i] !== '\n' || i + 1 !== next.length) return next;
  const lineStart = next.lastIndexOf('\n', i - 1) + 1;
  const line = next.slice(lineStart, i);
  const m = /^(\s*)([-*] \[[ xX]\] |[-*] |(\d+)\. )(.*)$/.exec(line);
  if (!m) return next;
  if (!m[4].trim()) return next.slice(0, lineStart);
  const marker = m[3] ? `${Number(m[3]) + 1}. ` : m[2].includes('[') ? `${m[2].trim().slice(0, 1)} [ ] ` : m[2];
  return `${next}${m[1]}${marker}`;
}
