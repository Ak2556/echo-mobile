import { beforeEach, describe, expect, it } from 'vitest';
import { confirmAction, useConfirmStore } from './confirm';

beforeEach(() => { useConfirmStore.setState({ pending: null, hosts: [] }); });

describe('confirm hosts', () => {
  it('registers and unregisters in-modal hosts, innermost last, without duplicates', () => {
    const { registerHost, unregisterHost } = useConfirmStore.getState();
    registerHost('a'); registerHost('b'); registerHost('a');
    expect(useConfirmStore.getState().hosts).toEqual(['a', 'b']);
    unregisterHost('b');
    expect(useConfirmStore.getState().hosts).toEqual(['a']);
    unregisterHost('a');
    expect(useConfirmStore.getState().hosts).toEqual([]);
  });

  it('an answer still resolves the question whichever host showed it', async () => {
    const answer = confirmAction({ title: 'Delete?', confirmLabel: 'Delete' });
    expect(useConfirmStore.getState().pending?.options.title).toBe('Delete?');
    useConfirmStore.getState().settle(true);
    await expect(answer).resolves.toBe(true);
    expect(useConfirmStore.getState().pending).toBeNull();
  });

  it('a second question answers the first with no', async () => {
    const first = confirmAction({ title: 'One', confirmLabel: 'Yes' });
    void confirmAction({ title: 'Two', confirmLabel: 'Yes' });
    await expect(first).resolves.toBe(false);
  });
});
