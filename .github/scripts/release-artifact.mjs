import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, closeSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const env = process.env;
const packages = ['core', 'dom', 'codemirror', 'monaco', 'react', 'tiptap'];
export const names = packages.map(pkg => '@visimer/' + pkg);

export function output(key, value) {
  appendFileSync(env.GITHUB_OUTPUT, `${key}=${value}\n`);
}

const versionPattern = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

export function groupVersion() {
  const { fixed } = JSON.parse(readFileSync('.changeset/config.json'));
  assert.equal(fixed.length, 1, 'Expected one fixed group');
  assert.deepEqual(fixed[0].sort(), names.toSorted(), 'Unexpected fixed group');
  const members = packages.map(pkg => JSON.parse(readFileSync(`packages/${pkg}/package.json`)));
  const version = members[0].version;
  assert.match(version, versionPattern);
  for (const [index, member] of members.entries()) {
    assert.equal(member.name, names[index]);
    assert.ok(!member.private, `Private package ${member.name}`);
    assert.equal(member.version, version, `Unexpected version for ${member.name}`);
  }
  return version;
}

const manifestFile = 'release-manifest.json';
const checksumsFile = 'SHA256SUMS.txt';
export const receiptFiles = [manifestFile, checksumsFile];
export const sha256 = data => createHash('sha256').update(data).digest('hex');
const filename = (pkg, version) => `visimer-${pkg}-${version}.tgz`;

const dependencyFields = [
  'dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies',
  'bundledDependencies', 'overrides', 'resolutions', 'publishConfig',
];

function hasWorkspaceReference(value) {
  if (typeof value === 'string') return value.startsWith('workspace:');
  return value !== null && typeof value === 'object' && Object.values(value).some(hasWorkspaceReference);
}

