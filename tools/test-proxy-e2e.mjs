// End-to-end test for TokenMeter's real Rust HTTP usage proxy.
//
// Starts `tools/mock-upstream.mjs` and the real `token-meter.exe --proxy-only`
// binary, exercises all 4 protocols x (non-streaming + streaming SSE), error
// passthrough, 404 unknown provider, 502 connect error, header stripping, query
// preservation, key masking, and `stream_options.include_usage` injection, then
// inspects SQLite `requests` rows directly and verifies streaming TTFB < total.

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { startMockUpstream } from './mock-upstream.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const proxyBin = path.join(repoRoot, 'src-tauri', 'target', 'debug', 'token-meter.exe');

async function getUnusedPort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const port = srv.address().port;
      srv.close(() => resolve(port));
    });
  });
}

function startProxyProcess({ configPath, dbPath, pricingPath }) {
  return new Promise((resolve, reject) => {
    if (!fs.existsSync(proxyBin)) {
      reject(new Error(`Proxy binary not found at ${proxyBin}. Run cargo build --offline first.`));
      return;
    }

    const child = spawn(
      proxyBin,
      ['--proxy-only', '--config', configPath, '--db', dbPath, '--pricing', pricingPath, '--port', '0'],
      {
        stdio: ['pipe', 'pipe', 'pipe'],
        env: {
          ...process.env,
          NO_PROXY: '127.0.0.1,localhost',
          no_proxy: '127.0.0.1,localhost',
        },
      },
    );

    let stdoutBuf = '';
    let stderrBuf = '';
    let settled = false;

    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        child.kill();
        reject(new Error(`Timed out waiting for proxy READY.\nstdout: ${stdoutBuf}\nstderr: ${stderrBuf}`));
      }
    }, 10_000);

    child.stdout.on('data', (chunk) => {
      stdoutBuf += chunk.toString('utf8');
      const match = stdoutBuf.match(/READY\s+(\{"port":\d+\})/);
      if (match && !settled) {
        settled = true;
        clearTimeout(timer);
        const info = JSON.parse(match[1]);
        resolve({ child, port: info.port, getStderr: () => stderrBuf });
      }
    });

    child.stderr.on('data', (chunk) => {
      stderrBuf += chunk.toString('utf8');
    });

    child.once('exit', (code) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        reject(new Error(`Proxy exited early with code ${code}.\nstdout: ${stdoutBuf}\nstderr: ${stderrBuf}`));
      }
    });
  });
}

function stopProxyProcess(child) {
  return new Promise((resolve) => {
    if (child.exitCode !== null) {
      resolve();
      return;
    }
    const timer = setTimeout(() => {
      child.kill();
    }, 3000);
    child.once('exit', () => {
      clearTimeout(timer);
      resolve();
    });
    child.stdin.end();
  });
}

/**
 * Low-level HTTP request measuring TTFB (first body chunk) vs total duration.
 */
function timedRequest({ port, method = 'POST', urlPath, headers = {}, body = '' }) {
  return new Promise((resolve, reject) => {
    const start = performance.now();
    let firstByteMs = null;
    const chunks = [];

    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        method,
        path: urlPath,
        headers,
      },
      (res) => {
        res.on('data', (chunk) => {
          if (firstByteMs === null) {
            firstByteMs = performance.now() - start;
          }
          chunks.push(chunk);
        });
        res.on('end', () => {
          const totalMs = performance.now() - start;
          resolve({
            status: res.statusCode,
            headers: res.headers,
            body: Buffer.concat(chunks).toString('utf8'),
            firstByteMs: firstByteMs ?? totalMs,
            totalMs,
          });
        });
        res.on('error', reject);
      },
    );

    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

async function waitForDbRows(dbPath, expectedCount, timeoutMs = 4000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const db = new DatabaseSync(dbPath, { readOnly: true });
    try {
      const row = db.prepare('SELECT COUNT(*) AS cnt FROM requests').get();
      if (row.cnt >= expectedCount) {
        return db.prepare('SELECT * FROM requests ORDER BY id ASC').all();
      }
    } finally {
      db.close();
    }
    await new Promise((r) => setTimeout(r, 50));
  }
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    return db.prepare('SELECT * FROM requests ORDER BY id ASC').all();
  } finally {
    db.close();
  }
}

