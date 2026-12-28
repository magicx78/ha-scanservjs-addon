ARG BUILD_FROM
FROM $BUILD_FROM

SHELL ["/bin/bash", "-o", "pipefail", "-c"]

USER root
ENV DEBIAN_FRONTEND=noninteractive
ENV ENABLE_BROTHER_SUPPORT=true
ENV CUPS_SERVER=/run/cups/cups.sock
ARG BASHIO_VERSION=v0.16.2

RUN apt-get update \
    && apt-get install -y --no-install-recommends -o Dpkg::Options::=--force-confdef -o Dpkg::Options::=--force-confold jq curl ca-certificates libusb-0.1-4 sane-airscan iproute2 imagemagick libtiff-tools nodejs npm cups cups-daemon cups-client cups-bsd cups-filters python3-zeroconf \
    && apt-get clean \
    && rm -rf /var/lib/apt/lists/* \
    && if [ -f /etc/ImageMagick-6/policy.xml ]; then \
         sed -i 's|<policy domain="coder" rights="none" pattern="PDF"|<policy domain="coder" rights="read\|write" pattern="PDF"|g' /etc/ImageMagick-6/policy.xml; \
         sed -i -E 's|(<policy domain="resource" name="memory" value=)"[^"]*"|\1"1GiB"|; s|(<policy domain="resource" name="map" value=)"[^"]*"|\1"2GiB"|; s|(<policy domain="resource" name="disk" value=)"[^"]*"|\1"8GiB"|' /etc/ImageMagick-6/policy.xml; \
         # ImageMagick ab 6.9.11.60+dfsg-1.6+deb12u15 setzt die Regel "@*" durch.
         # Alle scanservjs-PDF-Pipelines nutzen "convert @- scan-0000.pdf"
         # (Dateiliste von stdin) und scheitern sonst. Nur diese Regel abschalten.
         sed -i -E 's|^([[:space:]]*)<policy domain="path" rights="none" pattern="@\*"[[:space:]]*/>|\1<!-- addon: fuer scanservjs-Pipelines (convert @-) freigegeben: <policy domain="path" rights="none" pattern="@*"/> -->|' /etc/ImageMagick-6/policy.xml; \
       fi \
    && cd /tmp && convert -size 8x8 xc:white addon-check.tif \
    && echo addon-check.tif | convert @- addon-check.pdf \
    && rm -f addon-check.tif addon-check.pdf

RUN curl -fsSL -o /tmp/bashio.tar.gz "https://github.com/hassio-addons/bashio/archive/${BASHIO_VERSION}.tar.gz" \
    && mkdir -p /tmp/bashio \
    && tar -xzf /tmp/bashio.tar.gz --strip 1 -C /tmp/bashio \
    && mv /tmp/bashio/lib /usr/lib/bashio \
    && ln -sf /usr/lib/bashio/bashio /usr/bin/bashio \
    && rm -rf /tmp/bashio /tmp/bashio.tar.gz

# Feste Version: gleicher Inhalt bei jedem Build
RUN npm install -g @llamaindex/liteparse@2.26.0

COPY config.local.js /etc/scanservjs/config.local.js
COPY brother-skey /opt/scanservjs-brother-skey
COPY paperless /opt/scanservjs-paperless
COPY fax /opt/scanservjs-fax
COPY scanprinter /opt/scanservjs-scanprinter
COPY web /opt/scanservjs-web
COPY ui /opt/scanservjs-theme
COPY scripts /opt/scanservjs-liteparse/scripts
COPY liteparse.config.json /opt/scanservjs-liteparse/liteparse.config.json
COPY run.sh /usr/local/bin/run.sh
RUN chmod +x /usr/local/bin/run.sh /opt/scanservjs-brother-skey/*.sh /opt/scanservjs-paperless/*.sh /opt/scanservjs-liteparse/scripts/*.sh /opt/scanservjs-liteparse/scripts/*.js \
    && ln -sf /opt/scanservjs-liteparse/scripts/liteparse-test.sh /usr/local/bin/liteparse-test

EXPOSE 8080

ENTRYPOINT ["/usr/local/bin/run.sh"]
