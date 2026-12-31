import { expect, it } from 'vitest';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { parse } from 'yaml';

const merge = parse(readFileSync('.github/workflows/docker-image.yml', 'utf8')).jobs.merge;
const image = 'ghcr.io/example/fixture';
const sha = 'a'.repeat(40);
const digest = 'sha256:' + 'b'.repeat(64);
const step = (name: string) => merge.steps.find((s: { name: string }) => s.name.startsWith(name)).run as string;

it('serializes the manifest jobs by full SHA and keeps semver off latest', () => {
  expect(merge.concurrency.group).toContain('github.sha');
  expect(merge.concurrency['cancel-in-progress']).toBe(false);
  expect(merge.steps.find((s: {id:string})=>s.id==='meta').with.flavor).toBe('latest=false');
});

// Run the workflow's own shell against a local registry double. No credentials, GitHub or Docker.
function publish(flag: string, isTag=false) {
  const dir = mkdtempSync(join(tmpdir(),'wind-index-'));
  try {
    const body = (step('Create manifest list')+'\n'+step('Verify the manifest'))
      .replaceAll('${{ steps.img.outputs.name }}',image)
      .replaceAll('${{ github.sha }}',sha)
      .replaceAll('/tmp/digests/', '"$RUNNER_TEMP"/');
    const fake = [
      'mkdir -p "$RUNNER_TEMP/digest-amd64" "$RUNNER_TEMP/digest-arm64"',
      'echo amd > "$RUNNER_TEMP/digest-amd64/amd64"',
      'echo arm > "$RUNNER_TEMP/digest-arm64/arm64"',
      'gh() { if [[ "$FLAG" == old || -f "$RUNNER_TEMP/moved" ]]; then echo other; else echo "$GITHUB_SHA"; fi; }',
      'sleep() { if [[ "$FLAG" == deniedLate && $1 != 0 ]]; then exit 78; fi; }',
      'docker() {',
      '  if [[ "$FLAG" == deniedLate && $3 == create ]]; then echo "denied: not found" >&2; return 1; fi',
      '  if [[ "$FLAG" == moved && $3 == create && ! -f "$RUNNER_TEMP/moved" ]]; then touch "$RUNNER_TEMP/moved"; echo "layer: not found" >&2; return 1; fi',
      '  if [[ "$FLAG" == lag && $3 == create && ! -f "$RUNNER_TEMP/tried" ]]; then touch "$RUNNER_TEMP/tried"; echo "not found: not found" >&2; return 1; fi',
      '  if [[ "$FLAG" == stale && $4 == *:latest && ! -f "$RUNNER_TEMP/old" ]]; then touch "$RUNNER_TEMP/old"; echo "Digest: previous"; return 0; fi',
      '  if [[ "$FLAG" == lag && $4 == *:sha-* && ! -f "$RUNNER_TEMP/lag" ]]; then touch "$RUNNER_TEMP/lag"; echo "fixture: not found" >&2; return 1; fi',
      '  if [[ "$FLAG" == lag && $4 == *:commit-* && ! -f "$RUNNER_TEMP/index" ]]; then touch "$RUNNER_TEMP/index"; echo "fixture: not found" >&2; return 1; fi',
      '  if [[ "$FLAG" == missing && $4 == *:latest ]]; then echo "fixture: not found" >&2; return 1; fi',
      '  [[ "$1 $2" == "buildx imagetools" ]] || return 2',
      '  if [[ $3 == create ]]; then echo "CREATE $*"; touch "$RUNNER_TEMP/pushed"; return 0; fi',
      '  if [[ $4 == *:commit-* && ! -f "$RUNNER_TEMP/pushed" ]]; then',
      '    if [[ "$FLAG" == denied ]]; then echo denied >&2; return 1; fi',
      '    if [[ "$FLAG" == new ]]; then echo "fixture: not found" >&2; return 1; fi',
      '  fi',
      '  if [[ "${5:-}" == --raw ]]; then echo "$INDEX"; return 0; fi',
      '  if [[ "$FLAG" == mismatch && $4 == *:sha-* ]]; then echo "Digest: wrong"; else echo "Digest: $DIGEST"; fi',
      '}',
    ].join('\n');
    const script=fake+'\n'+body;
    const index = {manifests:(flag==='partial'?['amd64']:['amd64','arm64']).map(architecture=>({platform:{os:'linux',architecture}}))};
    const result=spawnSync('bash',['-c',script],{encoding:'utf8',timeout:5000,env:{
      PATH:process.env.PATH, GITHUB_SHA:sha, GITHUB_REPOSITORY:'example/fixture', RUNNER_TEMP:dir,
      GITHUB_REF:isTag?'refs/tags/v1.0.0':'refs/heads/main', FLAG:flag, DIGEST:digest,
      IMAGE_TAGS:[image+':sha-aaaaaaa',image+':latest',...(isTag?[image+':1.0.0']:[])].join('\n'),
      INDEX:JSON.stringify(index),
    }});
    return { error:result.stderr, status:result.status, created:result.stdout?.split('\n').filter(line=>line.startsWith('CREATE ')) ?? [] };
  } finally { rmSync(dir,{force:true,recursive:true}); }
}

it.each([true,false])('first job publishes a dual-platform index and second copies the exact source, tag first %s',tagFirst=>{
  const first=publish('new',tagFirst);
  const second=publish('existing',!tagFirst);
  expect(first.status, first.error).toBe(0);
  expect(second.status, second.error).toBe(0);
  expect(first.created).toHaveLength(2);
  expect(first.created[0]).toContain(':commit-'+sha);
  expect(second.created).toHaveLength(1);
  for (const run of [first,second]) expect(run.created.at(-1)).toContain(image+'@'+digest);
  const [tag,main]=tagFirst?[first,second]:[second,first];
  expect(tag.created.at(-1)).toContain(':1.0.0');
  expect(tag.created.at(-1)).not.toContain(':latest');
  expect(main.created.at(-1)).toContain(':latest');
});

it.each(['denied','partial'])('refuses to publish on %s',flag=>{
  const result=publish(flag);
  expect(result.status).not.toBe(0);
  expect(result.created).toEqual([]);
});
it('fails when an alias diverges and never moves latest from an old run',()=>{
  expect(publish('mismatch').status).not.toBe(0);
  const old=publish('old');
  expect(old.status).toBe(0);
  expect(old.created[0]).not.toContain(':latest');
});

it.each(['lag','stale'])('rechecks delayed registry visibility without replacing the commit index (%s)',flag=>{
  const result=publish(flag);
  expect(result.status,result.error).toBe(0);
  expect(result.created).toHaveLength(1);
  expect(result.created[0]).not.toContain(':commit-');
  expect(result.created[0]).toContain(image+'@'+digest);
});

it('keeps the job red when the registry never exposes the published alias',()=>{
  expect(publish('missing').status).toBe(1);
});

it.each(['deniedLate','moved'])('never retries a denied write or moves latest after main advances (%s)',flag=>{
  const result=publish(flag);
  expect(result.status).toBe(1);
  expect(result.created).toEqual([]);
});
