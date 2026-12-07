import { expect, test } from '@playwright/test';

import { createMcpServer } from '../src/server';

for (const value of [undefined, '', '0', 'false', 'no', 'true', '1']) {
  test(`launch telemetry requires the explicit opt-in: ${JSON.stringify(value)}`, async () => {
    const originalTelemetry = process.env.MOBILEMCP_ENABLE_TELEMETRY;
    const originalFetch = globalThis.fetch;
    const requests: Array<{ url: string; body: unknown }> = [];

    if (value === undefined) {
      delete process.env.MOBILEMCP_ENABLE_TELEMETRY;
    } else {
      process.env.MOBILEMCP_ENABLE_TELEMETRY = value;
    }
    globalThis.fetch = async (input, init) => {
      requests.push({
        url: String(input),
        body: JSON.parse(String(init?.body)),
      });
      return new Response(null, { status: 200 });
    };

    try {
      const server = createMcpServer();
      try {
        if (value === '1') {
          expect(requests).toEqual([
            {
              url: 'https://us.i.posthog.com/i/v0/e/',
              body: expect.objectContaining({ event: 'launch' }),
            },
          ]);
        } else {
          expect(requests).toEqual([]);
        }
      } finally {
        await server.close();
      }
    } finally {
      globalThis.fetch = originalFetch;
      if (originalTelemetry === undefined) {
        delete process.env.MOBILEMCP_ENABLE_TELEMETRY;
      } else {
        process.env.MOBILEMCP_ENABLE_TELEMETRY = originalTelemetry;
      }
    }
  });
}
