import type { NetworkPrinter } from '../printer/network';
import type { UsbPrinter } from '../printer/usb';

interface Props {
  supported: boolean;
  printer: UsbPrinter | null;
  network: NetworkPrinter | null;
  model: string | null;
  busy: boolean;
  onConnect: () => void;
  onDisconnect: () => void;
  onTestPage: () => void;
}

const STATE_TEXT: Record<NetworkPrinter['state'], string> = {
  idle: 'ready',
  printing: 'printing',
  stopped: 'paused',
  offline: 'switched off',
  unknown: 'status unknown',
};

export function PrinterBar({ supported, printer, network, model, busy, onConnect, onDisconnect, onTestPage }: Props) {
  if (network) {
    const ok = network.accepting && network.state !== 'stopped' && network.state !== 'offline';
    const queue = network.queued ? ` · ${network.queued} job${network.queued === 1 ? '' : 's'} waiting` : '';
    return (
      <div className="printer-bar">
        <span className={`dot ${ok ? 'on' : 'down'}`} aria-hidden />
        <span className="printer-name">
          {network.description}
          <span className="muted">
            {' '}
            (network, {STATE_TEXT[network.state]}
            {queue})
          </span>
          {network.message && <span className="muted printer-message">{network.message}</span>}
        </span>
        <button type="button" className="small" onClick={onTestPage} disabled={busy}>
          Test page
        </button>
      </div>
    );
  }

  if (!supported) {
    return (
      <div className="banner warn" role="alert">
        This browser can't talk to USB printers. Open this page in <strong>Chrome</strong> or <strong>Edge</strong> on
        Android, or use a self-hosted webPrint server to print over the network.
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
