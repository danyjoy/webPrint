import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Preview } from './components/Preview';
import { PrefsDialog } from './components/PrefsDialog';
import { PrinterBar } from './components/PrinterBar';
import { SettingsPanel } from './components/SettingsPanel';
import { parsePageRange, planPasses, type Pass } from './document/jobPlan';
import { layoutSheets } from './document/layout';
import { loadFile, type SourceDocument, type SourcePage } from './document/sources';
import { testPageSheet } from './document/testPage';
import { fetchNetworkPrinter, NetworkOutput, type NetworkPrinter } from './printer/network';
import { errorMessage, isWebUsbSupported, UsbPrinter } from './printer/usb';
import { FileOutput, printPass, type Output, type Progress } from './print/printJob';
import { labelPagesPerSheet, loadPrefs, savePrefs, type AppPrefs } from './prefs';
import { loadSettings, normalize, saveSettings, type PrintSettings } from './settings';

type JobState =
  | { phase: 'idle' }
  | { phase: 'printing'; label: string; progress: Progress | null }
  | { phase: 'flip'; sheets: number }
  | { phase: 'done'; message: string }
  | { phase: 'error'; message: string };

function modelFromDeviceId(id: string | null): string | null {
  const m = id && /(?:^|;)\s*(?:MDL|MODEL):([^;]+)/i.exec(id);
  return m ? m[1].trim() : null;
}

