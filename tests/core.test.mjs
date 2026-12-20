import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'child_process';
import { fileURLToPath } from 'url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const FIXTURES_DIR = path.join(ROOT, 'tests', 'fixtures');
const BUILD_DIR = process.env.TEST_BUILD_DIR;

function runFixture(name, args = [], extraEnv = {}) {
  const result = spawnSync(process.execPath, [path.join(FIXTURES_DIR, name), ...args], {
    cwd: ROOT,
    encoding: 'utf8',
    env: {
      ...process.env,
      TEST_BUILD_DIR: BUILD_DIR,
      ...extraEnv,
    },
  });

  if (result.status !== 0) {
    throw new Error(result.stderr || result.stdout || `Fixture ${name} failed`);
  }

  return JSON.parse(result.stdout);
}

test('source scanner discovers skills under .agents without scanning unrelated dotfolders', () => {
  assert.deepEqual(runFixture('dot-agents-skills.mjs'), [
    { name: 'code-review', path: '.agents/skills/code-review' },
  ]);
});

// ===========================================================================
// item-key tests
// ===========================================================================

test('makeKey produces type::source::name format', () => {
  const data = runFixture('item-key.mjs');
  assert.equal(data.makeKeyBasic, 'skill::source::name');
});

test('parseKey splits :: delimited keys correctly', () => {
  const data = runFixture('item-key.mjs');
  assert.deepEqual(data.parseKeyNew, { type: 'skill', source: 'source', name: 'name' });
});

test('parseKey handles legacy single-colon keys with fallback source', () => {
  const data = runFixture('item-key.mjs');
  assert.deepEqual(data.parseKeyLegacy, { type: 'skill', source: 'legacy', name: 'name' });
});

// ===========================================================================
// lock-ops tests
// ===========================================================================

test('recordInstall adds a direct install entry with correct hash', () => {
  const data = runFixture('lock-ops.mjs');
  assert.equal(data.directInstallHasEntry, true);
  assert.equal(data.directInstallHash, 'abc123');
});

test('recordInstall with bundleName creates nested bundle entry', () => {
  const data = runFixture('lock-ops.mjs');
  assert.equal(data.bundleKeyCreated, true);
  assert.equal(data.bundleItemHash, 'def456');
});

test('isItemProtected returns true when item is in another bundle', () => {
  const data = runFixture('lock-ops.mjs');
  assert.equal(data.protectedInOtherBundle, true);
});

test('isItemProtected returns false when item is only in the excluded bundle', () => {
  const data = runFixture('lock-ops.mjs');
  assert.equal(data.notProtectedExcluded, false);
});

test('writeLock and readLock round-trip preserves data', () => {
  const data = runFixture('lock-ops.mjs');
  assert.equal(data.roundTripHash, 'xyz');
  assert.equal(data.hasLastUpdated, true);
});

// ===========================================================================
// catalog-helpers tests
// ===========================================================================

test('parseFrontmatter extracts key-value pairs from YAML block', () => {
  const data = runFixture('catalog-helpers.mjs');
  assert.equal(data.fmName, 'my-skill');
  assert.equal(data.fmDescription, 'A cool skill');
});

test('parseFrontmatter handles multiline values (| and >)', () => {
  const data = runFixture('catalog-helpers.mjs');
  assert.equal(data.fmSummary, 'This is a long description that spans');
  assert.equal(data.fmDetails, 'Line one Line two');
});

test('parseFrontmatter returns {} for content with no frontmatter', () => {
  const data = runFixture('catalog-helpers.mjs');
  assert.equal(data.fmEmpty, true);
});

test('hashFile returns consistent hash for same content', () => {
  const data = runFixture('catalog-helpers.mjs');
  assert.equal(data.hashFileConsistent, true);
  assert.equal(data.hashFileLength, 32);
});

test('hashDir returns consistent hash and is order-independent', () => {
  const data = runFixture('catalog-helpers.mjs');
  assert.equal(data.hashDirConsistent, true);
  assert.equal(data.hashDirLength, 32);
});

