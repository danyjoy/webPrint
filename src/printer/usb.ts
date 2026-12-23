/**
 * WebUSB connection to a USB printer-class interface (class 7).
 *
 * The HP DeskJet 2300 series is USB 03f0:3654. Its printer interface is
 * class 7 / subclass 1 / protocol 2 (bidirectional), with one bulk OUT and one
 * bulk IN endpoint.
 */

export const HP_VENDOR_ID = 0x03f0;
export const DESKJET_2300_PRODUCT_ID = 0x3654;
const PRINTER_CLASS = 0x07;

/** Bulk transfers are split into chunks of this size. */
const CHUNK_SIZE = 64 * 1024;

export interface PortStatus {
  paperEmpty: boolean;
  selected: boolean;
  noError: boolean;
}

export function isWebUsbSupported(): boolean {
  return typeof navigator !== 'undefined' && 'usb' in navigator;
}

export class UsbPrinter {
  readonly device: USBDevice;
  private interfaceNumber = -1;
  private alternateSetting = 0;
  private endpointOut = -1;

  private constructor(device: USBDevice) {
    this.device = device;
  }

  get name(): string {
    return this.device.productName || `USB printer ${hex(this.device.vendorId)}:${hex(this.device.productId)}`;
  }

  get isKnownModel(): boolean {
    return this.device.vendorId === HP_VENDOR_ID && this.device.productId === DESKJET_2300_PRODUCT_ID;
  }

  /** Shows the browser's device chooser. Must be called from a user gesture. */
  static async request(): Promise<UsbPrinter> {
    const device = await navigator.usb.requestDevice({
      filters: [{ vendorId: HP_VENDOR_ID, classCode: PRINTER_CLASS }, { classCode: PRINTER_CLASS }],
    });
    return UsbPrinter.open(device);
  }

  /** Reopens a printer the user already granted access to, if it is plugged in. */
  static async reconnect(): Promise<UsbPrinter | null> {
    const devices = await navigator.usb.getDevices();
    const device =
      devices.find((d) => d.vendorId === HP_VENDOR_ID && d.productId === DESKJET_2300_PRODUCT_ID) ??
      devices.find((d) => findPrinterInterface(d) !== null);
    return device ? UsbPrinter.open(device) : null;
  }

  static async open(device: USBDevice): Promise<UsbPrinter> {
    const printer = new UsbPrinter(device);
    await printer.claim();
    return printer;
  }

  private async claim(): Promise<void> {
    const d = this.device;
    if (!d.opened) await d.open();
    if (d.configuration === null) await d.selectConfiguration(1);
    const found = findPrinterInterface(d);
    if (!found) throw new Error('This USB device has no printer interface.');
    this.interfaceNumber = found.interfaceNumber;
    this.alternateSetting = found.alternateSetting;
    this.endpointOut = found.endpointOut;
    try {
      await d.claimInterface(this.interfaceNumber);
    } catch (e) {
      throw new Error(
        'The browser could not take control of the printer. Another app or the operating system may be using it. ' +
          'Unplug and replug the printer, close other printing apps, and try again. ' +
          `(${errorMessage(e)})`,
      );
    }
    const current = d.configuration?.interfaces.find((i) => i.interfaceNumber === this.interfaceNumber)?.alternate;
    if (current?.alternateSetting !== this.alternateSetting) {
      await d.selectAlternateInterface(this.interfaceNumber, this.alternateSetting);
    }
  }

  /** Reads the IEEE 1284 device ID string, e.g. "MFG:HP;MDL:DeskJet 2300 series;...". */
  async deviceId(): Promise<string | null> {
    try {
      const r = await this.device.controlTransferIn(
        {
          requestType: 'class',
          recipient: 'interface',
          request: 0, // GET_DEVICE_ID
          value: 0,
          index: (this.interfaceNumber << 8) | this.alternateSetting,
        },
        1024,
      );
      if (r.status !== 'ok' || !r.data || r.data.byteLength < 2) return null;
      const len = Math.min(r.data.getUint16(0), r.data.byteLength);
      const bytes = new Uint8Array(r.data.buffer, r.data.byteOffset + 2, Math.max(0, len - 2));
      return new TextDecoder('latin1').decode(bytes);
    } catch {
      return null;
    }
  }

  /** Reads the USB printer-class port status byte. */
  async portStatus(): Promise<PortStatus | null> {
    try {
      const r = await this.device.controlTransferIn(
        { requestType: 'class', recipient: 'interface', request: 1, value: 0, index: this.interfaceNumber },
        1,
      );
      if (r.status !== 'ok' || !r.data || r.data.byteLength < 1) return null;
      const b = r.data.getUint8(0);
      return { paperEmpty: (b & 0x20) !== 0, selected: (b & 0x10) !== 0, noError: (b & 0x08) !== 0 };
    } catch {
      return null;
    }
  }

  /** Sends bytes to the printer, splitting them into bulk transfers. */
  async write(data: Uint8Array<ArrayBuffer>, signal?: AbortSignal): Promise<void> {
    for (let o = 0; o < data.length; o += CHUNK_SIZE) {
      if (signal?.aborted) throw new DOMException('Printing cancelled', 'AbortError');
      const chunk = data.subarray(o, Math.min(o + CHUNK_SIZE, data.length));
      const r = await this.device.transferOut(this.endpointOut, chunk);
      if (r.status === 'stall') {
        await this.device.clearHalt('out', this.endpointOut);
        throw new Error('The printer stopped accepting data (USB stall). Check for a paper jam or an error light.');
      }
      if (r.bytesWritten !== chunk.length) {
        throw new Error(`Only ${r.bytesWritten} of ${chunk.length} bytes reached the printer.`);
      }
    }
  }

  /** Sends the PCL3 cancel sequence used by hpcups so the printer drops a partial job. */
  async sendCancel(): Promise<void> {
    const buf = new Uint8Array(4096);
    buf.set(new TextEncoder().encode('\x1b%-12345X'), 4087);
    await this.device.transferOut(this.endpointOut, buf);
  }

  async close(): Promise<void> {
    try {
      if (this.interfaceNumber >= 0) await this.device.releaseInterface(this.interfaceNumber);
    } catch {
      /* already released */
    }
    try {
      await this.device.close();
    } catch {
      /* already closed */
    }
  }
}

interface PrinterInterface {
  interfaceNumber: number;
  alternateSetting: number;
  endpointOut: number;
}

/** Picks the printer-class interface, preferring the bidirectional protocol (2). */
function findPrinterInterface(device: USBDevice): PrinterInterface | null {
  const config = device.configuration ?? device.configurations[0];
  if (!config) return null;
  let best: (PrinterInterface & { rank: number }) | null = null;
  for (const iface of config.interfaces) {
    for (const alt of iface.alternates) {
      if (alt.interfaceClass !== PRINTER_CLASS) continue;
      const out = alt.endpoints.find((e) => e.direction === 'out' && e.type === 'bulk');
      if (!out) continue;
      const rank = alt.interfaceProtocol === 2 ? 3 : alt.interfaceProtocol === 1 ? 2 : 1;
      if (!best || rank > best.rank) {
        best = {
          interfaceNumber: iface.interfaceNumber,
          alternateSetting: alt.alternateSetting,
          endpointOut: out.endpointNumber,
          rank,
        };
      }
    }
  }
  return best && { interfaceNumber: best.interfaceNumber, alternateSetting: best.alternateSetting, endpointOut: best.endpointOut };
}

function hex(n: number): string {
  return n.toString(16).padStart(4, '0');
}

export function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}
