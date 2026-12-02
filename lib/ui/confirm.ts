import { create } from 'zustand';

export interface ConfirmOptions {
  title: string;
  message?: string;
  /** The button that goes ahead, in the words of what it does: "Delete", "Sign out". */
  confirmLabel: string;
  destructive?: boolean;
}

interface Pending { options: ConfirmOptions; resolve: (ok: boolean) => void }

interface ConfirmState {
  pending: Pending | null;
  /**
   * Hosts mounted inside an open modal, innermost last. iOS cannot present a modal over one that is already
   * on screen unless it is presented from inside it, so a screen that asks from within a modal mounts its own
   * host in that modal; the root host stands down while any are mounted.
   */
  hosts: string[];
  ask: (options: ConfirmOptions) => Promise<boolean>;
  settle: (ok: boolean) => void;
  registerHost: (id: string) => void;
  unregisterHost: (id: string) => void;
}

export const useConfirmStore = create<ConfirmState>((set, get) => ({
  pending: null,
  hosts: [],
  registerHost: (id) => set(state => ({ hosts: state.hosts.includes(id) ? state.hosts : [...state.hosts, id] })),
  unregisterHost: (id) => set(state => ({ hosts: state.hosts.filter(h => h !== id) })),
  ask: (options) => new Promise<boolean>((resolve) => {
    // A second question answers the first with "no" rather than leaving it hanging.
    get().pending?.resolve(false);
    set({ pending: { options, resolve } });
  }),
  settle: (ok) => {
    const p = get().pending;
    if (!p) return;
    set({ pending: null });
    p.resolve(ok);
  },
}));

/**
 * A yes/no question in the app's own sheet, in place of the operating system's alert:
 *
 *     if (await confirmAction({ title: 'Delete note?', confirmLabel: 'Delete', destructive: true })) remove();
 *
 * Resolves true on the action and false on Cancel, a tap on the scrim, or the Android back
 * button. The sheet itself is drawn once, by <ConfirmHost /> in the root layout, so a screen
 * needs no state or element to ask.
 */
export function confirmAction(options: ConfirmOptions): Promise<boolean> {
  return useConfirmStore.getState().ask(options);
}
