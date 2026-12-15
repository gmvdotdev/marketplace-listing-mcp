#!/usr/bin/env node

import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createMarketplaceListingServer, SERVER_NAME, SERVER_URL, SERVER_VERSION } from '../src/server.mjs';

async function main() {
  const args = process.argv.slice(2);
  if (args.length === 1 && ['-v', '--version'].includes(args[0])) {
    process.stdout.write(`${SERVER_NAME} v${SERVER_VERSION}\n`);
    return;
  }
  if (args.length === 1 && ['-h', '--help'].includes(args[0])) {
    process.stdout.write(`${SERVER_NAME} v${SERVER_VERSION} — offline marketplace listing tools over MCP stdio

Usage:
  ${SERVER_NAME}            Start the server
  ${SERVER_NAME} --version  Print the version
  ${SERVER_NAME} --help     Show this help

Tools:
  optimize_amazon_backend_keywords
  audit_marketplace_compliance
  extract_keyword_root_matrix
  mine_review_voc_csv
  validate_aplus_listing_specs
  compare_competitor_offer_matrix

Documentation and verified traces available at ${SERVER_URL}
`);
    return;
  }
  if (args.length > 0) {
    process.stderr.write(`Unexpected arguments. Run "${SERVER_NAME} --help" for usage.\n`);
    process.exitCode = 2;
    return;
  }

  process.stdout.on('error', error => {
    if (error.code === 'EPIPE') process.exit(0);
    throw error;
  });

  const server = createMarketplaceListingServer();
  await server.connect(new StdioServerTransport());
  const shutdown = () => server.close().finally(() => process.exit(0));
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
}

main().catch(error => {
  process.stderr.write(`[${SERVER_NAME}] ${error.message}\n`);
  process.exitCode = 1;
});
