const fs = require('fs');
const path = require('path');

function detectPackageManager(projectDir) {
  if (fs.existsSync(path.join(projectDir, 'pnpm-lock.yaml'))) return 'pnpm';
  if (fs.existsSync(path.join(projectDir, 'yarn.lock'))) return 'yarn';
  if (fs.existsSync(path.join(projectDir, 'bun.lockb')) || fs.existsSync(path.join(projectDir, 'bun.lock'))) return 'bun';
  return 'npm';
}

function getDefaultInstallCommand(pm) {
  if (pm === 'pnpm') return 'pnpm install --frozen-lockfile';
  if (pm === 'yarn') return 'yarn install --frozen-lockfile';
  if (pm === 'bun') return 'bun install';
  return 'npm install';
}

function detectFrameworkFromFiles(projectDir) {
  const pkgPath = path.join(projectDir, 'package.json');
  const pm = detectPackageManager(projectDir);
  const installCommand = getDefaultInstallCommand(pm);

  if (!fs.existsSync(pkgPath)) {
    // Check for static HTML
    if (fs.existsSync(path.join(projectDir, 'index.html'))) {
      return {
        framework: 'static',
        label: 'Static HTML / CSS / JS',
        packageManager: pm,
        installCommand: '',
        buildCommand: '',
        outputDirectory: '.',
        startCommand: '',
        isStatic: true,
      };
    }
    return {
      framework: 'other',
      label: 'Custom Project',
      packageManager: pm,
      installCommand: '',
      buildCommand: '',
      outputDirectory: '.',
      startCommand: '',
      isStatic: true,
    };
  }

  let pkg = {};
  try {
    pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
  } catch {
    pkg = {};
  }

  return detectFrameworkFromPackageJson(pkg, pm, installCommand, projectDir);
}

function detectFrameworkFromPackageJson(pkg, pm = 'npm', installCommand = '', projectDir = null) {
  const deps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };
  const scripts = pkg.scripts || {};
  const resolvedInstall = installCommand || getDefaultInstallCommand(pm);

  const runPrefix = pm === 'npm' ? 'npm run' : pm;

  if (deps.next) {
    return {
      framework: 'nextjs',
      label: 'Next.js',
      packageManager: pm,
      installCommand: resolvedInstall,
      buildCommand: scripts.build ? `${runPrefix} build` : 'npx next build',
      outputDirectory: '.next',
      startCommand: scripts.start ? `${runPrefix} start` : 'npx next start',
      isStatic: false,
    };
  }

  if (deps.vite || (projectDir && (fs.existsSync(path.join(projectDir, 'vite.config.ts')) || fs.existsSync(path.join(projectDir, 'vite.config.js'))))) {
    return {
      framework: 'vite',
      label: deps.react ? 'React + Vite' : 'Vite',
      packageManager: pm,
      installCommand: resolvedInstall,
      buildCommand: scripts.build ? `${runPrefix} build` : 'npx vite build',
      outputDirectory: 'dist',
      startCommand: '',
      isStatic: true,
    };
  }

  if (deps['react-scripts']) {
    return {
      framework: 'cra',
      label: 'Create React App',
      packageManager: pm,
      installCommand: resolvedInstall,
      buildCommand: `${runPrefix} build`,
      outputDirectory: 'build',
      startCommand: '',
      isStatic: true,
    };
  }

  if (deps.astro) {
    return {
      framework: 'astro',
      label: 'Astro',
      packageManager: pm,
      installCommand: resolvedInstall,
      buildCommand: `${runPrefix} build`,
      outputDirectory: 'dist',
      startCommand: '',
      isStatic: true,
    };
  }

  if (deps.express || deps.fastify || deps.koa || deps.hono || scripts.start) {
    return {
      framework: 'nodejs',
      label: deps.express ? 'Express / Node.js' : 'Node.js Server',
      packageManager: pm,
      installCommand: resolvedInstall,
      buildCommand: scripts.build ? `${runPrefix} build` : '',
      outputDirectory: '.',
      startCommand: scripts.start ? `${runPrefix} start` : `node ${pkg.main || 'index.js'}`,
      isStatic: false,
    };
  }

  if (scripts.build) {
    return {
      framework: 'static-build',
      label: 'Static Site (with Build)',
      packageManager: pm,
      installCommand: resolvedInstall,
      buildCommand: `${runPrefix} build`,
      outputDirectory: 'dist',
      startCommand: '',
      isStatic: true,
    };
  }

  return {
    framework: 'static',
    label: 'Static HTML',
    packageManager: pm,
    installCommand: '',
    buildCommand: '',
    outputDirectory: '.',
    startCommand: '',
    isStatic: true,
  };
}

async function detectFromGitHubRemote(owner, repo, branch = 'main') {
  const rawUrl = `https://raw.githubusercontent.com/${owner}/${repo}/${encodeURIComponent(branch)}/package.json`;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const res = await fetch(rawUrl, { signal: controller.signal });
    clearTimeout(timer);
    if (res.ok) {
      const pkg = await res.json();
      return {
        detected: true,
        source: 'github-package-json',
        ...detectFrameworkFromPackageJson(pkg, 'npm'),
      };
    }
  } catch {
    // Fallback below
  }

  // Check if index.html exists
  try {
    const htmlRes = await fetch(`https://raw.githubusercontent.com/${owner}/${repo}/${encodeURIComponent(branch)}/index.html`);
    if (htmlRes.ok) {
      return {
        detected: true,
        source: 'github-index-html',
        framework: 'static',
        label: 'Static HTML / CSS / JS',
        packageManager: 'npm',
        installCommand: '',
        buildCommand: '',
        outputDirectory: '.',
        startCommand: '',
        isStatic: true,
      };
    }
  } catch {
    // ignore
  }

  return {
    detected: false,
    source: 'default',
    framework: 'vite',
    label: 'Vite / React (Default)',
    packageManager: 'npm',
    installCommand: 'npm install',
    buildCommand: 'npm run build',
    outputDirectory: 'dist',
    startCommand: '',
    isStatic: true,
  };
}

module.exports = {
  detectPackageManager,
  detectFrameworkFromFiles,
  detectFrameworkFromPackageJson,
  detectFromGitHubRemote,
};
