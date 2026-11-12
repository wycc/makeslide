import { useEffect, useState } from 'react';

import { fetchCguAirModels, type CguAirModelList } from '../../lib/api/system';

const INPUT_CLASS =
  'mt-1 w-full rounded-md border border-border bg-bg px-3 py-2 text-sm text-text placeholder:text-muted disabled:bg-border/40 disabled:text-muted';

/** Groups the menu by who serves the model: OpenAI's hosted models first, then CGU's own GPUs. */
export function groupCguAirModels(models: CguAirModelList['models'], current: string) {
  const groups = new Map<string, string[]>();
  for (const m of models) {
    const key = m.owned_by || 'other';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(m.id);
  }
  const order = (k: string) => (k === 'openai' ? 0 : k === 'local' ? 1 : 2);
  const sorted = [...groups.entries()].sort((a, b) => order(a[0]) - order(b[0]) || a[0].localeCompare(b[0]));
  // A saved model CGU Air no longer lists stays selectable (and visible) instead of silently
  // turning into the first option on the next save.
  const known = models.some((m) => m.id === current);
  return { groups: sorted, missing: current && !known ? current : null };
}

/**
 * The CGU Air LLM model as a menu of what CGU Air actually serves (its /models, read by the
 * server with the account's key). `reloadKey` changes after a save so a newly added key is used.
 */
export function CguAirModelField(props: {
  value: string;
  onChange: (model: string) => void;
  reloadKey: number;
  labels: {
    groupOpenai: string;
    groupLocal: string;
    missing: string;
    loading: string;
    fallback: string;
  };
}) {
  const { value, onChange, reloadKey, labels } = props;
  const [list, setList] = useState<CguAirModelList | null>(null);

  useEffect(() => {
    let alive = true;
    fetchCguAirModels()
      .then((l) => { if (alive) setList(l); })
      .catch(() => { if (alive) setList({ models: [], source: 'fallback' }); });
    return () => { alive = false; };
  }, [reloadKey]);

  const { groups, missing } = groupCguAirModels(list?.models ?? [], value);
  const groupLabel = (k: string) => (k === 'openai' ? labels.groupOpenai : k === 'local' ? labels.groupLocal : k);

  return (
    <label className="block text-sm text-text">
      CGU Air LLM Model
      <select value={value} onChange={(e) => onChange(e.target.value)} className={INPUT_CLASS} disabled={list === null}>
        {list === null ? <option value={value}>{value || labels.loading}</option> : null}
        {missing ? <option value={missing}>{labels.missing.replace('{model}', missing)}</option> : null}
        {list !== null
          ? groups.map(([key, ids]) => (
              <optgroup key={key} label={groupLabel(key)}>
                {ids.map((id) => <option key={id} value={id}>{id}</option>)}
              </optgroup>
            ))
          : null}
      </select>
      {list?.source === 'fallback' ? <span className="mt-1 block text-xs text-muted">{labels.fallback}</span> : null}
    </label>
  );
}
