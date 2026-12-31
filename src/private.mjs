// Packages from a private registry or repository only download again while you still have access. This file only reads.
// Rule: a cache or project counts as public only when every source in it is known to be public.
// Each check answers null for that, and otherwise a short reason. Anything it cannot read or does not know is a reason too.
import fs from 'node:fs';
import path from 'node:path';
import { h, run, inside } from './system.mjs';

const NPM = new Set(['registry.npmjs.org', 'registry.yarnpkg.com', 'npm.jsr.io']);
const PYPI = new Set(['pypi.org', 'files.pythonhosted.org', 'pypi.python.org', 'download.pytorch.org']);
const MAVEN = new Set(['repo.maven.apache.org', 'repo1.maven.org', 'dl.google.com', 'maven.google.com', 'plugins.gradle.org', 'plugins-artifacts.gradle.org', 'services.gradle.org', 'downloads.gradle.org', 'jcenter.bintray.com', 'jitpack.io', 'www.jitpack.io', 'oss.sonatype.org', 's01.oss.sonatype.org', 'central.sonatype.com']);
const UNKNOWN = 'debris could not tell where some of its packages came from.';
const from = (what) => `Some of it comes from ${what}, which may be private.`;

// Only "it does not exist" counts as empty. Any other error reaches tell(), which answers "could not tell".
const gone = (e) => { if (!['ENOENT', 'ENOTDIR', 'EISDIR'].includes(e.code)) throw e; };
const rd = (p) => { try { return fs.readFileSync(p, 'utf8').replace(/\r\n/g, '\n'); } catch (e) { gone(e); return ''; } };
const dir = (p) => { try { return fs.readdirSync(p, { withFileTypes: true }).filter((e) => e.name !== '.DS_Store'); } catch (e) { gone(e); return []; } };
const tell = (fn) => async (...a) => { try { return await fn(...a); } catch { return UNKNOWN; } };

