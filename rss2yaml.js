#!/usr/bin/env node
/**
 * rss2yaml - Standalone CLI tool to fetch RSS/Atom feeds and output YAML.
 *
 * Usage:
 *   rss2yaml --urls "url1,url2" --fields title,description,url,date --limit 10 --sort newest --out feed.yaml
 *   rss2yaml --find "https://example.com" --format json --limit 5
 *
 * Flags:
 *   --urls, --url Comma-separated list of RSS/Atom feed URLs (required, unless --find is used)
 *   --find <url>  Discover RSS/Atom feeds on a website instead of fetching items
 *   --format      Output format for --find: json | plain (default: json)
 *   --fields      Comma-separated fields to extract (default: title,description,url,date)
 *   --limit       With --find: max feeds returned. Otherwise: max items per feed (default: 10)
 *   --sort        Sort order: newest | oldest | none (default: newest)
 *   --dedupe      Deduplication strategy: url | title | url_or_title | none (default: url_or_title)
 *   --filter      Keyword filter — only keep items matching this text
 *   --keep-html   Keep HTML tags (default: stripped)
 *   --out         Output file path (if omitted, prints to stdout)
 *   --help        Show this help message
 */

import Parser from "rss-parser";
import yaml from "js-yaml";
import { writeFileSync, readFileSync, mkdirSync, existsSync } from "fs";
import { createHash } from "crypto";
import { join, dirname } from "path";
import { fileURLToPath } from "url";
import { GoogleDecoder } from "google-news-url-decoder";
import { discoverRssFeeds } from "./rss-finder.js";

// ─── Argument Parsing ─────────────────────────────────────────────────────────

