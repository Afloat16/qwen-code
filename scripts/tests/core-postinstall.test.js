/**
 * @license
 * Copyright 2026 Qwen Team
 * SPDX-License-Identifier: Apache-2.0
 */

import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const postinstall = fileURLToPath(
  new URL('../../packages/core/scripts/postinstall.js', import.meta.url),
);

describe('core postinstall quarantine cleanup', () => {
  it.skipIf(process.platform === 'win32').each([
    { platform: 'darwin', xattrStatus: 0 },
    { platform: 'darwin', xattrStatus: 1 },
    { platform: 'linux', xattrStatus: 0 },
  ])(
    'passes literal paths on $platform and tolerates xattr status $xattrStatus',
    ({ platform, xattrStatus }) => {
      const temp = mkdtempSync(path.join(tmpdir(), 'qwen-core-postinstall-'));
      try {
        const packageRoot = path.join(
          temp,
          'install "quoted" $(printf substituted) `printf backtick`',
        );
        const script = path.join(packageRoot, 'scripts', 'postinstall.mjs');
        mkdirSync(path.dirname(script), { recursive: true });
        copyFileSync(postinstall, script);
        const binaries = [
          path.join(packageRoot, 'vendor', 'ripgrep', `x64-${platform}`, 'rg'),
          path.join(
            packageRoot,
            'vendor',
            'session-scan',
            `x64-${platform}`,
            'qwen-session-scan',
          ),
        ];
        for (const binary of binaries) {
          mkdirSync(path.dirname(binary), { recursive: true });
          writeFileSync(binary, 'fixture');
          chmodSync(binary, 0o644);
        }

        const preload = path.join(temp, 'platform.mjs');
        writeFileSync(
          preload,
          `Object.defineProperty(process, 'platform', { value: ${JSON.stringify(platform)} });\n` +
            "Object.defineProperty(process, 'arch', { value: 'x64' });\n",
        );
        const binDir = path.join(temp, 'bin');
        mkdirSync(binDir);
        const callsFile = path.join(temp, 'xattr-calls.jsonl');
        const xattr = path.join(binDir, 'xattr');
        writeFileSync(
          xattr,
          '#!/usr/bin/env node\n' +
            "require('node:fs').appendFileSync(process.env.QWEN_TEST_XATTR_CALLS, JSON.stringify(process.argv.slice(2)) + '\\n');\n" +
            'process.exit(Number(process.env.QWEN_TEST_XATTR_STATUS));\n',
        );
        chmodSync(xattr, 0o755);

        const result = spawnSync(
          process.execPath,
          ['--import', preload, script],
          {
            encoding: 'utf8',
            timeout: 10_000,
            env: {
              ...process.env,
              PATH: `${binDir}${path.delimiter}${process.env.PATH ?? ''}`,
              QWEN_TEST_XATTR_CALLS: callsFile,
              QWEN_TEST_XATTR_STATUS: String(xattrStatus),
            },
          },
        );
        expect(result.error).toBeUndefined();
        expect(result.status, result.stderr).toBe(0);
        expect(binaries.map((binary) => statSync(binary).mode & 0o777)).toEqual(
          [0o755, 0o755],
        );
        const calls = existsSync(callsFile)
          ? readFileSync(callsFile, 'utf8').trim().split('\n').map(JSON.parse)
          : [];
        expect(calls).toEqual(
          platform === 'darwin'
            ? binaries.map((binary) => ['-d', 'com.apple.quarantine', binary])
            : [],
        );
      } finally {
        rmSync(temp, { force: true, recursive: true });
      }
    },
  );
});
