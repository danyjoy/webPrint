#!/bin/bash
# Start CUPS and, on first start, add the USB printer as a shared queue.
#
# Environment (all optional):
#   CUPS_ADMIN_USER / CUPS_ADMIN_PASSWORD  account for the CUPS web admin pages
#   PRINTER_NAME     queue name (default: derived from the printer's model)
#   PRINTER_URI      device URI (default: the first usb:// printer found)
#   PRINTER_DRIVER   driver/PPD name from `lpinfo -m` (default: best match for
#                    the model, preferring HP's hpcups driver)
#   PRINTER_LOCATION text shown to clients, e.g. "Study"
#   PAPER_SIZE       default paper size, e.g. A4 or Letter (default A4)
set -u

# First run: start from the stock config shipped in the image.
if [ ! -f /etc/cups/cupsd.conf ]; then
    cp -a /etc/cups.dist/. /etc/cups/
fi
# Always use the config from the image, so updates to it apply.
cp /etc/cups.dist/cupsd.conf /etc/cups/cupsd.conf

if [ -n "${CUPS_ADMIN_USER:-}" ] && [ -n "${CUPS_ADMIN_PASSWORD:-}" ]; then
    id "$CUPS_ADMIN_USER" >/dev/null 2>&1 || useradd -M -s /usr/sbin/nologin -G lpadmin "$CUPS_ADMIN_USER"
    echo "$CUPS_ADMIN_USER:$CUPS_ADMIN_PASSWORD" | chpasswd
else
    echo "[cups] CUPS_ADMIN_USER/CUPS_ADMIN_PASSWORD not set: the web admin pages won't accept a login."
fi

/usr/sbin/cupsd -f &
CUPSD=$!
for _ in $(seq 1 30); do lpstat -r >/dev/null 2>&1 && break; sleep 1; done

add_printer() {
    local uri="${PRINTER_URI:-}"
    if [ -z "$uri" ]; then
        uri="$(lpinfo --include-schemes usb -v 2>/dev/null | awk '$1 == "direct" && $2 ~ /^usb:/ { print $2; exit }')"
    fi
    if [ -z "$uri" ]; then
        echo "[cups] No USB printer found (is it switched on and is /dev/bus/usb mounted?)."
        return 1
    fi
    # Model from the URI, e.g. usb://HP/DeskJet%202300%20series?serial=... -> "HP DeskJet 2300 series"
    local make model
    make="$(printf '%s' "$uri" | sed -E 's|^usb://([^/]+)/.*|\1|; s/%20/ /g')"
    model="$(printf '%s' "$uri" | sed -E 's|^usb://[^/]+/([^?]+).*|\1|; s/%20/ /g')"
    local driver="${PRINTER_DRIVER:-}"
    if [ -z "$driver" ]; then
        driver="$(lpinfo --make-and-model "$make $model" -m 2>/dev/null | awk '{print $1}' | grep -m1 hpcups || true)"
        [ -n "$driver" ] || driver="$(lpinfo --make-and-model "$make $model" -m 2>/dev/null | awk 'NR==1 {print $1}')"
    fi
    if [ -z "$driver" ]; then
        echo "[cups] No driver found for \"$make $model\". Set PRINTER_DRIVER (see: lpinfo -m)."
        return 1
    fi
    local name="${PRINTER_NAME:-$(printf '%s' "$model" | sed -E 's/ series$//I; s/[^A-Za-z0-9]+/_/g; s/^_|_$//g')}"
    echo "[cups] Adding printer \"$name\": $make $model, driver $driver"
    lpadmin -p "$name" -E -v "$uri" -m "$driver" \
        -D "$make $model" -L "${PRINTER_LOCATION:-}" \
        -o printer-is-shared=true \
        -o "PageSize=${PAPER_SIZE:-A4}" \
        -o printer-error-policy=retry-job || return 1
    lpadmin -d "$name"
    cupsenable "$name"
    cupsaccept "$name"
}

# Installed queues only (lpstat -e would also list printers discovered on the
# network, including this server's own announcement).
installed_queues() { lpstat -v 2>/dev/null | sed -nE 's/^device for ([^:]+):.*/\1/p'; }

# Decide from the saved config, not from lpstat: right after start-up the
# scheduler can answer before it lists its saved printers.
if ! grep -qE '^<(Default)?Printer ' /etc/cups/printers.conf 2>/dev/null; then
    add_printer || echo "[cups] Add the printer later in the web interface: http://<this server>:631/admin"
fi
sleep 2
echo "[cups] Ready. Printers: $(installed_queues | tr '\n' ' ')"

wait "$CUPSD"