function parseArgs(argv) {
  const args = {
    urls: "",
    fields: "title,description,url,date",
    limit: 10,
    sort: "newest",
    dedupe: "url_or_title",
    filter: "",
    stripHtml: true,
    json: false,
    cache: 300, // TTL in seconds, default 5 minutes
    noCache: false,
    out: "",
    find: "",
    format: "json",
    limitSet: false,
    help: false,
  };

  for (let i = 2; i < argv.length; i++) {
    const arg = argv[i];
    switch (arg) {
      case "--urls":
      case "--url":
        args.urls = argv[++i] || "";
        break;
      case "--fields":
        args.fields = argv[++i] || args.fields;
        break;
      case "--limit":
        args.limit = parseInt(argv[++i], 10) || 10;
        args.limitSet = true;
        break;
      case "--sort":
        args.sort = argv[++i] || "newest";
        break;
      case "--dedupe":
        args.dedupe = argv[++i] || "url_or_title";
        break;
      case "--no-dedupe":
        args.dedupe = "none";
        break;
      case "--filter":
        args.filter = argv[++i] || "";
        break;
      case "--keep-html":
        args.stripHtml = false;
        break;
      case "--json":
        args.json = true;
        break;
      case "--cache":
        args.cache = parseInt(argv[++i], 10) || 300;
        break;
      case "--no-cache":
        args.noCache = true;
        break;
      case "--out":
        args.out = argv[++i] || "";
        break;
      case "--find":
        args.find = argv[++i] || "";
        break;
      case "--format":
        args.format = argv[++i] || "json";
        break;
      case "--help":
      case "-h":
        args.help = true;
        break;
      default:
        // Ignore unrecognized tokens (may be shell artifacts)
        if (!arg.startsWith("--")) break;
        console.error(`Unknown flag: ${arg}`);
        process.exit(1);
    }
  }

  return args;
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function stripHtmlTags(str) {
  if (!str) return "";
  return str
    .replace(/<script\b[^<]*>([\s\S]*?)<\/script>/gi, "")
    .replace(/<style\b[^<]*>([\s\S]*?)<\/style>/gi, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeUrl(rawUrl) {
  if (!rawUrl) return "";
  try {
    const parsed = new URL(rawUrl);
    const trackingParams = [
      "utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content",
      "rss", "ref", "xtor", "feed", "fbclid", "gclid", "campaign",
    ];
    for (const p of trackingParams) parsed.searchParams.delete(p);
    parsed.hash = "";
    let clean = parsed.toString();
    if (clean.endsWith("/") && parsed.pathname !== "/") clean = clean.slice(0, -1);
    return clean.toLowerCase();
  } catch {
    return rawUrl.trim().toLowerCase().replace(/\/+$/, "");
  }
}

function normalizeTitle(rawTitle) {
  if (!rawTitle) return "";
  return rawTitle
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\w\s]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

// ─── Cache ────────────────────────────────────────────────────────────────────

const __dirname = dirname(fileURLToPath(import.meta.url));
const CACHE_DIR = join(__dirname, ".rss-cache");

function getCacheKey(url) {
  return createHash("md5").update(url.trim().toLowerCase()).digest("hex");
}

function readCache(url, ttlSeconds) {
  const filePath = join(CACHE_DIR, `${getCacheKey(url)}.json`);
  if (!existsSync(filePath)) return null;
  try {
    const raw = readFileSync(filePath, "utf-8");
    const cached = JSON.parse(raw);
    const age = (Date.now() - cached.fetchedAt) / 1000;
    if (age < ttlSeconds) return cached.data;
  } catch {}
  return null;
}

function writeCache(url, data) {
  if (!existsSync(CACHE_DIR)) mkdirSync(CACHE_DIR, { recursive: true });
  const filePath = join(CACHE_DIR, `${getCacheKey(url)}.json`);
  const payload = JSON.stringify({ url, fetchedAt: Date.now(), data });
  writeFileSync(filePath, payload, "utf-8");
}

// ─── Main ─────────────────────────────────────────────────────────────────────

async function main() {
  const args = parseArgs(process.argv);

  if (args.help) {
    console.log(`
rss2yaml - Fetch RSS/Atom feeds and output structured YAML.

Usage:
  rss2yaml --urls "url1,url2" [options]
  rss2yaml --find "https://example.com" [--format json|plain]

Options:
  --urls, --url Comma-separated feed URLs (required, unless --find is used)
  --find <url>  Discover RSS/Atom feeds on a website instead of fetching items
  --format      Output format for --find: json | plain (default: json)
  --limit       With --find: max feeds to return (default: no limit). Otherwise: max items per feed (default: 10)
  --fields      Fields to extract: title,description,url,date,author (default: title,description,url,date)
  --sort        Sort: newest | oldest | none (default: newest)
  --dedupe      Dedup strategy: url | title | url_or_title | none (default: url_or_title)
  --no-dedupe   Disable deduplication
  --filter      Keep only items matching this keyword
  --keep-html   Keep HTML in text fields (default: HTML is stripped)
  --json        Output JSON instead of YAML
  --cache <sec> Cache TTL in seconds (default: 300 = 5 min)
  --no-cache    Skip cache, force fresh fetch
  --out         Write to file instead of stdout
  --help, -h    Show this help
`);
    process.exit(0);
  }

  if (args.find) {
    try {
      const result = await discoverRssFeeds(args.find);
      if (args.limitSet) {
        result.feeds = result.feeds.slice(0, args.limit);
        result.count = result.feeds.length;
      }

      let output;
      if (args.format === "plain") {
        output = result.feeds.join("\n");
      } else {
        output = JSON.stringify(result, null, 2);
      }

      if (args.out) {
        writeFileSync(args.out, output, "utf-8");
        console.log(`Done. ${result.count} feed(s) written to ${args.out}`);
      } else {
        process.stdout.write(output + "\n");
      }
    } catch (err) {
      console.error("Error:", err.message || String(err));
      process.exit(1);
    }
    return;
  }

  if (!args.urls) {
    console.error("Error: --urls or --find is required. Use --help for usage.");
    process.exit(1);
  }

  const urls = args.urls.split(",").map((u) => u.trim()).filter(Boolean);
  const fields = args.fields.split(",").map((f) => f.trim()).filter(Boolean);

  const parser = new Parser({
    headers: {
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) rss2yaml-cli/1.0",
      Accept: "application/rss+xml, application/xml, text/xml, application/atom+xml, */*",
    },
    timeout: 10000,
  });

  let allItems = [];
  const errors = [];

  for (const url of urls) {
    try {
      // Check cache first
      let feed;
      const cached = !args.noCache ? readCache(url, args.cache) : null;
      if (cached) {
        feed = cached;
      } else {
        // Reddit-specific User-Agent
        const isReddit = url.includes("reddit.com");
        if (isReddit) {
          parser.options.headers["User-Agent"] = "desktop:rss2yaml.cli:v1.0.0 (by /u/rss_yaml_reader)";
        }
        feed = await parser.parseURL(url);
        // Save to cache
        if (!args.noCache) writeCache(url, feed);
      }
      const feedTitle = feed.title || url;
      const items = (feed.items || []).slice(0, args.limit);

      for (const item of items) {
        const entry = { source_feed: feedTitle };

        if (fields.includes("title")) {
          entry.title = args.stripHtml ? stripHtmlTags(item.title) : (item.title || "");
        }
        if (fields.includes("description")) {
          const raw = item.contentSnippet || item.content || item.summary || "";
          entry.description = args.stripHtml ? stripHtmlTags(raw) : raw;
        }
        if (fields.includes("url")) {
          entry.url = item.link || "";
        }
        if (fields.includes("date")) {
          entry.date = item.isoDate || item.pubDate || "";
        }
        if (fields.includes("author")) {
          entry.author = item.creator || item.author || "";
        }

        allItems.push(entry);
      }
    } catch (err) {
      errors.push({ url, error: err.message || String(err) });
    }
  }

  // ─── Sort ───────────────────────────────────────────────────────────────────
  if (args.sort === "newest") {
    allItems.sort((a, b) => new Date(b.date || 0) - new Date(a.date || 0));
  } else if (args.sort === "oldest") {
    allItems.sort((a, b) => new Date(a.date || 0) - new Date(b.date || 0));
  }

  // ─── Deduplicate ────────────────────────────────────────────────────────────
  if (args.dedupe !== "none") {
    const seen = new Set();
    allItems = allItems.filter((item) => {
      let key;
      if (args.dedupe === "url") {
        key = normalizeUrl(item.url);
      } else if (args.dedupe === "title") {
        key = normalizeTitle(item.title);
      } else {
        // url_or_title
        key = normalizeUrl(item.url) || normalizeTitle(item.title);
      }
      if (!key || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  }

  // ─── Filter ─────────────────────────────────────────────────────────────────
  if (args.filter) {
    const q = args.filter.toLowerCase();
    allItems = allItems.filter(
      (item) =>
        (item.title && item.title.toLowerCase().includes(q)) ||
        (item.description && item.description.toLowerCase().includes(q)) ||
        (item.url && item.url.toLowerCase().includes(q))
    );
  }

  // ─── Decode Google News URLs ──────────────────────────────────────────────────
  const googleNewsItems = allItems.filter(
    (item) => item.url && /^https?:\/\/news\.google\.com\/rss\/articles\//i.test(item.url)
  );
  if (googleNewsItems.length > 0) {
    try {
      const decoder = new GoogleDecoder();
      const results = await decoder.decodeBatch(googleNewsItems.map((i) => i.url));
      for (let i = 0; i < results.length; i++) {
        if (results[i].status && results[i].decoded_url) {
          googleNewsItems[i].url = results[i].decoded_url;
        }
      }
    } catch {
      // ponytail: silent fail — keep original URLs if decode fails
    }
  }

  // ─── Output ─────────────────────────────────────────────────────────────────
  const data = { total_items: allItems.length, items: allItems, ...(errors.length > 0 ? { errors } : {}) };

  let output;
  if (args.json) {
    output = JSON.stringify(data, null, 2);
  } else {
    output = yaml.dump(data, { lineWidth: 120, noRefs: true });
  }

  if (args.out) {
    writeFileSync(args.out, output, "utf-8");
    console.log(`Done. ${allItems.length} items written to ${args.out}`);
  } else {
    process.stdout.write(output);
  }
}

main().catch((err) => {
  console.error("Fatal error:", err.message || err);
  process.exit(1);
});
