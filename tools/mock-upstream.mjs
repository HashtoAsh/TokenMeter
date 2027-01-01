// Zero-dependency mock LLM upstream server for TokenMeter proxy E2E tests.
// Supports:
//   - openai_chat        (POST /v1/chat/completions)
//   - openai_responses   (POST /v1/responses)
//   - anthropic_messages (POST /v1/messages)
//   - gemini             (POST /v1beta/models/:model:generateContent | :streamGenerateContent)
//
// Each request is recorded in memory and inspectable via GET /__mock/requests.
// Reset recorded requests via POST /__mock/reset.
//
// Can be imported (`startMockUpstream`) or run standalone (`node tools/mock-upstream.mjs`).

import http from 'node:http';
import { pathToFileURL } from 'node:url';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function writeSseChunks(res, chunks, delayMs) {
  (async () => {
    for (let i = 0; i < chunks.length; i++) {
      if (i > 0 && delayMs > 0) {
        await sleep(delayMs);
      }
      if (res.writableEnded || res.destroyed) return;
      res.write(chunks[i]);
    }
    if (!res.writableEnded) {
      res.end();
    }
  })().catch(() => {
    if (!res.writableEnded) res.end();
  });
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const parts = [];
    req.on('data', (chunk) => parts.push(chunk));
    req.on('end', () => resolve(Buffer.concat(parts).toString('utf8')));
    req.on('error', reject);
  });
}

