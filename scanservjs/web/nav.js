/* Knoepfe des Addons in der scanservjs-Oberflaeche (unten rechts):
 *   Vorschau an/aus, Schnellscan, Verlauf und (wenn Fax an ist) Fax.
 * "Vorschau aus" blendet die Vorschau-Spalte der Scan-Seite aus (Vuetify 3:
 * die einzige Spalte .v-col-md-auto, darin Zuschneide-Rahmen oder Bild); die Wahl gilt
 * je Browser (localStorage "addon.preview", gleicher Schalter wie im Schnellscan).
 * run.sh bindet die Datei mit data-fax="true|false" ein. Ohne Owl-Theme greift
 * das Grundaussehen unter html:not(.owl-js). .v-main bekommt unten Platz, damit die
 * Knoepfe am Seitenende nichts verdecken; der Vorschau-Knopf erscheint nur auf der
 * Scan-Seite (nur dort gibt es die Vorschau-Spalte). */
(() => {
  const KEY = 'addon.preview';
  const me = document.currentScript;
  const fax = me && me.dataset.fax === 'true';
  const root = document.documentElement;

  const style = document.createElement('style');
  style.textContent = `
#addon-nav{position:fixed;right:16px;bottom:calc(16px + env(safe-area-inset-bottom, 0px));z-index:1000;display:flex;gap:8px;flex-wrap:wrap;justify-content:flex-end;max-width:calc(100vw - 32px)}
#addon-nav a,#addon-nav button{margin:0;cursor:pointer}
html:not(.owl-js) #addon-nav a,html:not(.owl-js) #addon-nav button{display:inline-flex;align-items:center;padding:8px 14px;border:0;border-radius:20px;background:#1976d2;color:#fff;font:14px system-ui,sans-serif;text-decoration:none;box-shadow:0 2px 6px rgba(0,0,0,.3)}
html:not(.owl-js) #addon-nav button[aria-pressed="false"]{background:#616161}
.toast-container.toast-bottom-right{bottom:68px}
.v-main{padding-bottom:76px !important}
body:not(:has(.v-row > .v-col-md-auto > .cropper, .v-row > .v-col-md-auto > .v-img)) #addon-nav button{display:none !important}
html.addon-no-preview .v-row > .v-col-md-auto:has(> .cropper),
html.addon-no-preview .v-row > .v-col-md-auto:has(> .v-img){display:none !important}
@media (max-width:600px){#addon-nav{right:8px;bottom:calc(8px + env(safe-area-inset-bottom, 0px));gap:6px;max-width:calc(100vw - 16px)}#addon-nav a,#addon-nav button{font-size:11px !important;padding:6px 9px !important;letter-spacing:.02em !important;white-space:nowrap;min-height:36px}
.v-data-table .v-toolbar__content .v-slider{display:none}
.v-data-table .v-table__wrapper th,.v-data-table .v-table__wrapper td{padding:0 8px !important}}`;
  document.head.append(style);

  const show = () => localStorage.getItem(KEY) !== 'off';
  const apply = () => root.classList.toggle('addon-no-preview', !show());
  apply();

  let label = () => {};
  function build() {
    const nav = document.createElement('nav');
    nav.id = 'addon-nav';
    nav.setAttribute('aria-label', 'Addon');
    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'btn-ghost btn-sm';
    label = () => {
      toggle.textContent = show() ? 'Vorschau an' : 'Vorschau aus';
      toggle.setAttribute('aria-pressed', String(show()));
      toggle.title = show() ? 'Scanvorschau ausblenden' : 'Scanvorschau einblenden';
    };
    toggle.addEventListener('click', () => { localStorage.setItem(KEY, show() ? 'off' : 'on'); apply(); label(); });
    label();
    const link = (href, text, cls) => { const a = document.createElement('a'); a.href = href; a.textContent = text; a.className = cls; return a; };
    nav.append(toggle, link('./schnellscan/', 'Schnellscan', 'btn-ghost btn-sm'), link('./verlauf/', 'Verlauf', 'btn-ghost btn-sm'));
    if (fax) {
      const f = link('./fax/', 'Fax', 'btn-primary btn-sm owl-glow');
      f.id = 'addon-fax-link';
      nav.append(f);
    }
    document.body.append(nav);
  }
  if (document.body) build(); else document.addEventListener('DOMContentLoaded', build);
  // Andere Seite (Schnellscan) hat den Schalter geaendert
  window.addEventListener('storage', e => { if (e.key === KEY) { apply(); label(); } });
})();
