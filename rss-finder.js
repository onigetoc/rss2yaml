/**
 * rss-finder.js - RSS/Atom feed discovery for a given website URL.
 *
 * Ported from server/routes/rss-find.ts + server/rss-helpers.ts (web app)
 * so the CLI can discover feeds without needing the Fastify server.
 */

import { getRssUrlsFromUrl } from "rss-url-finder";

// ─── URL / Content Helpers ────────────────────────────────────────────────────

export function unwrapGoogleOrRedirectUrl(urlStr) {
  if (!urlStr) return urlStr;
  try {
    const parsed = new URL(urlStr);
    if (parsed.hostname.includes("google.") && (parsed.pathname === "/url" || parsed.pathname === "/url/")) {
      const q = parsed.searchParams.get("q") || parsed.searchParams.get("url");
      if (q) return q;
    }
  } catch {}
  return urlStr;
}

export function extractRedirectNoticeUrl(htmlText) {
  if (/avertissement de redirection|redirect notice|notice de redirection/i.test(htmlText)) {
    const linkMatch = htmlText.match(/<a\b[^>]*href=["']([^"']+)["']/i);
    if (linkMatch && linkMatch[1]) {
      return unwrapGoogleOrRedirectUrl(linkMatch[1]);
    }
  }
  return null;
}

export function handleRedditRssFinder(targetUrl) {
  if (!/reddit\.com/i.test(targetUrl)) return null;

  const subMatch = targetUrl.match(/\/r\/([a-zA-Z0-9_]+)/i);
  if (subMatch && subMatch[1]) {
    const subName = subMatch[1];
    return [
      `https://www.reddit.com/r/${subName}/hot/.rss`,
      `https://www.reddit.com/r/${subName}/top/.rss?t=day`,
      `https://www.reddit.com/r/${subName}/new/.rss`,
    ];
  }

  const userMatch = targetUrl.match(/\/(?:user|u)\/([a-zA-Z0-9_]+)/i);
  if (userMatch && userMatch[1]) {
    const userName = userMatch[1];
    return [`https://www.reddit.com/user/${userName}/.rss`];
  }

  return ["https://www.reddit.com/.rss", "https://www.reddit.com/r/all/hot/.rss"];
}

// Normalize a feed candidate URL so equivalent variants (trailing slash,
// double slashes) collapse to the same key for deduplication.
export function normalizeFeedUrl(urlStr) {
  if (!urlStr) return urlStr;
  try {
    const parsed = new URL(urlStr);
    parsed.pathname = parsed.pathname.replace(/\/{2,}/g, "/");
    if (parsed.pathname.length > 1 && parsed.pathname.endsWith("/")) {
      parsed.pathname = parsed.pathname.slice(0, -1);
    }
    return parsed.toString();
  } catch {
    return urlStr;
  }
}

export function isNonRssUrl(urlStr) {
  if (!urlStr) return true;
  const lower = urlStr.toLowerCase();
  return (
    lower.includes("browserconfig") ||
    lower.includes("sitemap") ||
    lower.includes("opensearch") ||
    lower.includes("manifest") ||
    lower.includes("crossdomain") ||
    lower.includes("robots.txt") ||
    lower.includes("security.txt") ||
    lower.includes("schema.org") ||
    lower.includes("w3.org") ||
    lower.includes("ns.adobe.com") ||
    lower.includes("apple-touch-icon") ||
    lower.includes("favicon") ||
    /\.(png|jpg|jpeg|gif|svg|ico|css|js|woff|woff2|ttf|eot)$/i.test(lower)
  );
}

export function isValidRssFeedContent(text) {
  if (!text) return false;
  const trimmed = text.trim();
  const lower = trimmed.toLowerCase();

  if (
    lower.includes("<browserconfig") ||
    lower.includes("<sitemapindex") ||
    lower.includes("<urlset") ||
    lower.startsWith("<!doctype html") ||
    lower.startsWith("<html")
  ) {
    return false;
  }

  return /<(rss|feed|rdf:RDF)\b/i.test(trimmed) || (/<channel\b/i.test(trimmed) && /<item\b/i.test(trimmed));
}