// One address: public host over https, without a user name or a variable in it.
function judge(url, known) {
  const m = /^(?:git\+)?(\w+):\/\/([^/\s"'?#]*)/.exec(url.trim());
  if (!m) return UNKNOWN;
  const host = m[2].replace(/^.*@/, '').replace(/:\d+$/, '').toLowerCase();
  return /^https?$/.test(m[1]) && !m[2].includes('@') && known.has(host) ? null : from(/^[\w.-]+$/.test(host) ? host : 'an address set elsewhere');
}
const first = (list, fn) => { for (const x of list) { const r = fn(x); if (r) return r; } return null; };
const body = (t) => t.split('\n').filter((l) => !/^\s*(#|;)/.test(l));

// ── Settings: files, the environment, and what the shell files set (a scheduled run does not get those variables).
let shell = '';
export const useShell = (text) => { shell = text; };
function values(re) {
  const vals = Object.entries(process.env).filter(([k]) => re.test(k)).map(([, v]) => v || '');
  for (const m of shell.matchAll(/(?<![\w$])(\w+)(?=(?:=|[ \t]+)(?:"([^"]*)"|'([^']*)'|([^\s"';]+)))/g)) if (re.test(m[1])) vals.push(m[2] ?? m[3] ?? m[4]);
  return vals.filter(Boolean);
}
const variables = (re, known) => first(values(re).flatMap((v) => v.split(/\s+/)).filter(Boolean), (v) => judge(v, known));
// A settings file in a place of its own. npx itself passes on the two usual places of .npmrc.
const elsewhere = (re, ok = []) => (values(re).some((v) => !ok.includes(v.replace(/^(~|\$HOME|\$\{HOME\})(?=\/)/, h()))) ? 'Your shell settings name another settings file for packages, so some may be private.' : null);
const everyUrl = (t, known) => first(body(t).flatMap((l) => l.split(/[=\s"',<>[\]{}]+/)).filter((v) => /:\/\/|^\$/.test(v)), (v) => judge(v, known));
function npmrcFile(f, own) {
  for (const l of body(rd(f))) {
    let m;
    if ((m = /^\s*(?:@[^:=\s]+:)?registry\s*=\s*["']?([^"'\s]+)/i.exec(l))) { const r = judge(m[1], NPM); if (r) return r; }
    else if ((m = /^\s*\/\/([^/\s:]+)/.exec(l))) { if (!NPM.has(m[1].toLowerCase())) return from(m[1]); if (own && /_(auth|password)/i.test(l)) return 'The project signs in to npm, so some packages may be private.'; }
  }
  return null;
}
function npmSettings(d, own) {
  const rc = npmrcFile(path.join(d, '.npmrc'), own) || everyUrl(rd(path.join(d, 'pnpm-workspace.yaml')).replace(/^(?!\s|registr).*\n(?:[ \t]+.*\n)*/gmi, ''), NPM); if (rc) return rc;
  for (const f of ['bunfig.toml', '.bunfig.toml']) for (const l of body(rd(path.join(d, f)))) {
    if (/\b(token|password|username)\s*=/.test(l)) return 'Bun signs in to a registry, so some packages may be private.';
    let on = /\bregistry\s*=/.test(l) || /\burl\s*=/.test(l) || /^\s*["']?@?[\w-]+["']?\s*=\s*["'](https?:|\$)/.test(l);
    if (on) { const r = first([...l.matchAll(/=\s*["']([^"']*)["']/g)].map((m) => m[1]).filter((v) => /:\/\/|\$/.test(v)), (v) => judge(v, NPM)); if (r) return r; }
  }
  for (const l of body(rd(path.join(d, '.yarnrc')))) { const m = /registry"?\s+"?([^"\s]+)/i.exec(l); if (m) { const r = judge(m[1], NPM); if (r) return r; } }
  for (const l of body(rd(path.join(d, '.yarnrc.yml')))) {
    if (/npmAuth(Token|Ident)\s*:/.test(l)) return 'Yarn signs in to a registry, so some packages may be private.';
    if (/^\s*(-\s*)?["']?(spec|checksum|path)["']?\s*:/.test(l)) continue;
    const r = first([...l.matchAll(/(?:\w+:)?\/\/[^\s"']+/g)].map((m) => m[0].replace(/^\/\//, 'https://').replace(/:$/, '')), (v) => judge(v, NPM)) || (/npm\w*Server["']?\s*:\s*["']?[^\s"'h]/.test(l) ? UNKNOWN : null); if (r) return r;
  }
  return null;
}
const npmHome = () => variables(/^(p?npm_config_.*registry|BUN_CONFIG_REGISTRY|YARN_REGISTRY|YARN_NPM_REGISTRY_SERVER)$/i, NPM) || elsewhere(/^p?npm_config_userconfig$/i, [h('.npmrc')])
  || first([...values(/^npm_config_globalconfig$/i), '/usr/local/etc/npmrc', '/opt/homebrew/etc/npmrc', h('Library/Preferences/pnpm/rc'), h('.config/pnpm/rc')], (f) => npmrcFile(f))
  || first([h('Library/Preferences/pnpm/config.yaml'), h('.config/pnpm/config.yaml')], (f) => everyUrl(rd(f), NPM)) || npmSettings(h()) || npmSettings(h('.config')) || npmSettings(h('Library/Preferences/pnpm'));
const pipHome = () => variables(/^(PIP_(EXTRA_)?INDEX_URL|PIP_FIND_LINKS|UV_(DEFAULT_|EXTRA_)?INDEX(_URL)?|UV_FIND_LINKS)$/i, PYPI) || elsewhere(/^(PIP|UV)_CONFIG_FILE$/i)
  || first(['.config/pip/pip.conf', '.pip/pip.conf', 'Library/Application Support/pip/pip.conf', '.config/uv/uv.toml'].map((f) => h(f)).concat('/etc/pip.conf', '/Library/Application Support/pip/pip.conf'), (f) => everyUrl(rd(f), PYPI));

// ── Shared caches
export const npmCache = tell(async (d) => {
  const r = await run('grep', ['-rhoaE', '"key":"[^"]*"', path.join(d, 'index-v5')], { timeout: 120000 });
  if (r.code !== 0 || r.cut) return UNKNOWN;
  const known = new Set([...NPM, 'nodejs.org']);
  // npm audit keeps its own notes here, without an address.
  return first(new Set(r.out.split('\n').filter((l) => l && !/^"key":"security-advisory:/.test(l)).map((l) => /(?:git\+)?\w+:\/\/[^/"]*/.exec(l)?.[0] || '')), (u) => judge(u, known)) || npmHome();
});
// Bun writes the source into the folder name: "x@1.0.0@@host@@@1" for another registry, "@G@", "@GH@" and "@T@" for git and links.
export const bunCache = tell(async (d) => {
  const look = (at) => first(dir(at), (e) => {
    const m = /@@([^@]+)@@@\d+(_patch_hash=\w+)?$/.exec(e.name);
    if (m) { const host = m[1].split('__')[0].toLowerCase(); if (!NPM.has(host)) return from(host); }
    if (/^@(G|GH|T)@/.test(e.name) || /\.git$/.test(e.name)) return from('a git repository or a direct link');
    return e.isDirectory() && e.name[0] === '@' && !e.name.includes('@@@') ? look(path.join(at, e.name)) : null;
  });
  return look(d) || npmHome();
});
export const yarnCache = tell(async (d) => {
  const r = await run('grep', ['-rhoaE', '--include=.yarn-metadata.json', '"resolved": ?"[^"]*"', d], { timeout: 300000 });
  if (r.code !== 0 || r.cut) return UNKNOWN;
  return first(new Set(r.out.split('\n').filter(Boolean).map((l) => /: ?"([^"/]*\/\/[^/"]*)/.exec(l)?.[1] || '')), (u) => judge(u, NPM)) || npmHome();
});
// Go: modules fetched from the repository itself, not through the public mirror, leave a copy in cache/vcs.
export const goModules = tell(async (d) => {
  const vcs = path.join(d, 'cache/vcs'), all = dir(vcs);
  const at = [...new Set(all.filter((e) => e.name.endsWith('.info')).map((e) => rd(path.join(vcs, e.name)).trim().replace(/^\w+:/, '').replace(/^\w+:\/\/(.*@)?/, '')))].filter(Boolean);
  if (all.length) return `Some modules came straight from their repository, so they may be private${at.length ? `: ${at.slice(0, 3).join(', ')}${at.length > 3 ? ` and ${at.length - 3} more` : ''}` : ''}.`;
  if (/(^|[\s;])(goprivate|gonoproxy|gonosumdb|goproxy)[=\s]/im.test(shell)) return 'Your shell settings change where Go gets modules, so some may be private.';
  const env = await run('go', ['env', 'GOPRIVATE', 'GONOPROXY', 'GOPROXY'], { timeout: 15000 });
  if (env.code !== 0) return UNKNOWN;
  const [priv, noproxy, proxy] = env.out.split('\n').map((l) => l.trim());
  if (priv || noproxy) return `Go is set up with private modules (${priv || noproxy}).`;
  return proxy && proxy.split(/[,|]/).every((x) => ['https://proxy.golang.org', 'direct', 'off'].includes(x.replace(/\/$/, ''))) ? null : 'Go downloads through a proxy of your own.';
});
// Gradle keeps the address of everything it downloaded.
export const gradleCache = tell(async (d) => {
  const mods = path.join(d, 'modules-2'); if (!dir(mods).length) return null;
  let seen = false;
  for (const e of dir(mods)) if (/^metadata-/.test(e.name)) {
    let t = ''; try { t = fs.readFileSync(path.join(mods, e.name, 'resource-at-url.bin'), 'latin1'); } catch (x) { gone(x); }
    for (const m of t.matchAll(/\w+:\/\/[A-Za-z0-9.@:_-]+/g)) { seen = true; const r = judge(m[0], MAVEN); if (r) return r; }
  }
  if (/^\s*authToken\s*=/m.test(rd(h('.gradle/gradle.properties')))) return 'Your Gradle settings hold a JitPack token for private packages.';
  return seen || !dir(path.join(mods, 'files-2.1')).length ? null : UNKNOWN;
});
// crates.io itself has these two names. Any other registry on GitHub gets the same start with another number.
export const cargo = tell(async (d) => first(dir(d), (e) => (/^(index\.crates\.io-[0-9a-f]+|github\.com-1ecc6299db9ec823)$/.test(e.name) ? null : from(e.name.replace(/-[0-9a-f]+$/, '')))));
export const uvCache = tell(async (d) => {
  for (const e of dir(d)) {
    if (/^git-v/.test(e.name) && dir(path.join(d, e.name)).length) return from('a git repository');
    if (/^(wheels|simple|sdists|built-wheels|flat-index)-v/.test(e.name)) for (const s of dir(path.join(d, e.name))) if (!['pypi', 'path', 'editable', '.git', '.gitignore'].includes(s.name) && dir(path.join(d, e.name, s.name)).length) return from('another index or a direct link');
  }
  return pipHome();
});
// CocoaPods keeps the spec of each pod that did not come from its public list, with its address.
const POD_HTTP = new Set([...MAVEN, 'archives.boost.io', 'boostorg.jfrog.io', 'github.com']);
const POD_GIT = /^https:\/\/github\.com\/(facebook|google|fmtlib|fastfloat|react-native-community|expo|software-mansion|getsentry|firebase|CocoaPods)\//i;
export const cocoapods = tell(async (cache) => {
  const repo = dir(h('.cocoapods/repos')).find((x) => !x.isFile() && !/^(trunk|master|cocoapods)$/i.test(x.name));
  if (repo) return `CocoaPods also uses the source "${repo.name}", which may be private.`;
  for (const e of dir(path.join(cache, 'Pods/External'))) if (!dir(path.join(cache, 'Pods/Specs/External', e.name)).length) return UNKNOWN;
  for (const e of dir(path.join(cache, 'Pods/Specs/External'))) for (const f of dir(path.join(cache, 'Pods/Specs/External', e.name))) {
    const s = JSON.parse(rd(path.join(cache, 'Pods/Specs/External', e.name, f.name))).source || {};
    if (s.git ? !POD_GIT.test(s.git) : !s.http || judge(s.http, POD_HTTP)) return from(`the pod ${e.name}`);
  }
  return null;
});
// Swift packages of one Xcode project. A private https address on github.com looks the same as a public one.
export const swiftPackages = tell(async (derived) => {
  const d = path.join(derived, 'SourcePackages');
  if (dir(path.join(d, 'registry')).length) return from('a package registry');
  if (dir(path.join(d, 'artifacts')).length) { // finished programs that packages download
    const t = rd(path.join(d, 'workspace-state.json')); if (!t) return UNKNOWN;
    const r = first([...t.matchAll(/"url"\s*:\s*"((?:[^"\\]|\\.)*)"/g)], (m) => judge(JSON.parse(`"${m[1]}"`), new Set(['github.com', 'dl.google.com']))); if (r) return r;
  }
  return first(dir(path.join(d, 'repositories')), (e) => { const u = /^\s*url\s*=\s*(\S+)/m.exec(rd(path.join(d, 'repositories', e.name, 'config')))?.[1]; return u ? judge(u, new Set(['github.com'])) : UNKNOWN; });
});

// ── One project: its settings and every lockfile from its folder up to the top of the repository.
const LOCKS = {
  'package-lock.json': npmLock, 'npm-shrinkwrap.json': npmLock, 'bun.lock': bunLock, 'bun.lockb': () => UNKNOWN,
  'pnpm-lock.yaml': (t, d) => pnpmUsed(d) || first(t.split('\n').filter((l) => /^\s*resolution:/.test(l)), (l) => {
    const m = /resolution:\s*\{(.*)\}\s*$/.exec(l); if (!m) return UNKNOWN;
    if (/\btype:\s*directory\b/.test(m[1])) return null;
    const tar = /tarball:\s*['"]?([^,'"}\s]+)/.exec(m[1])?.[1];
    return /\b(repo|type|commit|path):/.test(m[1]) ? from('a git repository or a file') : tar ? judge(tar, NPM) : /integrity:/.test(m[1]) ? null : UNKNOWN;
  }),
  'yarn.lock': (t) => (/^__metadata:/m.test(t)
    ? first([...t.matchAll(/^\s+resolution:\s*"([^"]*)"/gm)].map((m) => m[1]), (s) => (/__archiveUrl/.test(s) ? from('another registry') : /^(@[^/]+\/)?[^@]+@(npm:|workspace:|link:|portal:|patch:[^:]*@npm%3A)/.test(s) ? null : from('a git repository or a file')))
    : first(t.split('\n'), (l) => { const m = /^\s+resolved\s+"?([^"\s]+)/.exec(l); return m ? judge(m[1], NPM) : /^\S.*:$/.test(l) && /@(file|git|github|gitlab|bitbucket|gist|ssh|https?|git\+\w+):/.test(l) ? from('a git repository or a file') : null; })),
};
// The lockfile does not name the registry. pnpm writes the ones it used into node_modules.
function pnpmUsed(d) {
  const t = rd(path.join(d, 'node_modules/.modules.yaml')); let list = [];
  try { list = Object.values(JSON.parse(t).registries || {}); } catch { list = (/^registries:\n((?:[ \t]+.*\n?)+)/m.exec(t)?.[1] || '').split('\n').filter((l) => l.trim()).map((l) => /:\s+["']?([^"'\s]+)["']?\s*$/.exec(l)?.[1] || ''); }
  return list.length ? first(list, (u) => judge(String(u), NPM)) : UNKNOWN;
}
function npmLock(t) {
  let bad = null;
  const see = (o, name, old) => {
    if (bad || !o || typeof o !== 'object') return;
    const v = typeof o.version === 'string' ? o.version : '';
    if (/[:/]/.test(v) && !/^npm:/.test(v)) bad = from('a git repository or a file');
    else if (typeof o.resolved === 'string' && !o.link) bad = judge(o.resolved, NPM);
    else if (v && !o.link && !o.inBundle && !o.bundled && (old || name.includes('node_modules/'))) bad = UNKNOWN; // npm can leave the address out
    for (const [k, x] of Object.entries(o.dependencies || {})) if (typeof x === 'object') see(x, k, true);
  };
  const j = JSON.parse(t);
  if (!j.packages && !j.dependencies && !j.lockfileVersion && Object.keys(j).length) return UNKNOWN;
  for (const [k, o] of Object.entries(j.packages || {})) if (k) see({ ...o, dependencies: null }, k);
  see({ dependencies: j.dependencies });
  return bad;
}
function bunLock(t) {
  const at = t.search(/^\s*"packages":\s*\{/m); if (at < 0) return t.trim() === '{}' || (/"lockfileVersion"/.test(t) && !/"packages"/.test(t)) ? null : UNKNOWN;
  return first(t.slice(at).split('\n').slice(1), (l) => {
    const m = /^\s*"[^"]+":\s*\["((?:@[^/"]+\/)?[^@"]+)@([^"]*)"(?:,\s*"([^"]*)")?/.exec(l);
    if (!m) return /^\s*"[^"]+":\s*\[/.test(l) ? UNKNOWN : null;
    if (/^(workspace|link|root):/.test(m[2])) return null;
    if (!/^\d/.test(m[2])) return from('a git repository or a file');
    return m[3] && /:\/\//.test(m[3]) ? judge(m[3], NPM) : null;
  });
}
const pyUrls = (l) => l.split(/[\s"'<>,{}[\]]+/).filter((v) => /:\/\/|^\$/.test(v)).map((v) => v.replace(/^[\w-]+=/, ''));
function requirements(file, depth = 0) {
  if (depth > 6) return UNKNOWN;
  let t; try { t = fs.readFileSync(file, 'utf8'); } catch { return UNKNOWN; }
  return first(t.replace(/\\\r?\n/g, ' ').split('\n').map((l) => l.replace(/(^|\s)#.*$/, '').trim()).filter(Boolean), (l) => {
    let m;
    if ((m = /^(?:-r|-c|--requirement|--constraint)[\s=]*(\S+)$/.exec(l))) return /:\/\//.test(m[1]) ? from('a direct link') : requirements(path.resolve(path.dirname(file), m[1]), depth + 1);
    if ((m = /^(?:-i|-f|--index-url|--extra-index-url|--find-links)[\s=]*(\S+)$/.exec(l))) return judge(m[1], PYPI);
    if ((m = /^--trusted-host[\s=]*([\w.-]+)$/.exec(l))) return PYPI.has(m[1].toLowerCase()) ? null : from(m[1]);
    if (/^--(no-binary|only-binary|prefer-binary|pre|require-hashes|no-index|use-feature)\b/.test(l) || /^(-e|--editable)[\s=]*\.{1,2}(\/[\w./-]*)?(\[[\w,-]+\])?$/.test(l)) return null;
    return /^[A-Za-z0-9][\w.-]*\s*(\[[\w\s,.-]*\])?\s*($|[=<>!~;(])/.test(l) && !/:\/\//.test(l) && !/\s@\s/.test(l) ? null : from('a git repository, a file or a direct link');
  });
}
const toml = (t) => { let sec = ''; return body(t).map((l) => { const m = /^\s*\[+([^\]]+)\]+\s*(#.*)?$/.exec(l); if (m) sec = m[1].trim(); return [sec, l]; }); };
const PYFILES = {
  'uv.lock': (t) => (/^source = \{ (?!registry|virtual|editable|directory)/m.test(t) || /\{ path = /.test(t) ? from('a git repository, a file or a direct link') : first(body(t).flatMap(pyUrls), (u) => judge(u, PYPI))),
  'poetry.lock': (t) => first(toml(t).filter(([s]) => s === 'package.source'), ([, l]) => (/^type\s*=\s*"(git|url|file|directory)"/.test(l) ? from('a git repository, a file or a direct link') : /^url\s*=/.test(l) ? first(pyUrls(l), (u) => judge(u, PYPI)) || (/:\/\//.test(l) ? null : UNKNOWN) : null)),
  'Pipfile.lock': (t) => { const j = JSON.parse(t); return first(j._meta?.sources || [], (s) => judge(s.url || '', PYPI)) || first(Object.entries(j).filter(([k]) => k !== '_meta').flatMap(([, v]) => Object.values(v)), (p) => (p.git || p.path || p.file || p.hg ? from('a git repository or a file') : null)); },
  'pyproject.toml': pyToml, Pipfile: pyToml, 'uv.toml': (t) => everyUrl(t, PYPI),
};
function pyToml(t) {
  return first(toml(t), ([s, l]) => {
    if (/@\s*(git\+|https?:|file:|ssh:|hg\+)/.test(l) || (/(^|\.)(sources?|dependencies|packages|dev-packages|group)(\.|$)/.test(s) && /(^|[{,\s])(git|url|hg|path|file)\s*=/.test(l) && !/^(tool\.\w+\.)?sources?$/.test(s)) || (/^tool\.uv\.sources/.test(s) && /\b(git|url|path)\s*=/.test(l))) return from('a git repository, a file or a direct link');
    if (!s || /^tool\.uv(\.|$)/.test(s) || /(^|\.)(index|source|sources)$/.test(s) || /^\s*(extra-|default-)?index(-url)?\s*=|^\s*find-links\s*=/.test(l)) return first(pyUrls(l), (u) => judge(u, PYPI));
    return null;
  });
}
function podLock(t) {
  let sec = '';
  return first(t.split('\n'), (l) => {
    if (/^\S/.test(l)) { sec = l.replace(/:.*$/, ''); return null; }
    if (sec === 'SPEC REPOS' && /^ {2}\S/.test(l)) return /^ {2}"?(trunk|master|https:\/\/(github\.com\/CocoaPods\/Specs(\.git)?|cdn\.cocoapods\.org\/?))"?:$/i.test(l) ? null : from('another pod source');
    if (sec === 'EXTERNAL SOURCES' && /^ {4}\S/.test(l)) return /^ {4}:?"?:?(path|tag|branch|commit)"?:/.test(l) || (/^ {4}:podspec:.*node_modules\//.test(l) && !/:\/\//.test(l)) ? null : from('a git repository or a direct link');
    return null;
  });
}
export const projectPackages = tell(async (name, d, top) => {
  const ups = []; for (let x = d; ; x = path.dirname(x)) { ups.push(x); if (x === top || x.length <= 1) break; }
  const files = (table) => first(ups, (x) => first(Object.entries(table), ([f, check]) => { const t = rd(path.join(x, f)); return t ? check(t, x) : null; }));
  if (name === 'node_modules') return first(ups, (x) => npmSettings(x, true)) || files(LOCKS) || npmHome();
  if (name.endsWith('venv')) {
    // pip and uv note every git, file and direct link install inside the environment.
    for (const l of ['lib', 'lib64']) for (const v of dir(path.join(d, name, l))) for (const e of dir(path.join(d, name, l, v.name, 'site-packages'))) if (e.name.endsWith('.dist-info')) {
      const t = rd(path.join(d, name, l, v.name, 'site-packages', e.name, 'direct_url.json')); if (!t) continue;
      const u = JSON.parse(t).url || ''; if (!u.startsWith('file://') || !inside(decodeURIComponent(u.slice(7)), top) || !fs.existsSync(decodeURIComponent(u.slice(7)))) return from('a git repository, a file or a direct link');
    }
    const lists = (x) => [...dir(x).filter((e) => /requirements.*\.txt$/.test(e.name)).map((e) => path.join(x, e.name)), ...dir(path.join(x, 'requirements')).filter((e) => /\.txt$/.test(e.name)).map((e) => path.join(x, 'requirements', e.name))];
    return everyUrl(rd(path.join(d, name, 'pip.conf')), PYPI) || files(PYFILES) || first(ups, (x) => first(lists(x), (f) => requirements(f))) || pipHome();
  }
  if (name === 'Pods') return podLock(rd(path.join(d, 'Podfile.lock'))) || first(body(rd(path.join(d, 'Podfile'))).filter((l) => /^\s*source\b/.test(l)), (l) => (/^\s*source\s*\(?\s*['"]https:\/\/(cdn\.cocoapods\.org\/?|github\.com\/CocoaPods\/Specs(\.git)?)['"]/i.test(l) ? null : from('another pod source')));
  return null;
});
