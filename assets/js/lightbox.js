// Click any image inside a post to view it enlarged over a blurred backdrop.
// Close with a click anywhere or the Escape key.
(function () {
  var MIN_SIZE = 120; // skip icons, emoji and other tiny inline images

  var images = Array.prototype.filter.call(
    document.querySelectorAll(".main-article main img"),
    function (img) { return !img.closest(".home-index"); }
  );
  if (!images.length) return;

  var overlay = null;
  var lastFocus = null;

  function build() {
    overlay = document.createElement("div");
    overlay.className = "lightbox";
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-modal", "true");
    overlay.setAttribute("aria-label", "Enlarged image");
    overlay.tabIndex = -1;
    overlay.innerHTML =
      '<figure class="lightbox-figure"><img class="lightbox-img" alt=""><figcaption class="lightbox-caption"></figcaption></figure>' +
      '<button type="button" class="lightbox-close" aria-label="Close">&times;</button>';
    overlay.addEventListener("click", close);
    document.body.appendChild(overlay);
  }

  function captionFor(img) {
    var fig = img.closest("figure");
    var cap = fig && fig.querySelector("figcaption");
    if (cap) return cap.textContent.trim();
    return img.title || "";
  }

  function open(img) {
    if (!overlay) build();
    lastFocus = document.activeElement;
    var big = overlay.querySelector(".lightbox-img");
    big.src = img.currentSrc || img.src;
    big.alt = img.alt || "";
    var text = captionFor(img);
    var cap = overlay.querySelector(".lightbox-caption");
    cap.textContent = text;
    cap.hidden = !text;
    document.documentElement.classList.add("lightbox-open");
    // force reflow so the fade-in transition runs
    void overlay.offsetWidth;
    overlay.classList.add("is-visible");
    overlay.focus();
    document.addEventListener("keydown", onKey);
  }

  function close() {
    if (!overlay || !overlay.classList.contains("is-visible")) return;
    overlay.classList.remove("is-visible");
    document.documentElement.classList.remove("lightbox-open");
    document.removeEventListener("keydown", onKey);
    if (lastFocus && lastFocus.focus) lastFocus.focus();
  }

  function onKey(e) {
    if (e.key === "Escape") close();
  }

  images.forEach(function (img) {
    // images wrapped in links keep their link behaviour
    if (img.closest("a")) return;

    function enable() {
      if (img.naturalWidth && img.naturalWidth < MIN_SIZE && img.naturalHeight < MIN_SIZE) return;
      img.classList.add("lightbox-zoomable");
      img.tabIndex = 0;
      img.addEventListener("click", function () { open(img); });
      img.addEventListener("keydown", function (e) {
        if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(img); }
      });
    }

    if (img.complete) enable();
    else img.addEventListener("load", enable, { once: true });
  });
})();
