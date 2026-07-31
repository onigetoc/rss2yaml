# rss2yaml CLI

Standalone command-line tool to fetch RSS/Atom feeds and output structured YAML. Same logic as the web app, but runs in your terminal.

## Setup

```bash
cd cli
bun install
```

## Usage

```bash
node rss2yaml.js --urls "https://techcrunch.com/feed/" --fields title,description,url,date --limit 10 --sort newest --strip-html
```

### One-liner examples (copy-paste friendly)

Fetch Reddit AI news, save to file:

```bash
node rss2yaml.js --urls "https://www.reddit.com/search.rss?q=ai+models+news&sort=hot" --fields title,description,url,date --limit 10 --sort newest --strip-html --out feed-news.yaml
```

Multiple feeds, filter by keyword:

```bash
node rss2yaml.js --urls "https://techcrunch.com/feed/,https://hnrss.org/frontpage" --fields title,url,date --limit 5 --sort newest --filter "openai"
```

Print to stdout (pipe to another tool):

```bash
node rss2yaml.js --urls "https://hnrss.org/frontpage" --fields title,url --limit 20 --no-dedupe
```

### Filter tips

The `--filter` flag does a simple substring match (case-insensitive). For short keywords like "AI", add spaces around it to avoid matching words like "email", "daily", "train", etc.:

```bash
# Bad — matches "email", "daily", "omain", etc.
node rss2yaml.js --urls "https://hnrss.org/frontpage" --filter "ai"

# Good — matches only " AI " as a standalone word
node rss2yaml.js --urls "https://hnrss.org/frontpage" --filter " AI "
```

## Flags

| Flag | Description | Default |
|------|-------------|---------|
| `--urls` | Comma-separated feed URLs (required) | — |
| `--fields` | Fields to extract: title, description, url, date, author | `title,description,url,date` |
| `--limit` | Max items per feed | `10` |
| `--sort` | Sort order: `newest`, `oldest`, `none` | `newest` |
| `--dedupe` | Dedup strategy: `url`, `title`, `url_or_title`, `none` | `url_or_title` |
| `--no-dedupe` | Disable deduplication | — |
| `--filter` | Keep only items matching this keyword | — |
| `--strip-html` | Remove HTML tags from text fields | `false` |
| `--json` | Output JSON instead of YAML | `false` |
| `--out` | Write output to file (omit to print to stdout) | — |
| `--help` | Show help message | — |

## Output format

```yaml
total_items: 5
items:
  - source_feed: TechCrunch
    title: Some Article
    description: Brief summary here
    url: https://example.com/article
    date: '2025-07-30T12:00:00.000Z'
```

## Notes

- This is independent from the web app. It has its own `package.json` and dependencies.
- Works with `node` (v18+) or `bun`.
- Reddit feeds use a specific User-Agent to avoid rate limiting.