export function getRssUrlsFromHtmlHead(html, baseUrl) {
  const urls = [];
  const linkMatches = html.match(/<link\b[\s\S]*?>/gi) || [];
  for (const linkTag of linkMatches) {
    if (/hreflang=/i.test(linkTag)) continue;

    const isAlternate = /rel=["']?(alternate|feed|service\.feed)["']?/i.test(linkTag);
    const isRssType =
      /type=["']?application\/(rss\+xml|atom\+xml|feed\+json|xml|json)["']?/i.test(linkTag) ||
      /type=["']?text\/xml["']?/i.test(linkTag);
    const hrefMatch = linkTag.match(/href=["']?([^\s"'>]+)["']?/i);

    if (hrefMatch && hrefMatch[1]) {
      const rawHref = hrefMatch[1].trim();
      const cleanHrefPath = rawHref.split("?")[0].split("#")[0];
      if (isNonRssUrl(cleanHrefPath)) continue;

      const isExplicitFeedPath =
        /\.(rss|xml|atom)$/i.test(cleanHrefPath) || /\/(rss|feed|atom|feeds|syndication)(\/|$)/i.test(cleanHrefPath);

      if (isRssType || (isAlternate && isExplicitFeedPath) || /\.(rss|xml|atom)$/i.test(cleanHrefPath)) {
        try {
          const absoluteUrl = new URL(rawHref, baseUrl).href;
          if (!urls.includes(absoluteUrl) && !isNonRssUrl(absoluteUrl)) {
            urls.push(absoluteUrl);
          }
        } catch {}
      }
    }
  }
  return urls;
}

export function extractAllXmlAndFeedUrlsFromHtml(html, baseUrl) {
  const urls = [];
  if (!html) return urls;

  const xmlPattern = /(?:https?:\/\/[^\s"'<>\(\)]+|\/[^\s"'<>\(\)]+)\.(?:xml|rss|atom)\b/gi;
  const feedPathPattern = /(?:https?:\/\/[^\s"'<>\(\)]+|\/[^\s"'<>\(\)]+)\/(?:rss|feeds?|atom|syndication)(?:\/[^\s"'<>\(\)]*)?/gi;

  const matches = [...(html.match(xmlPattern) || []), ...(html.match(feedPathPattern) || [])];

  for (const raw of matches) {
    let clean = raw.trim().replace(/[,\.;:\)]+$/, "");
    if (!clean || isNonRssUrl(clean)) continue;

    try {
      const absoluteUrl = new URL(clean, baseUrl).href;
      if (!urls.includes(absoluteUrl) && /^https?:\/\//i.test(absoluteUrl) && !isNonRssUrl(absoluteUrl)) {
        urls.push(absoluteUrl);
      }
    } catch {}
  }

  return urls;
}

export function getRssUrlsFromHtmlBody(html, baseUrl) {
  const urls = [];
  const anchorRegex = /<a\b([\s\S]*?href=["']?([^\s"'>]+)["']?[\s\S]*?)>([\s\S]*?)<\/a>/gi;
  let match;

  while ((match = anchorRegex.exec(html)) !== null) {
    const fullTagAttributes = match[1] || "";
    const rawHref = match[2]?.trim();
    const anchorText = match[3] || "";

    if (!rawHref || rawHref.startsWith("javascript:") || rawHref.startsWith("#") || rawHref.startsWith("mailto:")) {
      continue;
    }

    if (/hreflang=/i.test(fullTagAttributes)) continue;

    const typeMatch = fullTagAttributes.match(/type=["']([^"']+)["']/i);
    const isRssType =
      typeMatch && (/application\/(rss\+xml|atom\+xml|feed\+json|xml)/i.test(typeMatch[1]) || /text\/xml/i.test(typeMatch[1]));

    const cleanHrefPath = rawHref.split("?")[0].split("#")[0];
    if (isNonRssUrl(cleanHrefPath)) continue;

    const isExplicitFeedFile = /\.(rss|xml|atom)$/i.test(cleanHrefPath);
    const isExplicitFeedPath = /\/(rss|feed|atom|feeds|syndication)(\/|$)/i.test(cleanHrefPath);
    const isExplicitRssText = /\b(rss|atom feed|rss feed|subscribe to rss|flux rss)\b/i.test(anchorText);

    if (isRssType || isExplicitFeedFile || isExplicitFeedPath || isExplicitRssText) {
      try {
        const absoluteUrl = new URL(rawHref, baseUrl).href;
        if (!urls.includes(absoluteUrl) && !isNonRssUrl(absoluteUrl)) {
          urls.push(absoluteUrl);
        }
      } catch {}
    }
  }

  const globalXmls = extractAllXmlAndFeedUrlsFromHtml(html, baseUrl);
  for (const xmlUrl of globalXmls) {
    if (!urls.includes(xmlUrl) && !isNonRssUrl(xmlUrl)) {
      urls.push(xmlUrl);
    }
  }

  return urls;
}

const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";
const CLI_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) rss2yaml-cli/1.0";

// ─── Main Discovery ───────────────────────────────────────────────────────────

/**
 * Discover RSS/Atom feed URLs for a given website URL.
 * @param {string} inputUrl - Website URL to scan for feeds.
 * @returns {Promise<{url: string, feeds: string[], count: number}>}
 */
export async function discoverRssFeeds(inputUrl) {
  if (!inputUrl || typeof inputUrl !== "string" || !inputUrl.trim()) {
    throw new Error("Please provide a valid website URL.");
  }

  let targetUrl = unwrapGoogleOrRedirectUrl(inputUrl.trim());
  if (!/^https?:\/\//i.test(targetUrl)) {
    targetUrl = "https://" + targetUrl;
  }
  targetUrl = unwrapGoogleOrRedirectUrl(targetUrl);

  // Reddit shortcut
  if (/reddit\.com/i.test(targetUrl)) {
    const redditFeeds = handleRedditRssFinder(targetUrl);
    if (redditFeeds && redditFeeds.length > 0) {
      return { url: targetUrl, feeds: redditFeeds, count: redditFeeds.length };
    }
  }

  let foundFeeds = [];

  // 1. Try rss-url-finder package
  try {
    const results = await getRssUrlsFromUrl(targetUrl, {
      headers: { "User-Agent": BROWSER_UA },
    });
    if (Array.isArray(results)) {
      foundFeeds.push(
        ...results.map((r) => (typeof r === "string" ? r : r?.url)).filter((f) => typeof f === "string" && f.trim().length > 0)
      );
    }
  } catch (finderErr) {
    console.warn("rssUrlFinder warning:", finderErr?.message || finderErr);
  }

  // 2. Fetch page HTML directly and extract RSS links from <head> and <body>
  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 7000);
    const response = await fetch(targetUrl, {
      headers: { "User-Agent": BROWSER_UA, Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8" },
      signal: controller.signal,
    });
    clearTimeout(timeoutId);

    if (response.ok) {
      const contentType = response.headers.get("content-type") || "";

      if (contentType.includes("xml") || contentType.includes("rss") || contentType.includes("atom")) {
        foundFeeds.push(targetUrl);
      } else {
        let html = await response.text();

        const redirectNoticeUrl = extractRedirectNoticeUrl(html);
        if (redirectNoticeUrl && redirectNoticeUrl !== targetUrl) {
          try {
            const redirRes = await fetch(redirectNoticeUrl, {
              headers: { "User-Agent": BROWSER_UA, Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8" },
            });
            if (redirRes.ok) {
              html = await redirRes.text();
              targetUrl = redirectNoticeUrl;
            }
          } catch {}
        }

        foundFeeds.push(...getRssUrlsFromHtmlHead(html, targetUrl));
        foundFeeds.push(...getRssUrlsFromHtmlBody(html, targetUrl));
      }
    }
  } catch (fetchErr) {
    console.warn("HTML direct fetch warning:", fetchErr?.message || fetchErr);
  }

  // 3. Probe common RSS directories and fallback paths on the domain
  try {
    const parsedUrl = new URL(targetUrl);
    const commonDirectoryPaths = ["/rss", "/rss/", "/feeds", "/rss-feeds", "/syndication", "/feed"];

    for (const dirPath of commonDirectoryPaths) {
      const dirUrl = `${parsedUrl.origin}${dirPath}`;
      if (dirUrl === targetUrl) continue;

      try {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 2500);
        const dirRes = await fetch(dirUrl, {
          headers: { "User-Agent": CLI_UA, Accept: "text/html,application/xhtml+xml,application/xml,application/rss+xml;q=0.9,*/*;q=0.8" },
          signal: controller.signal,
        });
        clearTimeout(timeoutId);

        if (dirRes.ok) {
          const contentType = (dirRes.headers.get("content-type") || "").toLowerCase();
          const text = await dirRes.text();

          if (contentType.includes("xml") || contentType.includes("rss") || contentType.includes("atom")) {
            if (isValidRssFeedContent(text)) foundFeeds.push(dirUrl);
          } else if (contentType.includes("html")) {
            foundFeeds.push(...getRssUrlsFromHtmlHead(text, dirUrl));
            foundFeeds.push(...getRssUrlsFromHtmlBody(text, dirUrl));
            foundFeeds.push(...extractAllXmlAndFeedUrlsFromHtml(text, dirUrl));
          }
        }
      } catch {}
    }
  } catch {}

  // 4. Expand, verify, and filter feeds
  const verifiedFeeds = [];
  const processedCandidates = new Set();
  const queue = [...foundFeeds];

  for (let i = 0; i < queue.length; i++) {
    const candidate = queue[i].trim();
    if (!candidate || processedCandidates.has(candidate) || isNonRssUrl(candidate)) continue;
    processedCandidates.add(candidate);

    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 3500);
      const res = await fetch(candidate, {
        headers: { "User-Agent": CLI_UA, Accept: "application/rss+xml, application/atom+xml, application/xml, text/xml, text/html, */*" },
        signal: controller.signal,
      });
      clearTimeout(timeoutId);

      if (!res.ok) continue;

      const contentType = (res.headers.get("content-type") || "").toLowerCase();
      const text = await res.text();

      if (isValidRssFeedContent(text)) {
        verifiedFeeds.push(candidate);
      } else if (contentType.includes("html")) {
        const innerFeeds = [
          ...getRssUrlsFromHtmlHead(text, candidate),
          ...getRssUrlsFromHtmlBody(text, candidate),
          ...extractAllXmlAndFeedUrlsFromHtml(text, candidate),
        ];

        for (const inner of innerFeeds) {
          if (!processedCandidates.has(inner) && !isNonRssUrl(inner)) {
            queue.push(inner);
          }
        }
      }
    } catch {}
  }

  // Clean, validate scheme, and remove duplicates (including near-duplicates
  // that only differ by a trailing/double slash, e.g. /feed vs /feed/)
  const seenNormalized = new Set();
  const uniqueFeeds = [];
  for (const raw of verifiedFeeds) {
    const trimmed = raw.trim();
    if (!/^https?:\/\//i.test(trimmed) || isNonRssUrl(trimmed)) continue;

    const normalized = normalizeFeedUrl(trimmed).toLowerCase();
    if (seenNormalized.has(normalized)) continue;
    seenNormalized.add(normalized);
    uniqueFeeds.push(trimmed);
  }

  if (uniqueFeeds.length === 0) {
    throw new Error(`No RSS or Atom feeds could be discovered at ${targetUrl}. Please enter a direct feed URL.`);
  }

  return { url: targetUrl, feeds: uniqueFeeds, count: uniqueFeeds.length };
}
