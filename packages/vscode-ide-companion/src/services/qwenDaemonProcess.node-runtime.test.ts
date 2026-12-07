/**
 * @license
 * Copyright 2026 Qwen Team
 * SPDX-License-Identifier: Apache-2.0
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';

const childClosures = vi.hoisted(() => [] as Array<Promise<void>>);
vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:child_process')>();
  return {
    ...actual,
    spawn: (...args: Parameters<typeof actual.spawn>) => {
      const child = actual.spawn(...args);
      childClosures.push(
        new Promise((resolve) => child.once('close', resolve)),
      );
      return child;
    },
  };
});

import { QwenDaemonProcess } from './qwenDaemonProcess.js';
import { resetCliNodeExecutableForTesting } from '../utils/nodeRuntime.js';

describe.skipIf(process.platform !== 'linux')(
  'issue 19330: spawn-cwd shim selection',
  () => {
    let root: string;
    let oldWorkspace: string;
    let newWorkspace: string;
    let entry: string;
    let daemon: QwenDaemonProcess;
    const electron = process.versions['electron'];

    beforeEach(() => {
      root = mkdtempSync(path.join(tmpdir(), 'qwen-node-cwd-'));
      oldWorkspace = path.join(root, 'old-workspace');
      newWorkspace = path.join(root, 'new-workspace');
      const shimDir = path.join(root, 'shims');
      const safeDir = path.join(root, 'safe');
      for (const dir of [oldWorkspace, newWorkspace, shimDir, safeDir]) {
        mkdirSync(dir);
      }
      writeFileSync(path.join(oldWorkspace, '.node-version'), 'v18.20.0\n');
      writeFileSync(path.join(newWorkspace, '.node-version'), 'v24.15.0\n');
      const quotedNode = `'${process.execPath.replaceAll("'", "'\\''")}'`;
      writeFileSync(
        path.join(shimDir, 'node'),
        `#!/bin/sh
version=v24.15.0
if [ -f .node-version ]; then IFS= read -r version < .node-version; fi
if [ "$1" = --version ]; then printf '%s\\n' "$version"; exit 0; fi
if [ "$version" = v18.20.0 ]; then
  printf 'selected runtime v18.20.0: CLI requires Node >=22\\n' >&2
  exit 18
fi
exec ${quotedNode} "$@"
`,
        { mode: 0o755 },
      );
      writeFileSync(
        path.join(safeDir, 'node'),
        `#!/bin/sh
exec ${quotedNode} "$@"
`,
        { mode: 0o755 },
      );
      entry = path.join(root, 'cli.cjs');
      writeFileSync(
        entry,
        "console.log('qwen serve listening on http://127.0.0.1:4101');\n",
      );
      vi.stubEnv('PATH', `${shimDir}:${safeDir}`);
      process.versions['electron'] = '33.2.0';
      resetCliNodeExecutableForTesting();
      daemon = new QwenDaemonProcess();
    });

    afterEach(async () => {
      daemon.dispose();
      await Promise.all(childClosures.splice(0));
      resetCliNodeExecutableForTesting();
      if (electron === undefined) delete process.versions['electron'];
      else process.versions['electron'] = electron;
      vi.unstubAllEnvs();
      rmSync(root, { recursive: true, force: true });
    });

    it('starts a workspace whose shim selects a supported runtime', async () => {
      await expect(daemon.start(entry, newWorkspace)).resolves.toMatchObject({
        baseUrl: 'http://127.0.0.1:4101',
      });
    });

    it('does not approve a host-compatible shim that is too old in the workspace', async () => {
      await expect(daemon.start(entry, oldWorkspace)).resolves.toMatchObject({
        baseUrl: 'http://127.0.0.1:4101',
      });
    });

    it('rechecks the runtime after moving from a supported to an old pinned workspace', async () => {
      await daemon.start(entry, newWorkspace);
      await expect(daemon.start(entry, oldWorkspace)).resolves.toMatchObject({
        baseUrl: 'http://127.0.0.1:4101',
      });
    });
  },
);
