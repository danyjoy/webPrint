import { useEffect, useRef } from 'react';
import type { PagesPerSheet } from '../document/layout';
import { PAPER_SIZES } from '../printer/media';
import { DEFAULT_PREFS, labelPagesPerSheet, PAGES_PER_SHEET_OPTIONS, type AppPrefs } from '../prefs';

interface Props {
  open: boolean;
  prefs: AppPrefs;
  onChange: (prefs: AppPrefs) => void;
  onClose: () => void;
}

export function PrefsDialog({ open, prefs, onChange, onClose }: Props) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);

  const setSheets = (paperId: string, n: PagesPerSheet) =>
    onChange({ ...prefs, labelSheets: { ...prefs.labelSheets, [paperId]: n } });

  return (
    <dialog ref={ref} className="prefs" onClose={onClose} aria-labelledby="prefs-title">
      <div className="prefs-head">
        <h2 id="prefs-title">Settings</h2>
        <button type="button" className="small" onClick={onClose}>
          Done
        </button>
      </div>
      <section>
        <h3>Label mode</h3>
        <p className="muted">
          When label mode is on, pages per sheet comes from this table, based on the paper size you pick.
        </p>
        <div className="prefs-table">
          {PAPER_SIZES.map((p) => (
            <label key={p.id} className="prefs-row">
              <span>{p.label}</span>
              <select
                value={labelPagesPerSheet(prefs, p.id)}
                onChange={(e) => setSheets(p.id, Number(e.target.value) as PagesPerSheet)}
              >
                {PAGES_PER_SHEET_OPTIONS.map((n) => (
                  <option key={n} value={n}>
                    {n} per sheet
                  </option>
                ))}
              </select>
            </label>
          ))}
        </div>
        <button type="button" className="link" onClick={() => onChange(DEFAULT_PREFS)}>
          Reset to defaults (A4: 4, A5: 2)
        </button>
      </section>
    </dialog>
  );
}
