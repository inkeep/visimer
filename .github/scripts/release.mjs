import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { readFileSync, readdirSync } from 'node:fs';
import { checksums, groupVersion, names, output, pack, parseManifest, receiptFiles, receive, sha256 } from './release-artifact.mjs';

const env = process.env;
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();

class LookupUnavailable extends Error {}

function view(name, version, timeout) {
  const spec = `${name}@${version}`;
  const result = spawnSync('npm', ['view', spec, '--json', '--prefer-online'], { encoding: 'utf8', timeout, killSignal: 'SIGKILL' });
  if (result.error) throw result.error;
  assert.equal(result.signal, null, `npm view ${spec} interrupted by ${result.signal}`);
  let data;
  try {
    data = JSON.parse(result.stdout);
  } catch {
    throw new LookupUnavailable(`npm view ${spec} exited ${result.status} without JSON: ${result.stderr.trim().slice(-500)}`);
  }
  if (result.status === 1 && data.error?.code === 'E404') return null;
  if (result.status !== 0) {
    throw new LookupUnavailable(`npm view ${spec} failed: ${[data.error?.code, data.error?.summary].filter(Boolean).join(' ')}`);
  }
  assert.equal(data.name, name);
  assert.equal(data.version, version);
  assert.ok(data.dist && typeof data.dist === 'object', `Missing registry metadata for ${spec}`);
  return data.dist;
}

function remoteTags(version) {
  const refs = new Map();
  for (const line of git('ls-remote', '--tags', 'origin').split('\n').filter(Boolean)) {
    const [, sha, ref] = line.match(/^([a-f0-9]{40})\trefs\/tags\/(.+)$/);
    assert.ok(!refs.has(ref), `Ambiguous remote tag ${ref}`);
    refs.set(ref, sha);
  }
  const targets = new Map();
  for (const name of names) {
    const tag = `${name}@${version}`;
    const object = refs.get(tag);
    const target = refs.get(tag + '^{}');
    if (!object && !target) continue;
    assert.ok(object && target && object !== target,
      `Lightweight or incomplete remote tag ${tag}. A release owner must reconcile it as an annotated tag.`);
    targets.set(tag, target);
  }
  return targets;
}

function checkTagTargets(tags) {
  for (const [tag, sha] of tags) assert.equal(sha, env.GITHUB_SHA, `Conflicting remote tag ${tag}`);
}

const predicate = 'https://slsa.dev/provenance/v1';

function remaining(deadline, subject) {
  const ms = Math.floor(deadline - performance.now());
  assert.ok(ms > 0, `npm propagation exceeded 20 minutes for ${subject}`);
  return ms;
}

async function verified({ name, integrity }, version, deadline) {
  const dist = view(name, version, deadline && remaining(deadline, name));
  if (dist === null) return false;
  assert.equal(dist.integrity, integrity, `Conflicting integrity for ${name}`);
  return verifyProvenance({ name, version, dist, source: env.GITHUB_SHA, deadline });
}

async function verifyProvenance({ name, version, dist, source, deadline }) {
  const { integrity } = dist;
  assert.match(integrity, /^sha512-[A-Za-z0-9+/]{86}==$/, `Invalid integrity for ${name}`);
  if (deadline && !dist.attestations?.provenance) return false;
  assert.equal(dist.attestations?.provenance?.predicateType, predicate, `Invalid provenance for ${name}`);

  const url = `https://registry.npmjs.org/-/npm/v1/attestations/${name.replace('/', '%2f')}@${version}`;
  const unavailable = cause => {
    const reason = cause.cause ? `${cause.message}: ${cause.cause.message}` : cause.message;
    throw new LookupUnavailable(`Attestation lookup failed for ${name} (${url}): ${reason}`, { cause });
  };
  const signal = AbortSignal.timeout(deadline ? remaining(deadline, name) : 60_000);
  const response = await fetch(url, { redirect: 'error', signal }).catch(unavailable);
  if (response.status === 404 || response.status === 429 || response.status >= 500) {
    throw new LookupUnavailable(`Attestation lookup failed for ${name}: HTTP ${response.status}`);
  }
  assert.ok(response.ok, `Attestation lookup failed for ${name}: HTTP ${response.status}`);
  const { attestations } = await response.json().catch(unavailable);
  const bundle = attestations.find(attestation => attestation.predicateType === predicate).bundle;
  const statement = JSON.parse(Buffer.from(bundle.dsseEnvelope.payload, 'base64'));
  assert.equal(statement.predicateType, predicate);
  assert.deepEqual(statement.subject, [{
    name: `pkg:npm/${name.replace('@', '%40')}@${version}`,
    digest: { sha512: Buffer.from(integrity.slice(7), 'base64').toString('hex') },
  }], `Wrong provenance subject for ${name}`);
  const { externalParameters, resolvedDependencies } = statement.predicate.buildDefinition;
  assert.deepEqual(externalParameters.workflow, {
    repository: `https://github.com/${env.GITHUB_REPOSITORY}`, ref: env.GITHUB_REF, path: '.github/workflows/release.yml',
  }, `Unexpected provenance workflow for ${name}`);
  assert.equal(resolvedDependencies[0].digest.gitCommit, source, `Conflicting provenance source for ${name}`);
  return true;
}

