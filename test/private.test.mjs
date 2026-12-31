// Packages that may come from a private place are in neither cleanup. Public ones still are.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { HOME, p, fill, text, project } from './fixture.mjs';

text('bin/go', '#!/bin/sh\nprintf "\\n\\nhttps://proxy.golang.org,direct\\n"\n'); fs.chmodSync(p('bin/go'), 0o755);
fill('go/pkg/mod/github.com/a'); fill('.gradle/caches/modules-2/files-2.1/a'); text('.gradle/caches/modules-2/metadata-2.107/resource-at-url.bin', '\0\x05https://repo.maven.apache.org/maven2/x\0');
fill('.npm/_cacache/content-v2/a'); text('.npm/_cacache/index-v5/1', '{"key":"make-fetch-happen:request-cache:https://registry.npmjs.org/x"}\n"key":"security-advisory:esbuild:ab="'); fs.mkdirSync(p('.npm/_cacache/tmp'));
fill('.bun/install/cache/x@1.0.0@@@1'); fill('.cargo/registry/cache/index.crates.io-1949cf8c6b5b557f'); fill('Library/Caches/CocoaPods/a'); fs.mkdirSync(p('.cocoapods/repos/trunk'), { recursive: true }); fill('Library/Caches/pip/a'); fill('.cache/uv/wheels-v6/pypi'); fill('Library/pnpm/store/v10/a');
fill('_to_delete/bun/y@1.0.0@@@1'); fill('Library/Caches/Yarn/v6/npm-a'); text('Library/Caches/Yarn/v6/npm-a/.yarn-metadata.json', '{"remote": {"resolved": "https://registry.yarnpkg.com/a/-/a-1.tgz#x"}}');
const proj = (n, files, dir = 'node_modules') => { const f = project(`apps/${n}`, { ignore: 'node_modules\n.venv\nPods\n', lock: false }); for (const [k, v] of Object.entries(files)) text(`apps/${n}/${k}`, v); return [f, n, dir]; };
const all = [
  proj('pub', { 'package-lock.json': '{"packages": {"a":{"resolved": "https://registry.npmjs.org/a/-/a-1.tgz","funding": {"url": "https://opencollective.com/a"}}}}' }),
  proj('rc', { 'bun.lock': '{}', '.npmrc': '@me:registry=https://npm.pkg.github.com\n' }), proj('tok', { 'bun.lock': '{}', '.npmrc': '//registry.npmjs.org/:_authToken=${NPM_TOKEN}\n' }),
  proj('lock', { 'package-lock.json': '{"packages": {"a":{"resolved": "git+ssh://git@github.com/me/a.git#1"}}}' }), proj('bunlock', { 'bun.lock': '{ "packages": { "a": ["a@github:me/a#1", {}, "me-a-1"] } }' }), proj('pnpmlock', { 'pnpm-lock.yaml': 'packages:\n  a@1:\n    resolution: {tarball: https://codeload.github.com/me/a/tar.gz/1}\n' }), proj('pnpmpub', { 'pnpm-lock.yaml': 'packages:\n  a@1:\n    resolution: {integrity: sha512-x}\n    deprecated: see https://example.com/x\n', 'node_modules/.modules.yaml': '{"registries": {"default": "https://registry.npmjs.org/"}}' }),
  proj('py', { 'uv.lock': 'source = { registry = "https://pypi.org/simple" }' }, '.venv'), proj('pypriv', { 'uv.lock': 'source = { registry = "https://pkgs.example.com/simple" }' }, '.venv'),
];
import { sh, age } from './fixture.mjs';
for (const [, n, dir] of all) { sh('git', ['add', '-A'], p('apps', n)); sh('git', ['commit', '-qm', 'x', '--allow-empty'], p('apps', n)); fill(`apps/${n}/${dir}/lib`); if (dir === '.venv') text(`apps/${n}/.venv/pyvenv.cfg`); age(`apps/${n}`, 40); if (n === 'pnpmpub') { const t = new Date(Date.now() - 40 * 86400000); fs.utimesSync(p(`apps/${n}/node_modules/.modules.yaml`), t, t); } }

const { S, scan } = await import('../src/scan.mjs');
const { plan } = await import('../src/plan.mjs');
after(() => fs.rmSync(HOME, { recursive: true, force: true }));
const has = (n, a = false) => plan(a).find((x) => x.it.name === n)?.how, info = (n) => S.items.find((i) => i.name === n)?.info || '';
const CACHES = ['Go modules', 'Gradle caches', 'npm download cache', 'Bun download cache', 'Cargo downloads', 'CocoaPods cache', 'uv cache', 'Yarn cache'];

