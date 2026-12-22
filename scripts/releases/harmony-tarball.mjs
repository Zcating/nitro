#!/usr/bin/env node
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { git, packPackage, readJSON, run, verifyFiles, writeJSON } from './lib.mjs'

const root = fileURLToPath(new URL('../../', import.meta.url))
const repository = 'Zcating/nitro'
const packageNames = ['nitro-core', 'nitrogen']

function releaseAssetUrl(version, name) {
  return `https://github.com/${repository}/releases/download/harmony-v${version}/${name}-${version}.tgz`
}

const requiredEntries = {
  'nitro-core': [
    'package/package.json',
    'package/native/cpp/include/NitroModules/Compat.hpp',
    'package/native/cpp/src/ArrayBuffer.cpp',
    'package/js/lib/commonjs/index.js',
    'package/js/lib/module/index.js',
    'package/js/lib/typescript/commonjs/index.d.ts',
    'package/js/lib/typescript/module/index.d.ts',
  ],
  'nitrogen': [
    'package/package.json',
    'package/bin/nitrogen.js',
    'package/lib/index.js',
    'package/lib/index.d.ts',
    'package/lib/autolinking/harmony/createHarmonyAutolinking.js',
    'package/lib/syntax/harmony/createHarmonyHybridObject.js',
  ],
}

function parseArgs(argv) {
  let upload = false
  let out
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index]
    if (arg === '--upload') upload = true
    else if (arg === '--out') {
      out = argv[++index]
      if (!out) throw new Error('--out requires a directory')
    } else throw new Error(`Unknown argument: ${arg}`)
  }
  return { upload, out: out ? path.resolve(out) : undefined }
}

function assertForkRemote() {
  const url = git(['remote', 'get-url', 'origin'])
  if (!/(?:github\.com[:/])Zcating\/nitro(?:\.git)?$/.test(url)) {
    throw new Error(`origin must be ${repository}, found ${url}`)
  }
}

function listTarball(file) {
  return run('tar', ['-tzf', file], { capture: true }).split('\n').filter(Boolean)
}

function readTarballFile(file, entry) {
  return run('tar', ['-xOzf', file, entry], { capture: true })
}

function sha256(file) {
  return createHash('sha256').update(readFileSync(file)).digest('hex')
}

function verifyTarball(tarball, version) {
  const file = tarball.file
  const entries = listTarball(file)
  for (const entry of requiredEntries[tarball.name]) {
    if (!entries.includes(entry)) throw new Error(`${tarball.filename} is missing ${entry}`)
  }
  if (tarball.name === 'nitro-core') {
    const nativeCount = entries.filter((entry) => entry.startsWith('package/native/cpp/')).length
    const jsLibCount = entries.filter((entry) => entry.startsWith('package/js/lib/')).length
    if (nativeCount === 0 || jsLibCount === 0) throw new Error('nitro-core tarball must contain native/cpp and js/lib')
  }
  if (tarball.name === 'nitrogen') {
    if (!entries.some((entry) => entry.startsWith('package/lib/'))) throw new Error('nitrogen tarball must contain lib/')
    if (!entries.some((entry) => entry.startsWith('package/bin/'))) throw new Error('nitrogen tarball must contain bin/')
  }
  const manifest = JSON.parse(readTarballFile(file, 'package/package.json'))
  if (manifest.name !== tarball.name || manifest.version !== version) {
    throw new Error(`${tarball.filename} has unexpected package identity ${manifest.name}@${manifest.version}`)
  }
  if (manifest.scripts?.postinstall) {
    throw new Error(`${tarball.filename} must not define a postinstall script`)
  }
  if (tarball.name === 'nitro-core' && Object.keys(manifest.dependencies ?? {}).length > 0) {
    throw new Error(`${tarball.filename} must not declare dependencies`)
  }
  if (tarball.name === 'nitrogen') {
    const expected = releaseAssetUrl(version, 'nitro-core')
    if (manifest.dependencies?.['nitro-core'] !== expected) {
      throw new Error(`${tarball.filename} must depend on ${expected}, found ${manifest.dependencies?.['nitro-core']}`)
    }
  }
}

