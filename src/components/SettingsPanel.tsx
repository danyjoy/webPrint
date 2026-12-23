import { useEffect, useState, type ReactNode } from 'react';
import type { PagesPerSheet } from '../document/layout';
import { COLOR_MODES, MEDIA_TYPES, PAPER_SIZES, QUALITIES, findPaper } from '../printer/media';
import type { PrintSettings } from '../settings';
import { PAGES_PER_SHEET_OPTIONS } from '../prefs';

interface Props {
  settings: PrintSettings;
  pageCount: number;
  rangeError: string | null;
  /** Pages per sheet actually used (label mode may override the setting). */
  pagesPerSheet: number;
  onChange: (patch: Partial<PrintSettings>) => void;
  onOpenPrefs: () => void;
}

function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: ReactNode }) {
  return (
    <label className="field">
      <span className="field-label">{label}</span>
      {children}
      {hint && <span className="field-hint">{hint}</span>}
    </label>
  );
}

function Check({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="check">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span>{label}</span>
    </label>
  );
}

/**
 * Number box that lets the user clear it or type freely. Valid values are
 * applied as you type; out-of-range or empty input is corrected on blur.
 */
function NumberInput({
  value,
  min,
  max,
  step,
  onChange,
}: {
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (v: number) => void;
}) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  const parse = (t: string) => {
    const n = Number(t);
    return t.trim() !== '' && Number.isFinite(n) && n >= min && n <= max ? n : null;
  };
  return (
    <input
      type="number"
      inputMode="numeric"
      min={min}
      max={max}
      step={step}
      value={text}
      onChange={(e) => {
        setText(e.target.value);
        const n = parse(e.target.value);
        if (n !== null && n !== value) onChange(n);
      }}
      onBlur={() => {
        const n = Number(text);
        const fixed = text.trim() === '' || !Number.isFinite(n) ? value : Math.min(max, Math.max(min, n));
        if (fixed !== value) onChange(fixed);
        setText(String(fixed));
      }}
    />
  );
}

export function SettingsPanel({ settings: s, pageCount, rangeError, pagesPerSheet, onChange, onOpenPrefs }: Props) {
  const paper = findPaper(s.paperId);
  return (
    <div className="settings">
      <fieldset>
        <legend>Pages</legend>
        <Field
          label="Page range"
          hint={rangeError ? <span className="error-text">{rangeError}</span> : `All ${pageCount} pages if empty. Example: 1-3, 5, 8-`}
        >
          <input
            type="text"
            inputMode="numeric"
            placeholder="All pages"
            value={s.pageRange}
            onChange={(e) => onChange({ pageRange: e.target.value })}
            aria-invalid={rangeError ? true : undefined}
          />
        </Field>
        <div className="row">
          <Field label="Copies">
            <NumberInput value={s.copies} min={1} max={99} onChange={(copies) => onChange({ copies })} />
          </Field>
          <Check label="Collate" checked={s.collate} onChange={(collate) => onChange({ collate })} />
        </div>
        <Check label="Reverse page order" checked={s.reverse} onChange={(reverse) => onChange({ reverse })} />
        <Check
          label="Two-sided (manual flip)"
          checked={s.twoSided}
          onChange={(twoSided) => onChange({ twoSided })}
        />
        {s.twoSided && (
          <Check
            label="Print back sides in reverse order"
            checked={s.reverseBackSides}
            onChange={(reverseBackSides) => onChange({ reverseBackSides })}
          />
        )}
      </fieldset>

      <fieldset>
        <legend>Layout</legend>
        <Check label="Label mode" checked={s.labelMode} onChange={(labelMode) => onChange({ labelMode })} />
        <Field label="Orientation">
          <select value={s.orientation} onChange={(e) => onChange({ orientation: e.target.value as PrintSettings['orientation'] })}>
            <option value="auto">Auto</option>
            <option value="portrait">Portrait</option>
            <option value="landscape">Landscape</option>
          </select>
        </Field>
        <Field label="Scale">
          <select value={s.scaleMode} onChange={(e) => onChange({ scaleMode: e.target.value as PrintSettings['scaleMode'] })}>
            <option value="fit">Fit to page</option>
            <option value="fill">Fill page (may crop)</option>
            <option value="actual">Actual size</option>
            <option value="custom">Custom %</option>
          </select>
        </Field>
        {s.scaleMode === 'custom' && (
          <Field label="Scale (% of actual size)">
            <NumberInput
              value={s.customScale}
              min={10}
              max={400}
              step={5}
              onChange={(customScale) => onChange({ customScale })}
            />
          </Field>
        )}
        <Field
          label="Pages per sheet"
          hint={
            s.labelMode && (
              <>
                Set by label mode for {paper.id}.{' '}
                <button type="button" className="link inline" onClick={onOpenPrefs}>
                  Change in Settings
                </button>
              </>
            )
          }
        >
          <select
            value={pagesPerSheet}
            disabled={s.labelMode}
            onChange={(e) => onChange({ pagesPerSheet: Number(e.target.value) as PagesPerSheet })}
          >
            {PAGES_PER_SHEET_OPTIONS.map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </Field>
        {pagesPerSheet > 1 && (
          <>
            <Field label="Page order">
              <select value={s.pageOrder} onChange={(e) => onChange({ pageOrder: e.target.value as PrintSettings['pageOrder'] })}>
                <option value="across">Left to right, then down</option>
                <option value="down">Top to bottom, then across</option>
              </select>
            </Field>
            <Check label="Draw page borders" checked={s.pageBorders} onChange={(pageBorders) => onChange({ pageBorders })} />
          </>
        )}
      </fieldset>

      <fieldset>
        <legend>Paper and quality</legend>
        <Field label="Paper size">
          <select value={s.paperId} onChange={(e) => onChange({ paperId: e.target.value })}>
            {PAPER_SIZES.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Paper type">
          <select value={s.mediaId} onChange={(e) => onChange({ mediaId: e.target.value })}>
            {MEDIA_TYPES.map((m) => (
              <option key={m.id} value={m.id} disabled={m.photoOnly && !paper.photoSize}>
                {m.label}
                {m.photoOnly && !paper.photoSize ? ' (photo sizes only)' : ''}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Quality">
          <select value={s.qualityId} onChange={(e) => onChange({ qualityId: e.target.value })}>
            {QUALITIES.map((q) => (
              <option key={q.id} value={q.id} disabled={q.plainOnly && s.mediaId !== 'Plain'}>
                {q.label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Color">
          <select value={s.colorMode} onChange={(e) => onChange({ colorMode: e.target.value as PrintSettings['colorMode'] })}>
            {COLOR_MODES.map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </select>
        </Field>
      </fieldset>
    </div>
  );
}
