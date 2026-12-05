import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const dir = 'supabase/migrations';
const file = readdirSync(dir).find((f) => f.endsWith('_mood_tone.sql'));
const raw = file ? readFileSync(`${dir}/${file}`, 'utf8') : '';
const flat = raw.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n').replace(/\s+/g, ' ').toLowerCase();

describe('mood tone migration', () => {
  it('exists', () => {
    expect(file, 'supabase/migrations/*_mood_tone.sql').toBeTruthy();
  });

  it('adds only a coarse, constrained tone and its timestamp', () => {
    expect(flat).toMatch(/alter table public\.notification_profiles/);
    expect(flat).toMatch(/add column if not exists mood_tone text check \(mood_tone in \('gentle', ?'playful', ?'hype'\)\)/);
    expect(flat).toMatch(/add column if not exists mood_tone_at timestamptz/);
  });

  it('claims users with a tone that expires after 36 hours', () => {
    const fn = flat.slice(flat.indexOf('create or replace function public.claim_due_nudges') > -1
      ? flat.indexOf('create or replace function public.claim_due_nudges')
      : flat.indexOf('create function public.claim_due_nudges'));
    expect(fn).toMatch(/mood_tone text/);
    expect(fn).toMatch(/mood_tone_at > now\(\) - interval '36 hours'/);
    expect(fn).toMatch(/for update of np skip locked/);
  });

  it('recreates the function because the return type changes, locked down as before', () => {
    expect(flat).toMatch(/drop function if exists public\.claim_due_nudges\(integer, ?integer, ?integer\)/);
    expect(flat).toMatch(/security definer/);
    expect(flat).toMatch(/set search_path = ''/);
    expect(flat).toMatch(/revoke all on function public\.claim_due_nudges\(integer, integer, integer\) from public, anon, authenticated/);
    expect(flat).toMatch(/grant execute on function public\.claim_due_nudges\(integer, integer, integer\) to service_role/);
  });
});