test('findSkill, findAgent, findMcp, findBundle return correct entries', () => {
  const data = runFixture('catalog-helpers.mjs');
  assert.equal(data.findSkillFound, true);
  assert.equal(data.findSkillMissing, true);
  assert.equal(data.findAgentFound, true);
  assert.equal(data.findMcpFound, true);
  assert.equal(data.findBundleFound, true);
});

test('source refresh falls back to cached resources when fetch fails', () => {
  const data = runFixture('source-refresh-cache.mjs');
  assert.deepEqual(data.skillNames, ['cached-skill']);
  assert.equal(data.warnings.length, 1);
  assert.equal(data.warnings[0].name, 'cached-src');
  assert.equal(data.warnings[0].usedCache, true);
  assert.equal(data.warnings[0].hasOfflineMessage, true);

  // Refresh failures must also persist to ~/.toolkit/log.jsonl so the user
  // can see the actual git/HTTP error after the TUI is dismissed. Without
  // this, the ! warning badge is the only surface for the underlying error
  // and it vanishes on the next refresh.
  assert.ok(data.refreshLog, 'refresh failure must be appended to log.jsonl');
  assert.equal(data.refreshLog.action, 'refresh-source');
  assert.equal(data.refreshLog.name, 'cached-src');
  assert.equal(data.refreshLog.result, 'failed-used-cache');
  assert.equal(data.refreshLog.hasOfflineMessage, true);
  assert.equal(data.refreshLog.lineHasOfflineMessage, true);
});

test('source refresh respects transport preferences and dedupes concurrent source fetches', () => {
  const data = runFixture('source-refresh-transport.mjs');
  assert.deepEqual(data.bitbucket, {
    name: 'private_repo',
    type: 'bitbucket',
    repo: 'company/private_repo',
    protocol: 'ssh',
  });
  assert.deepEqual(data.bitbucketUrls, [
    'git@ssh.bitbucket.org:company/private_repo.git',
    'https://bitbucket.org/company/private_repo.git',
  ]);
  assert.equal(data.preferredHttpsCallCount, 2);
  assert.deepEqual(data.preferredHttpsUrls, [
    'https://github.com/owner/repo.git',
    'git@github.com:owner/repo.git',
  ]);
  assert.match(data.httpsOnlyWarning, /Tried HTTPS and SSH/);
  assert.equal(data.dedupeCallCount, 1);
  assert.deepEqual(data.firstSkillNames, ['dedupe-skill']);
  assert.deepEqual(data.secondSkillNames, ['dedupe-skill']);
});

test('startup cache persists scan + plugin results across launches and degrades safely', () => {
  const data = runFixture('startup-cache.mjs');
  assert.ok(data.emptyOk, 'missing cache file yields empty maps');
  assert.ok(data.roundTrip, 'save then load round-trips entries, including a null plugin entry');
  assert.ok(data.mismatchOk, 'version mismatch yields empty maps (forces re-scan)');
  assert.ok(data.corruptOk, 'corrupt JSON yields empty maps without throwing');
});

test('source refresh updates an existing clone incrementally instead of re-cloning', () => {
  const data = runFixture('source-incremental-fetch.mjs');
  // Cold cache: full clone.
  assert.ok(data.firstSubcommands.includes('clone'), 'first refresh should clone');
  // Warm cache: incremental fetch + reset, never a second clone.
  assert.deepEqual(data.secondSubcommands, ['fetch', 'reset']);
  assert.ok(!data.secondSubcommands.includes('clone'), 'second refresh must not re-clone');
  assert.deepEqual(data.firstSkillNames, ['dedupe-skill']);
  assert.deepEqual(data.secondSkillNames, ['dedupe-skill']);
});

