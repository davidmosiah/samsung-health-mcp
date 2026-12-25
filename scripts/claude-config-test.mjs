// `setup --client claude` writes to a file that belongs to the person, not to us: Claude Desktop
// keeps every connector there. 0.8.0 replaced the whole file. These cases pin the merge.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

const OURS = { command: 'npx', args: ['-y', 'samsung-health-mcp-unofficial'] };
const homes = [];

function desktop(content) {
  const home = mkdtempSync(join(tmpdir(), 'samsung-health-claude-'));
  homes.push(home);
  const path = join(home, 'Library', 'Application Support', 'Claude', 'claude_desktop_config.json');
  if (content !== undefined) {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content);
  }
  const setup = (...extra) => spawnSync(process.execPath, ['dist/index.js', 'setup', '--client', 'claude', ...extra], {
    encoding: 'utf8',
    env: { ...process.env, HOME: home, USERPROFILE: home }
  });
  const backups = () => readdirSync(dirname(path)).filter((name) => name.includes('.bak-'));
  return { path, setup, backups, read: () => readFileSync(path, 'utf8') };
}

try {
  // Other connectors and settings survive, and the old file is kept next to the new one.
  const existing = {
    globalShortcut: 'Alt+Space',
    mcpServers: { notes: { command: 'node', args: ['notes.js'], env: { TOKEN: 'keep-me' } }, remote: { url: 'https://example.com/mcp' } },
    preferences: { theme: 'dark' }
  };
  const before = JSON.stringify(existing);
  const used = desktop(before);
  const first = used.setup('--json');
  assert.equal(first.status, 0, first.stderr);
  assert.deepEqual(JSON.parse(used.read()), { ...existing, mcpServers: { ...existing.mcpServers, samsung_health: OURS } });
  const backup = JSON.parse(first.stdout).claude_config_backup_path;
  assert.equal(readFileSync(backup, 'utf8'), before);
  if (process.platform !== 'win32') {
    assert.equal(statSync(used.path).mode & 0o777, 0o600);
    assert.equal(statSync(backup).mode & 0o777, 0o600);
  }

  // Running it again changes nothing and leaves no second copy.
  const after = used.read();
  assert.equal(used.setup().status, 0);
  assert.equal(used.read(), after);
  assert.equal(used.backups().length, 1);

  // An entry with its own env keeps it, even when the rest of the entry is renewed.
  const custom = desktop(JSON.stringify({ mcpServers: { samsung_health: { command: 'old', env: { EXPORT: '/data' } } } }));
  assert.equal(custom.setup().status, 0);
  assert.deepEqual(JSON.parse(custom.read()).mcpServers.samsung_health, { ...OURS, env: { EXPORT: '/data' } });

  // A file we can't read is left exactly as it was, and the message says so.
  for (const broken of ['{ "mcpServers": { "notes": ', '[]', '{"mcpServers":[]}', '{"mcpServers":null}']) {
    const file = desktop(broken);
    const result = file.setup();
    assert.notEqual(result.status, 0, broken);
    assert.match(result.stderr + result.stdout, /left untouched/);
    assert.equal(file.read(), broken);
    assert.deepEqual(file.backups(), []);
  }

  // No file yet, or an empty one: written from scratch, nothing to back up.
  for (const content of [undefined, '', '\uFEFF{}']) {
    const fresh = desktop(content);
    const result = fresh.setup();
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(JSON.parse(fresh.read()).mcpServers, { samsung_health: OURS });
  }

  // The file for other clients is ours alone and is still replaced.
  const generic = desktop();
  assert.equal(generic.setup('--client', 'generic').status, 0);
  assert.equal(existsSync(generic.path), false);

  console.log(JSON.stringify({ ok: true, suite: 'claude-config' }));
} finally {
  for (const home of homes) rmSync(home, { recursive: true, force: true });
}
