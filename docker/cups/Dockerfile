# CUPS print server for a USB printer, shared on the local network.
#
# Phones and laptops find the printer by themselves (Android's default print
# service, iOS/macOS AirPrint, Windows/Linux IPP) through mDNS. The image talks
# to the host's avahi-daemon over D-Bus for that, so run it with the host
# network and the host's D-Bus socket mounted (see docker/compose.yaml).
FROM debian:trixie-slim

RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      cups cups-client cups-filters cups-bsd \
      printer-driver-hpcups \
      libavahi-client3 avahi-utils \
      usbutils tini ca-certificates \
 && rm -rf /var/lib/apt/lists/* \
 && cp -a /etc/cups /etc/cups.dist

COPY cupsd.conf /etc/cups.dist/cupsd.conf
COPY entrypoint.sh /usr/local/bin/entrypoint.sh
RUN chmod +x /usr/local/bin/entrypoint.sh

# /etc/cups holds the printer queues and settings; keep it in a volume.
VOLUME ["/etc/cups", "/var/spool/cups"]
EXPOSE 631

HEALTHCHECK --interval=60s --timeout=5s --start-period=20s \
  CMD lpstat -r >/dev/null 2>&1 || exit 1

ENTRYPOINT ["/usr/bin/tini", "--", "/usr/local/bin/entrypoint.sh"]
