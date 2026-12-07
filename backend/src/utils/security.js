const path = require('path');
const config = require('../config');

const GITHUB_HTTPS_REGEX = /^https:\/\/github\.com\/([a-zA-Z0-9_.-]+)\/([a-zA-Z0-9_.-]+?)(\.git)?\/?$/;
const BRANCH_REGEX = /^[a-zA-Z0-9._/-]{1,120}$/;
const SLUG_REGEX = /^[a-z0-9][a-z0-9-]{1,48}[a-z0-9]$/;
const ENV_KEY_REGEX = /^[A-Z_][A-Z0-9_]{0,63}$/;
const LEADING_ENV_REGEX = /^([A-Z_][A-Z0-9_]{0,63})=([^\s;&|`$<>]+)$/;

// Disallow shell metacharacters that allow command chaining, redirection, or subshell injection.
// Note: $PORT and ${PORT} are explicitly permitted as safe runtime port placeholders.
const FORBIDDEN_CMD_PATTERNS = [
  /[;`|<>&]/,
  /\$\(/,
  /\$\{(?!PORT\})/,
  /\$(?!PORT\b|\{PORT\})/,
  /\bsudo\b/i,
  /\brm\s+-rf\s+\//i,
  /\bmkfs\b/i,
  /\bdd\s+if=/i,
  /\bchmod\s+777\b/i,
  /\bcurl\b.*\|\s*(sh|bash)/i,
  /\bwget\b.*\|\s*(sh|bash)/i,
];

function validateGitHubRepoUrl(url) {
  if (!url || typeof url !== 'string') {
    return { valid: false, error: 'Repository URL is required.' };
  }
  const trimmed = url.trim();
  const match = trimmed.match(GITHUB_HTTPS_REGEX);
  if (!match) {
    return {
      valid: false,
      error: 'Only valid HTTPS GitHub repository URLs (https://github.com/owner/repo) are allowed.',
    };
  }
  const owner = match[1];
  const repo = match[2];
  if (owner === '..' || repo === '..' || owner.startsWith('.') || repo.startsWith('.')) {
    return { valid: false, error: 'Invalid repository owner or name.' };
  }
  const normalizedUrl = `https://github.com/${owner}/${repo}.git`;
  return {
    valid: true,
    owner,
    repo,
    normalizedUrl,
    displayUrl: `https://github.com/${owner}/${repo}`,
  };
}

function buildAuthenticatedCloneUrl(normalizedUrl, token = '') {
  if (!token || !String(token).trim()) return normalizedUrl;
  const cleanToken = String(token).trim();
  return normalizedUrl.replace('https://github.com/', `https://x-access-token:${encodeURIComponent(cleanToken)}@github.com/`);
}

function sanitizeRepoUrlForLog(text) {
  if (!text) return '';
  return String(text).replace(/https:\/\/x-access-token:[^@]+@github\.com\//gi, 'https://x-access-token:***REDACTED***@github.com/');
}

function validateBranch(branch) {
  if (!branch || typeof branch !== 'string') {
    return { valid: false, error: 'Git branch is required.' };
  }
  const trimmed = branch.trim();
  if (!BRANCH_REGEX.test(trimmed) || trimmed.includes('..') || trimmed.startsWith('-') || trimmed.startsWith('/')) {
    return { valid: false, error: 'Invalid Git branch name.' };
  }
  return { valid: true, branch: trimmed };
}

function toProjectSlug(name) {
  const base = String(name || 'app')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return base.length >= 3 ? base : `app-${base || 'site'}`;
}

function validateSlug(slug) {
  return typeof slug === 'string' && SLUG_REGEX.test(slug);
}

function resolveSafePath(workspaceDir, relativeSubpath = '.') {
  const base = path.resolve(workspaceDir);
  const cleaned = String(relativeSubpath || '.').replace(/^\/+/, '');
  const target = path.resolve(base, cleaned);
  if (target !== base && !target.startsWith(base + path.sep)) {
    throw new Error(`Path traversal blocked: "${relativeSubpath}" escapes workspace.`);
  }
  return target;
}

function validateCommand(cmd, label = 'Command') {
  if (!cmd || typeof cmd !== 'string') {
    return { valid: true, cmd: '' };
  }
  const trimmed = cmd.trim();
  if (trimmed.length > 400) {
    return { valid: false, error: `${label} exceeds maximum length of 400 characters.` };
  }
  for (const pattern of FORBIDDEN_CMD_PATTERNS) {
    if (pattern.test(trimmed)) {
      return {
        valid: false,
        error: `${label} contains disallowed shell operators or unsafe patterns. Use a single executable with arguments (only $PORT / \${PORT} variables are allowed).`,
      };
    }
  }
  const parsed = parseCommandArgs(trimmed);
  if (!parsed.bin) {
    return { valid: false, error: `${label} must specify an executable.` };
  }
  return { valid: true, cmd: trimmed };
}

/**
 * Splits a command string into { bin, args, envOverrides } without invoking a shell.
 * Supports leading KEY=VALUE pairs and safe $PORT / ${PORT} substitution.
 */
function parseCommandArgs(cmd, runtimeEnv = {}) {
  const tokens = [];
  let current = '';
  let quote = null;
  for (let i = 0; i < cmd.length; i++) {
    const ch = cmd[i];
    if (quote) {
      if (ch === quote) {
        quote = null;
      } else {
        current += ch;
      }
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (/\s/.test(ch)) {
      if (current) {
        tokens.push(current);
        current = '';
      }
    } else {
      current += ch;
    }
  }
  if (current) tokens.push(current);

  const envOverrides = {};
  let idx = 0;
  while (idx < tokens.length) {
    const m = tokens[idx].match(LEADING_ENV_REGEX);
    if (m && idx < tokens.length - 1) {
      envOverrides[m[1]] = m[2];
      idx++;
    } else {
      break;
    }
  }

  const portVal = runtimeEnv.PORT !== undefined ? String(runtimeEnv.PORT) : null;
  const substitutePort = (token) => {
    if (!portVal) return token;
    return token.replace(/\$\{PORT\}|\$PORT\b/g, portVal);
  };

  const cmdTokens = tokens.slice(idx).map(substitutePort);
  return {
    bin: cmdTokens[0] || '',
    args: cmdTokens.slice(1),
    envOverrides,
  };
}

function validateEnvKey(key) {
  return typeof key === 'string' && ENV_KEY_REGEX.test(key);
}

function isRepoAllowed(repoUrl, approvedRepos = []) {
  const normalized = repoUrl.toLowerCase().replace(/\.git$/, '').replace(/\/$/, '');
  if (!config.prototypeRestrictRepos) {
    return true;
  }
  const allowedList = [
    ...config.allowedRepoPrefixes,
    ...approvedRepos.map((r) => r.repoUrl),
  ];
  if (allowedList.length === 0) {
    return false;
  }
  return allowedList.some((entry) => {
    const raw = String(entry || '').trim().toLowerCase().replace(/\.git$/, '');
    if (!raw) return false;
    if (raw === 'https://github.com' || raw === 'https://github.com/') {
      return false;
    }
    if (raw.endsWith('/')) {
      return normalized.startsWith(raw);
    }
    return normalized === raw;
  });
}

function assertNotRunningAsRoot() {
  if (typeof process.getuid === 'function' && process.getuid() === 0) {
    console.warn('[SECURITY WARNING] Backend is running as root (UID 0). On Termux/Linux, run as a non-root user.');
    return false;
  }
  return true;
}

module.exports = {
  validateGitHubRepoUrl,
  buildAuthenticatedCloneUrl,
  sanitizeRepoUrlForLog,
  validateBranch,
  toProjectSlug,
  validateSlug,
  resolveSafePath,
  validateCommand,
  parseCommandArgs,
  validateEnvKey,
  isRepoAllowed,
  assertNotRunningAsRoot,
};
