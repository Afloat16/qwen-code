# Qwen3.8-27B image-input regression

Issue: [18744](https://github.com/QwenLM/qwen-code/issues/18744).

## Expected user behavior

A configured OpenAI-compatible `qwen3.8-27b` provider receives attached images
without requiring a manual modalities override. An explicit
`generationConfig.modalities.image: false` still suppresses them. Existing
text-only Qwen models remain text-only.

The official [base checkpoint](https://huggingface.co/Qwen/Qwen3.8-27B) and
[FP8 checkpoint](https://huggingface.co/Qwen/Qwen3.8-27B-FP8) describe native
image and video input. No PDF or audio capability is inferred.

## Baseline and focused integration plan

The required global-CLI dry run started with `qwen --version`; this environment
has no globally installed `qwen`. Use the collocated package-native HTTP
fixture to isolate the actual request boundary:

```sh
cd packages/core
pnpm exec vitest run src/core/openaiContentGenerator/qwen38-image-input.test.ts --config vitest.config.ts --maxWorkers=1 --minWorkers=1 --coverage.enabled=false
```

The test uses a temporary Qwen home, the real bundled catalog, real
`resolveModelConfig`, Config, content-generator factory, OpenAI SDK and
request converter. A loopback SSE endpoint records the JSON it receives and
returns a deterministic answer. It does not mock the model registry,
modalities table, converter or HTTP transport.

| Case | Expected wire behavior |
| --- | --- |
| Qwen3.8-27B without override | Preserve the exact PNG data URL |
| Explicit image enable | Preserve the exact PNG data URL |
| Explicit image disable | Do not send an image part |
| Qwen3 Coder Plus | Do not send an image part |

The fixture checks that exactly one HTTP request arrived, the model and
streaming flag are correct, and the model response was consumed before it
asserts image preservation. Import/dependency failures do not count as bug
reproduction.

Baseline at `b9f7fe4a9fb02a1d2122bc39bfa0e640e7315620`: one failure and
three passes. The auto-detected case completed its HTTP request but sent no
image part. All three control cases passed. In this limited checkout, the
same package configuration ran with a local Vitest 3.2.7 installation after
the missing locked runtime packages were supplied; the repository-wide
dependency tree was not installed.

An independent rerun confirmed the same baseline. After the narrow fallback
row was added, the independent run passed all 99 tests in the modality and
HTTP suites. Four downstream suites (model resolution, registry, model
configuration, and vision bridge) also passed all 346 tests.

## Additional verification and limits

Run the modality defaults suite for official checkpoint spellings and
near-match rejection, then affected model-resolution/provider tests. The
repository-wide build/typecheck gates and a built-CLI or desktop session
remain separate checks. A local SSE fixture proves client transmission; it
does not measure a real inference engine's image interpretation or exercise
desktop clipboard input.

Full gates were attempted but did not pass in this limited checkout:
`npm run build` could not find `cross-env`, its direct preflight could not
find `patch-package`, and `npm run bundle` stopped at missing
`read-package-up`. The workspace typecheck reported missing dependencies
such as `@agentclientprotocol/sdk`; the CLI compiler exhausted its heap and
the bounded run ended at 60 seconds. These are not successful full-build,
typecheck, or built-CLI verification results.
