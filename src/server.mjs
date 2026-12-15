import { readFileSync } from 'node:fs';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod/v4';
import { DomainError, toolError, toolResult } from './lib/common.mjs';
import { backendKeywordSchema, optimizeAmazonBackendKeywords } from './tools/backend-keywords.mjs';
import { complianceSchema, auditMarketplaceCompliance } from './tools/compliance.mjs';
import { keywordRootSchema, extractKeywordRootMatrix } from './tools/keyword-root-matrix.mjs';
import { reviewVocSchema, mineReviewVocCsv } from './tools/review-voc.mjs';
import { aplusSchema, validateAplusListingSpecs } from './tools/aplus-specs.mjs';
import { competitorOfferSchema, compareCompetitorOfferMatrix } from './tools/competitor-offers.mjs';

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
export const SERVER_NAME = 'gmv-marketplace-listing-mcp';
export const SERVER_VERSION = pkg.version;
export const SERVER_URL = pkg.homepage;

const annotations = {
  readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false,
};

const tools = [
  {
    name: 'optimize_amazon_backend_keywords',
    title: 'Optimize Amazon Backend Keywords',
    description: 'Build an Amazon backend keyword string within 249 UTF-8 bytes and report duplicate, restricted and overflow terms.',
    schema: backendKeywordSchema,
    run: optimizeAmazonBackendKeywords,
  },
  {
    name: 'audit_marketplace_compliance',
    title: 'Audit Marketplace Listing Compliance',
    description: 'Screen listing text for disease, pesticide, intellectual property, promotional, format and length issues with remediation guidance.',
    schema: complianceSchema,
    run: auditMarketplaceCompliance,
  },
  {
    name: 'extract_keyword_root_matrix',
    title: 'Extract Keyword Root Matrix',
    description: 'Rank one-, two- and three-word roots from search, PPC or competitor data and find coverage gaps and listing repetition.',
    schema: keywordRootSchema,
    run: extractKeywordRootMatrix,
  },
  {
    name: 'mine_review_voc_csv',
    title: 'Mine Review Voice of Customer CSV',
    description: 'Summarize review ratings, complaint and delight patterns, exact incidence rates and recommendations linked to supplied review records.',
    schema: reviewVocSchema,
    run: mineReviewVocCsv,
  },
  {
    name: 'validate_aplus_listing_specs',
    title: 'Validate Amazon A+ Listing Specs',
    description: 'Check A+ module pixels, main image zoom and background metadata, aspect ratio and alt text.',
    schema: aplusSchema,
    run: validateAplusListingSpecs,
  },
  {
    name: 'compare_competitor_offer_matrix',
    title: 'Compare Competitor Offer Matrix',
    description: 'Compare delivered and unit pricing, marketplace fulfillment and review data across a merchant SKU and up to twenty competitors.',
    schema: competitorOfferSchema,
    run: compareCompetitorOfferMatrix,
  },
];

const byName = new Map(tools.map(tool => [tool.name, tool]));
const advertisedTools = tools.map(({ name, title, description, schema }) => ({
  name, title, description, annotations: { title, ...annotations },
  inputSchema: z.toJSONSchema(schema, { target: 'draft-7', io: 'input' }),
}));

export function createMarketplaceListingServer() {
  const server = new Server(
    { name: SERVER_NAME, version: SERVER_VERSION },
    { capabilities: { tools: {} } },
  );

  server.setRequestHandler(ListToolsRequestSchema, () => ({ tools: advertisedTools }));
  // Validate tool arguments here so input schema failures also include structuredContent.
  server.setRequestHandler(CallToolRequestSchema, ({ params }) => {
    const tool = byName.get(params.name);
    if (!tool) return toolError(new DomainError('UNKNOWN_TOOL', 'Unknown marketplace listing tool.'));

    const inputs = tool.schema.safeParse(params.arguments ?? {});
    if (!inputs.success) {
      const issue = inputs.error.issues[0];
      const path = issue.path.length ? issue.path.join('.') : 'arguments';
      return toolError(new DomainError('INVALID_INPUT', `${path}: ${issue.message}`));
    }

    try {
      return toolResult(tool.run(inputs.data));
    } catch (error) {
      return toolError(error);
    }
  });

  return server;
}
