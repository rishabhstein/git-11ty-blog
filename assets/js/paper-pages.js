// Lays the center panel out as separate A4 sheets with a gap between them.
// Sheets are drawn behind the content; anything that would land on a gap is
// moved to the next sheet, and long paragraphs are split between two lines.
// The home page is not handled here: its panels are sheets already (CSS).
// Without this script the panel is simply one continuous card.
(function () {
  var wrapper = document.querySelector("main > .layout-wrapper");
  var center = wrapper && wrapper.querySelector(".portal-center");
  if (!center || center.classList.contains("home-panels")) return;

  var wide = window.matchMedia("(min-width: 701px)"); // phones: no card, no sheets
  var root = document.documentElement;
  var GAP = 24;      // space between sheets
  var PAD = 64;      // empty margin at the top and bottom of a sheet
  var MIN_FILL = 90; // leave smaller blanks than this (about three lines) alone
  var KEEP = 100;    // a heading needs this much room under it, or it moves too
  var A4 = 297 / 210;

  var sheets = document.createElement("div");
  sheets.className = "paper-sheets";
  sheets.setAttribute("aria-hidden", "true");

  var moved = [];    // [element, previous inline margin-top, previous inline height]
  var breaks = [];   // spacers inside split paragraphs
  var floated = [];  // [picture, marker left at its place in the post]
  var scale = 1, sheetH = 0, step = 0;
  var lastW = 0, lastH = 0, queued = false;

  // The body is zoomed, and browsers disagree on whether rects include that,
  // so measure the ratio instead of assuming it.
  function measure() {
    var probe = document.createElement("div");
    probe.style.cssText = "position:absolute;visibility:hidden;width:1px;height:1000px";
    wrapper.appendChild(probe);
    scale = probe.getBoundingClientRect().height / 1000;
    probe.remove();
    sheetH = Math.round(wrapper.offsetWidth * A4);
    step = sheetH + GAP;
  }

  // Always relative to the wrapper's current place, never a remembered one:
  // the browser may adjust the scroll position in the middle of a layout.
  function toY(v) { return (v - wrapper.getBoundingClientRect().top) / scale; }
  function box(el) {
    var r = el.getBoundingClientRect();
    return { top: toY(r.top), bottom: toY(r.bottom), height: r.height / scale };
  }
  function pageOf(y) { return Math.max(0, Math.floor(y / step)); }
  function limitOf(page) { return page * step + sheetH - PAD; }
  function startOf(page) { return page * step + PAD; }

  function unmove(m) {
    m[0].style.marginTop = m[1];
    m[0].style.height = m[2];
  }

  function clear() {
    floated.reverse().forEach(function (f) { f[1].replaceWith(f[0]); });
    floated = [];
    breaks.forEach(function (s) {
      var parent = s.parentNode;
      if (!parent) return;
      s.remove();
      parent.normalize();
    });
    moved.reverse().forEach(unmove);
    breaks = [];
    moved = [];
  }

  // Pictures in a post's text that may drift down past the text after them.
  function canFloat(el) {
    return el.parentNode.matches(".container-narrow main") &&
      !el.matches(".writing-post-cover, .review-cover") &&
      !el.querySelector("iframe, video") && // moving these would reload them
      (el.matches(".gallery, figure, img") ||
        (el.tagName === "P" && el.querySelector("img") && !el.textContent.trim()));
  }

  function isText(el) {
    return el && /^(P|UL|OL|BLOCKQUOTE)$/.test(el.tagName) &&
      el.textContent.trim() && !el.querySelector("img, iframe, video");
  }

  // As in a printed book: when a picture doesn't fit on the rest of the sheet,
  // the text after it moves up to fill the space and the picture follows that
  // text. It never passes a heading or another picture. Returns the blocks
  // that were placed along the way.
  function floatDown(el) {
    var done = [];
    var b = box(el);
    var page = pageOf(b.top);
    var first = el.matches(".gallery") && el.firstElementChild || el;
    if (!b.height || box(first).bottom <= limitOf(page) ||
        limitOf(page) - b.top < MIN_FILL) return done;

    var marker = document.createComment("picture");
    el.before(marker);
    for (var next = el.nextElementSibling; isText(next); next = el.nextElementSibling) {
      var before = moved.length;
      next.after(el);
      place(next);
      if (pageOf(box(next).top) > page) {
        // Nothing of this block fitted: the picture goes back in front of it.
        moved.splice(before).reverse().forEach(unmove);
        next.before(el);
        break;
      }
      done.push(next);
      if (pageOf(box(el).top) > page || box(next).bottom > limitOf(page)) break;
    }
    if (done.length) floated.push([el, marker]); else marker.remove();
    return done;
  }

  function moveTo(el, y) {
    moved.push([el, el.style.marginTop, el.style.height]);
    var margin = parseFloat(getComputedStyle(el).marginTop) || 0;
    // Collapsing margins can swallow part of the first try; correct once.
    for (var i = 0; i < 2; i++) {
      var off = y - box(el).top;
      if (Math.abs(off) < 0.5) break;
      margin += off;
      el.style.marginTop = margin + "px";
    }
  }

  // Lines of text in a paragraph, as {top, bottom}.
  function linesOf(el) {
    var range = document.createRange();
    range.selectNodeContents(el);
    var lines = [];
    Array.prototype.forEach.call(range.getClientRects(), function (r) {
      if (!r.height || !r.width) return;
      var top = toY(r.top), bottom = toY(r.bottom);
      var last = lines[lines.length - 1];
      if (last && (top + bottom) / 2 < last.bottom) {
        last.top = Math.min(last.top, top);
        last.bottom = Math.max(last.bottom, bottom);
      } else {
        lines.push({ top: top, bottom: bottom });
      }
    });
    return lines;
  }

  // Split a paragraph at the last line that fits. False if it should move whole.
  function splitText(el, page) {
    var lines = linesOf(el);
    var limit = limitOf(page);
    var at = lines.findIndex(function (l) { return l.bottom > limit; });
    if (at < 0) return true;
    at = Math.min(at, lines.length - 2); // never leave a single line behind
    if (at < 2) return false;

    var edge = lines[at - 1].bottom;
    var walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    var range = document.createRange();
    var node;
    function below(offset) {
      range.setStart(node, offset);
      range.setEnd(node, offset + 1);
      var rects = range.getClientRects();
      if (!rects.length) return false;
      var r = rects[rects.length - 1];
      return toY((r.top + r.bottom) / 2) > edge;
    }
    while ((node = walker.nextNode())) {
      if (!node.data.trim()) continue;
      var end = node.data.replace(/\s+$/, "").length - 1;
      if (!below(end)) continue;
      var lo = 0, hi = end;
      while (lo < hi) {
        var mid = (lo + hi) >> 1;
        if (below(mid)) hi = mid; else lo = mid + 1;
      }
      var gap = document.createElement("span");
      gap.className = "paper-break";
      gap.setAttribute("aria-hidden", "true");
      range.setStart(node, lo);
      range.collapse(true);
      range.insertNode(gap);
      breaks.push(gap);
      gap.style.height = Math.max(0, startOf(page + 1) - box(gap).top) + "px";
      return true;
    }
    return false;
  }

  function skip(el, style) {
    return style.display === "none" || style.display === "contents" ||
      style.position === "absolute" || style.position === "fixed" ||
      /^(SCRIPT|STYLE|TEMPLATE|BR)$/.test(el.tagName);
  }

  function hasBlockChild(el) {
    return Array.prototype.some.call(el.children, function (c) {
      return !/^(inline|none|contents)/.test(getComputedStyle(c).display);
    });
  }

  function place(el) {
    var style = getComputedStyle(el);
    if (skip(el, style)) return;
    var b = box(el);
    if (!b.height) return;
    var page = pageOf(b.top);
    var limit = limitOf(page);
    var heading = /^H[1-6]$/.test(el.tagName);
    if (b.bottom + (heading && el.nextElementSibling ? KEEP : 0) <= limit) return;

    if (b.top < limit && !heading) {
      var tall = b.height > sheetH - 2 * PAD;
      var media = /^(IMG|FIGURE|VIDEO|IFRAME|SVG|CANVAS|FORM|TR)$/i.test(el.tagName);
      var boxed = style.overflowY !== "visible" ||
        parseFloat(style.borderLeftWidth) > 0; // cards and quotes stay whole
      var row = /flex/.test(style.display) && style.flexWrap === "nowrap" &&
        /^row/.test(style.flexDirection);
      if (!media && !row && (tall || !boxed)) {
        if (hasBlockChild(el)) { placeChildren(el, style); return; }
        if (!el.querySelector("img, video, iframe, svg") && splitText(el, page)) {
          // Text longer than a whole sheet needs more than one break.
          for (var p = page + 1; p < page + 50 && box(el).bottom > limitOf(p); p++) {
            if (!splitText(el, p)) break;
          }
          return;
        }
      }
      if (tall) return; // can't fit on any sheet: leave it where it is
    }
    moveTo(el, startOf(page + 1));
  }

  // Grids and wrapping rows: everything in a row moves together. When it is the
  // first row, the whole grid moves, so the space stays outside it.
  function placeRows(grid, kids) {
    for (var i = 0; i < kids.length;) {
      var first = box(kids[i]);
      var bottom = first.bottom;
      var j = i + 1;
      for (; j < kids.length; j++) {
        var b = box(kids[j]);
        if (b.top >= first.bottom - 1) break;
        bottom = Math.max(bottom, b.bottom);
      }
      var page = pageOf(first.top);
      if (bottom > limitOf(page) && bottom - first.top <= sheetH - 2 * PAD) {
        if (i === 0) {
          moveTo(grid, startOf(page + 1) - (first.top - box(grid).top));
          i = j;
          continue;
        }
        var shift = startOf(page + 1) - first.top;
        // Read every margin first: writing one moves the rest of the row.
        kids.slice(i, j).map(function (k) {
          return [k, (parseFloat(getComputedStyle(k).marginTop) || 0) + shift, box(k).height];
        }).map(function (m) {
          moved.push([m[0], m[0].style.marginTop, m[0].style.height]);
          m[0].style.marginTop = m[1] + "px";
          return m;
        }).forEach(function (m) {
          // Items that fill their row (height: 100%) would grow by the added
          // space and spill over what follows: hold them at their own height.
          if (Math.abs(box(m[0]).height - m[2]) > 0.5) m[0].style.height = m[2] + "px";
        });
      }
      i = j;
    }
  }

  function placeChildren(el, style) {
    var kids = Array.prototype.slice.call(el.children);
    if (/grid/.test(style.display) ||
        (/flex/.test(style.display) && /^row/.test(style.flexDirection))) {
      placeRows(el, kids.filter(function (k) { return !skip(k, getComputedStyle(k)); }));
    } else {
      var placed = [];
      kids.forEach(function (kid) {
        if (placed.indexOf(kid) >= 0) return;
        if (canFloat(kid)) placed = placed.concat(floatDown(kid));
        place(kid);
      });
    }
  }

  // The first block on screen: kept still if the sheets are re-cut mid-read.
  function firstVisible() {
    if (window.scrollY < 1) return null;
    var blocks = center.querySelectorAll("p, li, h1, h2, h3, h4, h5, img, blockquote");
    for (var i = 0; i < blocks.length; i++) {
      var r = blocks[i].getBoundingClientRect();
      if (r.height && r.top >= 0) return { el: blocks[i], top: r.top };
    }
    return null;
  }

  function layout() {
    queued = false;
    var anchor = firstVisible();
    root.style.overflowAnchor = "none"; // no scroll adjusting while measuring
    clear();
    if (!wide.matches) {
      root.classList.remove("paper-pages");
      wrapper.style.minHeight = "";
      sheets.remove();
    } else {
      root.classList.add("paper-pages");
      measure();
      placeChildren(center, getComputedStyle(center));

      var count = pageOf(box(center).bottom - 1) + 1;
      wrapper.style.minHeight = count * step - GAP + "px";
      while (sheets.children.length > count) sheets.lastChild.remove();
      while (sheets.children.length < count) {
        sheets.appendChild(document.createElement("div")).className = "paper-sheet";
      }
      Array.prototype.forEach.call(sheets.children, function (s, i) {
        s.style.top = i * step + "px";
        s.style.height = sheetH + "px";
      });
      if (!sheets.parentNode) wrapper.insertBefore(sheets, wrapper.firstChild);
    }
    if (anchor) {
      var drift = anchor.el.getBoundingClientRect().top - anchor.top;
      if (Math.abs(drift) >= 1) window.scrollBy(0, drift);
    }
    root.style.overflowAnchor = "";
    lastW = wrapper.offsetWidth;
    lastH = center.offsetHeight;
  }

  function queue() {
    if (queued) return;
    queued = true;
    requestAnimationFrame(layout);
  }

  // Pictures of unknown height would push text around as they scroll into view;
  // load them straight away so the sheets settle before reading starts.
  center.querySelectorAll(".container-narrow img:not([height])").forEach(function (img) {
    img.loading = "eager";
  });

  layout();
  // Late changes: fonts, lazy images, webmentions, tabs, window size.
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(queue);
  window.addEventListener("resize", queue);
  if (window.ResizeObserver) {
    // Re-cut only when the content really changed size.
    new ResizeObserver(function () {
      if (wrapper.offsetWidth !== lastW || center.offsetHeight !== lastH) queue();
    }).observe(center);
  }
})();
