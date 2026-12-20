import { useEffect, useMemo, useState } from 'react';
import { publicApi } from '../../api/publicApi';
import { buildLocationSuggestionGroups } from '../../lib/location-suggestions';
import type { SuggestionGroup } from '../../types/marketplace';
import { Combobox } from './ui-kit';

/**
 * Geography-only combobox for trip From/To fields. Uses the same JSON-backed
 * suggest API (country → state → city → local areas → outskirts) as the main
 * marketplace search so every location input suggests real places.
 */
export function LocationCombobox({
  label,
  value,
  placeholder,
  companyId,
  onChange,
}: {
  label: string;
  value?: string;
  placeholder?: string;
  companyId?: string;
  onChange: (value: string | undefined, item?: SuggestionGroup) => void;
}) {
  const [debounced, setDebounced] = useState('');
  const [suggestions, setSuggestions] = useState<any>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    const trimmed = (value ?? '').trim();
    const timer = window.setTimeout(() => setDebounced(trimmed), 220);
    return () => window.clearTimeout(timer);
  }, [value]);

  useEffect(() => {
    let cancelled = false;
    if (debounced.length < 2) {
      setSuggestions(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    publicApi
      .marketplaceSuggest(debounced, companyId)
      .then((data) => {
        if (!cancelled) setSuggestions(data);
      })
      .catch(() => {
        if (!cancelled) setSuggestions(null);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [debounced, companyId]);

  const groups = useMemo(() => buildLocationSuggestionGroups(suggestions), [suggestions]);

  return (
    <Combobox
      ariaLabel={label}
      value={value ?? ''}
      placeholder={placeholder}
      loading={loading}
      groups={groups}
      onQueryChange={(next) => onChange(next.trim() ? next : undefined)}
      onValueChange={(next, item) => onChange(next || undefined, item)}
    />
  );
}