export async function startMockUpstream({ port = 0, chunkDelayMs = 80 } = {}) {
  const captured = [];

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url || '/', `http://${req.headers.host || '127.0.0.1'}`);
    const pathname = url.pathname;
    const rawBody = await readBody(req);
    let jsonBody = null;
    if (rawBody) {
      try {
        jsonBody = JSON.parse(rawBody);
      } catch {
        jsonBody = null;
      }
    }

    if (pathname === '/__mock/requests' && req.method === 'GET') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(captured));
      return;
    }

    if (pathname === '/__mock/reset' && req.method === 'POST') {
      captured.length = 0;
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
      return;
    }

    captured.push({
      method: req.method,
      url: req.url,
      pathname,
      search: url.search,
      headers: req.headers,
      body: jsonBody,
      rawBody,
    });

    // Forced error endpoint for passthrough testing
    if (url.searchParams.get('force_error') === '429' || pathname.endsWith('/error-429')) {
      res.writeHead(429, {
        'content-type': 'application/json',
        'x-mock-error': 'rate-limit',
        connection: 'keep-alive',
      });
      res.end(
        JSON.stringify({
          error: {
            message: 'Rate limit exceeded for testing',
            type: 'rate_limit_error',
            code: 'rate_limit',
          },
        }),
      );
      return;
    }

    // 1. OpenAI Chat Completions
    if (pathname.endsWith('/chat/completions')) {
      const model = jsonBody?.model || 'deepseek-flash';
      if (jsonBody?.stream) {
        const includeUsage = jsonBody?.stream_options?.include_usage === true;
        res.writeHead(200, {
          'content-type': 'text/event-stream; charset=utf-8',
          'cache-control': 'no-cache',
          connection: 'keep-alive',
        });
        const chunks = [
          `data: ${JSON.stringify({ id: 'chatcmpl-1', model, choices: [{ index: 0, delta: { role: 'assistant', content: 'Hel' } }] })}\n\n`,
          `data: ${JSON.stringify({ id: 'chatcmpl-1', model, choices: [{ index: 0, delta: { content: 'lo ' } }] })}\n\n`,
          `data: ${JSON.stringify({ id: 'chatcmpl-1', model, choices: [{ index: 0, delta: { content: 'world' } }] })}\n\n`,
        ];
        if (includeUsage) {
          chunks.push(
            `data: ${JSON.stringify({
              id: 'chatcmpl-1',
              model,
              choices: [],
              usage: {
                prompt_tokens: 1000,
                completion_tokens: 200,
                prompt_cache_hit_tokens: 400,
                prompt_cache_miss_tokens: 600,
                completion_tokens_details: { reasoning_tokens: 50 },
              },
            })}\n\n`,
          );
        }
        chunks.push('data: [DONE]\n\n');
        writeSseChunks(res, chunks, chunkDelayMs);
        return;
      }

      res.writeHead(200, {
        'content-type': 'application/json',
        'x-mock-protocol': 'openai_chat',
      });
      res.end(
        JSON.stringify({
          id: 'chatcmpl-nonstream',
          model,
          choices: [{ index: 0, message: { role: 'assistant', content: 'hi' }, finish_reason: 'stop' }],
          usage: {
            prompt_tokens: 500,
            completion_tokens: 100,
            prompt_tokens_details: { cached_tokens: 200 },
            completion_tokens_details: { reasoning_tokens: 25 },
          },
        }),
      );
      return;
    }

    // 2. OpenAI Responses API
    if (pathname.endsWith('/responses')) {
      const model = jsonBody?.model || 'gpt-4.1';
      if (jsonBody?.stream) {
        res.writeHead(200, {
          'content-type': 'text/event-stream; charset=utf-8',
          'cache-control': 'no-cache',
        });
        const chunks = [
          `event: response.created\ndata: ${JSON.stringify({ type: 'response.created', response: { id: 'resp_1', model } })}\n\n`,
          `event: response.output_text.delta\ndata: ${JSON.stringify({ type: 'response.output_text.delta', delta: 'A' })}\n\n`,
          `event: response.output_text.delta\ndata: ${JSON.stringify({ type: 'response.output_text.delta', delta: 'B' })}\n\n`,
          `event: response.completed\ndata: ${JSON.stringify({
            type: 'response.completed',
            response: {
              id: 'resp_1',
              model,
              usage: {
                input_tokens: 1200,
                input_tokens_details: { cached_tokens: 300 },
                output_tokens: 250,
                output_tokens_details: { reasoning_tokens: 75 },
              },
            },
          })}\n\n`,
          'data: [DONE]\n\n',
        ];
        writeSseChunks(res, chunks, chunkDelayMs);
        return;
      }

      res.writeHead(200, {
        'content-type': 'application/json',
        'x-mock-protocol': 'openai_responses',
      });
      res.end(
        JSON.stringify({
          id: 'resp_nonstream',
          model,
          output: [{ type: 'message', content: [{ type: 'output_text', text: 'ok' }] }],
          usage: {
            input_tokens: 800,
            input_tokens_details: { cached_tokens: 100 },
            output_tokens: 150,
            output_tokens_details: { reasoning_tokens: 30 },
          },
        }),
      );
      return;
    }

    // 3. Anthropic Messages API
    if (pathname.endsWith('/messages')) {
      const model = jsonBody?.model || 'claude-sonnet-4-20250514';
      if (jsonBody?.stream) {
        res.writeHead(200, {
          'content-type': 'text/event-stream; charset=utf-8',
          'cache-control': 'no-cache',
        });
        const chunks = [
          `event: message_start\ndata: ${JSON.stringify({
            type: 'message_start',
            message: {
              id: 'msg_1',
              model,
              usage: {
                input_tokens: 200,
                cache_creation_input_tokens: 100,
                cache_read_input_tokens: 700,
                output_tokens: 1,
              },
            },
          })}\n\n`,
          `event: content_block_delta\ndata: ${JSON.stringify({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Hi' } })}\n\n`,
          `event: content_block_delta\ndata: ${JSON.stringify({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: '!' } })}\n\n`,
          `event: message_delta\ndata: ${JSON.stringify({
            type: 'message_delta',
            delta: { stop_reason: 'end_turn' },
            usage: { output_tokens: 180 },
          })}\n\n`,
          `event: message_stop\ndata: ${JSON.stringify({ type: 'message_stop' })}\n\n`,
        ];
        writeSseChunks(res, chunks, chunkDelayMs);
        return;
      }

      res.writeHead(200, {
        'content-type': 'application/json',
        'x-mock-protocol': 'anthropic_messages',
      });
      res.end(
        JSON.stringify({
          id: 'msg_nonstream',
          model,
          content: [{ type: 'text', text: 'hello' }],
          usage: {
            input_tokens: 300,
            cache_creation_input_tokens: 200,
            cache_read_input_tokens: 500,
            output_tokens: 120,
          },
        }),
      );
      return;
    }

    // 4. Gemini GenerateContent / StreamGenerateContent
    const geminiMatch = pathname.match(/\/models\/([^/:]+):(generateContent|streamGenerateContent)$/);
    if (geminiMatch) {
      const model = geminiMatch[1];
      const isStream = geminiMatch[2] === 'streamGenerateContent';
      if (isStream) {
        res.writeHead(200, {
          'content-type': 'text/event-stream; charset=utf-8',
          'cache-control': 'no-cache',
        });
        const chunks = [
          `data: ${JSON.stringify({
            modelVersion: model,
            candidates: [{ content: { parts: [{ text: 'part1 ' }] } }],
            usageMetadata: { promptTokenCount: 600, candidatesTokenCount: 20, thoughtsTokenCount: 10 },
          })}\n\n`,
          `data: ${JSON.stringify({
            modelVersion: model,
            candidates: [{ content: { parts: [{ text: 'part2 ' }] } }],
          })}\n\n`,
          `data: ${JSON.stringify({
            modelVersion: model,
            candidates: [{ content: { parts: [{ text: 'part3' }] } }],
            usageMetadata: {
              promptTokenCount: 600,
              cachedContentTokenCount: 200,
              candidatesTokenCount: 90,
              thoughtsTokenCount: 60,
            },
          })}\n\n`,
        ];
        writeSseChunks(res, chunks, chunkDelayMs);
        return;
      }

      res.writeHead(200, {
        'content-type': 'application/json',
        'x-mock-protocol': 'gemini',
      });
      res.end(
        JSON.stringify({
          modelVersion: model,
          candidates: [{ content: { parts: [{ text: 'ok' }] } }],
          usageMetadata: {
            promptTokenCount: 400,
            cachedContentTokenCount: 100,
            candidatesTokenCount: 80,
            thoughtsTokenCount: 40,
          },
        }),
      );
      return;
    }

    res.writeHead(404, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: { message: `Unhandled mock path: ${pathname}` } }));
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });

  const addr = server.address();
  return {
    port: addr.port,
    baseUrl: `http://127.0.0.1:${addr.port}`,
    captured,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const portArg = Number(process.env.PORT || 0);
  const delayArg = Number(process.env.CHUNK_DELAY_MS || 80);
  const mock = await startMockUpstream({ port: portArg, chunkDelayMs: delayArg });
  console.log(`Mock upstream listening on ${mock.baseUrl} (chunkDelayMs=${delayArg})`);
  const shutdown = async () => {
    await mock.close();
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
