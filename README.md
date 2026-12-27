# DeskJet USB Print

A web app that prints PDFs and images from an Android phone to an
**HP DeskJet 2300-series** printer (2320, 2330, 2331, 2332…) over a USB cable.

Android has no driver for this printer, and the printer does not support
driverless (IPP-over-USB) printing. This app carries its own driver: it renders
each sheet in the browser, converts it to the printer's PCL3GUI format (ported
from HP's open-source HPLIP driver) and sends it with WebUSB.

## What you need

- Chrome or Edge on Android. Firefox, Samsung Internet and iPhones lack WebUSB.
- A USB OTG adapter or cable from the phone to the printer's USB-B port.
- The page served over HTTPS (GitHub Pages does this).

## Using it

1. Plug the printer into the phone and switch it on.
2. Open the app and tap **Connect printer**, then pick the DeskJet from the list.
   Chrome remembers the permission, so it reconnects automatically next time.
3. Choose one or more PDFs or images. They print in the listed order.
4. Adjust settings, check the preview and tap **Print**.

### Settings

| Group | Options |
|---|---|
| Pages | Page range (`1-3, 5, 8-`), copies, collate, reverse order, manual two-sided |
| Layout | Orientation (auto/portrait/landscape), scale (fit, fill, actual size, custom %), 1/2/4/6/9/16 pages per sheet, page order, page borders |
| Label mode | Pages per sheet follows the paper size (default A4 → 4, A5 → 2). Change the numbers under ⚙ Settings; they are saved on the device |
| Paper and quality | Paper size (A4, Letter, Legal, A5, A6, B5, photo sizes, envelopes…), paper type, draft/normal/best quality, color/grayscale/black ink only |

The shaded edges in the preview are where the printer cannot print: 3 mm at the
top and sides, and 14.5 mm at the bottom (measured on a DeskJet 2331; HPLIP's
driver data claims 3 mm, which cuts off the bottom). **Test page** in the
printer bar prints edge rulers to check this on your printer.

**Two-sided printing** is manual: the app prints the front sides, then asks
you to turn the stack over and reload it. Try it with a 2-sheet document first.
If the backs come out in the wrong order, turn on "Print back sides in reverse
order".

**Save printer file** downloads the raw printer data (`.pcl`) instead of
printing. `tests/tools/decode-pcl.ts` turns it back into PNGs for checking.

## Development

```sh
npm install
npm run dev      # http://localhost:5173 (WebUSB also works on localhost)
npm test
npm run build    # outputs dist/
```

To test on a phone during development, use Chrome's port forwarding
(`chrome://inspect` → Port forwarding, `5173 → localhost:5173`) so the phone
loads `http://localhost:5173`, which counts as a secure origin.

## Deploying to GitHub Pages

1. Push this folder to a GitHub repository (branch `main`).
2. In the repository, open **Settings → Pages** and set **Source** to
   **GitHub Actions**.
3. Each push to `main` runs the tests, builds and publishes the site via
   `.github/workflows/deploy.yml`. The app uses relative paths, so it works
   under any repository name.

## Self-hosting: wireless printing through CUPS

If the printer is plugged into a small Linux server (a Raspberry Pi, a mini
PC, ...), run CUPS and this app there. Then:

- **Every phone and laptop on the network can print with its built-in printing**
  (Android's default print service, AirPrint on iPhone/iPad/Mac, Windows and
  Linux), because CUPS announces the printer with mDNS and converts jobs with
  HP's hpcups driver.
- **The app works from any browser, including iPhone Safari and Firefox,** at
  `http://<server>:8090`. It finds the server's printer on its own, shows its
  status, and sends jobs to the CUPS queue instead of over USB. Layout, label
  mode and two-sided options work the same.

```sh
cp docker/.env.example docker/.env     # set a CUPS admin password, paper size…
docker compose -f docker/compose.yaml --env-file docker/.env up -d
```

On first start the CUPS container adds the first USB printer it finds as a
shared queue (`PRINTER_URI` / `PRINTER_DRIVER` in `.env` override this). Queue
settings are kept in `docker/cups-config/`. The CUPS web interface is at
`http://<server>:631`; its admin pages ask for the login from `.env`.

Requirements: Docker on Linux with the printer on USB, and `avahi-daemon`
running on the host for discovery (`apt install avahi-daemon` on
Debian/Ubuntu). Both containers can be updated by pulling new images.

Images are built by `.github/workflows/docker.yml` for amd64 and arm64:
`ghcr.io/<owner>/webprint` (app + print API, `server/index.mjs`) and
`ghcr.io/<owner>/webprint-cups` (CUPS, `docker/cups/`). In a fork, point
`WEBPRINT_IMAGE` / `CUPS_IMAGE` in `.env` at your own images, and make the
packages public under your GitHub profile → Packages if others should pull them.

The status shown in the app (and at `/api/printer`) says **switched off** when a
USB printer is not on the USB bus, even though CUPS itself still calls the queue
"idle"; jobs sent meanwhile wait in the queue.

The print API only forwards finished printer data to CUPS (`lp -o raw`), so it
is meant for a trusted home or office network. Don't expose it to the internet
without putting a login in front of it.

## Limitations

- Tested against HPLIP's output, not yet on a physical printer.
- 1200 dpi photo mode and borderless printing are not offered. 1200 dpi pages
  are too large for phone browsers to render.
- No ink levels, scanning or printer maintenance.
- Word, Excel and other document formats must be exported to PDF first.
- Wireless printing needs the self-hosted server above.

## Project layout

```
src/printer/   media.ts (sizes, qualities), mode10.ts (compression),
               pcl3gui2.ts (job/page encoding), usb.ts (WebUSB),
               network.ts (print through a webPrint server)
src/document/  sources.ts (PDF/image loading), layout.ts (sheets, n-up),
               jobPlan.ts (ranges, copies, two-sided), rasterize.ts
src/print/     printJob.ts (render → encode → send, in bands)
src/components UI
tests/         unit tests, HPLIP reference fixture, PCL decoder
server/        index.mjs: serves the app and forwards jobs to CUPS
docker/        compose.yaml, .env.example, cups/ (CUPS image)
```

See `THIRD_PARTY_NOTICES.md` for HPLIP and pdf.js licenses.