function packNitrogen(version, destination) {
  const packageDir = path.join(root, 'packages/nitrogen')
  // nitrogen's prepack builds nitro-core and nitrogen. Build first, then stage the
  // package so its dependency can point at this release's nitro-core asset without
  // modifying the repository manifest or packing before the build output exists.
  run('bun', ['--filter', '@nitro/scripts', 'build:core'], { cwd: root })
  const staging = mkdtempSync(path.join(tmpdir(), 'nitro-nitrogen-pack-'))
  try {
    const staged = path.join(staging, 'nitrogen')
    cpSync(packageDir, staged, {
      recursive: true,
      filter: (source) => {
        const relative = path.relative(packageDir, source)
        return relative !== 'tsconfig.tsbuildinfo' && !relative.split(path.sep).includes('node_modules')
      },
    })
    const manifestFile = path.join(staged, 'package.json')
    const manifest = readJSON(manifestFile)
    if (manifest.dependencies?.['nitro-core'] !== version) {
      throw new Error(`nitrogen must depend on nitro-core ${version} before rewriting the release dependency`)
    }
    manifest.dependencies['nitro-core'] = releaseAssetUrl(version, 'nitro-core')
    writeJSON(manifestFile, manifest)
    mkdirSync(destination, { recursive: true })
    const output = run('npm', ['pack', '--json', '--ignore-scripts', '--pack-destination', destination], {
      cwd: staged,
      capture: true,
    })
    const [pkg] = JSON.parse(output)
    const packed = { name: pkg.name, version: pkg.version, filename: pkg.filename, integrity: pkg.integrity }
    verifyFiles({ packages: [packed] }, destination)
    return packed
  } finally {
    rmSync(staging, { recursive: true, force: true })
  }
}

function hasRelease(tag) {
  const result = spawnSync('gh', ['release', 'view', tag, '--repo', repository], { encoding: 'utf8' })
  if (result.error) throw result.error
  return result.status === 0
}

function assertTagCommit(tag, sourceCommit) {
  const commit = run('gh', ['api', `repos/${repository}/commits/${encodeURIComponent(tag)}`, '--jq', '.sha'], { capture: true })
  if (commit !== sourceCommit) throw new Error(`Tag ${tag} points to ${commit}, expected ${sourceCommit}`)
}

function uploadTarballs(tag, version, sourceCommit, tarballs) {
  const notes = [
    `HarmonyOS-capable nitro-core and nitrogen tarballs built from ${repository} main (${sourceCommit}).`,
    '',
    ...tarballs.map((tarball) => `- ${tarball.filename}`),
    '',
    'Install the tarballs directly from this release instead of npm.',
  ].join('\n')
  if (!hasRelease(tag)) {
    run(
      'gh',
      [
        'release',
        'create',
        tag,
        '--repo',
        repository,
        '--target',
        sourceCommit,
        '--title',
        `Harmony tarballs ${version}`,
        '--notes',
        notes,
      ],
      { capture: true }
    )
  }
  assertTagCommit(tag, sourceCommit)
  run('gh', ['release', 'upload', tag, ...tarballs.map((tarball) => tarball.file), '--repo', repository, '--clobber'], {
    capture: true,
  })
  const assets = JSON.parse(run('gh', ['release', 'view', tag, '--repo', repository, '--json', 'assets'], { capture: true })).assets.map(
    (asset) => asset.name
  )
  for (const tarball of tarballs) {
    if (!assets.includes(tarball.filename)) throw new Error(`Release ${tag} is missing asset ${tarball.filename}`)
  }
  console.log(`Release: https://github.com/${repository}/releases/tag/${tag}`)
  for (const tarball of tarballs) {
    console.log(`Asset: https://github.com/${repository}/releases/download/${tag}/${tarball.filename}`)
  }
}

const { upload, out } = parseArgs(process.argv.slice(2))
assertForkRemote()
git(['fetch', 'origin', 'main'])
const sourceCommit = git(['rev-parse', 'origin/main'])
const head = git(['rev-parse', 'HEAD'])
if (head !== sourceCommit) throw new Error(`Check out origin/main (${sourceCommit}) before packing; HEAD is ${head}`)
if (git(['status', '--porcelain', '--untracked-files=no'])) {
  throw new Error('Packing requires a clean checkout with no tracked modifications')
}
const version = readJSON(path.join(root, 'packages/nitro-core/package.json')).version
const nitrogenVersion = readJSON(path.join(root, 'packages/nitrogen/package.json')).version
if (version !== nitrogenVersion) throw new Error(`nitro-core ${version} and nitrogen ${nitrogenVersion} versions differ`)
const tag = `harmony-v${version}`

for (const directory of ['packages/nitro-core/js/lib', 'packages/nitrogen/lib']) {
  rmSync(path.join(root, directory), { recursive: true, force: true })
}
const destination = out ?? mkdtempSync(path.join(tmpdir(), 'nitro-harmony-release-'))
mkdirSync(destination, { recursive: true })
const tarballs = packageNames.map((name) => {
  const packed = name === 'nitrogen' ? packNitrogen(version, destination) : packPackage(path.join(root, 'packages', name), destination)
  if (packed.version !== version) throw new Error(`${packed.name} packed at ${packed.version}, expected ${version}`)
  return { ...packed, file: path.join(destination, packed.filename) }
})
for (const tarball of tarballs) verifyTarball(tarball, version)

console.log(`Source commit: ${sourceCommit}`)
console.log(`Tag: ${tag}`)
for (const tarball of tarballs) {
  console.log(`${tarball.filename}`)
  console.log(`  path: ${tarball.file}`)
  console.log(`  size: ${statSync(tarball.file).size} bytes`)
  console.log(`  sha256: ${sha256(tarball.file)}`)
}
if (upload) uploadTarballs(tag, version, sourceCommit, tarballs)
