# Build and test Wind Comic

For a first contribution use Node.js 22, npm 10 and Git LFS. The unit tests below need no model credentials. For a local demo without building the app, see [Quick start](README.md#quick-start) or [中文试用](README.zh-CN.md#quick-start).

```sh
git lfs install --local
git lfs pull
npm ci
npm test -- tests/creator-guide.test.ts tests/community-health.test.ts
npm run typecheck
```

Run these commands from the repository root after cloning. The focused tests check guide links, feedback forms and the diagnostics API. For a full check use `npm test` and `npm run gate:consumer`. For a production Next.js build run `npm run build`. Keep generated files and private configuration out of commits.

## Run locally

Follow the [deployment guide](docs/DEPLOYMENT.md) for the database, login, local environment and FFmpeg. Keep test projects separate from production data. Start development with `npm run dev`. An instance on the default development port can be checked with

```sh
curl -i http://localhost:3000/api/health
curl -i http://localhost:3000/api/build-info
```

The [OpenAPI description](docs/openapi.yaml) covers these two diagnostics only. HTTP 503 means the database or local signing check failed. A healthy response does not verify model access or render quality. Use the configured host port for Docker.

For a reproducible manual check, import the [sample scene](docs/creator-guide.md), move a character, save and reopen. Compare the framing before and after. Keep real generation off unless you intend to incur provider charges.

## Diagnostics coverage

Run `npm run test:diagnostics` with the development dependencies installed. CI checks the two routes above on Node.js 22 with V8. The minimums are 90% lines, 70% branches and 100% functions for this pair. The full suite runs separately. See `coverage/index.html` after the local check.

## Verify a tagged source bundle

On the upstream repository, open the [Source provenance runs](https://github.com/ChrisChen667788/wind-comic/actions/workflows/source-evidence.yml) for your tag. After a successful run, download the source artifact within 30 days and unpack the outer ZIP. Confirm the tag and commit on the run page. From the directory containing `SHA256SUMS`, run the following with GitHub CLI and replace `TAG` with the exact tag, including the leading v.

```sh
shasum -a 256 -c SHA256SUMS
repo=ChrisChen667788/wind-comic
gh attestation verify source.tar.gz --repo "$repo" --source-ref refs/tags/TAG
gh attestation verify runtime.cdx.json --repo "$repo" --source-ref refs/tags/TAG
gh attestation verify source.tar.gz --repo "$repo" --source-ref refs/tags/TAG --predicate-type https://cyclonedx.org/bom
```

The source archive contains tracked source and LFS pointers. Use Git LFS for media. The CycloneDX inventory describes production npm dependencies from the lockfile. It excludes container OS packages, separately fetched binaries, weights and provider infrastructure. These attestations apply only to the files produced by this workflow. For container verification see [the release checks](docs/RELEASING.md). Review binary licensing separately before redistribution.
