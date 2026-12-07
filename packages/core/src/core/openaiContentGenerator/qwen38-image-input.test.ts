/**
 * @license
 * Copyright 2026 Qwen Team
 * SPDX-License-Identifier: Apache-2.0
 */

import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Config } from '../../config/config.js';
import { resolveModelConfig } from '../../models/modelConfigResolver.js';
import { invalidateModelCatalog } from '../../models/model-catalog.js';
import {
  AuthType,
  createContentGenerator,
  type InputModalities,
} from '../contentGenerator.js';

const IMAGE_DATA =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a7X8AAAAASUVORK5CYII=';

type WirePart = {
  type: string;
  text?: string;
  image_url?: { url: string };
};
type WireRequest = {
  model: string;
  stream: boolean;
  messages: Array<{ role: string; content: string | WirePart[] }>;
};

let server: Server | undefined;
let fixture: string;
let baseUrl: string;
let config: Config | undefined;
let requests: WireRequest[];

beforeEach(async () => {
  fixture = await mkdtemp(path.join(os.tmpdir(), 'qwen38-image-input-'));
  vi.stubEnv('QWEN_HOME', path.join(fixture, 'home'));
  vi.stubEnv('QWEN_RUNTIME_DIR', path.join(fixture, 'runtime'));
  // Use the real bundled catalog without a host's refreshed model cache.
  vi.stubEnv('QWEN_CODE_MODELS_DEV', '');
  invalidateModelCatalog();
  requests = [];
  server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      const body = JSON.parse(Buffer.concat(chunks).toString()) as WireRequest;
      requests.push(body);
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.end(
        `data: ${JSON.stringify({
          id: 'chatcmpl-image-fixture',
          object: 'chat.completion.chunk',
          created: 1,
          model: body.model,
          choices: [
            {
              index: 0,
              delta: { role: 'assistant', content: 'fixture-response' },
              finish_reason: 'stop',
            },
          ],
        })}\n\ndata: [DONE]\n\n`,
      );
    });
  });
  await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
});

afterEach(async () => {
  await config?.shutdown();
  config = undefined;
  if (server) {
    const activeServer = server;
    server = undefined;
    await new Promise<void>((resolve, reject) => {
      activeServer.close((error) => (error ? reject(error) : resolve()));
      activeServer.closeAllConnections();
    });
  }
  vi.unstubAllEnvs();
  invalidateModelCatalog();
  await rm(fixture, { recursive: true, force: true });
});

it.each<{
  label: string;
  model: string;
  modalities?: InputModalities;
  sendsImage: boolean;
}>([
  { label: 'auto-detected', model: 'qwen3.8-27b', sendsImage: true },
  {
    label: 'explicitly enabled',
    model: 'qwen3.8-27b',
    modalities: { image: true },
    sendsImage: true,
  },
  {
    label: 'explicitly disabled',
    model: 'qwen3.8-27b',
    modalities: { image: false },
    sendsImage: false,
  },
  { label: 'text-only model', model: 'qwen3-coder-plus', sendsImage: false },
])(
  'preserves $label image handling on the actual OpenAI wire',
  async ({ model, modalities, sendsImage }) => {
    const resolved = resolveModelConfig({
      authType: AuthType.USE_OPENAI,
      cli: {},
      settings: {},
      env: { LOCAL_DUMMY_KEY: 'fixture-key' },
      modelProvider: {
        id: model,
        name: model,
        baseUrl,
        envKey: 'LOCAL_DUMMY_KEY',
        ...(modalities && { generationConfig: { modalities } }),
      },
    });
    config = new Config({
      sessionId: 'qwen38-image-fixture',
      cwd: fixture,
      targetDir: fixture,
      model,
      debugMode: false,
      usageStatisticsEnabled: false,
      chatRecording: false,
    });
    const generator = await createContentGenerator(resolved.config, config);
    const stream = await generator.generateContentStream(
      {
        model,
        contents: [
          {
            role: 'user',
            parts: [
              { text: 'Describe this image.' },
              { inlineData: { mimeType: 'image/png', data: IMAGE_DATA } },
            ],
          },
        ],
      },
      'image-input-fixture',
    );
    let response = '';
    for await (const chunk of stream) {
      response +=
        chunk.candidates?.[0]?.content?.parts
          ?.map((part) => part.text ?? '')
          .join('') ?? '';
    }
    expect(response).toBe('fixture-response');
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({ model, stream: true });
    const content = requests[0].messages.find(
      (message) => message.role === 'user',
    )?.content;
    const imageParts = Array.isArray(content)
      ? content.filter((part) => part.type === 'image_url')
      : [];
    expect(imageParts).toEqual(
      sendsImage
        ? [
            {
              type: 'image_url',
              image_url: { url: `data:image/png;base64,${IMAGE_DATA}` },
            },
          ]
        : [],
    );
  },
);