export default function App() {
  const supported = isWebUsbSupported();
  const [docs, setDocs] = useState<SourceDocument[]>([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [settings, setSettings] = useState<PrintSettings>(loadSettings);
  const [sheetIndex, setSheetIndex] = useState(0);
  const [printer, setPrinter] = useState<UsbPrinter | null>(null);
  const [model, setModel] = useState<string | null>(null);
  const [printerError, setPrinterError] = useState<string | null>(null);
  const [network, setNetwork] = useState<NetworkPrinter | null>(null);
  const [job, setJob] = useState<JobState>({ phase: 'idle' });
  const abortRef = useRef<AbortController | null>(null);
  const flipRef = useRef<((go: boolean) => void) | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const busy = job.phase === 'printing' || job.phase === 'flip';

  const [prefs, setPrefs] = useState<AppPrefs>(loadPrefs);
  const [prefsOpen, setPrefsOpen] = useState(false);

  useEffect(() => saveSettings(settings), [settings]);
  useEffect(() => savePrefs(prefs), [prefs]);

  // Settings as used for printing: label mode picks pages per sheet by paper size.
  const effective = useMemo(
    () => (settings.labelMode ? { ...settings, pagesPerSheet: labelPagesPerSheet(prefs, settings.paperId) } : settings),
    [settings, prefs],
  );

  const update = useCallback((patch: Partial<PrintSettings>) => {
    setSettings((s) => normalize({ ...s, ...patch }));
  }, []);

  // ---- network printer (when the app is served by a webPrint server) ----
  const refreshNetwork = useCallback(async () => {
    const p = await fetchNetworkPrinter();
    setNetwork(p);
    return p;
  }, []);

  useEffect(() => {
    let timer: ReturnType<typeof setInterval> | undefined;
    void refreshNetwork().then((p) => {
      // Only keep polling the status when a print server answered.
      if (p) timer = setInterval(() => void refreshNetwork(), 15_000);
    });
    return () => clearInterval(timer);
  }, [refreshNetwork]);

  // ---- printer connection ----
  const printerRef = useRef<UsbPrinter | null>(null);
  const adopt = useCallback(async (p: UsbPrinter | null) => {
    printerRef.current = p;
    setPrinter(p);
    setModel(p ? modelFromDeviceId(await p.deviceId()) : null);
  }, []);

  useEffect(() => {
    if (!supported) return;
    UsbPrinter.reconnect()
      .then(adopt)
      .catch(() => undefined);
    const onConnect = () =>
      UsbPrinter.reconnect()
        .then((p) => p && adopt(p))
        .catch(() => undefined);
    const onDisconnect = (e: USBConnectionEvent) => {
      if (printerRef.current?.device === e.device) void adopt(null);
    };
    navigator.usb.addEventListener('connect', onConnect);
    navigator.usb.addEventListener('disconnect', onDisconnect);
    return () => {
      navigator.usb.removeEventListener('connect', onConnect);
      navigator.usb.removeEventListener('disconnect', onDisconnect);
    };
  }, [supported, adopt]);

  const connect = async () => {
    setPrinterError(null);
    try {
      await adopt(await UsbPrinter.request());
    } catch (e) {
      if (e instanceof DOMException && e.name === 'NotFoundError') return; // chooser dismissed
      setPrinterError(errorMessage(e));
    }
  };

  const disconnect = async () => {
    await printer?.close();
    await adopt(null);
  };

  // ---- documents ----
  const addFiles = async (files: FileList | File[]) => {
    setLoadError(null);
    setLoading(true);
    const added: SourceDocument[] = [];
    const errors: string[] = [];
    for (const f of Array.from(files)) {
      try {
        added.push(await loadFile(f));
      } catch (e) {
        errors.push(errorMessage(e));
      }
    }
    setDocs((d) => [...d, ...added]);
    setLoading(false);
    if (errors.length) setLoadError(errors.join(' '));
  };

  const removeDoc = (id: string) =>
    setDocs((d) => {
      d.find((x) => x.id === id)?.destroy();
      return d.filter((x) => x.id !== id);
    });

  const moveDoc = (id: string, delta: number) =>
    setDocs((d) => {
      const i = d.findIndex((x) => x.id === id);
      const j = i + delta;
      if (i < 0 || j < 0 || j >= d.length) return d;
      const next = [...d];
      [next[i], next[j]] = [next[j], next[i]];
      return next;
    });

  // ---- layout ----
  const allPages = useMemo(() => docs.flatMap((d) => d.pages), [docs]);
  const { pages, rangeError } = useMemo(() => {
    try {
      return { pages: parsePageRange(settings.pageRange, allPages.length).map((n) => allPages[n - 1]), rangeError: null };
    } catch (e) {
      return { pages: allPages, rangeError: allPages.length ? errorMessage(e) : null };
    }
  }, [allPages, settings.pageRange]);

  const sheets = useMemo(
    () => layoutSheets(pages, effective),
    // Only layout settings affect the sheets.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [pages, effective.paperId, effective.orientation, effective.scaleMode, effective.customScale, effective.pagesPerSheet, effective.pageOrder, effective.pageBorders],
  );

  useEffect(() => {
    if (sheetIndex > sheets.length - 1) setSheetIndex(Math.max(0, sheets.length - 1));
  }, [sheets.length, sheetIndex]);

  const passes = useMemo(() => planPasses(sheets, effective), [sheets, effective]);
  const sheetCount = passes.reduce((n, p) => n + p.sheets.length, 0);
  const jobName = docs.length === 1 ? docs[0].name : `${docs.length} files`;

  // ---- printing ----
  const run = async (output: Output, toFile: boolean, passes: Pass<SourcePage>[], jobName: string) => {
    const abort = new AbortController();
    abortRef.current = abort;
    try {
      for (let i = 0; i < passes.length; i++) {
        if (i === 1) {
          const go = await new Promise<boolean>((resolve) => {
            flipRef.current = resolve;
            setJob({ phase: 'flip', sheets: passes[0].sheets.length });
          });
          flipRef.current = null;
          if (!go) throw new DOMException('Printing cancelled', 'AbortError');
        }
        const label = passes[i].label;
        setJob({ phase: 'printing', label, progress: null });
        await printPass(passes[i], settings, jobName, output, (progress) => setJob({ phase: 'printing', label, progress }), abort.signal);
      }
      const sent = passes.reduce((n, p) => n + p.sheets.length, 0);
      setJob({ phase: 'done', message: toFile ? 'Printer file ready.' : `Sent ${sent} sheet${sent === 1 ? '' : 's'} to the printer.` });
      return true;
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') {
        // USB only: tell the printer to drop the partial job. A network job is
        // only uploaded once a pass is complete, so there is nothing to cancel.
        if (!toFile && !network) await printer?.sendCancel().catch(() => undefined);
        setJob({ phase: 'done', message: 'Printing cancelled.' });
      } else if (e instanceof DOMException && e.name === 'NotFoundError') {
        setJob({ phase: 'error', message: 'The printer was disconnected. Reconnect it and print again.' });
      } else {
        setJob({ phase: 'error', message: errorMessage(e) });
      }
      return false;
    } finally {
      abortRef.current = null;
    }
  };

  const print = async (jobPasses = passes, name = jobName) => {
    if (network) {
      const title = (i: number) => (jobPasses.length > 1 ? `${name} (part ${i + 1} of ${jobPasses.length})` : name);
      await run(new NetworkOutput(title), false, jobPasses, name);
      void refreshNetwork();
      return;
    }
    if (!printer) return;
    const status = await printer.portStatus();
    if (status?.paperEmpty && !confirm('The printer reports it is out of paper. Load paper, then press OK to print anyway.')) return;
    await run({ write: (d, signal) => printer.write(d, signal) }, false, jobPasses, name);
  };

  const printTestPage = () =>
    print([{ label: 'Printing test page', sheets: [testPageSheet(settings.paperId)] }], 'Margin test');

  const downloadPcl = async () => {
    const out = new FileOutput();
    if (await run(out, true, passes, jobName)) {
      const url = URL.createObjectURL(out.toBlob());
      const a = document.createElement('a');
      a.href = url;
      a.download = `${jobName.replace(/\.[^.]+$/, '') || 'print'}.pcl`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    }
  };

  const canPrint = !busy && sheets.length > 0 && !rangeError;

  return (
    <div className="app">
      <header>
        <div className="title-row">
          <h1>DeskJet USB Print</h1>
          <button type="button" className="icon" onClick={() => setPrefsOpen(true)} aria-label="Settings" title="Settings">
            ⚙
          </button>
        </div>
        <PrinterBar
          supported={supported}
          printer={printer}
          network={network}
          model={model}
          busy={busy}
          onConnect={connect}
          onDisconnect={disconnect}
          onTestPage={printTestPage}
        />
        {printerError && <p className="banner error">{printerError}</p>}
      </header>

      <main>
        <section className="files">
          <input
            ref={fileInput}
            type="file"
            accept="application/pdf,.pdf,image/*"
            multiple
            hidden
            onChange={(e) => {
              if (e.target.files?.length) void addFiles(e.target.files);
              e.target.value = '';
            }}
          />
          {docs.length === 0 ? (
            <button
              type="button"
              className="dropzone"
              onClick={() => fileInput.current?.click()}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                void addFiles(e.dataTransfer.files);
              }}
            >
              <span className="dropzone-title">{loading ? 'Opening…' : 'Choose PDF or images'}</span>
              <span className="muted">You can pick several files; they print in the order listed.</span>
            </button>
          ) : (
            <>
              <ul className="doc-list">
                {docs.map((d, i) => (
                  <li key={d.id}>
                    <span className="doc-name" title={d.name}>
                      {d.name}
                    </span>
                    <span className="muted">
                      {d.kind === 'pdf' ? `${d.pages.length} page${d.pages.length === 1 ? '' : 's'}` : 'image'}
                    </span>
                    <span className="doc-actions">
                      <button type="button" className="icon" onClick={() => moveDoc(d.id, -1)} disabled={busy || i === 0} aria-label={`Move ${d.name} up`}>
                        ↑
                      </button>
                      <button type="button" className="icon" onClick={() => moveDoc(d.id, 1)} disabled={busy || i === docs.length - 1} aria-label={`Move ${d.name} down`}>
                        ↓
                      </button>
                      <button type="button" className="icon" onClick={() => removeDoc(d.id)} disabled={busy} aria-label={`Remove ${d.name}`}>
                        ✕
                      </button>
                    </span>
                  </li>
                ))}
              </ul>
              <button type="button" className="small" onClick={() => fileInput.current?.click()} disabled={busy || loading}>
                {loading ? 'Opening…' : '+ Add files'}
              </button>
            </>
          )}
          {loadError && <p className="error-text">{loadError}</p>}
        </section>

        {sheets.length > 0 && (
          <section className="workspace">
            <Preview sheets={sheets} paperId={settings.paperId} index={sheetIndex} onIndexChange={setSheetIndex} />
            <SettingsPanel
              settings={settings}
              pageCount={allPages.length}
              rangeError={rangeError}
              pagesPerSheet={effective.pagesPerSheet}
              onChange={update}
              onOpenPrefs={() => setPrefsOpen(true)}
            />
          </section>
        )}
      </main>

      <PrefsDialog open={prefsOpen} prefs={prefs} onChange={setPrefs} onClose={() => setPrefsOpen(false)} />

      {(sheets.length > 0 || job.phase !== 'idle') && (
        <footer className="action-bar">
          <JobStatus job={job} onCancel={() => abortRef.current?.abort()} />
          {job.phase === 'flip' ? (
            <FlipDialog sheets={job.sheets} onContinue={() => flipRef.current?.(true)} onCancel={() => flipRef.current?.(false)} />
          ) : (
            <div className="actions">
              <button type="button" className="link" onClick={downloadPcl} disabled={!canPrint}>
                Save printer file
              </button>
              <button type="button" className="primary" onClick={() => void print()} disabled={!canPrint || !(printer || network)}>
                {printer || network ? `Print ${sheetCount} sheet${sheetCount === 1 ? '' : 's'}` : 'Connect a printer to print'}
              </button>
            </div>
          )}
        </footer>
      )}
    </div>
  );
}

