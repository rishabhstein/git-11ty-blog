const fs = require("fs");
const path = require("path");
const MarkdownIt = require("markdown-it");
const imageSize = require("./src/_lib/image-size.js");

// Posts store UTC timestamps; CI builds in UTC, but the site shows Brussels days.
process.env.TZ = "Europe/Brussels";

module.exports = async function(eleventyConfig) {
  // Ties (older posts only have a day) go by path, so that every list agrees.
  const oldestFirst = (a, b) =>
    a.date - b.date || (a.inputPath < b.inputPath ? -1 : a.inputPath > b.inputPath ? 1 : 0);
  const sortNewestFirst = (items) => [...items].sort((a, b) => oldestFirst(b, a));
  const uniqueYearsDescending = (items) =>
    [...new Set(items.map((item) => item.date.getFullYear()))].sort((a, b) => b - a);
  const takeItems = (items, count) => (Array.isArray(items) ? items.slice(0, count) : []);
  const secondsInDay = 24 * 60 * 60 * 1000;
  const siteUrl = "https://blog.rishabhps.com";
  const sitePathPrefix = (() => {
    const rawPrefix = process.env.SITE_PATH_PREFIX || process.env.PATH_PREFIX || "/";
    if (!rawPrefix || rawPrefix === "/") return "/";
    const normalized = String(rawPrefix).trim().replace(/^\/+/, "/").replace(/\/+$/, "");
    return normalized ? `${normalized}/` : "/";
  })();
  const webmentionEndpoint = process.env.WEBMENTION_ENDPOINT || "https://webmention.io/blog.rishabhps.com/webmention";
  const webmentionToken = process.env.WEBMENTION_TOKEN || "hshMNKohepVd3pJV5eMM_g";
  //blog.rishabhps
  // const webmentionDashboardUrl = "https://webmention.io/api/mentions.html?token=In5dhxfjUWc5CqwWmgGfNA";
  //sigmarootpi
  const webmentionDashboardUrl =`https://webmention.io/api/mentions.html?token=${webmentionToken}`
  const webmentionCachePath = path.join(process.cwd(), ".cache", "webmentions-cache.json");

  function parseWorkoutDurationSeconds(value) {
    if (!value) return 0;
    const parts = String(value).split(":").map((part) => Number(part));
    if (parts.length !== 3 || parts.some((part) => Number.isNaN(part))) return 0;
    const [hours, minutes, seconds] = parts;
    return (hours * 3600) + (minutes * 60) + seconds;
  }

  function parseWorkoutDistanceKm(value) {
    const distance = Number(value);
    return Number.isFinite(distance) ? distance : 0;
  }

  function formatTotalDistanceKm(value) {
    if (!Number.isFinite(value) || value <= 0) return "";
    if (value >= 100) return `${Math.round(value).toLocaleString()}`;
    return value.toFixed(2);
  }

  function formatTotalDuration(seconds) {
    if (!Number.isFinite(seconds) || seconds <= 0) return "";
    const hours = Math.floor(seconds / 3600);
    const minutes = Math.round((seconds % 3600) / 60);
    if (hours && minutes) return `${hours.toLocaleString()} hours ${minutes} minutes`;
    if (hours) return `${hours.toLocaleString()} hours`;
    return `${minutes} minutes`;
  }

  function buildFeedCollection(collectionApi, tag, predicate = () => true) {
    return collectionApi
      .getFilteredByTag(tag)
      .filter(predicate)
      .slice()
      .sort(oldestFirst);
  }

  function escapeHtml(value) {
    return String(value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function decodeHtmlEntities(value) {
    return String(value || "")
      .replace(/&#x([0-9a-fA-F]+);/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
      .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)))
      .replace(/&quot;/g, '"')
      .replace(/&apos;/g, "'")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&amp;/g, "&");
  }

  function firstMatch(text, patterns) {
    const source = String(text || "");
    for (const pattern of patterns) {
      const match = source.match(pattern);
      if (match) return match[1];
    }
    return "";
  }

  async function fetchText(url) {
    const response = await fetch(url, {
      headers: {
        "user-agent": "sigmarootpi-webmentions/1.0",
      },
    });

    if (!response.ok) {
      throw new Error(`Failed to fetch ${url}: ${response.status}`);
    }

    return response.text();
  }

  async function fetchTextNoCache(url) {
    const response = await fetch(url, {
      cache: "no-store",
      headers: {
        "cache-control": "no-cache, no-store, max-age=0",
        "pragma": "no-cache",
        "user-agent": "sigmarootpi-webmentions/1.0",
      },
    });

    if (!response.ok) {
      throw new Error(`Failed to fetch ${url}: ${response.status}`);
    }

    return response.text();
  }

  function readWebmentionCache() {
    try {
      if (!fs.existsSync(webmentionCachePath)) return {};
      const cached = JSON.parse(fs.readFileSync(webmentionCachePath, "utf8"));
      return cached && typeof cached === "object" ? cached : {};
    } catch {
      return {};
    }
  }

  function writeWebmentionCache(cache) {
    try {
      fs.mkdirSync(path.dirname(webmentionCachePath), { recursive: true });
      fs.writeFileSync(webmentionCachePath, JSON.stringify(cache, null, 2), "utf8");
    } catch {
      // Ignore cache write failures; webmentions should still render when fetches succeed.
    }
  }

  function getCachedWebmentions(targetUrl) {
    const cache = readWebmentionCache();
    return Array.isArray(cache[targetUrl]) ? cache[targetUrl] : [];
  }

  function setCachedWebmentions(targetUrl, mentions) {
    const cache = readWebmentionCache();
    cache[targetUrl] = Array.isArray(mentions) ? mentions : [];
    writeWebmentionCache(cache);
  }

  function markSyntaxPlugin(md) {
    function tokenizeMark(state, silent) {
      const start = state.pos;
      const max = state.posMax;

      if (start + 3 >= max) return false;
      if (state.src.charCodeAt(start) !== 0x3D || state.src.charCodeAt(start + 1) !== 0x3D) return false;

      const contentStart = start + 2;
      let end = contentStart;

      while ((end = state.src.indexOf("==", end)) !== -1) {
        if (end > contentStart) {
          if (silent) return false;

          const openToken = state.push("mark_open", "mark", 1);
          openToken.markup = "==";

          const oldPos = state.pos;
          const oldPosMax = state.posMax;
          state.pos = contentStart;
          state.posMax = end;
          state.md.inline.tokenize(state);
          state.pos = oldPos;
          state.posMax = oldPosMax;

          const closeToken = state.push("mark_close", "mark", -1);
          closeToken.markup = "==";
          state.pos = end + 2;
          return true;
        }

        end += 2;
      }

      return false;
    }

    md.inline.ruler.after("emphasis", "mark", tokenizeMark);
    md.renderer.rules.mark_open = () => "<mark>";
    md.renderer.rules.mark_close = () => "</mark>";
  }

  function getHostname(url) {
    try {
      return url ? new URL(url).hostname.replace(/^www\./, "") : "";
    } catch {
      return "";
    }
  }

  function normalizePathname(value) {
    try {
      return normalizePathnameString(new URL(value).pathname);
    } catch {
      return normalizePathnameString(String(value || ""));
    }
  }

  function normalizePathnameString(value) {
    const pathValue = String(value || "").trim() || "/";
    const withoutIndexHtml = pathValue.replace(/\/index\.html?$/i, "");
    const withoutTrailingSlash = withoutIndexHtml.replace(/\/+$/, "");
    return withoutTrailingSlash || "/";
  }

  function extractWebmentionSourcePreview(html) {
    const text = String(html || "");
    const title = decodeHtmlEntities(firstMatch(text, [
      /<meta[^>]*property="og:title"[^>]*content="([^"]+)"/i,
      /<meta[^>]*content="([^"]+)"[^>]*property="og:title"/i,
      /<meta[^>]*name="twitter:title"[^>]*content="([^"]+)"/i,
      /<title[^>]*>([\s\S]*?)<\/title>/i,
    ]).replace(/\s+/g, " ").trim());

    const siteName = decodeHtmlEntities(firstMatch(text, [
      /<meta[^>]*property="og:site_name"[^>]*content="([^"]+)"/i,
      /<meta[^>]*content="([^"]+)"[^>]*property="og:site_name"/i,
    ]).replace(/\s+/g, " ").trim());

    return { title, siteName };
  }

  async function fetchWebmentionPreview(sourceUrl) {
    if (!sourceUrl) {
      return {
        title: "",
      };
    }

    try {
      const html = await fetchText(sourceUrl);
      return extractWebmentionSourcePreview(html);
    } catch {
      return {
        title: "",
      };
    }
  }

  async function fetchWebmentionPage(target, page, perPage) {
    const feed = await fetchTextNoCache(
      `https://webmention.io/api/mentions.jf2?target=${encodeURIComponent(target)}&page=${page}&per-page=${perPage}&sort-dir=up&token=${webmentionToken}`
    );
    const parsed = JSON.parse(feed);
    return Array.isArray(parsed?.children) ? parsed.children : [];
  }

  async function fetchAllWebmentionEntries(target) {
    const perPage = 100;
    const entries = [];

    // webmention.io stores mentions keyed by the exact URL the sender used,
    // so fetch both trailing-slash and non-trailing-slash variants.
    const withSlash = target.endsWith("/") ? target : `${target}/`;
    const withoutSlash = target.endsWith("/") ? target.slice(0, -1) : target;
    const targets = withSlash === withoutSlash ? [withSlash] : [withSlash, withoutSlash];

    for (const t of targets) {
      for (let page = 0; page < 50; page += 1) {
        const children = await fetchWebmentionPage(t, page, perPage);
        entries.push(...children);
        if (children.length < perPage) break;
      }
    }

    return entries;
  }

  function buildWebmentionItemHtml(mention) {
    const hostname = getHostname(mention.url);
    const faviconUrl = hostname
      ? `https://www.google.com/s2/favicons?domain=${encodeURIComponent(hostname)}&sz=32`
      : "";
    const favicon = faviconUrl
      ? `<img class="webmention-favicon" src="${escapeHtml(faviconUrl)}" alt="" loading="lazy" width="28" height="28">`
      : `<span class="webmention-favicon webmention-favicon-fallback" aria-hidden="true"></span>`;

    const displayName = decodeHtmlEntities(mention.siteName || mention.authorName || hostname || "Webmention");
    const nameHtml = mention.url
      ? `<a class="webmention-blog-name" href="${escapeHtml(mention.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(displayName)}</a>`
      : `<span class="webmention-blog-name">${escapeHtml(displayName)}</span>`;

    const rawText = decodeHtmlEntities((mention.contentText || mention.title || "").replace(/\s+/g, " ").trim());
    const words = rawText ? rawText.split(" ").filter(Boolean) : [];
    const excerptWords = words.slice(0, 10);
    const hasMore = words.length > 10 && mention.url;
    const excerptHtml = excerptWords.length
      ? `<p class="webmention-excerpt">${escapeHtml(excerptWords.join(" "))}${hasMore ? `… <a href="${escapeHtml(mention.url)}" target="_blank" rel="noopener noreferrer">more</a>` : ""}</p>`
      : "";

    return `
        <article class="webmention-item">
          ${favicon}
          <div class="webmention-body">
            ${nameHtml}
            ${excerptHtml}
          </div>
        </article>
      `.trim();
  }

  function normalizeWebmentionSourceUrl(url) {
    if (!url) return "";
    try {
      const parsed = new URL(url);
      parsed.hash = "";
      parsed.searchParams.sort();
      parsed.pathname = parsed.pathname.replace(/\/+$/, "") || "/";
      return parsed.toString();
    } catch {
      return String(url).trim().replace(/\/+$/, "");
    }
  }

  function dedupeWebmentions(mentions) {
    const seen = new Set();

    return mentions.filter((mention) => {
      const key = normalizeWebmentionSourceUrl(mention.url)
        || `${mention.title || ""}|${mention.authorUrl || ""}|${mention.authorName || ""}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }

  function buildWebmentionLikeHtml(mention) {
    const label = escapeHtml(mention.authorName || mention.authorUrl || "Anonymous");
    if (mention.authorPhoto) {
      const linkOpen = mention.authorUrl
        ? `<a href="${escapeHtml(mention.authorUrl)}" target="_blank" rel="noopener noreferrer" title="${label}">`
        : "";
      const linkClose = mention.authorUrl ? `</a>` : "";
      return `${linkOpen}<img class="webmention-like-avatar" src="${escapeHtml(mention.authorPhoto)}" alt="${label}" loading="lazy" width="32" height="32">${linkClose}`;
    }
    const linkOpen = mention.authorUrl
      ? `<a href="${escapeHtml(mention.authorUrl)}" target="_blank" rel="noopener noreferrer">`
      : "";
    const linkClose = mention.authorUrl ? `</a>` : "";
    return `<span class="webmention-like-name">${linkOpen}${label}${linkClose}</span>`;
  }

  function buildWebmentionsSectionHtml(mentions) {
    const uniqueMentions = dedupeWebmentions(mentions);
    if (!uniqueMentions.length) return "";

    const likes = uniqueMentions.filter((m) => m.type === "like-of" || m.type === "repost-of");
    const interactions = uniqueMentions.filter((m) => m.type !== "like-of" && m.type !== "repost-of");

    const likesHtml = likes.length
      ? `<div class="webmentions-likes"><span class="webmentions-likes-label">${likes.length} like${likes.length === 1 ? "" : "s"}</span><div class="webmentions-likes-avatars">${likes.map(buildWebmentionLikeHtml).join("")}</div></div>`
      : "";

    const interactionsHtml = interactions.length
      ? `<div class="webmentions-list">${interactions.map(buildWebmentionItemHtml).join("\n")}</div>`
      : "";

    return [likesHtml, interactionsHtml].filter(Boolean).join("\n");
  }

  function humanizeWorkoutPlotName(fileName, fallback = "Workout plot") {
    const baseName = path.basename(String(fileName || ""), ".svg");
    const cleaned = baseName.replace(/^\d{4}-\d{2}-\d{2}-(?:[^-]+-)?/, "");
    if (!cleaned) return fallback;

    return cleaned
      .replace(/[-_]+/g, " ")
      .replace(/\b\w/g, (letter) => letter.toUpperCase());
  }

  // Plot metrics that are generated but not shown.
  const hiddenWorkoutPlots = [/cadence/i];

  function isHiddenWorkoutPlot(fileName) {
    const baseName = path.basename(String(fileName || ""), ".svg");
    return hiddenWorkoutPlots.some((pattern) => pattern.test(baseName));
  }

  // This order is the grid order. The plots render row-major into two columns,
  // so adjacent weights end up side by side: heart rate with elevation, power
  // with speed. Reordering here reorders the pairs.
  function workoutPlotSortWeight(fileName) {
    const baseName = path.basename(String(fileName || ""), ".svg").toLowerCase();
    if (baseName.includes("heart-rate")) return 0;
    if (baseName.includes("elevation")) return 1;
    if (baseName.includes("power")) return 2;
    if (baseName.includes("speed")) return 3;
    return 10;
  }

  function normalizeWorkoutSvgPaths(inputPath, explicitPaths = []) {
    const requestedPaths = Array.isArray(explicitPaths)
      ? explicitPaths
      : explicitPaths
        ? [explicitPaths]
        : [];
    if (!inputPath && !requestedPaths.length) return [];

    const workoutBaseName = inputPath ? path.basename(inputPath, path.extname(inputPath)) : "";
    const workoutDir = inputPath ? path.dirname(inputPath) : path.join(process.cwd(), "src", "workout");
    const assetWorkoutDirs = workoutBaseName
      ? [
          path.join(process.cwd(), "assets", "images", "workout", workoutBaseName),
          path.join(process.cwd(), "assets", "workout", workoutBaseName),
        ]
      : [];
    const filePaths = [];

    const addPath = (candidatePath) => {
      if (!candidatePath) return;

      const normalizedCandidatePath = String(candidatePath).replace(/^\/+/, "");
      const resolvedPath = path.isAbsolute(candidatePath) && !String(candidatePath).startsWith("/")
        ? candidatePath
        : normalizedCandidatePath.startsWith("assets/")
          ? path.resolve(process.cwd(), normalizedCandidatePath)
        : path.resolve(workoutDir, candidatePath);

      if (!fs.existsSync(resolvedPath)) return;

      if (fs.statSync(resolvedPath).isDirectory()) {
        addPathsFromDirectory(resolvedPath);
        return;
      }

      if (!resolvedPath.endsWith(".svg")) return;
      if (!filePaths.includes(resolvedPath)) filePaths.push(resolvedPath);
    };

    const addPathsFromDirectory = (directoryPath, fileFilter = () => true) => {
      if (!directoryPath || !fs.existsSync(directoryPath)) return;

      fs.readdirSync(directoryPath)
        .filter((fileName) => fileName.endsWith(".svg") && fileFilter(fileName))
        .sort()
        .forEach((fileName) => addPath(path.join(directoryPath, fileName)));
    };

    const addPreferredWorkoutPlots = () => {
      const preferredNames = ["heart-rate.svg", "power.svg", "cadence.svg", "elevation.svg", "speed.svg"];
      for (const assetWorkoutDir of assetWorkoutDirs) {
        for (const fileName of preferredNames) {
          const candidatePath = path.join(assetWorkoutDir, fileName);
          if (fs.existsSync(candidatePath)) {
            addPath(candidatePath);
          }
        }
        if (filePaths.length) return true;
      }
      return false;
    };

    if (addPreferredWorkoutPlots()) return filePaths.sort();

    if (requestedPaths.length) {
      requestedPaths.forEach(addPath);
      if (!filePaths.length) addPreferredWorkoutPlots();
      return filePaths.sort();
    }

    if (!inputPath) return [];

    if (!fs.existsSync(workoutDir)) return [];

    addPathsFromDirectory(workoutDir, (fileName) => fileName.startsWith(path.basename(inputPath, path.extname(inputPath))));

    return filePaths;
  }

  function toWorkoutPublicUrl(resolvedPath) {
    const normalizedPath = path.resolve(resolvedPath);
    const relativePath = path.relative(process.cwd(), normalizedPath).replace(/\\/g, "/");

    if (relativePath.startsWith("src/workout/")) {
      return `/workout/${path.basename(normalizedPath)}`;
    }

    return `/${relativePath}`;
  }

  // A private markdown-it for workout summaries. It carries the same ==mark==
  // plugin that gets amended onto Eleventy's own library further down, so a
  // summary and a post body render identically.
  const workoutMarkdown = new MarkdownIt({ html: true, breaks: false, linkify: false })
    .use(markSyntaxPlugin);

  // Workout bodies arrive in two shapes: plain markdown, and — from the
  // importer — the whole body wrapped in a single <p>…</p>. CommonMark passes
  // the contents of a block-level HTML element through verbatim, so that
  // wrapper has to come off before the body can be rendered, or its markdown
  // stays literal. Only an unambiguous single wrapper is stripped; anything
  // carrying real markup is left for markdown-it to handle as raw HTML.
  function readWorkoutMarkdownBody(inputPath) {
    if (!inputPath || !fs.existsSync(inputPath)) return "";

    const raw = fs.readFileSync(inputPath, "utf8");
    const match = raw.match(/^---\n[\s\S]*?\n---\n?([\s\S]*)$/);
    const body = (match ? match[1] : raw).trim();
    if (!body) return "";

    const openTags = (body.match(/<p[\s>]/g) || []).length;
    const source = openTags === 1 && /^<p>[\s\S]*<\/p>$/.test(body)
      ? body.slice(3, -4).trim()
      : body;

    return workoutMarkdown.render(source);
  }

  function renderWorkoutPlotFigures(inputPath, explicitPaths = []) {
    const svgFiles = normalizeWorkoutSvgPaths(inputPath, explicitPaths)
      .filter((svgFile) => !isHiddenWorkoutPlot(svgFile));
    if (!svgFiles.length) return "";

    const workoutBaseName = inputPath ? path.basename(inputPath, path.extname(inputPath)) : "";
    const sortedSvgFiles = [...svgFiles].sort((left, right) => {
      const weightDelta = workoutPlotSortWeight(left) - workoutPlotSortWeight(right);
      if (weightDelta !== 0) return weightDelta;
      return path.basename(left).localeCompare(path.basename(right));
    });

    // Every plot renders at once into a two-column grid, so there are no tabs
    // and nothing is hidden behind a click.
    const plots = sortedSvgFiles.map((svgFile) => {
      const fileName = path.basename(svgFile);
      const title = humanizeWorkoutPlotName(fileName);
      const altLabel = `${title} plot`;
      const publicUrl = toWorkoutPublicUrl(svgFile);

      let plotHtml;
      // The generator stamps the metric's range on the <svg> so it can be shown
      // in the caption instead of floating inside the chart over the data.
      let rangeText = "";
      if (fs.existsSync(svgFile)) {
        // Inline SVG: strip background rect, tighten viewBox to remove chart padding
        const inlineSvg = fs.readFileSync(svgFile, "utf8")
          .replace(/<\?xml[^?]*\?>\s*/gi, "")
          .replace(/<!--[\s\S]*?-->\s*/g, "")
          .replace(/<rect[^>]*fill="#fbfbfb"[^>]*\/>\s*/gi, "")
          .replace(/viewBox="0 0 640 180"/, 'viewBox="0 8 640 166"')
          .replace(/(<svg\b)/, '$1 class="workout-plot-svg"')
          .trim();
        rangeText = (inlineSvg.match(/data-range="([^"]*)"/) || [])[1] || "";
        plotHtml = inlineSvg;
      } else {
        plotHtml = `<img class="workout-plot-image" src="${escapeHtml(publicUrl)}" alt="${escapeHtml(altLabel)}${workoutBaseName ? ` for ${escapeHtml(workoutBaseName)}` : ""}" loading="lazy">`;
      }

      return `
      <figure class="workout-plot-card">
        <figcaption class="workout-plot-caption">
          <strong class="workout-plot-title">${escapeHtml(title)}</strong>
          ${rangeText ? `<span class="workout-plot-range">${rangeText}</span>` : ""}
          <a class="workout-plot-link" href="${escapeHtml(publicUrl)}">SVG</a>
        </figcaption>
        ${plotHtml}
      </figure>`.trim();
    }).join("\n");

    return `
<section class="workout-metric-plots workout-svg-plots">
  <h2 class="telegraph-section-title">Workout Plots</h2>
  <div class="workout-plot-grid">
${plots}
  </div>
</section>`.trim();
  }

  function normalizeWorkoutDay(dateValue) {
    const date = new Date(dateValue);
    return new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  }

  function summarizeWorkouts(items) {
    if (!Array.isArray(items) || !items.length) {
      return {
        totalActivities: 0,
        activeDays: 0,
        totalDays: 0,
        percentActiveDays: 0,
        totalDistanceKm: "",
        totalDurationLabel: "",
        currentStreak: 0,
        longestStreak: 0,
        longestBreak: 0,
      };
    }

    const sortedAscending = [...items].sort((a, b) => a.date - b.date);
    const uniqueDays = [...new Set(sortedAscending.map((item) => normalizeWorkoutDay(item.date).toISOString()))]
      .map((isoDate) => new Date(isoDate));

    const firstDay = uniqueDays[0];
    const today = normalizeWorkoutDay(new Date());
    const totalDays = Math.max(1, Math.floor((today - firstDay) / secondsInDay) + 1);
    const activeDays = uniqueDays.length;
    const percentActiveDays = Math.round((activeDays / totalDays) * 100);

    let currentStreak = 1;
    for (let index = uniqueDays.length - 1; index > 0; index -= 1) {
      const gap = Math.round((uniqueDays[index] - uniqueDays[index - 1]) / secondsInDay);
      if (gap === 1) {
        currentStreak += 1;
      } else {
        break;
      }
    }

    let longestStreak = 1;
    let runningStreak = 1;
    let longestBreak = 0;

    for (let index = 1; index < uniqueDays.length; index += 1) {
      const gap = Math.round((uniqueDays[index] - uniqueDays[index - 1]) / secondsInDay);
      if (gap === 1) {
        runningStreak += 1;
      } else {
        runningStreak = 1;
        longestBreak = Math.max(longestBreak, gap - 1);
      }
      longestStreak = Math.max(longestStreak, runningStreak);
    }

    const totalDistance = items.reduce((sum, item) => sum + parseWorkoutDistanceKm(item.data.distance), 0);
    const totalDuration = items.reduce((sum, item) => sum + parseWorkoutDurationSeconds(item.data.duration), 0);

    return {
      totalActivities: items.length,
      activeDays,
      totalDays,
      percentActiveDays,
      totalDistanceKm: formatTotalDistanceKm(totalDistance),
      totalDurationLabel: formatTotalDuration(totalDuration),
      currentStreak,
      longestStreak,
      longestBreak,
    };
  }

  function summarizeWorkoutsByType(items) {
    if (!Array.isArray(items) || !items.length) return [];

    const groups = new Map();
    for (const item of items) {
      const workoutType = item.data.workout_type || "Workout";
      if (!groups.has(workoutType)) {
        groups.set(workoutType, {
          type: workoutType,
          activities: 0,
          distanceKm: 0,
          durationSeconds: 0,
        });
      }

      const entry = groups.get(workoutType);
      entry.activities += 1;
      entry.distanceKm += parseWorkoutDistanceKm(item.data.distance);
      entry.durationSeconds += parseWorkoutDurationSeconds(item.data.duration);
    }

    return [...groups.values()]
      .sort((left, right) => right.activities - left.activities)
      .map((entry) => ({
        type: entry.type,
        activities: entry.activities,
        distanceKm: formatTotalDistanceKm(entry.distanceKm),
        durationLabel: formatTotalDuration(entry.durationSeconds),
      }));
  }

  function groupWorkoutsByMonth(items) {
    if (!Array.isArray(items)) return [];

    const groups = [];
    for (const item of items) {
      const date = new Date(item.date);
      const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
      const label = DateTime.fromJSDate(date).toFormat("LLLL yyyy");
      const monthName = DateTime.fromJSDate(date).toFormat("LLLL");
      const currentGroup = groups[groups.length - 1];
      if (!currentGroup || currentGroup.key !== key) {
        groups.push({ key, label, monthName, items: [item] });
      } else {
        currentGroup.items.push(item);
      }
    }
    return groups;
  }

  function buildWorkoutMonthSeries(items, count = 12) {
    const normalizedCount = Number(count) || 12;
    if (normalizedCount <= 0) return [];

    const counts = new Map();
    for (const item of Array.isArray(items) ? items : []) {
      const monthDate = DateTime.fromJSDate(new Date(item.date), { zone: "utc" }).startOf("month");
      const monthKey = monthDate.toISODate();
      if (!monthKey) continue;
      counts.set(monthKey, (counts.get(monthKey) || 0) + 1);
    }

    const current = DateTime.now().setZone("utc").startOf("month");
    const series = Array.from({ length: normalizedCount }, (_, index) => {
      const bucket = current.minus({ months: normalizedCount - 1 - index });
      const key = bucket.toISODate();
      return {
        key,
        count: counts.get(key) || 0,
        isCurrent: key === current.toISODate(),
        linkUrl: `/workout/${bucket.year}/#month-${bucket.toFormat("yyyy-MM")}`,
        label: bucket.toFormat("LLLL yyyy"),
        shortLabel: bucket.toFormat("LLL"),
      };
    });

    const maxCount = Math.max(...series.map((item) => item.count), 0);
    return series.map((item) => ({
      ...item,
      heightPercent: maxCount > 0 ? Math.max(10, Math.round((item.count / maxCount) * 100)) : 0,
      isEmpty: item.count === 0,
    }));
  }

  function buildWorkoutMonthSeriesForYear(items, year) {
    const targetYear = Number(year);
    if (!Number.isFinite(targetYear)) return [];

    const counts = new Map();
    for (const item of Array.isArray(items) ? items : []) {
      const date = new Date(item.date);
      if (date.getFullYear() !== targetYear) continue;
      const key = `${targetYear}-${String(date.getMonth() + 1).padStart(2, "0")}`;
      counts.set(key, (counts.get(key) || 0) + 1);
    }

    const series = Array.from({ length: 12 }, (_, index) => {
      const monthNumber = index + 1;
      const key = `${targetYear}-${String(monthNumber).padStart(2, "0")}`;
      const monthDate = DateTime.fromObject({ year: targetYear, month: monthNumber, day: 1 }, { zone: "utc" });
      return {
        key,
        count: counts.get(key) || 0,
        label: monthDate.toFormat("LLLL yyyy"),
        shortLabel: monthDate.toFormat("LLL"),
        linkUrl: `#month-${key}`,
      };
    });

    const maxCount = Math.max(...series.map((item) => item.count), 0);
    return series.map((item) => ({
      ...item,
      heightPercent: maxCount > 0 ? Math.max(10, Math.round((item.count / maxCount) * 100)) : 0,
      isEmpty: item.count === 0,
    }));
  }

  // Dynamically import ESM modules
  const { EleventyRenderPlugin } = await import("@11ty/eleventy");
  const { feedPlugin } = await import("@11ty/eleventy-plugin-rss");
  const { DateTime } = await import("luxon");
  eleventyConfig.amendLibrary("md", (mdLib) => {
    mdLib.use(markSyntaxPlugin);
    return mdLib;
  });

  // Defer offscreen images so external/heavy images don't hold up page load.
  eleventyConfig.addTransform("lazyImages", function(content) {
    if (!this.page.outputPath || !this.page.outputPath.endsWith(".html")) return content;

    return content.replace(/<img\s[^>]*>/g, (tag) => {
      let updated = tag;
      if (!/\sloading=/.test(updated)) updated = updated.replace(/^<img/, '<img loading="lazy"');
      if (!/\sdecoding=/.test(updated)) updated = updated.replace(/^<img/, '<img decoding="async"');
      return updated;
    });
  });

  // Give pictures in a post their shape up front, so the space is reserved and
  // the page doesn't jump when they arrive while someone is scrolling.
  eleventyConfig.addTransform("imageShapes", function(content) {
    if (!this.page.outputPath || !this.page.outputPath.endsWith(".html")) return content;
    const start = content.indexOf('<div class="container-narrow">');
    if (start < 0) return content;

    return content.slice(0, start) + content.slice(start).replace(/<img\s[^>]*>/g, (tag) => {
      const src = (tag.match(/\ssrc="([^"]+)"/) || [])[1] || "";
      const at = src.indexOf("/assets/images/");
      if (at < 0 || /^https?:/.test(src) || /\s(style|height)=/.test(tag)) return tag;
      let file;
      try {
        file = path.join(process.cwd(), decodeURIComponent(src.slice(at).split(/[?#]/)[0]));
      } catch {
        return tag;
      }
      const size = imageSize(file);
      return size
        ? tag.replace(/^<img/, `<img style="aspect-ratio: auto ${size.width} / ${size.height}"`)
        : tag;
    });
  });

  //Just copy these files to _site
  eleventyConfig.addPassthroughCopy('./assets');
  eleventyConfig.addPassthroughCopy('./src/robots.txt');
  eleventyConfig.addPassthroughCopy({"./src/workout/*.svg": "workout/"});

  // Picture of the Day: prefer piclog.gif when present, fall back to piclog.jpeg
  eleventyConfig.addGlobalData("piclogImage", () => {
    const piclogDir = path.join(process.cwd(), "assets", "images", "piclog");
    const candidates = ["piclog.gif", "piclog.jpeg", "piclog.jpg", "piclog.png"];
    const found = candidates.find((name) => fs.existsSync(path.join(piclogDir, name)));
    return `/assets/images/piclog/${found || "piclog.jpeg"}`;
  });

  // Status Update stories: older piclogs live in piclog/archive/ named
  // YYYY-MM-DD.ext (same-day extras YYYY-MM-DD-2.ext, higher = later).
  // Newest first; the current piclog itself is prepended in the template.
  eleventyConfig.addGlobalData("piclogArchive", () => {
    const archiveDir = path.join(process.cwd(), "assets", "images", "piclog", "archive");
    if (!fs.existsSync(archiveDir)) return [];
    return fs.readdirSync(archiveDir)
      .filter((name) => /^\d{4}-\d{2}-\d{2}(-\d+)?\.(gif|jpe?g|png|webp)$/i.test(name))
      .sort((a, b) => b.localeCompare(a, "en", { numeric: true }))
      .map((name) => ({
        src: `/assets/images/piclog/archive/${name}`,
        date: name.slice(0, 10),
      }));
  });

  eleventyConfig.addGlobalData("site", {
    name: "Sigmarootpi",
    description: "A personal blog and online garden of a human who writes at the intersection of Science and Philosophy, and keeps a log of his activities.",
    url: siteUrl,
    pathPrefix: sitePathPrefix,
    webmentionEndpoint,
    webmentionDashboardUrl,
  });

  // Creating a datetime format filter
  eleventyConfig.addFilter("postDate", (dateObj) => {
    return DateTime.fromJSDate(new Date(dateObj)).toLocaleString(DateTime.DATE_MED);
  });

  // First paragraph of rendered post HTML that has actual text (a paragraph
  // holding only an image is skipped). Used for the home page teaser.
  eleventyConfig.addFilter("firstParagraph", (html) => {
    const paragraphs = String(html ?? "").match(/<p[\s>][\s\S]*?<\/p>/gi) || [];
    return paragraphs.find((p) => p.replace(/<[^>]+>/g, "").trim()) || "";
  });

  // Using RenderPlugin
  eleventyConfig.addPlugin(EleventyRenderPlugin);

  eleventyConfig.addFilter("offset", function(items, count = 0) {
    if (!Array.isArray(items)) return [];
    return items.slice(count);
  });

  // The home page features one entry in full, then drops it from the listings.
  eleventyConfig.addFilter("excludeUrl", function(items, url) {
    if (!Array.isArray(items)) return [];
    if (!url) return items;
    return items.filter((item) => item.url !== url);
  });

  // Shelf items (reading/watching) at or above a progress percentage.
  eleventyConfig.addFilter("minProgress", function(items, percent) {
    if (!Array.isArray(items)) return [];
    return items.filter((item) => Number(item.percent) >= percent);
  });

  eleventyConfig.addFilter("shuffle", function(items) {
    if (!Array.isArray(items)) return [];
    const shuffled = [...items];
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
    return shuffled;
  });

  eleventyConfig.addFilter("itemsForYear", function(items, year) {
    if (!Array.isArray(items)) return [];
    return items.filter((item) => new Date(item.date).getFullYear() === Number(year));
  });

  eleventyConfig.addFilter("urlEncode", function(value) {
    return encodeURIComponent(String(value ?? ""));
  });

  eleventyConfig.addFilter("assetUrl", function(value) {
    const rawUrl = String(value ?? "").trim();
    if (!rawUrl) return "";
    if (/^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(rawUrl)) return rawUrl;

    return rawUrl
      .replace(/^(?:\.{1,2}\/)+assets\//, "/assets/")
      .replace(/^\.\/assets\//, "/assets/")
      .replace(/^assets\//, "/assets/");
  });

  eleventyConfig.addFilter("htmlBaseUrl", function(value, baseUrl = siteUrl) {
    const rawUrl = String(value ?? "").trim();
    const normalizedUrl = /^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(rawUrl)
      ? rawUrl
      : rawUrl
        .replace(/^(?:\.{1,2}\/)+assets\//, "/assets/")
        .replace(/^\.\/assets\//, "/assets/")
        .replace(/^assets\//, "/assets/");
    if (!normalizedUrl) return "";
    if (/^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(normalizedUrl)) return normalizedUrl;

    try {
      return new URL(normalizedUrl, baseUrl).toString();
    } catch {
      return normalizedUrl;
    }
  });

  // Absolute URL for social meta tags. Deliberately not named `absoluteUrl` or
  // `htmlBaseUrl` — the RSS plugin registers Nunjucks filters of both names.
  eleventyConfig.addFilter("toAbsoluteUrl", function(value, baseUrl = siteUrl) {
    const rawUrl = String(value ?? "").trim();
    if (!rawUrl) return "";
    if (/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(rawUrl)) return rawUrl;
    const normalizedUrl = rawUrl
      .replace(/^(?:\.{1,2}\/)+assets\//, "/assets/")
      .replace(/^assets\//, "/assets/");
    try {
      return new URL(normalizedUrl, baseUrl).toString();
    } catch {
      return normalizedUrl;
    }
  });

  // Short plain-text summary for social previews, built from the raw source so
  // it never touches the layout's `content` (that re-triggers rendering).
  eleventyConfig.addFilter("socialExcerpt", function(value, limit = 200) {
    const text = String(value ?? "")
      .replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, "")   // front matter
      .replace(/```[\s\S]*?```/g, " ")                     // fenced code
      .replace(/<[^>]+>/g, " ")                            // html tags
      .replace(/\{[%{][\s\S]*?[%}]\}/g, " ")               // template tags
      .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")               // images
      .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")             // links
      .replace(/[*_`>#]/g, "")
      .replace(/\s+/g, " ")
      .trim();
    if (text.length <= limit) return text;
    return text.slice(0, text.lastIndexOf(" ", limit) || limit).trim() + "…";
  });

  eleventyConfig.addFilter("isoDate", function(dateObj) {
    return DateTime.fromJSDate(new Date(dateObj)).toISODate();
  });

  // Strip a leading "Book review: " so archive lists show the bare title.
  eleventyConfig.addFilter("bookTitle", function(title) {
    return String(title || "").replace(/^Book review:\s*/i, "");
  });

  // Full timestamp, or just the day for older posts that have no time
  eleventyConfig.addFilter("isoDateTime", function(dateObj) {
    const iso = new Date(dateObj).toISOString();
    return iso.endsWith("T00:00:00.000Z") ? iso.slice(0, 10) : iso.replace(".000Z", "Z");
  });

  eleventyConfig.addFilter("formatWorkoutDuration", function(value) {
    if (!value) return "";
    const parts = String(value).split(":");
    if (parts.length !== 3) return String(value);

    const [hours, minutes, seconds] = parts.map((part) => Number(part));
    const segments = [];
    if (hours) segments.push(`${hours}h`);
    if (minutes) segments.push(`${minutes}m`);
    if (seconds) segments.push(`${seconds}s`);
    return segments.join(" ") || String(value);
  });

  eleventyConfig.addFilter("take", function(items, count = 5) {
    return takeItems(items, Number(count) || 0);
  });

  eleventyConfig.addFilter("rssBlockquoteStyle", function(content) {
    if (!content) return "";

    const blockquoteStyle = [
      "margin:1rem 0",
      "padding:0.9rem 1rem",
      "border-left:5px solid #ffd84d",
      "background:#fff8d6",
      "color:#1b1b1b",
      "font-style:italic",
    ].join(";");

    return String(content).replace(/<blockquote\b([^>]*)>/gi, (match, attrs = "") => {
      if (/style\s*=/.test(attrs)) {
        return match;
      }

      return `<blockquote${attrs} style="${blockquoteStyle}">`;
    });
  });

  eleventyConfig.addFilter("rssCdata", function(content) {
    if (!content) return "<![CDATA[]]>";
    return `<![CDATA[${String(content).replace(/]]>/g, "]]]]><![CDATA[>")}]]>`;
  });

  eleventyConfig.addFilter("formatNumber", function(value) {
    const number = Number(value);
    return Number.isFinite(number) ? number.toLocaleString() : value;
  });

  eleventyConfig.addFilter("workoutBody", function(inputPath) {
    return readWorkoutMarkdownBody(inputPath);
  });

  eleventyConfig.addNunjucksAsyncShortcode("workoutPlots", async function(inputPath, explicitPaths = []) {
    return renderWorkoutPlotFigures(inputPath, explicitPaths);
  });

  eleventyConfig.addNunjucksAsyncShortcode("webmentionsFor", async function(targetUrl) {
    if (!targetUrl) return "";

    try {
      const target = new URL(targetUrl, siteUrl).toString();
      const matchesTarget = (mention) => {
        try {
          return mention.target
            ? normalizePathname(mention.target) === normalizePathname(target)
            : true;
        } catch {
          return true;
        }
      };

      const mentions = (await fetchAllWebmentionEntries(target))
        .map((entry) => ({
          authorName: String(entry?.author?.name || "").trim(),
          authorUrl: String(entry?.author?.url || "").trim(),
          authorPhoto: String(entry?.author?.photo || (Array.isArray(entry?.photo) ? entry.photo[0] : "") || "").trim(),
          url: String(entry?.url || "").trim(),
          type: String(entry?.["wm-property"] || "mention-of").trim(),
          target: String(entry?.["mention-of"] || entry?.["in-reply-to"] || entry?.["like-of"] || entry?.["repost-of"] || "").trim(),
          published: String(entry?.published || entry?.["wm-received"] || "").trim(),
          contentText: String(entry?.content?.text || "").trim(),
          title: String(entry?.content?.text || entry?.content?.html || "").trim(),
        }))
        .filter(matchesTarget);

      const mentionsWithPreview = await Promise.all(mentions.map(async (mention) => ({
        ...mention,
        ...(await fetchWebmentionPreview(mention.url)),
      })));

      const cacheKey = normalizePathname(target);
      const mergedMentions = dedupeWebmentions([
        ...mentionsWithPreview,
        ...getCachedWebmentions(cacheKey),
      ]);

      setCachedWebmentions(cacheKey, mergedMentions);

      return buildWebmentionsSectionHtml(mergedMentions);
    } catch {
      const cachedMentions = getCachedWebmentions(normalizePathname(new URL(targetUrl, siteUrl).toString()));
      if (!cachedMentions.length) return "";

      return buildWebmentionsSectionHtml(cachedMentions);
    }
  });

  // Workout pages use a few pre-shaped summary objects to keep the templates readable.
  eleventyConfig.addFilter("workoutSummary", function(items) {
    return summarizeWorkouts(items);
  });

  eleventyConfig.addFilter("workoutTypeSummary", function(items) {
    return summarizeWorkoutsByType(items);
  });

  eleventyConfig.addFilter("groupWorkoutsByMonth", function(items) {
    return groupWorkoutsByMonth(items);
  });

  // Same month grouping, for archives of any content type.
  eleventyConfig.addFilter("groupByMonth", function(items) {
    return groupWorkoutsByMonth(items);
  });

  eleventyConfig.addFilter("workoutMonthSeries", function(items, year) {
    return buildWorkoutMonthSeriesForYear(items, year);
  });

  eleventyConfig.addFilter("workoutMonthSeriesRolling", function(items, count = 12) {
    return buildWorkoutMonthSeries(items, count);
  });




  // Collection for all unique tags, normalized to lowercase so tag
  // archives stay case-insensitive.
  eleventyConfig.addCollection("tagList", function(collection) {
    const tagsSet = new Set();
    collection.getAll().forEach(item => {
      (item.data.tags || []).forEach(tag => tagsSet.add(String(tag).toLowerCase()));
    });
    return [...tagsSet];
  });

  eleventyConfig.addFilter("postsByTagInsensitive", function(collection, tag) {
    const needle = String(tag).toLowerCase();
    return collection.filter(item => {
      const tags = item.data.tags || [];
      return tags.some(itemTag => String(itemTag).toLowerCase() === needle);
    });
  });

  // Group posts by year
  eleventyConfig.addCollection("postArchive", function(collectionApi) {
    return sortNewestFirst(collectionApi.getFilteredByTag("post"));
  });

  eleventyConfig.addCollection("writingFeed", function(collectionApi) {
    return buildFeedCollection(collectionApi, "post");
  });

  eleventyConfig.addCollection("bookArchive", function(collectionApi) {
    return sortNewestFirst(
      collectionApi
        .getFilteredByTag("books")
        .filter((item) => item.data.published)
    );
  });

  eleventyConfig.addCollection("bookFeed", function(collectionApi) {
    return buildFeedCollection(collectionApi, "books", (item) => item.data.published);
  });

  eleventyConfig.addCollection("movieArchive", function(collectionApi) {
    return sortNewestFirst(collectionApi.getFilteredByTag("movies"));
  });

  eleventyConfig.addCollection("movieFeed", function(collectionApi) {
    return buildFeedCollection(collectionApi, "movies");
  });

  eleventyConfig.addCollection("workoutArchive", function(collectionApi) {
    return sortNewestFirst(collectionApi.getFilteredByTag("workout"));
  });

  eleventyConfig.addCollection("snapFeed", function(collectionApi) {
    return buildFeedCollection(collectionApi, "snap");
  });

  eleventyConfig.addCollection("workoutFeed", function(collectionApi) {
    return buildFeedCollection(collectionApi, "workout");
  });

  eleventyConfig.addCollection("postArchiveYears", function(collectionApi) {
    return uniqueYearsDescending(collectionApi.getFilteredByTag("post"));
  });

  eleventyConfig.addCollection("bookArchiveYears", function(collectionApi) {
    return uniqueYearsDescending(
      collectionApi
        .getFilteredByTag("books")
        .filter((item) => item.data.published)
    );
  });

  eleventyConfig.addCollection("movieArchiveYears", function(collectionApi) {
    return uniqueYearsDescending(collectionApi.getFilteredByTag("movies"));
  });

  eleventyConfig.addCollection("workoutArchiveYears", function(collectionApi) {
    return uniqueYearsDescending(collectionApi.getFilteredByTag("workout"));
  });

  // Books with `published: true`, oldest first: used for the older/newer links
  // at the end of a book review, so drafts aren't linked.
  eleventyConfig.addCollection("publishedBooks", function(collectionApi) {
    return collectionApi.getFilteredByTag("books").filter((item) => item.data.published);
  });

  eleventyConfig.addCollection("siteActivity", function(collectionApi) {
    // The sidebar heatmap combines activity from all the main content types.
    return sortNewestFirst([
      ...collectionApi.getFilteredByTag("post"),
      ...collectionApi.getFilteredByTag("books").filter((item) => item.data.published),
      ...collectionApi.getFilteredByTag("movies"),
      ...collectionApi.getFilteredByTag("snap"),
    ]);
  });

  // // Adding RSS feed and Combined feed collection
  eleventyConfig.addCollection("combinedFeed", function (collectionApi) {
    return [
      ...collectionApi.getFilteredByTag("post"),
      ...collectionApi.getFilteredByTag("snap"),
      ...collectionApi.getFilteredByTag("books"),
      ...collectionApi.getFilteredByTag("movies"),
    ].sort(oldestFirst);
  });
  const feedMetadata = {
    language: "en",
    subtitle: "An outdated habbit of spitting my thoughts.",
    base: "https://blog.rishabhps.com/",
    author: {
      name: "Rishabh",
      email: "hello@rishabhps.com",
    },
  };

  eleventyConfig.addPlugin(feedPlugin, {
    type: "rss",
    outputPath: "/feed/writing.xml",
    collection: { name: "writingFeed", limit: 10 },
    metadata: {
      ...feedMetadata,
      title: "Sigmarootpi Writing Feed",
    },
  });

  eleventyConfig.addPlugin(feedPlugin, {
    type: "rss",
    outputPath: "/feed/movies.xml",
    collection: { name: "movieFeed", limit: 10 },
    metadata: {
      ...feedMetadata,
      title: "Sigmarootpi Movies Feed",
    },
  });

  eleventyConfig.addPlugin(feedPlugin, {
    type: "rss",
    outputPath: "/feed/snap.xml",
    collection: { name: "snapFeed", limit: 10 },
    metadata: {
      ...feedMetadata,
      title: "Sigmarootpi Snap Feed",
    },
  });

  return {
    dir: {
      input: "src",
      output: "_site"
    }
  };
};