async function publish({ directory, version, members }) {
  const missing = [];
  for (const member of members) {
    if (await verified(member, version)) console.log(`Already published ${member.name}@${version}`);
    else missing.push(member);
  }
  checkTagTargets(remoteTags(version));
  for (const member of missing) {
    execFileSync('npm', ['publish', join(directory, member.filename), '--access', 'public', '--provenance', '--ignore-scripts'], { stdio: 'inherit' });
  }
  const deadline = performance.now() + 20 * 60_000;
  const reasons = new Map();
  let pending = members;
  while (pending.length) {
    const waiting = [];
    for (const member of pending) {
      try {
        if (await verified(member, version, deadline)) continue;
        reasons.set(member.name, 'not yet served with provenance');
      } catch (error) {
        if (!(error instanceof LookupUnavailable)) throw error;
        reasons.set(member.name, error.message);
      }
      waiting.push(member);
    }
    pending = waiting;
    if (pending.length) {
      const subject = pending.map(member => `${member.name} (${reasons.get(member.name)})`).join(', ');
      console.log(`Waiting for npm to serve ${version} with provenance for ${subject}`);
      await new Promise(resolve => setTimeout(resolve, Math.min(20_000, remaining(deadline, subject))));
      remaining(deadline, subject);
    }
  }
}

const releaseBot = 'github-actions[bot]';

function pushTags(version) {
  const tags = remoteTags(version);
  checkTagTargets(tags);
  const missing = names.map(name => `${name}@${version}`).filter(tag => !tags.has(tag));
  if (!missing.length) return;
  git('config', 'user.name', releaseBot);
  git('config', 'user.email', '41898282+github-actions[bot]@users.noreply.github.com');
  for (const tag of missing) {
    git('tag', '-a', tag, env.SOURCE_SHA, '-m', `Release ${tag}`);
    assert.equal(git('rev-parse', `refs/tags/${tag}^{}`), env.SOURCE_SHA);
  }
  assert.ok(env.GH_TOKEN, 'Missing GitHub token');
  const basic = Buffer.from(`x-access-token:${env.GH_TOKEN}`).toString('base64');
  try {
    execFileSync('git', ['push', '--atomic', 'origin', ...missing.map(tag => 'refs/tags/' + tag)], {
      stdio: 'inherit',
      env: {
        ...env, GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'http.https://github.com/.extraheader',
        GIT_CONFIG_VALUE_0: `AUTHORIZATION: basic ${basic}`,
      },
    });
  } catch (cause) {
    throw new Error(
      'Tag push failed. If GitHub rejected GITHUB_TOKEN because a .github/workflows/ file changed, ' +
      `push the six annotated tags at ${env.SOURCE_SHA} with a workflow-capable credential, then Re-run failed jobs on this run.`,
      { cause },
    );
  }
}

function ensureTags(version) {
  pushTags(version);
  const remote = remoteTags(version);
  for (const name of names) {
    const ref = `${name}@${version}`;
    assert.equal(remote.get(ref), env.SOURCE_SHA, `Remote read-back failed for ${ref}`);
  }
}