test('disabled providers are excluded from skill, command, and MCP write targets', () => {
  const data = runFixture('disabled-providers.mjs');

  // Baseline: Claude + Cursor are detected, nothing user-disabled.
  assert.deepEqual(data.before.detected, ['claude', 'cursor']);
  assert.deepEqual(data.before.disabled, []);
  assert.ok(data.before.skillTargets.some(p => p.includes('.claude/skills')));
  assert.ok(data.before.commandTargets.some(p => p.includes('.cursor/commands')));
  assert.ok(data.before.commandTargets.some(p => p.includes('.claude/commands')));
  assert.ok(data.before.mcpTargets.some(p => p.includes('.claude/settings.json')));
  assert.ok(data.before.mcpTargets.some(p => p.includes('.cursor/mcp.json')));

  // Disable Claude — Claude targets drop out, Cursor stays.
  assert.deepEqual(data.afterDisableClaude.disabled, ['claude']);
  assert.ok(!data.afterDisableClaude.skillTargets.some(p => p.includes('.claude/skills')));
  assert.ok(!data.afterDisableClaude.commandTargets.some(p => p.includes('.claude/commands')));
  assert.ok(!data.afterDisableClaude.mcpTargets.some(p => p.includes('.claude/settings.json')));
  assert.ok(data.afterDisableClaude.commandTargets.some(p => p.includes('.cursor/commands')));
  assert.ok(data.afterDisableClaude.mcpTargets.some(p => p.includes('.cursor/mcp.json')));

  // Disable both — neither writes for claude/cursor.
  assert.deepEqual(data.afterDisableBoth.disabled, ['claude', 'cursor']);
  assert.ok(!data.afterDisableBoth.commandTargets.some(p => p.includes('.claude/commands')));
  assert.ok(!data.afterDisableBoth.commandTargets.some(p => p.includes('.cursor/commands')));

  // Re-enable: behaviour matches baseline.
  assert.deepEqual(data.afterReenable.disabled, []);
  assert.deepEqual(data.afterReenable.skillTargets, data.before.skillTargets);
  assert.deepEqual(data.afterReenable.commandTargets, data.before.commandTargets);
  assert.deepEqual(data.afterReenable.mcpTargets, data.before.mcpTargets);

  // Persisted in config.json.
  assert.deepEqual(data.persisted, []);
});

test('target detection limits writable paths to installed tools', () => {
  const data = runFixture('target-detection.mjs');
  assert.deepEqual(data.installedIds, ['claude', 'codex']);
  assert.deepEqual(data.skillTargets, ['.agents/skills', '.claude/skills']);
  assert.deepEqual(data.agentTargets, ['.claude/agents', '.codex/agents']);
  assert.deepEqual(data.mcpTargets, ['.claude.json', '.codex/config.toml']);
});

test('settings persist install/cache defaults and symlink mode drives installs', () => {
  const data = runFixture('settings.mjs');
  assert.equal(data.initial.installMode, 'link');
  assert.equal(data.initial.cacheTTL, data.defaultCacheTTL);
  assert.deepEqual(data.saved, { installMode: 'link', cacheTTL: 3600, sourceConcurrency: 2, disabledTools: [] });
  assert.equal(data.clamped.cacheTTL, 0);
  assert.equal(data.clamped.sourceConcurrency, 8);
  assert.equal(data.duration, '1h');
  assert.equal(data.zeroDuration, 'always');
  assert.equal(data.installAction, 'installed');
  assert.equal(data.linkedInstallIsSymlink, true);
});

// ===========================================================================
// fs-helpers-ops tests
// ===========================================================================

test('ensureDir creates nested directories', () => {
  const data = runFixture('fs-helpers-ops.mjs');
  assert.equal(data.ensureDirCreated, true);
});

test('copyDirRecursive copies files and subdirs', () => {
  const data = runFixture('fs-helpers-ops.mjs');
  assert.equal(data.copyRootFile, 'root content');
  assert.equal(data.copyNestedFile, 'nested content');
});

test('linkOrCopyFile installs a file, returns exists on second call without force', () => {
  const data = runFixture('fs-helpers-ops.mjs');
  assert.equal(data.linkFirstInstall, 'installed');
  assert.equal(data.linkFileExists, true);
  assert.equal(data.linkFileContent, 'file content');
  assert.equal(data.linkSecondExists, 'exists');
});

test('linkOrCopyFile returns updated with force=true', () => {
  const data = runFixture('fs-helpers-ops.mjs');
  assert.equal(data.linkForceUpdated, 'updated');
  assert.equal(data.linkForceContent, 'updated content');
});

test('removeLink removes a file and returns true, returns false for non-existent', () => {
  const data = runFixture('fs-helpers-ops.mjs');
  assert.equal(data.removeLinkTrue, true);
  assert.equal(data.removeLinkGone, true);
  assert.equal(data.removeLinkFalse, false);
});

