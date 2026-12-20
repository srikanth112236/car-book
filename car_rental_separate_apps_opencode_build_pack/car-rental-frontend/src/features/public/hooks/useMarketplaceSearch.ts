import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import type { MarketplaceFilters, SearchMode } from '../types/marketplace';
import {
  applySearchValues,
  countActiveFilters,
  mergeSearchState,
  parseSearchState,
  searchStateToFilters,
  searchStateToQuery,
  type MarketplaceSearchPatch,
  type MarketplaceSearchState,
} from '../lib/search-state';

/**
 * Marketplace search state hook. All persistent criteria live in one canonical
 * state model (see lib/search-state.ts) serialised to the URL; the free-text
 * query is kept as a local draft and debounced for suggestions.
 */
export function useMarketplaceSearch(initialMode: SearchMode = 'vehicle') {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const location = useLocation();

  const state = useMemo(() => parseSearchState(params, initialMode), [params, initialMode]);

  const applyState = useCallback(
    (next: MarketplaceSearchState) => {
      // Raw query string keeps commas in ?compare=id1,id2 literal.
      const search = searchStateToQuery(next, params);
      navigate({ pathname: location.pathname, search }, { replace: true });
    },
    [navigate, location.pathname, params],
  );

  const updateState = useCallback(
    (patch: MarketplaceSearchPatch) => {
      applyState(mergeSearchState(state, patch));
    },
    [state, applyState],
  );

  const mode = state.mode;
  const setMode = useCallback(
    (nextMode: SearchMode) => {
      updateState({ mode: nextMode });
    },
    [updateState],
  );

  // Free-text draft: typing updates suggestions without rewriting the URL on
  // every keystroke; picking a suggestion commits q through setFilter.
  const [query, setQueryState] = useState(() => state.q ?? '');
  const [debouncedQuery, setDebouncedQuery] = useState(query);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    setQueryState(state.q ?? '');
  }, [state.q]);

  const setQuery = useCallback((value: string) => {
    setQueryState(value);
  }, []);

  useEffect(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setDebouncedQuery(query.trim()), 250);
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, [query]);

  const filters = useMemo<MarketplaceFilters>(() => searchStateToFilters(state), [state]);

  const setFilter = useCallback(
    (key: string, value: string | number | boolean | undefined) => {
      applyState(applySearchValues(state, { [key]: value }));
    },
    [state, applyState],
  );

  const setMany = useCallback(
    (values: Record<string, string | number | boolean | undefined>) => {
      applyState(applySearchValues(state, values));
    },
    [state, applyState],
  );

  const clearAll = useCallback(() => {
    // Clearing filters keeps the shareable compare selection; applyState
    // preserves unknown URL params such as ?compare= through searchStateToQuery.
    applyState({ mode });
    setQueryState('');
  }, [mode, applyState]);

  const activeCount = useMemo(() => countActiveFilters(state), [state]);

  return {
    state,
    updateState,
    mode,
    setMode,
    query,
    setQuery,
    debouncedQuery,
    filters,
    setFilter,
    setMany,
    clearAll,
    activeCount,
  };
}