test('public packages stay in the default cleanup', async () => {
  await scan(); for (const n of CACHES) assert.equal(has(n), 'erase', `${n}: ${info(n)}`);
  for (const n of ['pub: node_modules', 'pnpmpub: node_modules', 'py: .venv', '_to_delete: Bun downloads']) assert.equal(has(n), 'erase', `${n}: ${info(n)}`);
});
test('projects with private or git packages are in neither cleanup', () => {
  for (const n of ['rc: node_modules', 'tok: node_modules', 'lock: node_modules', 'bunlock: node_modules', 'pnpmlock: node_modules', 'pypriv: .venv']) for (const a of [false, true]) { assert.equal(has(n, a), undefined, n); assert.match(info(n), /while you still have access/, n); }
});
test('caches with private packages are in neither cleanup', async () => {
  text('go/pkg/mod/cache/vcs/ab.info', 'git3:https://github.com/my-company/billing'); text('.gradle/caches/modules-2/metadata-2.107/resource-at-url.bin', '\0https://nexus.my-company.com/x\0');
  text('.npm/_cacache/index-v5/2', '{"key":"make-fetch-happen:request-cache:https://npm.my-company.com/x"}'); fill('.bun/install/cache/@me/z@1.0.0@@npm.my-company.com@@@1'); fill('.cargo/registry/cache/crates.my-company.com-1949cf8c6b5b557f'); fs.mkdirSync(p('.cocoapods/repos/my-company')); fill('.cache/uv/wheels-v6/index/1'); text('.config/pip/pip.conf', '[global]\nextra-index-url = https://pkgs.my-company.com/simple\n'); text('Library/Caches/Yarn/v6/npm-b/.yarn-metadata.json', '{"remote": {"resolved": "https://npm.my-company.com/b.tgz"}}'); fill('_to_delete/bun/z@1.0.0@@npm.my-company.com@@@1');
  await scan(); for (const n of CACHES) for (const a of [false, true]) assert.equal(has(n, a), undefined, n);
  assert.match(info('Go modules'), /github\.com\/my-company\/billing/); assert.equal(has('_to_delete: not recognised', true), 'trash');
});
test('an unreadable source counts as private', async () => { text('.gradle/caches/modules-2/metadata-2.107/resource-at-url.bin', 'x'); await scan(); assert.match(info('Gradle caches'), /could not tell/); });