test('stripJsoncComments handles the Copilot config.json shape (// headers, inline + block comments)', () => {
  const data = runFixture('fs-helpers-ops.mjs');
  // `//` header lines must be stripped — that's the Bar's-machine bug the
  // reader was added to fix; without this `JSON.parse` throws and every
  // Copilot-installed plugin reads as absent.
  assert.deepEqual(data.stripHeader, { a: 1, b: 2 });
  assert.deepEqual(data.stripMixed, { a: 1, b: 2 });
});

test('stripJsoncComments preserves comment-like sequences inside string literals', () => {
  const data = runFixture('fs-helpers-ops.mjs');
  // A naive regex strip would turn "https://..." into "https:" (everything
  // after // dropped). Strings must come through unchanged.
  assert.deepEqual(data.stripStrings, {
    url: 'https://example.com/path',
    note: 'block /* not real */ end',
  });
  assert.deepEqual(data.stripEscaped, { msg: 'say "hi" // not a comment' });
});

test('readJsoncOrNull returns null for absent files and parses JSONC for present ones', () => {
  const data = runFixture('fs-helpers-ops.mjs');
  assert.equal(data.readJsoncAbsent, null);
  assert.deepEqual(data.readJsoncPresent, { installedPlugins: [{ name: 'demo' }] });
});

// ===========================================================================
// scanner-patterns tests
// ===========================================================================

test('scanSkillDir blocks skills with curl|bash pattern', () => {
  const data = runFixture('scanner-patterns.mjs');
  assert.equal(data.curlBlocked, true);
  assert.equal(data.curlHasCurlMessage, true);
});

test('scanSkillDir blocks reverse shell patterns', () => {
  const data = runFixture('scanner-patterns.mjs');
  assert.equal(data.revShellBlocked, true);
  assert.equal(data.revShellHasMessage, true);
});

test('scanSkillDir warns on files exceeding 500KB size limit', () => {
  const data = runFixture('scanner-patterns.mjs');
  assert.equal(data.largeFileWarned, true);
});

test('scanAgentFile blocks agent with suspicious patterns', () => {
  const data = runFixture('scanner-patterns.mjs');
  assert.equal(data.agentBlocked, true);
  assert.equal(data.agentHasWgetMessage, true);
});

test('scanMcpConfig blocks private IP addresses', () => {
  const data = runFixture('scanner-patterns.mjs');
  assert.equal(data.privateIpBlocked, true);
  assert.equal(data.privateIpMessage, true);
});

test('scanMcpConfig blocks file:// URLs', () => {
  const data = runFixture('scanner-patterns.mjs');
  assert.equal(data.fileUrlBlocked, true);
  assert.equal(data.fileUrlMessage, true);
});

test('scanMcpConfig warns on HTTP (non-HTTPS) URLs but still passes', () => {
  const data = runFixture('scanner-patterns.mjs');
  assert.equal(data.httpWarned, true);
  assert.equal(data.httpStillPasses, true);
});

test('formatReport returns [OK] for clean report', () => {
  const data = runFixture('scanner-patterns.mjs');
  assert.equal(data.formatCleanContainsOK, true);
});

test('formatReport returns [BLOCKED] for failed report', () => {
  const data = runFixture('scanner-patterns.mjs');
  assert.equal(data.formatBlockedContainsBLOCKED, true);
});

test('scanMcpConfig emits mcp-stdio-exec warn when command is set, with command preview', () => {
  const data = runFixture('scanner-patterns.mjs');
  assert.equal(data.stdioExecWarned, true);
  assert.equal(data.stdioExecShowsCommand, true);
  assert.equal(data.stdioStillPasses, true, 'stdio warn alone should not block at scanner — install gates consent');
});

test('scanSkillDir blocks interpreter-pipe variants (python, ruby, node, perl)', () => {
  const data = runFixture('scanner-patterns.mjs');
  assert.equal(data.curlPythonBlocked, true);
  assert.equal(data.curlRubyBlocked, true);
  assert.equal(data.curlNodeBlocked, true);
  assert.equal(data.wgetPerlBlocked, true);
});