const releases = `repos/${env.GITHUB_REPOSITORY}/releases`;
const api = (...args) => execFileSync('gh', ['api', ...args]);

function readRelease(id, tag, source) {
  assert.ok(Number.isSafeInteger(id) && id > 0, 'Invalid release ID');
  const release = JSON.parse(api(`${releases}/${id}`));
  assert.equal(release.id, id);
  assert.equal(release.tag_name, tag, `Conflicting tag on release ${id}`);
  assert.equal(release.target_commitish, source, `Conflicting target on release ${id}`);
  assert.equal(typeof release.draft, 'boolean');
  return release;
}

function findReleaseId(tag) {
  const query = `map(select(.tag_name == ${JSON.stringify(tag)}) | .id)`;
  const pages = api(releases, '--paginate', '--jq', query).toString().trim().split('\n');
  const ids = pages.flatMap(page => JSON.parse(page));
  assert.ok(ids.length <= 1, `Ambiguous releases for ${tag}`);
  return ids[0];
}

function releaseAsset(release, file) {
  const matches = release.assets.filter(asset => asset.name === file);
  assert.ok(matches.length <= 1, `Ambiguous release asset ${file}`);
  const [asset] = matches;
  if (!asset) return;
  assert.ok(Number.isSafeInteger(asset.id) && asset.id > 0, `Invalid asset ID for ${file}`);
  if (asset.state === 'starter') {
    assert.ok(release.draft && asset.size === 0,
      `Release ${release.id} asset ${asset.id} (${file}) is a starter requiring owner cleanup`);
  }
  return asset;
}

function downloadAsset({ id, name, state, size, digest }) {
  assert.equal(state, 'uploaded', `Incomplete release asset ${name}`);
  const bytes = api(`${releases}/assets/${id}`, '-H', 'Accept: application/octet-stream');
  assert.ok(bytes.length > 0 && bytes.length === size, `Unexpected size for ${name}`);
  assert.equal(digest, 'sha256:' + sha256(bytes), `Unexpected digest for ${name}`);
  return bytes;
}

function pendingUploads(release, directory) {
  const missing = [];
  for (const file of receiptFiles) {
    const asset = releaseAsset(release, file);
    if (!asset || asset.state === 'starter') {
      missing.push({ file, starterId: asset?.id });
      continue;
    }
    const bytes = downloadAsset(asset);
    assert.ok(bytes.equals(readFileSync(join(directory, file))), `Conflicting release asset ${file}`);
  }
  return missing;
}

function reconcileRelease({ directory, version }) {
  const tag = `@visimer/core@${version}`;
  const title = `Visimer v${version}`;
  const marker = `<!-- visimer-release: version=${version} source=${env.SOURCE_SHA} -->`;
  const notes = [
    `Source commit: ${env.SOURCE_SHA}`, '',
    ...names.map(name => `- [${name}@${version}](https://www.npmjs.com/package/${name}/v/${version})`),
    '', marker,
  ].join('\n');
  const fields = ['-f', `tag_name=${tag}`, '-f', `name=${title}`, '-f', `body=${notes}`];
  const readOwnedRelease = id => {
    const release = readRelease(id, tag, env.SOURCE_SHA);
    assert.ok(release.author.login === releaseBot && typeof release.body === 'string' && release.body.includes(marker),
      `Cannot verify ownership of release ${id} for ${tag}. Check the author and Visimer release marker.`);
    return release;
  };
  const existingId = findReleaseId(tag);
  let release = existingId === undefined ? null : readOwnedRelease(existingId);
  let missing = release && pendingUploads(release, directory);
  ensureTags(version);
  if (!release) {
    const { id } = JSON.parse(api(releases, '-X', 'POST', ...fields,
      '-f', `target_commitish=${env.SOURCE_SHA}`, '-F', 'draft=true'));
    release = readOwnedRelease(id);
    assert.equal(release.draft, true, 'Expected a new draft release');
    missing = pendingUploads(release, directory);
  }
  const path = `${releases}/${release.id}`;
  for (const { file, starterId } of missing) {
    if (starterId) api(`${releases}/assets/${starterId}`, '-X', 'DELETE');
    api(`https://uploads.github.com/${path}/assets?name=${file}`, '-X', 'POST',
      '-H', 'Content-Type: application/octet-stream', '--input', join(directory, file));
  }
  let current = readOwnedRelease(release.id);
  assert.equal(current.draft, release.draft, 'Release visibility changed during upload');
  assert.deepEqual(pendingUploads(current, directory), [], 'Missing release assets before publication');
  if (current.draft || current.name !== title || current.body !== notes) {
    api(path, '-X', 'PATCH', ...fields, '-F', 'draft=false', '-f', 'make_latest=legacy');
    current = readOwnedRelease(release.id);
    assert.deepEqual(pendingUploads(current, directory), [], 'Missing published release assets');
  }
  assert.equal(current.draft, false, 'Release was not published');
  assert.equal(current.name, title);
  assert.equal(current.body, notes);
}

