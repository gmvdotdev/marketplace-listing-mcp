# GMV Marketplace Listing MCP (Offline)

[![Indexed on TensorBlock MCP Index](https://mcp-index.tensorblock.co/v1/servers/github-gmvdotdev-marketplace-listing-mcp-4fa89b3e/badge.svg)](https://www.tensorblock.co/mcp/servers/github-gmvdotdev-marketplace-listing-mcp-4fa89b3e)

GMV Marketplace Listing MCP runs six deterministic, read-only marketplace listing tools over local stdio. It requires Node.js 20 or later and has no runtime network access, credentials, or marketplace account requirements.

[Tool documentation and verified traces](https://gmv.dev/tools/gmv-marketplace-listing-mcp) · [Source repository](https://github.com/gmvdotdev/marketplace-listing-mcp) · MCP Registry ID `dev.gmv/marketplace-listing-mcp`

## Install from this checkout

Run these commands in the package directory. Use the absolute path to `bin/marketplace-listing-mcp.mjs` in client configurations.

```sh
npm ci --ignore-scripts
node bin/marketplace-listing-mcp.mjs --version
node bin/marketplace-listing-mcp.mjs --help
```

### Claude Code

```sh
claude mcp add --transport stdio gmv-marketplace-listing-mcp -- node /absolute/path/bin/marketplace-listing-mcp.mjs
```

### Codex

```sh
codex mcp add gmv-marketplace-listing-mcp -- node /absolute/path/bin/marketplace-listing-mcp.mjs
```

### Cursor, Claude Desktop, and Windsurf

Add the server entry to Cursor’s `.cursor/mcp.json`, Claude Desktop’s `claude_desktop_config.json`, or Windsurf’s `mcp_config.json`.

```json
{
  "mcpServers": {
    "gmv-marketplace-listing-mcp": {
      "command": "node",
      "args": ["/absolute/path/bin/marketplace-listing-mcp.mjs"]
    }
  }
}
```

### VS Code

Put the same server entry under `servers` in `.vscode/mcp.json` and include `"type": "stdio"`.

### Docker

```sh
docker build -t gmv-marketplace-listing-mcp .
docker run --rm -i --network=none gmv-marketplace-listing-mcp
```

For a disconnected build, preload `node:22-alpine` and put an archive of the populated npm cache at `.npm-cache.tar` in the package directory. The build reads the archive through a read-only mount and runs `npm ci --offline`. Git ignores the archive and the build keeps it out of the image.

```sh
tar -cf .npm-cache.tar -C /path/to/npm-cache _cacache
docker build --network=none -t gmv-marketplace-listing-mcp .
```

A client can launch the container with `"command": "docker"` and `"args": ["run", "--rm", "-i", "--network=none", "gmv-marketplace-listing-mcp"]`. The image runs as the unprivileged `node` user.

## Tools and input conventions

### `optimize_amazon_backend_keywords`

Supply `keywords` as a string or an ordered array of phrases. Add the existing `title`, `bullets`, and optional `competitorBrands`. The builder normalizes and deduplicates Unicode word tokens, removes stop words, and reports excluded ASINs, brand phrases, and promotional terms. Tokens are accepted in priority order when the whole token and its separator fit within 249 UTF-8 bytes.

### `audit_marketplace_compliance`

Supply `marketplace`, `title`, and optionally `bullets` and `description`. The supported marketplace values are `amazon`, `walmart`, `etsy`, `tiktok_shop`, and `ebay`. The scanner reports the first match per rule per field, with the original match and zero-based UTF-16 offset. Length checks count Unicode code points. Use `categoryLimits` to tighten preset title or bullet caps and `epaRegistrationNumber` to record an applicable registration. The scanner checks the number’s format. Claim rules, length presets and suppression scores are local screening heuristics.

### `extract_keyword_root_matrix`

Use `terms` with strings or `{ "term": "steel tea cups", "weight": 3 }` rows, or supply `csvText` with a term, search term, keyword, or title column and an optional positive integer `weight`. Roots use Unicode normalization and simple English plural folding. N-grams stay within their source row or listing field and omit stop words. The tool reports weighted occurrences, supporting row counts, and coverage in each n-gram band against `title`, `bullets`, and `backendTerms`. The stuffing ratio is the fraction of listing content tokens that repeat a root, expressed in basis points.

### `mine_review_voc_csv`

Supply `csvText` with `rating`, `title`, and `body` columns. Optional columns are `verified_purchase` and `variant`. Ratings must be integers from 1 to 5. The miner looks for complaint patterns in 1–3 star reviews and delight patterns in 4–5 star reviews. It returns incidence in basis points across the supplied reviews. A review can support several drivers and counts once toward overall defect incidence. Recommendations refer to evidence by CSV record number, including the header as record 1. Both CSV tools accept up to 5,000,000 UTF-8 bytes and 10,000 data records.

### `validate_aplus_listing_specs`

Supply `modules` with a module `type` and `desktop` image dimensions. For `premium_full_image`, supply a `mobile` asset too. The six module types and exact desktop sizes are `standard_company_logo` (600 × 180), `standard_image_header` (970 × 600), `standard_single_side_image` (300 × 300), `standard_four_image_text` (220 × 220), `standard_comparison_chart` (150 × 300), and `premium_full_image` (1464 × 600 desktop, 600 × 450 mobile).

When `mainImage` is supplied, set `whiteBackground` from the image inspection. The tool checks supplied metadata for a longest edge of at least 1,000 pixels, up to a 2:1 aspect ratio in either orientation, a white background, and optional alt text with at most 100 characters and no detected repetition. It reports 1,600 pixels on the longest edge as the optimal-resolution target.

### `compare_competitor_offer_matrix`

Supply a `merchant` offer and 1–20 `competitors` with distinct `sku` values and prices in a single currency. Use `basePriceCents`, `shippingCents`, and `couponCents` as safe JSON integers or digit strings. Landed price is base price plus shipping minus coupon. `unitsPerPack` supports three decimal places, `packCount` is an integer, and `unit` is `oz`, `count`, or `pack`. The tool compares unit prices only within the same unit and uses exact fractions to determine ties.

A landed-price percentile of 0 basis points means every competitor costs more, and 10,000 means every competitor costs less. Tied offers count as half. The signed landed price gap uses the cheapest competitor as its reference, with a null basis-point gap when that reference costs zero. The multipack value index divides the cheapest competitor unit price by the offer’s unit price. An index of 10,000 is parity. The index is null when no comparable benchmark exists or the offer’s unit price is zero and the benchmark is positive. Integer output above the safe JSON integer range is serialized as a string.

## Verification

```sh
npm test
npm run check
# From the GMV repository root
node scripts/qa-mcp.mjs --dir mcp-servers/marketplace-listing-mcp
```

Each MCP result includes text `content` and JSON `structuredContent`. Invalid tool arguments return `isError: true` with a structured error code and message. The harness records real stdio results in `eval/mcp-proof.json`.

[MIT License](LICENSE)