function JobStatus({ job, onCancel }: { job: JobState; onCancel: () => void }) {
  if (job.phase === 'printing') {
    const p = job.progress;
    const pct = p ? Math.round(((p.sheet - 1 + p.fraction) / p.sheets) * 100) : 0;
    return (
      <div className="job-status">
        <div>
          {job.label}
          {p ? ` — sheet ${p.sheet} of ${p.sheets}` : '…'}
        </div>
        <progress max={100} value={pct} />
        <button type="button" className="small" onClick={onCancel}>
          Cancel
        </button>
      </div>
    );
  }
  if (job.phase === 'done') return <div className="job-status ok">{job.message}</div>;
  if (job.phase === 'error') return <div className="job-status error-text">{job.message}</div>;
  return null;
}

function FlipDialog({ sheets, onContinue, onCancel }: { sheets: number; onContinue: () => void; onCancel: () => void }) {
  return (
    <div className="flip" role="dialog" aria-labelledby="flip-title">
      <h2 id="flip-title">Flip the paper for the back sides</h2>
      <ol>
        <li>Wait until all {sheets} front side{sheets === 1 ? ' has' : 's have'} printed.</li>
        <li>Take the printed stack out without changing its order.</li>
        <li>Turn the stack over like turning a page in a book, so the blank sides face up.</li>
        <li>Put it back in the input tray with the top edge going into the printer first.</li>
      </ol>
      <p className="muted">
        If the back sides come out in the wrong order, turn on "Print back sides in reverse order" next time.
      </p>
      <div className="actions">
        <button type="button" onClick={onCancel}>
          Cancel
        </button>
        <button type="button" className="primary" onClick={onContinue}>
          Print back sides
        </button>
      </div>
    </div>
  );
}
