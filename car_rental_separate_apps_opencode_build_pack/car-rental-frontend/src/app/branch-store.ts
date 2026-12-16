import { create } from 'zustand';
import { api } from '@/lib/api-client';
import { readPersistedSession, useAuthStore } from '@/app/store';

export interface BranchHub {
  id: string;
  name: string;
  code: string;
  city: string;
  isDefault?: boolean;
}

export const DEFAULT_ALL_BRANCH: BranchHub = {
  id: 'all',
  name: 'All Cities & Multi-Branch View',
  code: 'ALL',
  city: 'All Cities',
};

interface BranchState {
  branches: BranchHub[];
  activeBranchId: string;
  activeBranchName: string;
  activeCity: string;
  loaded: boolean;
  setBranch: (id: string, syncServer?: boolean) => void;
  reset: () => void;
  fetchBranches: () => Promise<void>;
  syncWithServerUser: (user: any) => void;
}

let isFetchingBranches = false;
let lastFetchedAt = 0;
let pendingBranchSync: string | null = null;

export const useBranchStore = create<BranchState>((set, get) => {
  const getStorageKey = () => {
    const user = useAuthStore.getState().user;
    return user?.companyId ? `wh-active-branch:${user.companyId}` : 'wh-active-branch:default';
  };

  const getSaved = (): { id: string; name: string; city: string } | null => {
    try {
      const raw = localStorage.getItem(getStorageKey());
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  };

  const saved = getSaved();

  return {
    branches: [DEFAULT_ALL_BRANCH],
    activeBranchId: saved?.id || 'all',
    activeBranchName: saved?.name || DEFAULT_ALL_BRANCH.name,
    activeCity: saved?.city || DEFAULT_ALL_BRANCH.city,
    loaded: false,

    fetchBranches: async () => {
      const currentUser = useAuthStore.getState().user;
      if (currentUser?.role === 'DRIVER' || Boolean((currentUser as any)?.isDriver)) {
        set({ loaded: true });
        return;
      }
      const now = Date.now();
      if (isFetchingBranches || (get().loaded && now - lastFetchedAt < 3000)) return;
      isFetchingBranches = true;
      try {
        const session = readPersistedSession();
        if (!session?.accessToken) return;

        const serverBranches = await api<any[]>('/branches', { token: session.accessToken });
        lastFetchedAt = Date.now();
        if (Array.isArray(serverBranches) && serverBranches.length > 0) {
          const user = useAuthStore.getState().user;
          const userBranchIds = (user && user.branchIds) || [];
          const assignedCount = userBranchIds.length;
          // Global staff see everything. Restricted staff see only assigned
          // branches; the multi-branch view exists only for 2+ assignments.
          const isRestricted = Boolean(user && user.allBranches === false);
          const allowMultiView = !isRestricted || assignedCount > 1;
          const mapped: BranchHub[] = serverBranches
            .filter((b) => {
              if (!isRestricted) return true;
              return userBranchIds.includes(String(b._id || b.id));
            })
            .map((b) => ({
              id: String(b._id || b.id),
              name: `${b.isDefault ? 'Default · ' : 'Hub · '}${b.name}`,
              code: b.code || '',
              city: b.city || b.name,
              isDefault: Boolean(b.isDefault),
            }));

          const fullList = allowMultiView ? [DEFAULT_ALL_BRANCH, ...mapped] : mapped;
          const savedId = get().activeBranchId;
          const requestedId = pendingBranchSync || savedId;
          const currentId = isRestricted && user?.activeBranchId ? user.activeBranchId : requestedId;
          const match = fullList.find((b) => b.id === currentId) || mapped[0] || DEFAULT_ALL_BRANCH;
          pendingBranchSync = null;

          set({
            branches: fullList.length > 0 ? fullList : [DEFAULT_ALL_BRANCH],
            activeBranchId: match.id,
            activeBranchName: match.name,
            activeCity: match.city,
            loaded: true,
          });
        }
      } catch (err) {
        console.warn('Could not fetch dynamic company branches; using default branch hub', err);
        set({ loaded: true });
      } finally {
        isFetchingBranches = false;
      }
    },

    setBranch: (id: string, syncServer = true) => {
      const currentList = get().branches;
      const user = useAuthStore.getState().user;
      const userBranchIds = (user && (user as any).branchIds) || [];
      const isRestricted = Boolean(user && (user as any).allBranches === false);
      // 'all' (multi-branch view) is allowed for global staff and for staff
      // assigned to 2+ branches — never for single-branch staff.
      const maySeeAll = !isRestricted || userBranchIds.length > 1;
      if (id === 'all' && !maySeeAll) {
        const fallback =
          currentList.find((b) => userBranchIds.includes(b.id)) ??
          currentList.find((b) => b.id !== 'all') ??
          DEFAULT_ALL_BRANCH;
        id = fallback.id;
      }
      // Validate the id against the fetched list; fall back safely
      const match =
        currentList.find((b) => b.id === id) ??
        (isRestricted
          ? (currentList.find((b) => userBranchIds.includes(b.id)) ?? currentList.find((b) => b.id !== 'all'))
          : currentList[0]) ??
        DEFAULT_ALL_BRANCH;
      try {
        localStorage.setItem(getStorageKey(), JSON.stringify({ id: match.id, name: match.name, city: match.city }));
      } catch {
        /* ignore */
      }
      set({
        activeBranchId: match.id,
        activeBranchName: match.name,
        activeCity: match.city,
      });
      useAuthStore.setState((state) =>
        state.user ? { user: { ...state.user, activeBranchId: match.id } } : state,
      );
      window.dispatchEvent(new CustomEvent('hubChanged', { detail: match }));

      if (syncServer) {
        api('/users/me/active-branch', {
          method: 'PATCH',
          body: { branchId: match.id },
        }).catch(() => {
          /* ignore if offline */
        });
      }
    },

    reset: () => {
      try {
        localStorage.removeItem(getStorageKey());
        localStorage.removeItem('wh-active-branch');
      } catch {
        /* ignore */
      }
      set({
        branches: [DEFAULT_ALL_BRANCH],
        activeBranchId: 'all',
        activeBranchName: DEFAULT_ALL_BRANCH.name,
        activeCity: DEFAULT_ALL_BRANCH.city,
        loaded: false,
      });
      pendingBranchSync = null;
    },

    syncWithServerUser: (user: any) => {
      if (user) {
        // The server branch may not be in the branch list yet (on reload the
        // list starts as [all]). Keep it pending until fetchBranches resolves,
        // otherwise setBranch would fall back to "all" and silently lose the
        // user's selected hub.
        const target =
          user.activeBranchId ||
          (user.allBranches === false && Array.isArray(user.branchIds) && user.branchIds.length > 0
            ? user.branchIds[0]
            : null);
        pendingBranchSync = target ? String(target) : null;
        // Refresh the in-memory user so subsequent syncs/fetches agree with
        // the active branch being applied.
        if (target && user.activeBranchId !== String(target)) {
          useAuthStore.setState((state) =>
            state.user ? { user: { ...state.user, activeBranchId: String(target) } } : state,
          );
        }
      }
      get().fetchBranches();
    },
  };
});
