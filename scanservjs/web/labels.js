/* Deutsche Bezeichnungen wie in der scanservjs-Oberflaeche (de.json von
   scanservjs 3.0.3), fuer Schnellscan und Verlauf. Unbekannte Werte bleiben,
   wie sie der Scanner liefert. */
(() => {
  const de = {
    'batch-mode': { none: 'Aus', manual: 'Manuell (mit Nachfrage)', auto: 'Automatisch (Dokumenteneinzug)', 'auto-collate-standard': 'Automatisch (Sortiert 1, 3... 4, 2)', 'auto-collate-reverse': 'Automatisch (umgekehrte Reihenfolge 1, 3... 2, 4)' },
    filter: { 'auto-level': 'Automatische Farbjustierung', 'auto-contrast': 'Automatische Kontrastjustierung', 'more-contrast': 'Starker Kontrast', threshold: 'Schwellwert', blur: 'Weichzeichner' },
    mode: { color: 'Farbe', halftone: 'Rasterbild', gray: 'Graustufen', lineart: 'Lineart', '24bitcolor': '@:mode.color', 'black & white': '@:mode.lineart', 'gray(error diffusion)': '@:mode.halftone', 'true gray': '@:mode.gray', '24bit color(fast)': '@:mode.color' },
    source: { flatbed: 'Flachbett', adf: 'Dokumenteneinzug', auto: 'Automatisch', 'left-aligned': 'Linksbündig', 'centrally-aligned': 'Zentriert', duplex: 'Duplex', 'transparency unit': 'Durchlichteinheit', 'automatic document feeder': '@:source.adf', 'automatic document feeder(left aligned)': '@:source.adf (@:source.left-aligned)', 'automatic document feeder(left aligned,duplex)': '@:source.adf (@:source.left-aligned, @:source.duplex)', 'automatic document feeder(centrally aligned)': '@:source.adf (@:source.centrally-aligned)', 'automatic document feeder(centrally aligned,duplex)': '@:source.adf (@:source.centrally-aligned, @:source.duplex)' },
    pipeline: { 'high-quality': 'Hohe Qualität', 'medium-quality': 'Mittlere Qualität', 'low-quality': 'Geringe Qualität', uncompressed: 'Unkomprimiert', 'lzw-compressed': 'LZW komprimiert', ocr: 'OCR (Texterkennung)', 'text-file': 'Textdatei' }
  };
  // Verweise wie "@:source.adf" zeigen immer auf einfache Schluessel (a-z, 0-9, -).
  const resolve = text => String(text).replace(/@:([a-z-]+)\.([a-z0-9-]+)/g, (m, group, key) => {
    const v = (de[group] || {})[key];
    return typeof v === 'string' ? resolve(v) : m;
  });
  const sanitise = s => String(s).toLowerCase().replace(/\[/g, '(').replace(/\]/g, ')');
  /** Wert -> Anzeigetext, z. B. t('mode', 'True Gray') = 'Graustufen' */
  window.addonLabel = (group, value) => {
    if (group === 'pipeline') {
      return resolve(value);
    }
    // Filter heissen schon "filter.auto-level"
    const key = group === 'filter' ? String(value).replace(/^filter\./, '') : sanitise(value);
    const v = (de[group] || {})[key];
    return typeof v === 'string' ? resolve(v) : String(value);
  };
})();