async function run() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tokenmeter-proxy-e2e-'));
  const configPath = path.join(tmpDir, 'config.json');
  const dbPath = path.join(tmpDir, 'tokenmeter.db');
  const pricingPath = path.join(tmpDir, 'pricing_overrides.json');

  const mock = await startMockUpstream({ port: 0, chunkDelayMs: 80 });
  const deadPort = await getUnusedPort();

  let proxy = null;
  const results = [];
  const check = (name, fn) => {
    fn();
    results.push(name);
    console.log(`  PASS  ${name}`);
  };

  try {
    const config = {
      version: 2,
      proxy: { port: 0, enabled: true },
      providers: [
        {
          id: 'deepseek',
          name: 'DeepSeek Mock',
          baseUrl: mock.baseUrl,
          protocol: 'openai_chat',
          currency: 'CNY',
          injectStreamUsage: true,
        },
        {
          id: 'openai-noinject',
          name: 'OpenAI NoInject Mock',
          baseUrl: mock.baseUrl,
          protocol: 'openai_chat',
          currency: 'USD',
          injectStreamUsage: false,
        },
        {
          id: 'openai-resp',
          name: 'OpenAI Responses Mock',
          baseUrl: mock.baseUrl,
          protocol: 'openai_responses',
          currency: 'USD',
          injectStreamUsage: false,
        },
        {
          id: 'anthropic',
          name: 'Anthropic Mock',
          baseUrl: mock.baseUrl,
          protocol: 'anthropic_messages',
          currency: 'USD',
          injectStreamUsage: false,
        },
        {
          id: 'gemini',
          name: 'Gemini Mock',
          baseUrl: mock.baseUrl,
          protocol: 'gemini',
          currency: 'USD',
          injectStreamUsage: false,
        },
        {
          id: 'dead',
          name: 'Dead Upstream',
          baseUrl: `http://127.0.0.1:${deadPort}`,
          protocol: 'openai_chat',
          currency: 'USD',
          injectStreamUsage: true,
        },
      ],
      budget: { currency: 'CNY' },
      retentionDays: 90,
      balanceRefreshMinutes: 15,
    };

    fs.writeFileSync(configPath, JSON.stringify(config, null, 2));
    // Override pricing for predictable non-zero cost assertions across mock models.
    fs.writeFileSync(
      pricingPath,
      JSON.stringify({
        updatedAt: '2027-01-01',
        rules: [
          {
            provider: 'deepseek',
            pattern: 'deepseek-flash',
            currency: 'CNY',
            input: 2.0,
            input_cache_hit: 0.5,
            output: 8.0,
          },
          {
            provider: 'anthropic',
            pattern: 'claude-*',
            currency: 'USD',
            input: 3.0,
            input_cache_hit: 0.3,
            cache_write: 3.75,
            output: 15.0,
          },
        ],
      }),
    );

    proxy = await startProxyProcess({ configPath, dbPath, pricingPath });
    console.log(`Mock upstream: ${mock.baseUrl}, Proxy: http://127.0.0.1:${proxy.port}`);

    // 1. OpenAI Chat non-streaming + custom headers + query passthrough
    const r1 = await timedRequest({
      port: proxy.port,
      urlPath: '/cline/deepseek/v1/chat/completions?foo=1&bar=hello%20world',
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer sk-deepseek-test-1234',
        connection: 'keep-alive, x-drop-hop',
        'x-drop-hop': 'should-not-arrive',
      },
      body: JSON.stringify({
        model: 'deepseek-flash',
        stream: false,
        messages: [{ role: 'user', content: 'hi' }],
      }),
    });
    check('openai_chat non-streaming + header stripping + query passthrough', () => {
      assert.equal(r1.status, 200);
      assert.equal(r1.headers['x-mock-protocol'], 'openai_chat');
      const req0 = mock.captured.at(-1);
      assert.equal(req0.search, '?foo=1&bar=hello%20world');
      assert.equal(req0.headers.authorization, 'Bearer sk-deepseek-test-1234');
      assert.equal(req0.headers['x-drop-hop'], undefined);
      assert.equal(req0.headers.host, new URL(mock.baseUrl).host);
      assert.equal(req0.body.stream_options, undefined);
    });

    // 2. OpenAI Chat streaming WITH stream_options.include_usage injection (preserving existing field)
    const r2 = await timedRequest({
      port: proxy.port,
      urlPath: '/roo/deepseek/v1/chat/completions',
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer sk-deepseek-stream-abcd',
      },
      body: JSON.stringify({
        model: 'deepseek-flash',
        stream: true,
        stream_options: { custom_flag: true },
        messages: [{ role: 'user', content: 'stream' }],
      }),
    });
    check('openai_chat streaming + include_usage injection + TTFB < total', () => {
      assert.equal(r2.status, 200);
      assert.match(r2.body, /\[DONE\]/);
      assert.equal(mock.captured.at(-1).body.stream_options.include_usage, true);
      assert.equal(mock.captured.at(-1).body.stream_options.custom_flag, true);
      assert.ok(
        r2.firstByteMs < r2.totalMs - 100,
        `expected streaming TTFB (${r2.firstByteMs.toFixed(1)}ms) << total (${r2.totalMs.toFixed(1)}ms)`,
      );
    });

    // 3. OpenAI Chat streaming with injectStreamUsage: false (must NOT inject)
    const r3 = await timedRequest({
      port: proxy.port,
      urlPath: '/aider/openai-noinject/v1/chat/completions',
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer sk-noinject-9999',
      },
      body: JSON.stringify({
        model: 'gpt-4o-mini',
        stream: true,
        messages: [{ role: 'user', content: 'noinject' }],
      }),
    });
    check('openai_chat injectStreamUsage=false leaves body unmutated', () => {
      assert.equal(r3.status, 200);
      assert.equal(mock.captured.at(-1).body.stream_options, undefined);
    });

    // 4. OpenAI Responses non-streaming
    const r4 = await timedRequest({
      port: proxy.port,
      urlPath: '/opencode/openai-resp/v1/responses',
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer sk-resp-1111',
      },
      body: JSON.stringify({ model: 'gpt-4.1', input: 'hello' }),
    });
    check('openai_responses non-streaming', () => {
      assert.equal(r4.status, 200);
      assert.equal(r4.headers['x-mock-protocol'], 'openai_responses');
    });

    // 5. OpenAI Responses streaming
    const r5 = await timedRequest({
      port: proxy.port,
      urlPath: '/opencode/openai-resp/v1/responses',
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer sk-resp-2222',
      },
      body: JSON.stringify({ model: 'gpt-4.1', stream: true, input: 'hello' }),
    });
    check('openai_responses streaming + TTFB < total', () => {
      assert.equal(r5.status, 200);
      assert.match(r5.body, /response\.completed/);
      assert.ok(r5.firstByteMs < r5.totalMs - 100);
    });

    // 6. Anthropic Messages non-streaming
    const r6 = await timedRequest({
      port: proxy.port,
      urlPath: '/zed/anthropic/v1/messages',
      headers: {
        'content-type': 'application/json',
        'x-api-key': 'sk-ant-api03-aaaa',
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: 'claude-sonnet-4-20250514',
        messages: [{ role: 'user', content: 'hi' }],
      }),
    });
    check('anthropic_messages non-streaming + x-api-key passthrough', () => {
      assert.equal(r6.status, 200);
      assert.equal(mock.captured.at(-1).headers['x-api-key'], 'sk-ant-api03-aaaa');
      assert.equal(mock.captured.at(-1).headers['anthropic-version'], '2023-06-01');
    });

    // 7. Anthropic Messages streaming
    const r7 = await timedRequest({
      port: proxy.port,
      urlPath: '/zed/anthropic/v1/messages',
      headers: {
        'content-type': 'application/json',
        'x-api-key': 'sk-ant-api03-bbbb',
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: 'claude-sonnet-4-20250514',
        stream: true,
        messages: [{ role: 'user', content: 'stream' }],
      }),
    });
    check('anthropic_messages streaming + no include_usage + TTFB < total', () => {
      assert.equal(r7.status, 200);
      assert.equal(mock.captured.at(-1).body.stream_options, undefined);
      assert.match(r7.body, /message_delta/);
      assert.ok(r7.firstByteMs < r7.totalMs - 100);
    });

    // 8. Gemini non-streaming (?key= query param)
    const r8 = await timedRequest({
      port: proxy.port,
      urlPath: '/cherry/gemini/v1beta/models/gemini-2.5-flash:generateContent?key=AIzaSyMockKey1234',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ contents: [{ parts: [{ text: 'hi' }] }] }),
    });
    check('gemini non-streaming + ?key= masking', () => {
      assert.equal(r8.status, 200);
      assert.equal(mock.captured.at(-1).search, '?key=AIzaSyMockKey1234');
    });

    // 9. Gemini streaming (x-goog-api-key header)
    const r9 = await timedRequest({
      port: proxy.port,
      urlPath: '/cherry/gemini/v1beta/models/gemini-2.5-pro:streamGenerateContent?alt=sse',
      headers: {
        'content-type': 'application/json',
        'x-goog-api-key': 'AIzaSyHeaderKey5678',
      },
      body: JSON.stringify({ contents: [{ parts: [{ text: 'stream' }] }] }),
    });
    check('gemini streaming + x-goog-api-key + TTFB < total', () => {
      assert.equal(r9.status, 200);
      assert.equal(mock.captured.at(-1).headers['x-goog-api-key'], 'AIzaSyHeaderKey5678');
      assert.ok(r9.firstByteMs < r9.totalMs - 100);
    });

    // 10. Upstream 429 error passthrough
    const r10 = await timedRequest({
      port: proxy.port,
      urlPath: '/cline/deepseek/v1/chat/completions?force_error=429',
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer sk-err-test-4290',
      },
      body: JSON.stringify({ model: 'deepseek-flash', stream: true }),
    });
    check('upstream 429 error passthrough verbatim', () => {
      assert.equal(r10.status, 429);
      assert.equal(r10.headers['x-mock-error'], 'rate-limit');
      const parsed = JSON.parse(r10.body);
      assert.equal(parsed.error.type, 'rate_limit_error');
    });

    // 11. Unknown provider -> 404 JSON (not recorded in requests)
    const r11 = await timedRequest({
      port: proxy.port,
      urlPath: '/cline/nonexistent/v1/chat/completions',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'x' }),
    });
    check('unknown provider returns 404 JSON', () => {
      assert.equal(r11.status, 404);
      const parsed = JSON.parse(r11.body);
      assert.equal(parsed.error.type, 'provider_not_found');
    });

    // 12. Upstream connect error -> 502 JSON (recorded in SQLite)
    const r12 = await timedRequest({
      port: proxy.port,
      urlPath: '/cline/dead/v1/chat/completions',
      headers: {
        'content-type': 'application/json',
        authorization: 'Bearer sk-dead-test-5020',
      },
      body: JSON.stringify({ model: 'dead-model' }),
    });
    check('upstream connect error returns 502 JSON', () => {
      assert.equal(r12.status, 502);
      const parsed = JSON.parse(r12.body);
      assert.equal(parsed.error.type, 'proxy_upstream_error');
    });

    // Wait for all 11 proxied requests (404 unknown provider is not inserted) to land in SQLite.
    const rows = await waitForDbRows(dbPath, 11);
    check('SQLite recorded all 11 proxied requests', () => {
      assert.equal(rows.length, 11, `expected 11 DB rows, got ${rows.length}`);
    });

    const [
      dsNon,
      dsStr,
      noInj,
      respNon,
      respStr,
      antNon,
      antStr,
      gemNon,
      gemStr,
      err429,
      err502,
    ] = rows;

    check('DB row assertions (usage, cache, reasoning, masking, cost, errors)', () => {
      // No raw API keys stored anywhere in DB
      const allKeyMasks = rows.map((r) => r.key_mask).join('|');
      assert.ok(!allKeyMasks.includes('sk-deepseek-test-1234'));
      assert.ok(!allKeyMasks.includes('AIzaSyMockKey1234'));
      assert.ok(!allKeyMasks.includes('AIzaSyHeaderKey5678'));

      // 1. OpenAI chat non-streaming
      assert.equal(dsNon.tool, 'cline');
      assert.equal(dsNon.provider_id, 'deepseek');
      assert.equal(dsNon.model, 'deepseek-flash');
      assert.equal(dsNon.key_mask, 'sk-…1234');
      assert.equal(dsNon.stream, 0);
      assert.equal(dsNon.status, 200);
      assert.equal(dsNon.input, 500);
      assert.equal(dsNon.cached_input, 200);
      assert.equal(dsNon.output, 100);
      assert.equal(dsNon.reasoning, 25);
      // (300 * 2 + 200 * 0.5 + 100 * 8) / 1e6 = 1500 / 1e6 = 0.0015
      assert.ok(Math.abs(dsNon.cost - 0.0015) < 1e-9, `got cost=${dsNon.cost}`);
      assert.equal(dsNon.currency, 'CNY');

      // 2. OpenAI chat streaming (include_usage injected -> usage populated!)
      assert.equal(dsStr.tool, 'roo');
      assert.equal(dsStr.stream, 1);
      assert.equal(dsStr.input, 1000);
      assert.equal(dsStr.cached_input, 400);
      assert.equal(dsStr.output, 200);
      assert.equal(dsStr.reasoning, 50);
      // (600 * 2 + 400 * 0.5 + 200 * 8) / 1e6 = 3000 / 1e6 = 0.003
      assert.ok(Math.abs(dsStr.cost - 0.003) < 1e-9, `got cost=${dsStr.cost}`);

      // 3. OpenAI chat injectStreamUsage=false (no usage chunk sent)
      assert.equal(noInj.provider_id, 'openai-noinject');
      assert.equal(noInj.stream, 1);
      assert.equal(noInj.input, 0);
      assert.equal(noInj.output, 0);

      // 4. OpenAI responses non-streaming
      assert.equal(respNon.protocol, 'openai_responses');
      assert.equal(respNon.input, 800);
      assert.equal(respNon.cached_input, 100);
      assert.equal(respNon.output, 150);
      assert.equal(respNon.reasoning, 30);

      // 5. OpenAI responses streaming
      assert.equal(respStr.protocol, 'openai_responses');
      assert.equal(respStr.stream, 1);
      assert.equal(respStr.input, 1200);
      assert.equal(respStr.cached_input, 300);
      assert.equal(respStr.output, 250);
      assert.equal(respStr.reasoning, 75);

      // 6. Anthropic non-streaming (total input = 300 + 200 + 500 = 1000)
      assert.equal(antNon.protocol, 'anthropic_messages');
      assert.equal(antNon.key_mask, 'sk-…aaaa');
      assert.equal(antNon.input, 1000);
      assert.equal(antNon.cached_input, 500);
      assert.equal(antNon.cache_write, 200);
      assert.equal(antNon.output, 120);
      // (300 * 3 + 500 * 0.3 + 200 * 3.75 + 120 * 15) / 1e6 = (900 + 150 + 750 + 1800) / 1e6 = 0.0036
      assert.ok(Math.abs(antNon.cost - 0.0036) < 1e-9, `got cost=${antNon.cost}`);

      // 7. Anthropic streaming (split message_start + message_delta)
      assert.equal(antStr.protocol, 'anthropic_messages');
      assert.equal(antStr.stream, 1);
      assert.equal(antStr.input, 1000);
      assert.equal(antStr.cached_input, 700);
      assert.equal(antStr.cache_write, 100);
      assert.equal(antStr.output, 180);

      // 8. Gemini non-streaming
      assert.equal(gemNon.protocol, 'gemini');
      assert.equal(gemNon.model, 'gemini-2.5-flash');
      assert.equal(gemNon.key_mask, 'AIz…1234');
      assert.equal(gemNon.input, 400);
      assert.equal(gemNon.cached_input, 100);
      assert.equal(gemNon.output, 120); // 80 candidates + 40 thoughts
      assert.equal(gemNon.reasoning, 40);

      // 9. Gemini streaming
      assert.equal(gemStr.protocol, 'gemini');
      assert.equal(gemStr.model, 'gemini-2.5-pro');
      assert.equal(gemStr.key_mask, 'AIz…5678');
      assert.equal(gemStr.stream, 1);
      assert.equal(gemStr.input, 600);
      assert.equal(gemStr.cached_input, 200);
      assert.equal(gemStr.output, 150); // 90 candidates + 60 thoughts
      assert.equal(gemStr.reasoning, 60);

      // 10. Upstream 429 error
      assert.equal(err429.status, 429);
      assert.match(err429.error, /Rate limit exceeded/);

      // 11. Upstream connect error (502)
      assert.equal(err502.status, 502);
      assert.ok(err502.error && err502.error.length > 0);
    });

    console.log(`\nALL ${results.length} E2E CHECKS PASSED`);
    console.log(
      `Streaming timings: openai_chat ${r2.firstByteMs.toFixed(0)}ms/${r2.totalMs.toFixed(0)}ms, ` +
        `responses ${r5.firstByteMs.toFixed(0)}ms/${r5.totalMs.toFixed(0)}ms, ` +
        `anthropic ${r7.firstByteMs.toFixed(0)}ms/${r7.totalMs.toFixed(0)}ms, ` +
        `gemini ${r9.firstByteMs.toFixed(0)}ms/${r9.totalMs.toFixed(0)}ms`,
    );
  } finally {
    if (proxy) {
      await stopProxyProcess(proxy.child);
    }
    await mock.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

run().catch((err) => {
  console.error('E2E FAILED:', err);
  process.exit(1);
});
