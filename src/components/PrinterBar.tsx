import type { UsbPrinter } from '../printer/usb';

interface Props {
  supported: boolean;
  printer: UsbPrinter | null;
  model: string | null;
  busy: boolean;
  onConnect: () => void;
  onDisconnect: () => void;
  onTestPage: () => void;
}

export function PrinterBar({ supported, printer, model, busy, onConnect, onDisconnect, onTestPage }: Props) {
  if (!supported) {
    return (
      <div className="banner warn" role="alert">
        This browser can't talk to USB printers. Open this page in <strong>Chrome</strong> or <strong>Edge</strong> on
        Android.
      </div>
    );
  }
  if (!printer) {
    return (
      <div className="printer-bar">
        <span className="dot off" aria-hidden />
        <span className="printer-name">No printer connected</span>
        <button type="button" className="primary small" onClick={onConnect}>
          Connect printer
        </button>
      </div>
    );
  }
  return (
    <div className="printer-bar">
      <span className="dot on" aria-hidden />
      <span className="printer-name">
        {model || printer.name}
        {!printer.isKnownModel && <span className="muted"> (untested model)</span>}
      </span>
      <button type="button" className="small" onClick={onTestPage} disabled={busy}>
        Test page
      </button>
      <button type="button" className="small" onClick={onDisconnect} disabled={busy}>
        Disconnect
      </button>
    </div>
  );
}
