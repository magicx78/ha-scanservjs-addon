/* IoT OWL – optionales Skript für Reveal und den Schalter „Bewegung aus“ / „Design aus“.
   Ohne dieses Skript bleibt alles sichtbar und bedienbar.
   Einbinden im <head>, ohne defer (setzt .owl-js vor dem ersten Zeichnen, ~1 KB):
               <script src="owl-brand/js/owl-motion.js"></script>
   Schalter:   <button data-owl-toggle="motion">…</button>  <button data-owl-toggle="plain">…</button>
   Die Wahl wird pro Browser in localStorage gemerkt (Schlüssel owl-no-motion / owl-plain). */
(function () {
  var root = document.documentElement;
  var KEYS = { motion: 'owl-no-motion', plain: 'owl-plain' }; // Klasse = localStorage-Schlüssel

  function load(key) { try { return localStorage.getItem(key) === '1'; } catch (e) { return false; } }
  function save(key, on) { try { localStorage.setItem(key, on ? '1' : '0'); } catch (e) { /* privat/gesperrt */ } }

  Object.keys(KEYS).forEach(function (k) { if (load(KEYS[k])) root.classList.add(KEYS[k]); });
  root.classList.add('owl-js');

  function sync() {
    document.querySelectorAll('[data-owl-toggle]').forEach(function (b) {
      var k = KEYS[b.getAttribute('data-owl-toggle')];
      if (k) b.setAttribute('aria-pressed', String(root.classList.contains(k)));
    });
  }

  document.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('[data-owl-toggle]');
    var k = b && KEYS[b.getAttribute('data-owl-toggle')];
    if (!k) return;
    save(k, root.classList.toggle(k));
    sync();
  });

  function reveal() {
    var items = document.querySelectorAll('.owl-reveal');
    if (!('IntersectionObserver' in window)) {
      items.forEach(function (el) { el.classList.add('in-view'); });
      return;
    }
    var io = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) {
        if (en.isIntersecting) { en.target.classList.add('in-view'); io.unobserve(en.target); }
      });
    }, { threshold: 0.12 });
    items.forEach(function (el) { io.observe(el); });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () { reveal(); sync(); });
  } else { reveal(); sync(); }
})();