const packedPath = target => 'package/' + target.replace(/^\.\//, '');

function exportTargets(entry, name) {
  if (typeof entry === 'string') return [entry];
  const targets = Object.values(entry);
  assert.ok(targets.length, `Empty exports in ${name}`);
  return targets.flatMap(target => exportTargets(target, name));
}

function resolvesOneSubpath(files, targets) {
  const pattern = targets.find(target => target.includes('*'));
  if (!pattern) return targets.every(target => files.includes(packedPath(target)));
  const [head, ...parts] = packedPath(pattern).split('*');
  const matcher = new RegExp('^' + RegExp.escape(head) + parts.map((part, index) => (index ? '\\1' : '(.+)') + RegExp.escape(part)).join('') + '$');
  return files.some(file => {
    const subpath = matcher.exec(file)?.[1];
    return subpath !== undefined && targets.every(target => files.includes(packedPath(target.replaceAll('*', subpath))));
  });
}

function checkArchive(path, name, version) {
  const files = execFileSync('tar', ['-tzf', path], { encoding: 'utf8' }).trimEnd().split('\n');
  const details = execFileSync('tar', ['-tvzf', path], { encoding: 'utf8' }).trimEnd().split('\n');
  assert.equal(files.length, details.length);
  assert.equal(new Set(files).size, files.length, `Duplicate entries in ${name}`);
  for (const [index, file] of files.entries()) {
    assert.ok(file.startsWith('package/') && !file.split('/').includes('..') && !file.includes('\\'), `Unexpected path in ${name}`);
    assert.ok(details[index].startsWith(file.endsWith('/') ? 'd' : '-'), `Unexpected file type in ${name}`);
  }
  const text = execFileSync('tar', ['-xOzf', path, 'package/package.json'], { encoding: 'utf8' });
  const pkg = JSON.parse(text);
  assert.equal(pkg.name, name, `Unexpected package in ${path}`);
  assert.equal(pkg.version, version, `Unexpected version in ${path}`);
  assert.equal(pkg.repository.url, `git+https://github.com/${env.GITHUB_REPOSITORY}.git`);
  for (const field of dependencyFields) {
    assert.ok(!hasWorkspaceReference(pkg[field]), `Unresolved workspace: reference in ${name} ${field}`);
  }
  assert.deepEqual(pkg.publishConfig, { access: 'public' }, `Unexpected publishConfig for ${name}`);
  const packedFiles = files.filter(file => !file.endsWith('/'));
  const checkEntry = (entry, key = '') => {
    const targets = exportTargets(entry, name);
    if (key.includes('*')) {
      assert.ok(resolvesOneSubpath(packedFiles, targets), `Missing entry point ${key} in ${name}`);
    } else {
      for (const target of targets) assert.ok(packedFiles.includes(packedPath(target)), `Missing entry point ${target} in ${name}`);
    }
  };
  assert.equal(typeof pkg.main, 'string');
  assert.equal(typeof pkg.types, 'string');
  checkEntry(pkg.main);
  checkEntry(pkg.types);
  const { exports } = pkg;
  if (exports && typeof exports === 'object' && Object.keys(exports).some(key => key.startsWith('.'))) {
    for (const [key, target] of Object.entries(exports)) checkEntry(target, key);
  } else {
    checkEntry(exports);
  }
}

function members(directory, version) {
  return packages.map((pkg, index) => {
    const file = filename(pkg, version);
    const path = join(directory, file);
    assert.ok(lstatSync(path).isFile(), `Expected regular file ${file}`);
    const data = readFileSync(path);
    assert.ok(data.length, `Empty archive ${file}`);
    return {
      name: names[index], filename: file, bytes: data.length, sha256: sha256(data),
      integrity: 'sha512-' + createHash('sha512').update(data).digest('base64'),
    };
  });
}

export function checksums(group) {
  return group.map(member => `${member.sha256}  ${member.filename}\n`).join('');
}

export function parseManifest(bytes, { version, sourceSha }) {
  const manifest = JSON.parse(bytes);
  const identity = { schemaVersion: 1, repository: env.GITHUB_REPOSITORY, sourceSha, version };
  for (const [key, value] of Object.entries(identity)) assert.equal(manifest[key], value, `Wrong ${key}`);
  assert.match(manifest.runId, /^[1-9]\d*$/, 'Invalid runId');
  assert.match(manifest.producingAttempt, /^[1-9]\d*$/, 'Invalid producingAttempt');
  assert.ok(Array.isArray(manifest.members) && manifest.members.length === names.length, 'Invalid release members');
  for (const [index, member] of manifest.members.entries()) {
    assert.equal(member.name, names[index], 'Wrong release member');
    assert.equal(member.filename, filename(packages[index], version), 'Wrong archive name');
    assert.ok(Number.isSafeInteger(member.bytes) && member.bytes > 0, 'Invalid archive bytes');
    assert.match(member.sha256, /^[a-f0-9]{64}$/, 'Invalid archive sha256');
    assert.match(member.integrity, /^sha512-[A-Za-z0-9+/]{86}==$/, 'Invalid archive integrity');
  }
  return manifest;
}

export function pack() {
  const version = groupVersion();
  assert.equal(version, env.RELEASE_VERSION);
  const directory = join(env.RUNNER_TEMP, 'release');
  mkdirSync(directory);
  for (const pkg of packages) {
    execFileSync('pnpm', ['pack', '--pack-destination', directory], { cwd: join('packages', pkg), stdio: 'inherit' });
  }
  const group = members(directory, version);
  assert.deepEqual(readdirSync(directory).sort(), group.map(member => member.filename).sort());
  for (const member of group) checkArchive(join(directory, member.filename), member.name, version);
  const manifest = {
    schemaVersion: 1, repository: env.GITHUB_REPOSITORY, sourceSha: env.GITHUB_SHA,
    runId: env.GITHUB_RUN_ID, producingAttempt: env.GITHUB_RUN_ATTEMPT, version, members: group,
  };
  const text = JSON.stringify(manifest, null, 2) + '\n';
  writeFileSync(join(directory, manifestFile), text);
  writeFileSync(join(directory, checksumsFile), checksums(group));
  output('manifest_sha256', sha256(text));
}

export function receive() {
  const version = env.RELEASE_VERSION;
  assert.match(version, versionPattern);
  assert.equal(env.SOURCE_SHA, env.GITHUB_SHA, 'Wrong sourceSha');
  assert.match(env.PRODUCING_ATTEMPT, /^[1-9]\d*$/);
  assert.ok(Number(env.PRODUCING_ATTEMPT) <= Number(env.GITHUB_RUN_ATTEMPT), 'Artifact from a future attempt');
  const download = join(env.RUNNER_TEMP, 'download');
  const files = readdirSync(download, { withFileTypes: true });
  assert.ok(files.length === 1 && files[0].isFile(), 'Expected one artifact');
  const zip = join(download, files[0].name);
  assert.equal(sha256(readFileSync(zip)), env.ARTIFACT_DIGEST, 'Wrong artifact digest');
  const archives = packages.map(pkg => filename(pkg, version));
  const expected = [...receiptFiles, ...archives];
  const entries = execFileSync('unzip', ['-Z1', zip], { encoding: 'utf8' }).trimEnd().split('\n');
  assert.deepEqual(entries.sort(), expected.toSorted(), `Unexpected artifact files for version ${version}`);

  const bytes = execFileSync('unzip', ['-p', zip, manifestFile]);
  assert.equal(sha256(bytes), env.MANIFEST_SHA256, 'Wrong manifest digest');
  const manifest = parseManifest(bytes, { version, sourceSha: env.SOURCE_SHA });
  assert.equal(manifest.runId, env.GITHUB_RUN_ID, 'Wrong runId');
  assert.equal(manifest.producingAttempt, env.PRODUCING_ATTEMPT, 'Wrong producingAttempt');

  const directory = join(env.RUNNER_TEMP, 'release');
  mkdirSync(directory);
  writeFileSync(join(directory, manifestFile), bytes, { flag: 'wx' });
  for (const file of [checksumsFile, ...archives]) {
    const fd = openSync(join(directory, file), 'wx');
    try {
      execFileSync('unzip', ['-p', zip, file], { stdio: ['ignore', fd, 'inherit'] });
    } finally {
      closeSync(fd);
    }
  }
  const group = members(directory, version);
  assert.deepEqual(manifest.members, group, 'Release member identity, bytes or integrity mismatch');
  assert.equal(readFileSync(join(directory, checksumsFile), 'utf8'), checksums(group), 'Invalid SHA256SUMS.txt');
  for (const member of group) checkArchive(join(directory, member.filename), member.name, version);
  return { directory, version, members: group };
}