test('scanSkillDir blocks reverse-shell variants (/dev/udp, ncat, socat)', () => {
  const data = runFixture('scanner-patterns.mjs');
  assert.equal(data.devUdpBlocked, true);
  assert.equal(data.ncatBlocked, true);
  assert.equal(data.socatBlocked, true);
});

test('scanSkillDir blocks inline interpreter execution (python -c, node -e, perl -e)', () => {
  const data = runFixture('scanner-patterns.mjs');
  assert.equal(data.pythonDashCBlocked, true);
  assert.equal(data.nodeDashEBlocked, true);
  assert.equal(data.perlDashEBlocked, true);
});

test('scanSkillDir blocks base64-decoded shell execution', () => {
  const data = runFixture('scanner-patterns.mjs');
  assert.equal(data.base64ShellBlocked, true);
});

test('scanSkillDir blocks pasted-recipe weasels (python3.11, eval, process substitution, xxd, shellshock)', () => {
  const data = runFixture('scanner-patterns.mjs');
  assert.equal(data.python311Blocked, true, 'python3.11 -c should match the version-suffixed pattern');
  assert.equal(data.evalSubstBlocked, true, 'eval "$(...)" is a common curl-exec');
  assert.equal(data.shProcSubBlocked, true, 'bash <(curl ...) must be caught');
  assert.equal(data.sourceProcSubBlocked, true, 'source <(curl ...) must be caught');
  assert.equal(data.xxdHexBlocked, true, 'xxd -r -p | bash is hex-decoded exec');
  assert.equal(data.shellshockBlocked, true, 'shellshock function-export signature');
});

test('scanSkillDir scans .sh and .py files (not just markdown/text)', () => {
  const data = runFixture('scanner-patterns.mjs');
  assert.equal(data.shellScriptScanned, true, '.sh files must be scanned for RCE patterns');
  assert.equal(data.pythonScriptScanned, true, '.py files must be scanned for RCE patterns');
});

test('install is lenient by default (scanner findings warn, install proceeds) and blocks only with --strict', () => {
  const data = runFixture('install-strict-mode.mjs');
  assert.equal(data.lenient, 'installed', 'default install must proceed — running the command is consent');
  assert.equal(data.strict, 'blocked', 'strict mode must hard-fail on block-severity findings');
});

test('isNewer compares semver correctly and strips pre-release tails', () => {
  const data = runFixture('update-check.mjs');
  assert.equal(data.patch, true, 'patch bump is newer');
  assert.equal(data.minor, true, 'minor bump is newer');
  assert.equal(data.major, true, 'major bump is newer');
  assert.equal(data.sameVersion, false, 'same version is not newer');
  assert.equal(data.olderLatest, false, 'older latest is not newer');
  assert.equal(data.prereleaseIgnored, true, 'pre-release tail is stripped (2.1.1-beta.0 treated as 2.1.1)');
  assert.equal(data.vPrefix, true, 'leading v prefix handled');
});

test('formatUpdateLine suppresses banner when no newer version, produces actionable line otherwise', () => {
  const data = runFixture('update-check.mjs');
  assert.equal(data.nullNoBanner, null, 'no latest -> no banner');
  assert.equal(data.noNewerNoBanner, null, 'same version -> no banner');
  assert.equal(data.bannerHasCommand, true, 'banner must tell the user how to upgrade');
  assert.equal(data.bannerSaysUpdateAvailable, true, 'banner must clearly say an update is available');
  assert.equal(data.bannerDoesNotClaimAutoUpdate, true, 'banner must not claim background auto-update');
  assert.equal(data.bannerShowsBothVersions, true, 'banner shows both current and latest');
});

test('detectInstallMode classifies global-npm / local-npm / dev / unknown', () => {
  const data = runFixture('update-check.mjs');
  assert.equal(data.modeGlobal, 'global-npm', 'node_modules with no parent package.json = global');
  assert.equal(data.modeLocal, 'local-npm', 'node_modules under a user project = local');
  assert.equal(data.modeDev, 'dev', 'script with src/core alongside = dev build');
  assert.equal(data.modeUnknown, 'unknown', 'nonexistent path = unknown');
});

test('update check auto-skips in CI environments', () => {
  const data = runFixture('update-check.mjs');
  assert.equal(data.ciSkipsCheck, true, 'CI=true must suppress latest+newer so no banner/spawn fires');
});
