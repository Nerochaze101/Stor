import crypto from 'node:crypto';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';

interface AssetSummary {
  id: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  chunkCount: number;
  category: string;
  tags: string[];
  description: string;
  sha256: string;
}

interface ListAssetsResponse {
  assets: AssetSummary[];
  nextCursor?: string;
}

interface AssetInfoResponse extends AssetSummary {
  createdAt: string;
}

interface GetChunkResponse {
  id: string;
  index: number;
  chunkCount: number;
  base64: string;
}

function resolveMcpUrl(): URL {
  const argUrl = process.argv[2];
  const envUrl = process.env.MCP_URL;
  const base = argUrl || envUrl || `http://localhost:${process.env.PORT || 3000}/mcp`;
  const secret = (process.env.MCP_SECRET ?? '').trim();

  if (secret && base.endsWith('/mcp')) {
    return new URL(`${base}/${secret}`);
  }
  return new URL(base);
}

function extractJsonText(result: unknown): string {
  const content = (result as { content?: Array<{ type: string; text?: string }> })?.content;
  if (!Array.isArray(content) || content.length === 0 || content[0]?.type !== 'text' || typeof content[0].text !== 'string') {
    throw new Error(`Unexpected MCP tool response: ${JSON.stringify(result)}`);
  }
  return content[0].text;
}

async function main(): Promise<void> {
  const mcpUrl = resolveMcpUrl();
  console.log(`Connecting to MCP server at ${mcpUrl.origin}${mcpUrl.pathname}...`);

  const client = new Client({
    name: 'asset-store-test-client',
    version: '1.0.0',
  });

  const transport = new StreamableHTTPClientTransport(mcpUrl);
  await client.connect(transport);

  try {
    const toolsResult = await client.listTools();
    console.log(
      'Available tools:',
      toolsResult.tools.map((t) => t.name).join(', ')
    );

    const listResult = await client.callTool({
      name: 'list_assets',
      arguments: { limit: 50 },
    });

    if (listResult.isError) {
      throw new Error(`list_assets returned error: ${extractJsonText(listResult)}`);
    }

    const listPayload = JSON.parse(extractJsonText(listResult)) as ListAssetsResponse;
    console.log(`Found ${listPayload.assets.length} asset(s).`);

    if (listPayload.assets.length === 0) {
      throw new Error(
        'No assets found in store. Upload at least one file via /admin before running this verification script.'
      );
    }

    const targetId = process.env.ASSET_ID?.trim() || listPayload.assets[0].id;
    const infoResult = await client.callTool({
      name: 'get_asset_info',
      arguments: { id: targetId },
    });

    if (infoResult.isError) {
      throw new Error(`get_asset_info returned error: ${extractJsonText(infoResult)}`);
    }

    const info = JSON.parse(extractJsonText(infoResult)) as AssetInfoResponse;
    const chunkCount = info.chunkCount || Math.max(1, Math.ceil(info.sizeBytes / 786432));
    console.log(
      `Verifying "${info.filename}" (id=${info.id}, size=${info.sizeBytes} bytes, chunks=${chunkCount}, expected sha256=${info.sha256})`
    );

    const buffers: Buffer[] = [];
    for (let i = 0; i < chunkCount; i++) {
      const chunkResult = await client.callTool({
        name: 'get_chunk',
        arguments: { id: info.id, index: i },
      });

      if (chunkResult.isError) {
        throw new Error(`get_chunk(${info.id}, ${i}) failed: ${extractJsonText(chunkResult)}`);
      }

      const chunk = JSON.parse(extractJsonText(chunkResult)) as GetChunkResponse;
      if (chunk.index !== i || chunk.id !== info.id) {
        throw new Error(`Chunk metadata mismatch at index ${i}: ${JSON.stringify(chunk)}`);
      }

      const buf = Buffer.from(chunk.base64, 'base64');
      buffers.push(buf);
      console.log(`  Fetched chunk ${i + 1}/${chunkCount} (${buf.length} raw bytes, ${chunk.base64.length} base64 chars)`);
    }

    const reassembled = Buffer.concat(buffers);
    if (reassembled.length !== info.sizeBytes) {
      throw new Error(`Byte length mismatch: got ${reassembled.length}, expected ${info.sizeBytes}`);
    }

    const actualSha256 = crypto.createHash('sha256').update(reassembled).digest('hex');
    if (actualSha256 !== info.sha256) {
      throw new Error(`SHA-256 mismatch: got ${actualSha256}, expected ${info.sha256}`);
    }

    console.log(`SUCCESS: Reassembled ${reassembled.length} bytes and verified SHA-256 (${actualSha256}).`);
  } finally {
    await transport.close().catch(() => {});
    await client.close().catch(() => {});
  }
}

main().catch((err) => {
  console.error('Test failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