const v = await import('../src/private.mjs');
const N = 'node_modules', V = '.venv', P = 'Pods';
let n = 0; const ask = async (kind, files) => { const d = `lab/${++n}`; fs.mkdirSync(p(d), { recursive: true }); for (const [k, t] of Object.entries(files)) text(`${d}/${k}`, t); return v.projectPackages(kind, p(d), p(d)); };
test('public lockfiles and settings are recognised', async () => {
  fs.rmSync(p('.config/pip'), { recursive: true, force: true });
  const M = 'registries:\n  default: https://registry.npmjs.org/\n  \'@jsr\': https://npm.jsr.io/\nskipped: []\n';
  for (const [k, f] of [
    [N, { 'package-lock.json': JSON.stringify({ packages: { '': { dependencies: { a: '1' } }, 'node_modules/a': { version: '1.0.0', resolved: 'https://registry.npmjs.org/a/-/a-1.0.0.tgz', funding: { url: 'https://opencollective.com/a' }, deprecated: 'see https://x.dev' }, client: { version: '1.0.0' }, 'node_modules/b': { resolved: 'packages/b', link: true } } }) }],
    [N, { 'bun.lock': '{\n  "workspaces": {},\n  "packages": {\n    "a": ["a@1.0.0", "", { "dependencies": { "b": "1" } }, "sha512-x"],\n    "@s/w": ["@s/w@workspace:packages/w"],\n  }\n}', 'bunfig.toml': '[install]\nexact = true\n', '.npmrc': 'save-exact=true\n' }],
    [N, { 'pnpm-lock.yaml': "packages:\n  a@1:\n    resolution: {integrity: sha512-x}\n    deprecated: https://x.dev\n", 'node_modules/.modules.yaml': M, 'pnpm-workspace.yaml': 'packages:\n  - a\nregistry: https://registry.npmjs.org/\n' }],
    [V, { 'requirements.txt': '--trusted-host pypi.org\nflask\n', '.venv/lib/python3.12/site-packages/a-1.dist-info/METADATA': 'x', '.venv/pip.conf': '[global]\nindex-url =\n    https://pypi.org/simple\n' }],
    [N, { 'yarn.lock': 'a@^1:\n  version "1.0.0"\n  resolved "https://registry.yarnpkg.com/a/-/a-1.0.0.tgz#x"\n' }],
    [N, { 'yarn.lock': '__metadata:\n  version: 8\n"a@npm:^1":\n  resolution: "a@npm:1.0.0"\n"r@patch:r":\n  resolution: "r@patch:r@npm%3A1.0.0#optional!builtin<compat/r>::version=1"\n', '.yarnrc.yml': 'nodeLinker: node-modules\n' }],
    [V, { 'requirements.txt': '--extra-index-url https://download.pytorch.org/whl/cu121\nflask[async]==3.0 ; python_version > "3.8" \\\n    --hash=sha256:x\n-r dev/more.txt\n-e .\n', 'dev/more.txt': 'pytest  # see https://x.dev\n', 'pyproject.toml': '[project]\nname = "x"\n[project.urls]\nHome = "https://x.dev"\n[tool.ruff]\nline-length = 9\n' }],
    [V, { 'uv.lock': '[[package]]\nsource = { registry = "https://pypi.org/simple" }\nsdist = { url = "https://files.pythonhosted.org/a.tar.gz", hash = "x" }\n[[package]]\nsource = { virtual = "." }\n' }],
    [V, { 'poetry.lock': '[[package]]\ndescription = "https://x.dev"\nfiles = []\n' }],
    [P, { 'Podfile.lock': 'PODS:\n  - A (1)\nSPEC REPOS:\n  trunk:\n    - A\nEXTERNAL SOURCES:\n  boost:\n    :podspec: "../node_modules/rn/boost.podspec"\n  RN:\n    :path: "../node_modules/rn"\n    :tag: hermes-1\nSPEC CHECKSUMS:\n  A: 1\n', Podfile: "source 'https://cdn.cocoapods.org/'\n" }],
  ]) assert.equal(await ask(k, f), null, JSON.stringify(f));
});
test('any other source, and anything unknown, is not', async () => {
  const pub = '{"packages":{"node_modules/a":{"resolved":"https://registry.npmjs.org/a.tgz"}}}';
  for (const [k, f] of [
    [N, { 'pnpm-lock.yaml': '    resolution: {commit: ab, repo: https://git.corp.com/a, type: git}\n' }], [N, { 'bun.lockb': '\0x' }], [N, { 'bun.lock': '{ x', 'package-lock.json': '{"packages":{"node_modules/a":{"resolved":"https://npm.corp.com/a.tgz"}}}' }],
    [N, { 'package-lock.json': '{"packages":{"node_modules/a":{"resolved":"file:../a.tgz"}}}' }], [N, { 'package-lock.json': '{"dependencies":{"a":{"version":"git+ssh://git@github.com/a/b.git#1"}}}' }], [N, { 'package-lock.json': '{broken' }],
    [N, { 'yarn.lock': '__metadata:\n"a":\n  resolution: "a@npm:1.0.0::__archiveUrl=https%3A%2F%2Fnpm.corp.com"\n' }], [N, { 'yarn.lock': '"a@file:../a.tgz":\n  version "1"\n' }], [N, { 'bun.lock': '{\n "packages": {\n  "a": ["a@1.0.0", "https://npm.corp.com/a.tgz", {}, "x"],\n}}' }],
    ...[['.yarnrc.yml', 'npmScopes:\n  me:\n    npmAuthToken: x\n'], ['.yarnrc.yml', 'npmRegistryServer: "https://npm.corp.com"\n'], ['bunfig.toml', '[install.scopes]\nme = { url = "$CORP_REG" }\n'], ['bunfig.toml', '[install.scopes]\nme = { token = "$T", url = "https://registry.npmjs.org" }\n'], ['bunfig.toml', '[install.scopes]\nme = "https://npm.corp.com/"\n'], ['.npmrc', '//npm.corp.com/:_authToken=x\n'], ['.npmrc', 'registry=${REG}\n'], ['.npmrc', '@me:registry=https://user@registry.npmjs.org/\n']].map(([a, b]) => [N, { 'package-lock.json': pub, [a]: b }]),
    ...['-r base.txt', 'https://corp.com/a.whl', '-f https://corp.com/w', '--extra-index-url ${CORP}', './libs/a.whl', 'a @ git+ssh://git@github.com/a/b', '-e git+https://github.com/a/b#egg=b'].map((r) => [V, { 'requirements.txt': `flask\n${r}\n`, 'base.txt': '--index-url https://pkgs.corp.com/simple\n' }]),
    [V, { 'requirements.txt': 'flask\n-r missing.txt\n' }], [V, { 'uv.lock': 'source = { url = "https://corp.com/a.whl" }\n' }], [V, { 'uv.lock': 'source = { git = "https://github.com/a/b?rev=1#x" }\n' }], [V, { 'poetry.lock': '[package.source]\ntype = "legacy"\nurl = "https://pkgs.corp.com/simple"\n' }], [V, { 'Pipfile.lock': '{"_meta":{"sources":[{"url":"https://pypi.org/simple"}]},"default":{"a":{"git":"https://x"}}}' }],
    [V, { 'uv.lock': 'version = 1\n', 'pyproject.toml': '[[tool.uv.index]]\nname = "c"\nurl = "https://pkgs.corp.com/simple"\n' }], [V, { 'requirements.txt': 'a\n', 'pyproject.toml': '[tool.poetry.dependencies]\na = { git = "https://github.com/a/b" }\n' }], [V, { 'requirements.txt': 'a\n', 'pyproject.toml': '[[tool.poetry.source]]\nurl = "https://pkgs.corp.com"\n' }],
    [P, { 'Podfile.lock': 'SPEC REPOS:\n  "https://git.corp.com/specs.git":\n    - A\n' }], [P, { 'Podfile.lock': 'EXTERNAL SOURCES:\n  A:\n    :git: https://github.com/a/b\n' }], [P, { 'Podfile.lock': 'EXTERNAL SOURCES:\n  A:\n    :podspec: https://corp.com/a.podspec\n' }], [P, { 'Podfile.lock': 'PODS:\n', Podfile: "source ENV['X']\n" }],
  ]) assert.ok(await ask(k, f), JSON.stringify(f));
});
test('caches: Go without go, Cargo on GitHub, Swift addresses, pods and shell settings', async () => {
  const go = fs.readFileSync(p('bin/go'), 'utf8'); text('bin/go', '#!/bin/sh\nexit 1\n'); fs.mkdirSync(p('g')); assert.ok(await v.goModules(p('g'))); text('bin/go', go); assert.equal(await v.goModules(p('g')), null);
  v.useShell('export goprivate=git.corp.com\nexport npm_config_registry=https://npm.corp.com'); assert.ok(await v.goModules(p('g'))); assert.ok(await ask(N, { 'package-lock.json': '{}' })); v.useShell(''); assert.equal(await ask(N, { 'package-lock.json': '{}' }), null);
  fs.mkdirSync(p('c1/github.com-1ecc6299db9ec823'), { recursive: true }); assert.equal(await v.cargo(p('c1')), null); fs.mkdirSync(p('c1/github.com-aaaaaaaaaaaaaaaa')); assert.ok(await v.cargo(p('c1')));
  for (const [u, ok] of [['https://github.com/a/b', true], ['ssh://deploy@git.corp.com/a', false], ['org-1@github.com:a/b', false], ['https://git.corp.com/a', false], ['https://tok@github.com/a/b', false]]) { text('sw/SourcePackages/repositories/a/config', `[remote "origin"]\n\turl = ${u}\n`); assert.equal(await v.swiftPackages(p('sw')) === null, ok, u); }
  fs.rmSync(p('.cocoapods/repos/my-company'), { recursive: true }); const spec = (s) => text('pc/Pods/Specs/External/K/1.podspec.json', JSON.stringify({ source: s })); fs.mkdirSync(p('pc/Pods/External/K'), { recursive: true }); assert.ok(await v.cocoapods(p('pc')));
  spec({ http: 'https://repo1.maven.org/x.tgz' }); assert.equal(await v.cocoapods(p('pc')), null); spec({ git: 'https://github.com/corp/kit' }); assert.ok(await v.cocoapods(p('pc')));
});

