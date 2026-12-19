import { useEffect, useMemo, useState } from 'react';

import { fetchVoaiSpeakers, type VoaiSpeakerList } from '../../lib/api/system';

/**
 * VoAI speakers depend on the account and the model, so the list comes live from the backend
 * (GET /TTS/GetSpeaker). The box stays free text: without a key, or before saving one, the list
 * is empty and the user can still type 「佑希」 or 「佑希:聊天」.
 */
export function useVoaiSpeakers(enabled: boolean, reloadToken: number): VoaiSpeakerList | null {
  const [list, setList] = useState<VoaiSpeakerList | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    fetchVoaiSpeakers()
      .then((r) => { if (active) setList(r); })
      .catch((e: unknown) => { if (active) setList({ models: [], error: e instanceof Error ? e.message : String(e) }); });
    return () => { active = false; };
  }, [enabled, reloadToken]);
  return list;
}

/** 「名字:風格」 options for one model (or every model when `model` matches none). */
export function voaiVoiceOptions(list: VoaiSpeakerList | null, model: string): Array<{ value: string; label: string }> {
  if (!list) return [];
  const wanted = model.trim().toLowerCase();
  const models = list.models.filter((m) => m.version.toLowerCase() === wanted);
  const source = models.length > 0 ? models : list.models;
  const seen = new Set<string>();
  const out: Array<{ value: string; label: string }> = [];
  for (const m of source) {
    for (const s of m.speakers) {
      const desc = [s.gender, s.category, typeof s.age === 'number' ? String(s.age) : ''].filter(Boolean).join('・');
      const styles = s.styles.length > 0 ? s.styles : ['預設'];
      for (const style of styles) {
        const value = style === '預設' ? s.name : `${s.name}:${style}`;
        if (seen.has(value)) continue;
        seen.add(value);
        out.push({ value, label: `${s.name}（${style}${desc ? `；${desc}` : ''}）${models.length > 0 ? '' : ` [${m.version}]`}` });
      }
    }
  }
  return out;
}

export function VoaiVoiceField(props: {
  id: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder: string;
  hint: string;
  options: Array<{ value: string; label: string }>;
}) {
  const listId = `${props.id}-options`;
  const options = useMemo(() => props.options, [props.options]);
  return (
    <label className="block text-sm text-text">
      {props.label}
      <input
        value={props.value}
        onChange={(e) => props.onChange(e.target.value)}
        list={options.length > 0 ? listId : undefined}
        placeholder={props.placeholder}
        className="mt-1 w-full rounded-md border border-border bg-bg px-3 py-2 text-sm text-text placeholder:text-muted disabled:bg-border/40 disabled:text-muted"
      />
      {options.length > 0 ? (
        <datalist id={listId}>
          {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </datalist>
      ) : null}
      <span className="mt-1 block text-xs text-muted">{props.hint}</span>
    </label>
  );
}
