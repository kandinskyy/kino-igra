import {useId, useRef, useState} from 'react';
import {Pencil} from 'lucide-react';
import {universeOptions, characterUniverseCount, characterUniverseRequirement, characterUniverseShortage} from '../config/characterUniverses.js';
import './character-universes.css';

export default function CharacterUniverses({value, minimum, editable, onSave, cinema = false}) {
  const titleId = useId();
  const dialog = useRef(null);
  const [draft, setDraft] = useState(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const selected = universeOptions.filter(({id}) => value == null || value.includes(id));
  const summary = selected.length === universeOptions.length
    ? 'Все вселенные'
    : selected.map(({label}) => label).join(', ') || 'Не выбраны';
  const allChecked = draft == null || universeOptions.every(({id}) => draft.includes(id));
  const empty = draft?.length === 0;
  const shortage = characterUniverseShortage(draft, minimum);

  function toggle(id, checked) {
    const current = draft ?? universeOptions.map(option => option.id);
    const next = checked ? [...current, id] : current.filter(selectedId => selectedId !== id);
    setDraft(next.length === universeOptions.length ? null : next);
    setError('');
  }

  async function save() {
    if (!editable || saving || empty) return;
    setSaving(true);
    setError('');
    try {
      await onSave(draft);
      dialog.current?.close();
    } catch (e) {
      setError(e.message || 'Не удалось сохранить вселенные.');
    } finally {
      setSaving(false);
    }
  }

  return <>
    <div className={`character-universe-field${cinema ? ' category-field' : ''}`}>
      <span>Вселенные</span>
      <div>
        <span className={`character-universe-value${cinema ? ' category-value' : ''}`} title={summary}>
          <span>{summary}</span>
        </span>
        <button className="text-link category-edit" type="button" aria-haspopup="dialog"
          aria-label={editable ? 'Изменить вселенные' : 'Посмотреть вселенные'}
          disabled={saving} onClick={() => {
            setDraft(value ?? null);
            setError('');
            dialog.current?.showModal();
          }}>
          <Pencil size={19} aria-hidden="true"/>
        </button>
      </div>
    </div>
    <dialog ref={dialog} className={`app-dialog character-universe-dialog${cinema ? ' cinema-dialog' : ''}`}
      aria-labelledby={titleId} onCancel={event => { if (saving) event.preventDefault(); }}>
      <div className="dialog-body">
        <h2 id={titleId}>Вселенные</h2>
        <fieldset className="character-universe-options" aria-label="Выбор вселенных" disabled={!editable || saving}>
          <label className="character-universe-all">
            <input type="checkbox" checked={allChecked}
              ref={input => { if (input) input.indeterminate = draft != null && draft.length > 0 && !allChecked; }}
              onChange={event => { setDraft(event.target.checked ? null : []); setError(''); }}/>
            <span>Все вселенные</span>
          </label>
          <div className="character-universe-list">
            {universeOptions.map(({id, label, count}) => <label key={id}>
              <input type="checkbox" checked={draft == null || draft.includes(id)}
                onChange={event => toggle(id, event.target.checked)}/>
              <span>{label}</span>
              <small title="Персонажей">{count}</small>
            </label>)}
          </div>
        </fieldset>
        <p className="character-universe-count" aria-live="polite">Персонажей в выборке: {characterUniverseCount(draft)}</p>
        {empty ? <p className="character-universe-warning">Выберите хотя бы одну вселенную.</p>
          : shortage && <p className="character-universe-warning">{characterUniverseRequirement(minimum)}</p>}
        {error && <p className="character-universe-warning" role="alert">{error}</p>}
        <div className="dialog-actions">
          <button type="button" className={editable ? 'btn-secondary' : 'btn-primary'} disabled={saving}
            onClick={() => dialog.current?.close()}>{editable ? 'Отмена' : 'Закрыть'}</button>
          {editable && <button type="button" className="btn-primary" disabled={saving || empty} onClick={save}>Готово</button>}
        </div>
      </div>
    </dialog>
  </>;
}