test('settings that a lockfile does not show', async () => {
  const lock = { 'pnpm-lock.yaml': 'packages:\n  a@1:\n    resolution: {integrity: sha512-x}\n' }, pub = 'registries:\n  default: https://registry.npmjs.org/\n', req = { 'requirements.txt': 'flask\n' };
  const no = async (k, f, why) => assert.ok(await ask(k, f), why || JSON.stringify(f));
  await no(N, lock, 'no record'); await no(N, { ...lock, 'node_modules/.modules.yaml': `${pub}  '@me': https://npm.corp.com/\n` });
  await no(N, { ...lock, 'node_modules/.modules.yaml': pub, 'pnpm-workspace.yaml': "packages:\n  - a\nregistries:\n  '@me': https://npm.corp.com/\n" });
  await no(N, { 'package-lock.json': '{"packages":{"node_modules/a":{"version":"1.0.0","integrity":"x"}}}' });
  await no(N, { 'yarn.lock': '__metadata:\n', '.yarnrc.yml': '"npmRegistryServer": "https://npm.corp.com"\n' }); await no(N, { 'yarn.lock': '__metadata:\n', '.yarnrc.yml': 'npmRegistries:\n  "//npm.corp.com":\n    npmAlwaysAuth: true\n' });
  await no(P, { 'Podfile.lock': 'EXTERNAL SOURCES:\r\n  A:\r\n    :podspec: "./vendor/A.podspec"\r\n' });
  const site = '.venv/lib/python3.12/site-packages/a-1.dist-info/direct_url.json';
  for (const f of [{ 'uv.toml': '[pip]\nextra-index-url = [\n  "https://pkgs.corp.com/simple",\n]\n' }, { [site]: '{"url":"ssh://git@github.com/corp/a","vcs_info":{}}' }, { [site]: '{"url":"file:///opt/corp/a.whl"}' }, { 'dev-requirements.txt': 'a @ git+ssh://git@github.com/corp/a\n' }, { 'requirements/dev.txt': '-i https://pkgs.corp.com/simple\n' }, { '.venv/pip.conf': '[global]\nindex-url = https://pkgs.corp.com/simple\n' },
    { 'pyproject.toml': '[tool.uv]\nextra-index-url = [\n  "https://pkgs.corp.com/simple",\n]\n' }, { 'pyproject.toml': '[tool.uv] # ours\nindex = [\n  { name = "a", url = "https://pkgs.corp.com/simple" },\n]\n' }, { 'pyproject.toml': '[project]\ndependencies = [\n  "a@git+ssh://git@github.com/corp/a",\n]\n' }]) await no(V, { ...req, ...f });
  assert.equal(await ask(V, req), null); const ok = { ...lock, 'node_modules/.modules.yaml': pub }; assert.equal(await ask(N, ok), null);
  for (const [f, t, k, x] of [['.config/pip/pip.conf', '[global]\nextra-index-url =\n    https://pypi.org/simple\n    https://pkgs.corp.com/simple\n', V, req], ['.config/uv/uv.toml', 'extra-index-url = [\n  "https://pkgs.corp.com/simple",\n]\n', V, req], ['Library/Preferences/pnpm/rc', '@me:registry=https://npm.corp.com/\n', N, ok], ['.config/pnpm/config.yaml', 'registry: https://npm.corp.com/\n', N, ok]]) { text(f, t); await no(k, x, f); fs.rmSync(p(f)); }
  for (const [t, k, x] of [['export PIP_EXTRA_INDEX_URL="https://pypi.org/simple https://pkgs.corp.com/simple"', V, req], ['export PIP_CONFIG_FILE=~/corp/pip.conf', V, req], ['export NPM_CONFIG_USERCONFIG=~/corp/npmrc', N, ok]]) { v.useShell(t); await no(k, x, t); }
  v.useShell('export NPM_CONFIG_USERCONFIG="$HOME/.npmrc"\nexport PIP_INDEX_URL=https://pypi.org/simple'); assert.equal(await ask(N, ok), null); assert.equal(await ask(V, req), null); v.useShell('');
  text('dd/SourcePackages/artifacts/a/x', ''); assert.ok(await v.swiftPackages(p('dd')));
  text('dd/SourcePackages/workspace-state.json', '{"url" : "https:\\/\\/github.com\\/a\\/b.zip"}'); assert.equal(await v.swiftPackages(p('dd')), null);
  text('dd/SourcePackages/workspace-state.json', '{"url" : "https://artifacts.corp.com/kit.zip"}'); assert.ok(await v.swiftPackages(p('dd')));
});