async function finalize(release) {
  assert.equal(groupVersion(), release.version);
  for (const member of release.members) {
    assert.ok(await verified(member, release.version), `Missing ${member.name} on npm`);
  }
  reconcileRelease(release);
}

async function alreadyReleased(version, published) {
  const tags = remoteTags(version);
  if (published.size < names.length) {
    checkTagTargets(tags);
    assert.ok(!tags.size || !published.size, 'Incomplete npm release with remote tags');
    for (const [name, dist] of published) {
      await verifyProvenance({ name, version, dist, source: env.GITHUB_SHA });
    }
    return false;
  }
  assert.equal(tags.size, names.length, 'Incomplete set of annotated release tags');
  const targets = new Set(tags.values());
  assert.equal(targets.size, 1, 'Remote release tags point to different commits');
  const [target] = targets;
  assert.equal(git('cat-file', '-t', target), 'commit');
  git('merge-base', '--is-ancestor', target, 'HEAD');
  const tag = `@visimer/core@${version}`;
  const id = findReleaseId(tag);
  assert.notEqual(id, undefined, `Missing GitHub release for ${tag}`);
  const release = readRelease(id, tag, target);
  assert.equal(release.draft, false, `Release ${release.id} is still a draft`);
  const [manifestBytes, sums] = receiptFiles.map(file => {
    const asset = releaseAsset(release, file);
    assert.ok(asset, `Missing ${file} on release ${release.id}`);
    return downloadAsset(asset);
  });
  const manifest = parseManifest(manifestBytes, { version, sourceSha: target });
  assert.equal(sums.toString(), checksums(manifest.members), 'Invalid published SHA256SUMS.txt');
  for (const { name, integrity } of manifest.members) {
    const dist = published.get(name);
    assert.equal(dist.integrity, integrity, `Conflicting integrity for ${name}`);
    await verifyProvenance({ name, version, dist, source: target });
  }
  console.log(`Visimer ${version} is already released at ${target}.`);
  return true;
}

async function plan() {
  if (readdirSync('.changeset').some(name => name.endsWith('.md') && name !== 'README.md')) {
    console.log('Pending changesets, skipping release.');
    return output('should_publish', false);
  }
  const version = groupVersion();
  const published = new Map();
  for (const name of names) {
    const dist = view(name, version);
    if (dist !== null) published.set(name, dist);
  }
  let released;
  try {
    released = await alreadyReleased(version, published);
  } catch (cause) {
    throw new Error(`Cannot verify Visimer ${version}. If an earlier run left this release incomplete, use Re-run failed jobs on the original failed run to retry its publish or finalize job with its immutable artifact, and do not rebuild from HEAD. If the cause below is a transient registry or GitHub error, re-run this job.`, { cause });
  }
  output('version', version);
  output('already_released', released);
  output('should_publish', !released);
}

assert.equal(env.GITHUB_REF, 'refs/heads/main');
assert.equal(env.GITHUB_REPOSITORY, 'inkeep/visimer');
assert.equal(git('rev-parse', 'HEAD'), env.GITHUB_SHA, 'Checkout differs from event SHA');
switch (process.argv[2]) {
  case 'plan': await plan(); break;
  case 'pack': pack(); break;
  case 'publish': await publish(receive()); break;
  case 'finalize': await finalize(receive()); break;
  default: throw new Error('Unknown release step');
}
