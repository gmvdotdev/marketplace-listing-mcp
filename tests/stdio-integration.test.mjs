import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

const bin = fileURLToPath(new URL('../bin/marketplace-listing-mcp.mjs', import.meta.url));
const cases = JSON.parse(readFileSync(new URL('../eval/cases.json', import.meta.url), 'utf8')).cases;
const annotations = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };

test('stdio MCP reports the six tools with JSON schemas and explicit annotations', async t => {
  const client = new Client({ name: 'integration-test', version: '1.0.0' });
  const transport = new StdioClientTransport({ command: process.execPath, args: [bin] });
  t.after(() => client.close());
  await client.connect(transport);
  assert.deepEqual(client.getServerVersion(), { name: 'gmv-marketplace-listing-mcp', version: '1.0.0' });
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map(tool => tool.name), [...new Set(cases.map(entry => entry.tool))]);
  for (const tool of tools) {
    const { title, ...hints } = tool.annotations;
    assert.equal(title, tool.title);
    assert.deepEqual(hints, annotations);
    assert.equal(tool.inputSchema.type, 'object');
    assert.equal(tool.inputSchema.additionalProperties, false);
    assert.ok(Object.keys(tool.inputSchema.properties).length);
  }
});

test('stdio MCP mirrors structured JSON into text across happy paths, invalid inputs and retries', async t => {
  const client = new Client({ name: 'integration-test', version: '1.0.0' });
  t.after(() => client.close());
  await client.connect(new StdioClientTransport({ command: process.execPath, args: [bin] }));
  for (const entry of cases) {
    const params = { name: entry.tool, arguments: entry.arguments };
    const result = await client.callTool(params);
    assert.equal(Boolean(result.isError), Boolean(entry.expectError), entry.id);
    assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent, entry.id);
    assert.deepEqual(await client.callTool(params), result, entry.id);
  }
  const invalid = await client.callTool({ name: 'optimize_amazon_backend_keywords', arguments: { keywords: 1 } });
  assert.equal(invalid.isError, true);
  assert.equal(invalid.structuredContent.error.code, 'INVALID_INPUT');
});

test('CLI supports help and version and exits nonzero for unknown options', () => {
  assert.equal(execFileSync(process.execPath, [bin, '--version'], { encoding: 'utf8' }).trim(), 'gmv-marketplace-listing-mcp v1.0.0');
  const help = execFileSync(process.execPath, [bin, '--help'], { encoding: 'utf8' });
  assert.match(help, /https:\/\/gmv\.dev\/tools\/gmv-marketplace-listing-mcp/);
  assert.match(help, /compare_competitor_offer_matrix/);
  assert.throws(() => execFileSync(process.execPath, [bin, '--bad-flag'], { stdio: 'pipe' }), { status: 2 });
});
