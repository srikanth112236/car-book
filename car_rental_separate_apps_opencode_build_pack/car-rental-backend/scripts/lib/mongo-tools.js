const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

/**
 * Resolve MongoDB Database Tools binaries even when the installer did not add
 * them to PATH. Explicit env vars win, then PATH, then standard install dirs.
 *
 *   MONGODUMP_PATH=...
 *   MONGORESTORE_PATH=...
 *   MONGO_TOOLS_DIR=...
 */
function candidates(name) {
  const exe = process.platform === 'win32' ? `${name}.exe` : name;
  const envPath = process.env[`${name.toUpperCase()}_PATH`];
  const out = [];

  if (envPath) out.push(envPath.trim());

  try {
    const lookup = process.platform === 'win32' ? 'where' : 'which';
    const found = execFileSync(lookup, [name], {
      encoding: 'utf8',
      timeout: 5000,
      stdio: ['ignore', 'pipe', 'ignore'],
    })
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    out.push(...found);
  } catch {
    /* not on PATH */
  }

  const toolsDir = String(process.env.MONGO_TOOLS_DIR || '').trim();
  if (toolsDir) out.push(path.join(toolsDir, exe));

  if (process.platform === 'win32') {
    const root = 'C:\\Program Files\\MongoDB\\Tools';
    out.push(path.join(root, '100', 'bin', exe));
    try {
      for (const version of fs.readdirSync(root)) {
        out.push(path.join(root, version, 'bin', exe));
      }
    } catch {
      /* standard directory absent */
    }
  }

  out.push(name);
  return [...new Set(out)];
}

function resolveMongoTool(name) {
  const errors = [];
  for (const candidate of candidates(name)) {
    try {
      execFileSync(candidate, ['--version'], {
        stdio: 'ignore',
        timeout: 5000,
      });
      return candidate;
    } catch (error) {
      errors.push(`${candidate}: ${error.message}`);
    }
  }
  throw new Error(
    `${name} was not found. Install MongoDB Database Tools or set ${name.toUpperCase()}_PATH. ` +
      `Checked: ${errors.join('; ')}`,
  );
}

function mongoToolVersion(name) {
  try {
    const tool = resolveMongoTool(name);
    const text = execFileSync(tool, ['--version'], { encoding: 'utf8', timeout: 5000 });
    return { path: tool, version: text.split(/\r?\n/)[0].trim() };
  } catch (error) {
    return { path: null, version: null, error: error.message };
  }
}

module.exports = { resolveMongoTool, mongoToolVersion };
