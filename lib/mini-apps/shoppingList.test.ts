import { describe, expect, it, vi } from 'vitest';

vi.mock('@react-native-async-storage/async-storage', () => ({ default: { getItem: vi.fn(), setItem: vi.fn() } }));
vi.mock('./miniAppSync', () => ({ pullMiniAppIfNewer: vi.fn(), pushMiniApp: vi.fn() }));

import { deleteList, findOpenDuplicate, renameList, shoppingStats, uniqueListName, type ShoppingItem, type ShoppingListInfo } from './shoppingList';

const list = (id: string, name: string): ShoppingListInfo => ({ id, name, createdAt: '2026-11-30T00:00:00.000Z' });
const item = (over: Partial<ShoppingItem>): ShoppingItem => ({ id: 'i', listId: 'a', name: 'Milk', quantity: '1', price: 0, category: 'Dairy', checked: false, createdAt: '2026-11-30T00:00:00.000Z', ...over });

describe('findOpenDuplicate', () => {
  const items = [item({ id: '1' }), item({ id: '2', name: 'Eggs', checked: true }), item({ id: '3', listId: 'b' })];
  it('matches an unchecked item of the same name on the same list, ignoring case and spaces', () => {
    expect(findOpenDuplicate(items, 'a', ' milk ')?.id).toBe('1');
  });
  it('does not match a checked item, or another list', () => {
    expect(findOpenDuplicate(items, 'a', 'eggs')).toBeUndefined();
    expect(findOpenDuplicate(items, 'b', 'eggs')).toBeUndefined();
    expect(findOpenDuplicate(items, 'b', 'milk')?.id).toBe('3');
  });
});

describe('list names', () => {
  it('uniqueListName numbers a taken name', () => {
    const lists = [list('a', 'New List'), list('b', 'new list 2')];
    expect(uniqueListName(lists, '')).toBe('New List 3');
    expect(uniqueListName(lists, 'Party')).toBe('Party');
  });
  it('renameList ignores a blank name', () => {
    const lists = [list('a', 'Groceries')];
    expect(renameList(lists, 'a', '  Weekly ')[0].name).toBe('Weekly');
    expect(renameList(lists, 'a', '   ')[0].name).toBe('Groceries');
  });
  it('deleteList removes the list and its items, but never the last list', () => {
    const lists = [list('a', 'A'), list('b', 'B')];
    const items = [item({ id: '1', listId: 'a' }), item({ id: '2', listId: 'b' })];
    const r = deleteList(lists, items, 'a');
    expect(r.lists.map(l => l.id)).toEqual(['b']);
    expect(r.items.map(i => i.id)).toEqual(['2']);
    expect(deleteList(r.lists, r.items, 'b')).toEqual(r);
  });
});

describe('shoppingStats', () => {
  it('costs only what is still to buy, times quantity', () => {
    const s = shoppingStats([item({ price: 10, quantity: '3' }), item({ id: '2', price: 5, checked: true })]);
    expect(s).toMatchObject({ cost: 30, remaining: 1, checked: 1 });
  });
});
