const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const runtimeCache = new Map();

function hasExecutable(bin) {
  if (runtimeCache.has(bin)) return runtimeCache.get(bin);
  const candidates = process.platform === 'win32' ? [`${bin}.exe`, `${bin}.cmd`, bin] : [bin];
  let found = false;
  for (const c of candidates) {
    try {
      execFileSync(c, ['--version'], { stdio: 'ignore', timeout: 2500 });
      found = true;
      break;
    } catch (err) {
      // Some tools like `go version` exit 0 on `version`, not `--version`
      if (bin === 'go') {
        try {
          execFileSync('go', ['version'], { stdio: 'ignore', timeout: 2500 });
          found = true;
          break;
        } catch {
          // ignore
        }
      }
      if (err && err.status !== undefined && err.code !== 'ENOENT') {
        // Binary exists even if --version returned non-zero
        found = true;
        break;
      }
    }
  }
  runtimeCache.set(bin, found);
  return found;
}

function getAvailableRuntimes() {
  return {
    git: hasExecutable('git'),
    node: hasExecutable('node'),
    npm: hasExecutable('npm'),
    pnpm: hasExecutable('pnpm'),
    yarn: hasExecutable('yarn'),
    bun: hasExecutable('bun'),
    python: hasExecutable('python3') || hasExecutable('python'),
    pythonBin: hasExecutable('python3') ? 'python3' : hasExecutable('python') ? 'python' : 'python3',
    pip: hasExecutable('pip3') || hasExecutable('pip'),
    uv: hasExecutable('uv'),
    poetry: hasExecutable('poetry'),
    go: hasExecutable('go'),
    cargo: hasExecutable('cargo'),
    java: hasExecutable('java'),
    mvn: hasExecutable('mvn'),
    gradle: hasExecutable('gradle'),
    php: hasExecutable('php'),
    composer: hasExecutable('composer'),
    ruby: hasExecutable('ruby'),
    dotnet: hasExecutable('dotnet'),
    docker: hasExecutable('docker'),
  };
}

function detectPackageManager(projectDir, filesSet = null) {
  const has = (f) => (filesSet ? filesSet.has(f) : fs.existsSync(path.join(projectDir, f)));
  if (has('pnpm-lock.yaml')) return 'pnpm';
  if (has('yarn.lock')) return 'yarn';
  if (has('bun.lockb') || has('bun.lock')) return 'bun';
  if (has('package-lock.json')) return 'npm';
  return 'npm';
}

function getDefaultInstallCommand(pm) {
  if (pm === 'pnpm') return 'pnpm install --frozen-lockfile';
  if (pm === 'yarn') return 'yarn install --frozen-lockfile';
  if (pm === 'bun') return 'bun install';
  return 'npm install';
}

function readTextSafe(filePath) {
  try {
    return fs.existsSync(filePath) ? fs.readFileSync(filePath, 'utf8') : '';
  } catch {
    return '';
  }
}

function evaluateTermuxCompatibility(runtimeKey, signals = [], runtimes = getAvailableRuntimes()) {
  const isTermux = Boolean(process.env.TERMUX_VERSION || (process.env.PREFIX || '').includes('com.termux'));
  const notes = [];
  const missingRuntimes = [];
  let level = 'full';

  if (runtimeKey === 'docker') {
    level = isTermux ? 'unsupported' : runtimes.docker ? 'full' : 'unsupported';
    if (isTermux) notes.push('Docker daemon cannot run natively inside Termux on Android.');
    else if (!runtimes.docker) missingRuntimes.push('docker');
  } else if (runtimeKey === 'nodejs') {
    if (!runtimes.node) missingRuntimes.push('node');
    if (signals.some((s) => /sharp|canvas|sqlite3|puppeteer|playwright/i.test(s))) {
      level = 'partial';
      notes.push('Native C++ Node addons (e.g. sharp, canvas, puppeteer) may require extra Termux build tools or fail on ARM32.');
    }
  } else if (runtimeKey === 'python') {
    if (!runtimes.python) missingRuntimes.push('python3');
    if (signals.some((s) => /torch|tensorflow|opencv|onnxruntime|scipy/i.test(s))) {
      level = isTermux ? 'partial' : 'full';
      notes.push('Heavy ML/CV Python wheels (PyTorch/TensorFlow/OpenCV) often lack prebuilt ARM32/Termux wheels.');
    }
  } else if (runtimeKey === 'go') {
    if (!runtimes.go) missingRuntimes.push('go');
  } else if (runtimeKey === 'rust') {
    if (!runtimes.cargo) missingRuntimes.push('cargo');
    if (isTermux) notes.push('Rust compilation on Redmi 9i RAM (2–4 GB) may hit memory limits.');
  } else if (runtimeKey === 'java' || runtimeKey === 'kotlin') {
    if (!runtimes.java) missingRuntimes.push('java');
  } else if (runtimeKey === 'php') {
    if (!runtimes.php) missingRuntimes.push('php');
  } else if (runtimeKey === 'ruby') {
    if (!runtimes.ruby) missingRuntimes.push('ruby');
  } else if (runtimeKey === 'dotnet') {
    if (!runtimes.dotnet) missingRuntimes.push('dotnet');
  }

  if (missingRuntimes.length > 0 && level === 'full') {
    level = 'unsupported';
    notes.push(`Required runtime not installed on host: ${missingRuntimes.join(', ')}.`);
  }

  return {
    compatible: level !== 'unsupported',
    level,
    notes,
    missingRuntimes,
  };
}

function detectNodeProject(pkg, pm, filesSet, projectDir) {
  const deps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };
  const scripts = pkg.scripts || {};
  const installCommand = getDefaultInstallCommand(pm);
  const runPrefix = pm === 'npm' ? 'npm run' : pm;
  const has = (f) => (filesSet ? filesSet.has(f) : projectDir ? fs.existsSync(path.join(projectDir, f)) : false);
  const signals = ['package.json'];
  if (has('pnpm-lock.yaml')) signals.push('pnpm-lock.yaml');
  else if (has('yarn.lock')) signals.push('yarn.lock');
  else if (has('bun.lockb') || has('bun.lock')) signals.push('bun.lock');
  else if (has('package-lock.json')) signals.push('package-lock.json');

  const requiresWebSockets = Boolean(deps['socket.io'] || deps.ws || deps.uwebsockets);
  const requiresWorker = Boolean(deps.bullmq || deps.bull || deps.agenda);
  const hasBuildScript = Boolean(scripts.build);
  const hasStartScript = Boolean(scripts.start);
  const warnings = [];

  const buildResult = (overrides) => {
    const termuxCompatibility = evaluateTermuxCompatibility('nodejs', [...signals, ...Object.keys(deps)]);
    return {
      language: 'javascript/typescript',
      runtime: 'nodejs',
      runtimeVersion: pkg.engines?.node || '20.x',
      packageManager: pm,
      installCommand,
      buildCommand: hasBuildScript ? `${runPrefix} build` : '',
      startCommand: hasStartScript ? `${runPrefix} start` : '',
      devCommand: scripts.dev ? `${runPrefix} dev` : '',
      outputDirectory: '.',
      entryPoint: pkg.main || 'index.js',
      defaultPort: 3000,
      healthCheckPath: '/',
      isStatic: false,
      requiresWebSockets,
      requiresWorker,
      requiredEnvVars: [],
      signals,
      warnings,
      termuxCompatibility,
      ...overrides,
    };
  };

  if (deps.next || has('next.config.js') || has('next.config.mjs') || has('next.config.ts')) {
    signals.push('next dependency/config');
    if (!hasBuildScript) warnings.push('package.json has no "build" script; using "npx next build".');
    return buildResult({
      framework: 'nextjs',
      label: 'Next.js',
      domain: 'fullstack',
      confidence: 96,
      buildCommand: hasBuildScript ? `${runPrefix} build` : 'npx next build',
      startCommand: hasStartScript ? `${runPrefix} start` : 'npx next start -p $PORT',
      outputDirectory: '.next',
      isStatic: false,
    });
  }

  if (deps.nuxt || has('nuxt.config.ts') || has('nuxt.config.js')) {
    signals.push('nuxt dependency/config');
    return buildResult({
      framework: 'nuxt',
      label: 'Nuxt',
      domain: 'fullstack',
      confidence: 95,
      buildCommand: hasBuildScript ? `${runPrefix} build` : 'npx nuxi build',
      startCommand: hasStartScript ? `${runPrefix} start` : 'node .output/server/index.mjs',
      outputDirectory: '.output',
      isStatic: false,
    });
  }

  if (deps['@sveltejs/kit'] || has('svelte.config.js')) {
    signals.push('sveltekit dependency/config');
    return buildResult({
      framework: 'sveltekit',
      label: 'SvelteKit',
      domain: 'fullstack',
      confidence: 94,
      buildCommand: hasBuildScript ? `${runPrefix} build` : 'npx vite build',
      startCommand: hasStartScript ? `${runPrefix} start` : '',
      outputDirectory: 'build',
      isStatic: !hasStartScript,
    });
  }

  if (deps['@angular/core'] || has('angular.json')) {
    signals.push('angular dependency/config');
    return buildResult({
      framework: 'angular',
      label: 'Angular',
      domain: 'frontend',
      confidence: 95,
      buildCommand: hasBuildScript ? `${runPrefix} build` : 'npx ng build',
      startCommand: '',
      outputDirectory: 'dist',
      isStatic: true,
    });
  }

  if (deps.astro || has('astro.config.mjs') || has('astro.config.ts')) {
    signals.push('astro dependency/config');
    return buildResult({
      framework: 'astro',
      label: 'Astro',
      domain: 'frontend',
      confidence: 95,
      buildCommand: hasBuildScript ? `${runPrefix} build` : 'npx astro build',
      startCommand: '',
      outputDirectory: 'dist',
      isStatic: true,
    });
  }

  if (deps.vite || has('vite.config.ts') || has('vite.config.js') || has('vite.config.mjs')) {
    signals.push('vite dependency/config');
    const subLabel = deps.react
      ? 'React + Vite'
      : deps.vue
      ? 'Vue + Vite'
      : deps.svelte
      ? 'Svelte + Vite'
      : deps['solid-js']
      ? 'SolidJS + Vite'
      : 'Vite';
    if (!hasBuildScript) warnings.push('No "build" script in package.json; using "npx vite build".');
    return buildResult({
      framework: 'vite',
      label: subLabel,
      domain: 'frontend',
      confidence: 96,
      buildCommand: hasBuildScript ? `${runPrefix} build` : 'npx vite build',
      startCommand: '',
      outputDirectory: 'dist',
      isStatic: true,
    });
  }

  if (deps['react-scripts']) {
    signals.push('react-scripts');
    return buildResult({
      framework: 'cra',
      label: 'Create React App',
      domain: 'frontend',
      confidence: 95,
      buildCommand: `${runPrefix} build`,
      startCommand: '',
      outputDirectory: 'build',
      isStatic: true,
    });
  }

  if (deps['@nestjs/core']) {
    signals.push('@nestjs/core');
    return buildResult({
      framework: 'nestjs',
      label: 'NestJS',
      domain: 'backend',
      confidence: 95,
      buildCommand: hasBuildScript ? `${runPrefix} build` : 'npx nest build',
      startCommand: hasStartScript ? `${runPrefix} start` : 'node dist/main.js',
      outputDirectory: 'dist',
      isStatic: false,
    });
  }

  if (deps.express || deps.fastify || deps.koa || deps.hono || deps['socket.io']) {
    const fw = deps.express ? 'express' : deps.fastify ? 'fastify' : 'nodejs';
    const label = deps.express
      ? requiresWebSockets ? 'Express + WebSockets' : 'Express.js'
      : deps.fastify
      ? 'Fastify'
      : 'Node.js Server';
    signals.push(`backend dependency (${fw})`);
    const entry = pkg.main || (has('server.js') ? 'server.js' : has('app.js') ? 'app.js' : 'index.js');
    if (!hasStartScript) {
      warnings.push(`No "start" script in package.json; inferred "node ${entry}".`);
    }
    return buildResult({
      framework: fw,
      label,
      domain: 'backend',
      confidence: hasStartScript ? 94 : 84,
      buildCommand: hasBuildScript ? `${runPrefix} build` : '',
      startCommand: hasStartScript ? `${runPrefix} start` : `node ${entry}`,
      outputDirectory: '.',
      entryPoint: entry,
      isStatic: false,
    });
  }

  if (hasStartScript) {
    signals.push('scripts.start');
    return buildResult({
      framework: 'nodejs',
      label: 'Node.js Application',
      domain: 'backend',
      confidence: 80,
      buildCommand: hasBuildScript ? `${runPrefix} build` : '',
      startCommand: `${runPrefix} start`,
      outputDirectory: '.',
      isStatic: false,
    });
  }

  if (hasBuildScript) {
    signals.push('scripts.build');
    return buildResult({
      framework: 'static-build',
      label: 'Static Site (Node Build)',
      domain: 'frontend',
      confidence: 78,
      buildCommand: `${runPrefix} build`,
      startCommand: '',
      outputDirectory: 'dist',
      isStatic: true,
    });
  }

  warnings.push('No "build" or "start" script found in package.json.');
  return buildResult({
    framework: 'nodejs',
    label: 'Node.js / Generic JS',
    domain: 'other',
    confidence: 55,
    buildCommand: '',
    startCommand: pkg.main ? `node ${pkg.main}` : '',
    outputDirectory: '.',
    isStatic: !pkg.main,
  });
}

function detectPythonProject(projectDir, filesSet = null, fileContents = {}) {
  const has = (f) => (filesSet ? filesSet.has(f) : fs.existsSync(path.join(projectDir, f)));
  const read = (f) => fileContents[f] ?? (projectDir ? readTextSafe(path.join(projectDir, f)) : '');

  const reqTxt = read('requirements.txt');
  const pyproject = read('pyproject.toml');
  const pipfile = read('Pipfile');
  const envExample = read('.env.example');
  const pyVersionFile = read('.python-version').trim() || read('runtime.txt').replace(/^python-/, '').trim();
  const combinedDeps = `${reqTxt}\n${pyproject}\n${pipfile}`.toLowerCase();

  const signals = [];
  let pm = 'pip';
  let installCommand = '';

  if (has('uv.lock')) {
    pm = 'uv';
    installCommand = 'uv sync';
    signals.push('uv.lock');
  } else if (has('poetry.lock') || pyproject.includes('[tool.poetry]')) {
    pm = 'poetry';
    installCommand = 'poetry install --no-interaction';
    signals.push('poetry');
  } else if (has('Pipfile.lock') || has('Pipfile')) {
    pm = 'pipenv';
    installCommand = 'pipenv install';
    signals.push(has('Pipfile.lock') ? 'Pipfile.lock' : 'Pipfile');
  } else if (has('requirements.txt')) {
    pm = 'pip';
    installCommand = 'pip install -r requirements.txt';
    signals.push('requirements.txt');
  } else if (has('pyproject.toml')) {
    pm = 'pip';
    installCommand = 'pip install .';
    signals.push('pyproject.toml');
  } else if (has('setup.py')) {
    pm = 'pip';
    installCommand = 'pip install -e .';
    signals.push('setup.py');
  }

  // Entry-point discovery (root and common nested src/app directories)
  const entryCandidates = [
    'main.py',
    'app.py',
    'server.py',
    'run.py',
    'wsgi.py',
    'asgi.py',
    'worker.py',
    'src/main.py',
    'src/app.py',
    'app/main.py',
  ];
  let pyEntry = entryCandidates.find((c) => has(c)) || '';
  if (!pyEntry && projectDir && fs.existsSync(projectDir)) {
    for (const c of entryCandidates) {
      if (fs.existsSync(path.join(projectDir, c))) {
        pyEntry = c;
        break;
      }
    }
  }

  const effectiveEntry = pyEntry || 'app.py';
  const entryModule = effectiveEntry.replace(/\.py$/, '').replace(/\//g, '.');
  const entryCode = pyEntry ? read(pyEntry).toLowerCase() : '';
  const combinedAll = `${combinedDeps}\n${entryCode}`;

  const requiredEnvVars = envExample
    ? envExample
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => l && !l.startsWith('#') && l.includes('='))
        .map((l) => l.split('=')[0].trim())
    : [];

  let detectedPyVersion = '3.11';
  if (/3\.(9|10|11|12|13)/.test(pyVersionFile)) {
    detectedPyVersion = pyVersionFile.match(/3\.(?:9|10|11|12|13)/)[0];
  } else {
    const reqPyMatch = pyproject.match(/requires-python\s*=\s*["']>=?\s*(3\.\d+)/);
    if (reqPyMatch) detectedPyVersion = reqPyMatch[1];
  }

  const isMl = /torch|tensorflow|transformers|langchain|scikit-learn|opencv|yolo|llama/.test(combinedAll);
  const domain = isMl ? 'ai-ml' : 'backend';
  const warnings = [];
  const runtimes = getAvailableRuntimes();
  const termuxCompatibility = evaluateTermuxCompatibility('python', [combinedDeps], runtimes);

  if (!installCommand) warnings.push('No requirements.txt, pyproject.toml, or Pipfile found.');
  if (!pyEntry) warnings.push('No Python entrypoint (app.py / main.py) found; verify Start Command manually.');

  if (combinedAll.includes('fastapi') || combinedAll.includes('uvicorn')) {
    signals.push('fastapi/uvicorn');
    return {
      language: 'python',
      framework: 'fastapi',
      label: isMl ? 'FastAPI (AI/ML Service)' : 'FastAPI',
      domain,
      confidence: pyEntry ? 96 : 86,
      detectionReason: `Matched ${signals.join(', ')} with entrypoint ${effectiveEntry}.`,
      runtime: 'python',
      runtimeVersion: detectedPyVersion,
      packageManager: pm,
      installCommand,
      buildCommand: '',
      startCommand: `uvicorn ${entryModule}:app --host 0.0.0.0 --port $PORT`,
      devCommand: `uvicorn ${entryModule}:app --reload`,
      outputDirectory: '',
      entryPoint: effectiveEntry,
      defaultPort: 8000,
      healthCheckPath: '/docs',
      isStatic: false,
      requiresWebSockets: combinedAll.includes('websocket'),
      requiresWorker: false,
      requiredEnvVars,
      signals,
      warnings,
      termuxCompatibility,
    };
  }

  if (combinedAll.includes('streamlit')) {
    signals.push('streamlit');
    return {
      language: 'python',
      framework: 'streamlit',
      label: 'Streamlit',
      domain: isMl ? 'ai-ml' : 'frontend',
      confidence: 95,
      detectionReason: `Matched ${signals.join(', ')} with entrypoint ${effectiveEntry}.`,
      runtime: 'python',
      runtimeVersion: detectedPyVersion,
      packageManager: pm,
      installCommand,
      buildCommand: '',
      startCommand: `streamlit run ${effectiveEntry} --server.port $PORT --server.address 0.0.0.0 --server.headless true`,
      devCommand: `streamlit run ${effectiveEntry}`,
      outputDirectory: '',
      entryPoint: effectiveEntry,
      defaultPort: 8501,
      healthCheckPath: '/_stcore/health',
      isStatic: false,
      requiresWebSockets: true,
      requiresWorker: false,
      requiredEnvVars,
      signals,
      warnings,
      termuxCompatibility,
    };
  }

  if (combinedAll.includes('gradio')) {
    signals.push('gradio');
    return {
      language: 'python',
      framework: 'gradio',
      label: 'Gradio',
      domain: 'ai-ml',
      confidence: 94,
      detectionReason: `Matched ${signals.join(', ')} with entrypoint ${effectiveEntry}.`,
      runtime: 'python',
      runtimeVersion: detectedPyVersion,
      packageManager: pm,
      installCommand,
      buildCommand: '',
      startCommand: `python ${effectiveEntry}`,
      devCommand: `python ${effectiveEntry}`,
      outputDirectory: '',
      entryPoint: effectiveEntry,
      defaultPort: 7860,
      healthCheckPath: '/',
      isStatic: false,
      requiresWebSockets: true,
      requiresWorker: false,
      requiredEnvVars,
      signals,
      warnings,
      termuxCompatibility,
    };
  }

  if (has('manage.py') || combinedAll.includes('django')) {
    signals.push(has('manage.py') ? 'manage.py' : 'django');
    return {
      language: 'python',
      framework: 'django',
      label: 'Django',
      domain: 'backend',
      confidence: 94,
      detectionReason: `Matched ${signals.join(', ')}.`,
      runtime: 'python',
      runtimeVersion: detectedPyVersion,
      packageManager: pm,
      installCommand,
      buildCommand: 'python manage.py collectstatic --noinput',
      startCommand: 'python manage.py runserver 0.0.0.0:$PORT',
      devCommand: 'python manage.py runserver',
      outputDirectory: '',
      entryPoint: 'manage.py',
      defaultPort: 8000,
      healthCheckPath: '/',
      isStatic: false,
      requiresWebSockets: false,
      requiresWorker: false,
      requiredEnvVars: requiredEnvVars.length ? requiredEnvVars : ['DJANGO_SECRET_KEY'],
      signals,
      warnings,
      termuxCompatibility,
    };
  }

  if (combinedAll.includes('flask')) {
    signals.push('flask');
    const useGunicorn = combinedDeps.includes('gunicorn');
    return {
      language: 'python',
      framework: 'flask',
      label: 'Flask',
      domain,
      confidence: 93,
      detectionReason: `Matched ${signals.join(', ')} with entrypoint ${effectiveEntry}.`,
      runtime: 'python',
      runtimeVersion: detectedPyVersion,
      packageManager: pm,
      installCommand,
      buildCommand: '',
      startCommand: useGunicorn
        ? `gunicorn ${entryModule}:app --bind 0.0.0.0:$PORT`
        : `python ${effectiveEntry}`,
      devCommand: `flask --app ${entryModule} run`,
      outputDirectory: '',
      entryPoint: effectiveEntry,
      defaultPort: 5000,
      healthCheckPath: '/',
      isStatic: false,
      requiresWebSockets: combinedAll.includes('socketio'),
      requiresWorker: false,
      requiredEnvVars,
      signals,
      warnings,
      termuxCompatibility,
    };
  }

  if (combinedAll.includes('celery') || combinedAll.includes('rq') || pyEntry === 'worker.py') {
    signals.push('python-worker');
    return {
      language: 'python',
      framework: 'python-worker',
      label: 'Python Worker / Background',
      domain: 'worker',
      confidence: 88,
      detectionReason: `Matched ${signals.join(', ')}.`,
      runtime: 'python',
      runtimeVersion: detectedPyVersion,
      packageManager: pm,
      installCommand,
      buildCommand: '',
      startCommand: combinedAll.includes('celery') ? `celery -A ${entryModule} worker --loglevel=info` : `python ${effectiveEntry}`,
      devCommand: '',
      outputDirectory: '',
      entryPoint: effectiveEntry,
      defaultPort: 8000,
      healthCheckPath: '/',
      isStatic: false,
      requiresWebSockets: false,
      requiresWorker: true,
      requiredEnvVars,
      signals,
      warnings,
      termuxCompatibility,
    };
  }

  return {
    language: 'python',
    framework: 'python',
    label: isMl ? 'Python (AI/ML Custom)' : 'Python (Custom)',
    domain,
    confidence: pyEntry ? 84 : 65,
    detectionReason: `Matched Python manifest (${signals.join(', ') || 'Python files'}).`,
    runtime: 'python',
    runtimeVersion: detectedPyVersion,
    packageManager: pm,
    installCommand,
    buildCommand: '',
    startCommand: pyEntry ? `python ${pyEntry}` : '',
    devCommand: '',
    outputDirectory: '',
    entryPoint: pyEntry || 'app.py',
    defaultPort: 8000,
    healthCheckPath: '/',
    isStatic: false,
    requiresWebSockets: false,
    requiresWorker: false,
    requiredEnvVars,
    signals,
    warnings,
    termuxCompatibility,
  };
}

function detectMonorepoServices(projectDir) {
  const candidates = [];
  const checkDirs = ['frontend', 'client', 'web', 'backend', 'server', 'api', 'worker'];
  for (const dir of checkDirs) {
    const full = path.join(projectDir, dir);
    if (fs.existsSync(full) && fs.statSync(full).isDirectory()) {
      const sub = detectFrameworkFromFiles(full, { skipMonorepoScan: true });
      if (sub.confidence >= 65) {
        candidates.push({
          name: dir,
          rootDirectory: dir,
          ...sub,
        });
      }
    }
  }
  for (const parent of ['apps', 'services']) {
    const pDir = path.join(projectDir, parent);
    if (fs.existsSync(pDir) && fs.statSync(pDir).isDirectory()) {
      for (const entry of fs.readdirSync(pDir, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const full = path.join(pDir, entry.name);
        const sub = detectFrameworkFromFiles(full, { skipMonorepoScan: true });
        if (sub.confidence >= 65) {
          candidates.push({
            name: entry.name,
            rootDirectory: `${parent}/${entry.name}`,
            ...sub,
          });
        }
      }
    }
  }
  return candidates;
}

function detectFrameworkFromFiles(projectDir, options = {}) {
  const entries = fs.existsSync(projectDir) ? fs.readdirSync(projectDir) : [];
  const filesSet = new Set(entries);
  const pkgPath = path.join(projectDir, 'package.json');

  // Monorepo / Fullstack check first if not recursing
  if (!options.skipMonorepoScan) {
    const services = detectMonorepoServices(projectDir);
    if (services.length >= 2) {
      const primary = services.find((s) => s.domain === 'frontend') || services[0];
      return {
        ...primary,
        domain: 'fullstack',
        label: `Full-Stack / Monorepo (${services.map((s) => s.name).join(' + ')})`,
        confidence: 90,
        services,
        signals: [...(primary.signals || []), `monorepo(${services.length} services)`],
      };
    }
  }

  // Node.js / JS / TS
  if (filesSet.has('package.json')) {
    let pkg = {};
    try {
      pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    } catch {
      pkg = {};
    }
    const pm = detectPackageManager(projectDir, filesSet);
    return detectNodeProject(pkg, pm, filesSet, projectDir);
  }

  // Python
  if (
    filesSet.has('requirements.txt') ||
    filesSet.has('pyproject.toml') ||
    filesSet.has('Pipfile') ||
    filesSet.has('Pipfile.lock') ||
    filesSet.has('poetry.lock') ||
    filesSet.has('uv.lock') ||
    filesSet.has('manage.py') ||
    filesSet.has('setup.py') ||
    filesSet.has('app.py') ||
    filesSet.has('main.py') ||
    filesSet.has('worker.py') ||
    fs.existsSync(path.join(projectDir, 'src', 'app.py')) ||
    fs.existsSync(path.join(projectDir, 'src', 'main.py'))
  ) {
    return detectPythonProject(projectDir, filesSet);
  }

  // Go
  if (filesSet.has('go.mod')) {
    return {
      language: 'go',
      framework: 'go',
      label: 'Go Service',
      domain: 'backend',
      confidence: 93,
      runtime: 'go',
      runtimeVersion: '1.22',
      packageManager: 'go',
      installCommand: 'go mod download',
      buildCommand: 'go build -o app .',
      startCommand: './app',
      devCommand: 'go run .',
      outputDirectory: '.',
      entryPoint: 'main.go',
      defaultPort: 8080,
      healthCheckPath: '/',
      isStatic: false,
      requiresWebSockets: false,
      requiresWorker: false,
      requiredEnvVars: [],
      signals: ['go.mod'],
      warnings: [],
      termuxCompatibility: evaluateTermuxCompatibility('go', ['go.mod']),
    };
  }

  // Rust
  if (filesSet.has('Cargo.toml')) {
    return {
      language: 'rust',
      framework: 'rust',
      label: 'Rust Service',
      domain: 'backend',
      confidence: 92,
      runtime: 'rust',
      runtimeVersion: 'stable',
      packageManager: 'cargo',
      installCommand: '',
      buildCommand: 'cargo build --release',
      startCommand: 'cargo run --release',
      devCommand: 'cargo run',
      outputDirectory: 'target/release',
      entryPoint: 'src/main.rs',
      defaultPort: 8080,
      healthCheckPath: '/',
      isStatic: false,
      requiresWebSockets: false,
      requiresWorker: false,
      requiredEnvVars: [],
      signals: ['Cargo.toml'],
      warnings: [],
      termuxCompatibility: evaluateTermuxCompatibility('rust', ['Cargo.toml']),
    };
  }

  // Java / Kotlin
  if (filesSet.has('pom.xml') || filesSet.has('build.gradle') || filesSet.has('build.gradle.kts')) {
    const isMaven = filesSet.has('pom.xml');
    const isKotlin = filesSet.has('build.gradle.kts');
    return {
      language: isKotlin ? 'kotlin' : 'java',
      framework: isKotlin ? 'ktor' : 'spring-boot',
      label: isKotlin ? 'Kotlin / Ktor' : 'Java / Spring Boot',
      domain: 'backend',
      confidence: 88,
      runtime: isKotlin ? 'kotlin' : 'java',
      runtimeVersion: '17',
      packageManager: isMaven ? 'maven' : 'gradle',
      installCommand: '',
      buildCommand: isMaven ? 'mvn package -DskipTests' : './gradlew build -x test',
      startCommand: isMaven ? 'java -jar target/app.jar' : './gradlew run',
      devCommand: isMaven ? 'mvn spring-boot:run' : './gradlew run',
      outputDirectory: isMaven ? 'target' : 'build',
      entryPoint: isMaven ? 'pom.xml' : 'build.gradle',
      defaultPort: 8080,
      healthCheckPath: '/actuator/health',
      isStatic: false,
      requiresWebSockets: false,
      requiresWorker: false,
      requiredEnvVars: [],
      signals: [isMaven ? 'pom.xml' : 'build.gradle'],
      warnings: [],
      termuxCompatibility: evaluateTermuxCompatibility(isKotlin ? 'kotlin' : 'java', []),
    };
  }

  // PHP / Laravel / Symfony
  if (filesSet.has('composer.json') || filesSet.has('index.php')) {
    const composer = readTextSafe(path.join(projectDir, 'composer.json')).toLowerCase();
    const isLaravel = composer.includes('laravel/framework') || filesSet.has('artisan');
    const isSymfony = composer.includes('symfony/');
    return {
      language: 'php',
      framework: isLaravel ? 'laravel' : isSymfony ? 'symfony' : 'php',
      label: isLaravel ? 'Laravel' : isSymfony ? 'Symfony' : 'PHP',
      domain: 'backend',
      confidence: 90,
      runtime: 'php',
      runtimeVersion: '8.3',
      packageManager: 'composer',
      installCommand: filesSet.has('composer.json') ? 'composer install --no-dev' : '',
      buildCommand: '',
      startCommand: isLaravel ? 'php artisan serve --host=0.0.0.0 --port=$PORT' : 'php -S 0.0.0.0:$PORT',
      devCommand: 'php -S 127.0.0.1:8000',
      outputDirectory: '.',
      entryPoint: isLaravel ? 'artisan' : 'index.php',
      defaultPort: 8000,
      healthCheckPath: '/',
      isStatic: false,
      requiresWebSockets: false,
      requiresWorker: false,
      requiredEnvVars: [],
      signals: [filesSet.has('composer.json') ? 'composer.json' : 'index.php'],
      warnings: [],
      termuxCompatibility: evaluateTermuxCompatibility('php', []),
    };
  }

  // Ruby on Rails
  if (filesSet.has('Gemfile')) {
    const gemfile = readTextSafe(path.join(projectDir, 'Gemfile')).toLowerCase();
    const isRails = gemfile.includes('rails');
    return {
      language: 'ruby',
      framework: isRails ? 'rails' : 'ruby',
      label: isRails ? 'Ruby on Rails' : 'Ruby',
      domain: 'backend',
      confidence: 88,
      runtime: 'ruby',
      runtimeVersion: '3.2',
      packageManager: 'bundler',
      installCommand: 'bundle install',
      buildCommand: '',
      startCommand: isRails ? 'bundle exec rails server -b 0.0.0.0 -p $PORT' : 'bundle exec ruby app.rb',
      devCommand: isRails ? 'rails server' : '',
      outputDirectory: '.',
      entryPoint: isRails ? 'config.ru' : 'app.rb',
      defaultPort: 3000,
      healthCheckPath: '/',
      isStatic: false,
      requiresWebSockets: false,
      requiresWorker: false,
      requiredEnvVars: [],
      signals: ['Gemfile'],
      warnings: [],
      termuxCompatibility: evaluateTermuxCompatibility('ruby', []),
    };
  }

  // .NET / ASP.NET Core
  const csproj = entries.find((f) => f.endsWith('.csproj'));
  if (csproj) {
    return {
      language: 'csharp',
      framework: 'dotnet',
      label: '.NET / ASP.NET Core',
      domain: 'backend',
      confidence: 90,
      runtime: 'dotnet',
      runtimeVersion: '8.0',
      packageManager: 'dotnet',
      installCommand: 'dotnet restore',
      buildCommand: 'dotnet publish -c Release -o out',
      startCommand: `dotnet out/${csproj.replace(/\.csproj$/, '.dll')}`,
      devCommand: 'dotnet watch run',
      outputDirectory: 'out',
      entryPoint: csproj,
      defaultPort: 5000,
      healthCheckPath: '/',
      isStatic: false,
      requiresWebSockets: false,
      requiresWorker: false,
      requiredEnvVars: [],
      signals: [csproj],
      warnings: [],
      termuxCompatibility: evaluateTermuxCompatibility('dotnet', []),
    };
  }

  // Docker
  if (filesSet.has('Dockerfile') || filesSet.has('docker-compose.yml')) {
    return {
      language: 'docker',
      framework: 'docker',
      label: 'Docker Container',
      domain: 'docker',
      confidence: 90,
      runtime: 'docker',
      runtimeVersion: 'latest',
      packageManager: 'docker',
      installCommand: '',
      buildCommand: 'docker build -t app .',
      startCommand: 'docker run -p $PORT:$PORT app',
      devCommand: '',
      outputDirectory: '.',
      entryPoint: 'Dockerfile',
      defaultPort: 8080,
      healthCheckPath: '/',
      isStatic: false,
      requiresWebSockets: false,
      requiresWorker: false,
      requiredEnvVars: [],
      signals: [filesSet.has('Dockerfile') ? 'Dockerfile' : 'docker-compose.yml'],
      warnings: ['Docker projects cannot run natively on Android Termux without a Linux VPS worker.'],
      termuxCompatibility: evaluateTermuxCompatibility('docker', []),
    };
  }

  // Static HTML
  if (filesSet.has('index.html')) {
    return {
      language: 'html/css/js',
      framework: 'static',
      label: 'Static HTML / CSS / JS',
      domain: 'static',
      confidence: 95,
      runtime: 'static',
      runtimeVersion: 'n/a',
      packageManager: 'none',
      installCommand: '',
      buildCommand: '',
      startCommand: '',
      devCommand: '',
      outputDirectory: '.',
      entryPoint: 'index.html',
      defaultPort: 4100,
      healthCheckPath: '/__healthz',
      isStatic: true,
      requiresWebSockets: false,
      requiresWorker: false,
      requiredEnvVars: [],
      signals: ['index.html'],
      warnings: [],
      termuxCompatibility: { compatible: true, level: 'full', notes: [], missingRuntimes: [] },
    };
  }

  return {
    language: 'unknown',
    framework: 'other',
    label: 'Custom Project',
    domain: 'other',
    confidence: 30,
    runtime: 'unknown',
    runtimeVersion: 'n/a',
    packageManager: 'none',
    installCommand: '',
    buildCommand: '',
    startCommand: '',
    devCommand: '',
    outputDirectory: '.',
    entryPoint: '',
    defaultPort: 3000,
    healthCheckPath: '/',
    isStatic: true,
    requiresWebSockets: false,
    requiresWorker: false,
    requiredEnvVars: [],
    signals: [],
    warnings: ['Low detection confidence: no standard manifest (package.json, requirements.txt, go.mod, index.html) found. Please configure commands manually.'],
    termuxCompatibility: { compatible: true, level: 'full', notes: [], missingRuntimes: [] },
  };
}

async function fetchRawGitHubFile(owner, repo, branch, filePath, token = '') {
  const url = `https://raw.githubusercontent.com/${owner}/${repo}/${encodeURIComponent(branch)}/${filePath}`;
  const headers = token ? { Authorization: `Bearer ${token}` } : {};
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const res = await fetch(url, { signal: controller.signal, headers });
    clearTimeout(timer);
    if (!res.ok) return null;
    return await res.text();
  } catch {
    return null;
  }
}

async function detectFromGitHubRemote(owner, repo, branch = 'main', token = '') {
  const headers = { Accept: 'application/vnd.github+json', ...(token ? { Authorization: `Bearer ${token}` } : {}) };
  let rootFiles = [];
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    const res = await fetch(`https://api.github.com/repos/${owner}/${repo}/contents?ref=${encodeURIComponent(branch)}`, {
      signal: controller.signal,
      headers,
    });
    clearTimeout(timer);
    if (res.ok) {
      const items = await res.json();
      if (Array.isArray(items)) {
        rootFiles = items.map((i) => i.name);
      }
    }
  } catch {
    // fallback to direct raw fetch below
  }

  const filesSet = new Set(rootFiles);
  const pkgRaw = await fetchRawGitHubFile(owner, repo, branch, 'package.json', token);
  if (pkgRaw) {
    try {
      const pkg = JSON.parse(pkgRaw);
      filesSet.add('package.json');
      const pm = detectPackageManager(null, filesSet);
      return {
        detected: true,
        source: 'github-api',
        ...detectNodeProject(pkg, pm, filesSet, null),
      };
    } catch {
      // ignore parse error
    }
  }

  const reqTxt = await fetchRawGitHubFile(owner, repo, branch, 'requirements.txt', token);
  const pyproject = await fetchRawGitHubFile(owner, repo, branch, 'pyproject.toml', token);
  const pipfile = await fetchRawGitHubFile(owner, repo, branch, 'Pipfile', token);
  if (
    reqTxt !== null ||
    pyproject !== null ||
    pipfile !== null ||
    filesSet.has('Pipfile.lock') ||
    filesSet.has('poetry.lock') ||
    filesSet.has('uv.lock') ||
    filesSet.has('manage.py') ||
    filesSet.has('app.py') ||
    filesSet.has('main.py') ||
    filesSet.has('worker.py')
  ) {
    if (reqTxt !== null) filesSet.add('requirements.txt');
    if (pyproject !== null) filesSet.add('pyproject.toml');
    if (pipfile !== null) filesSet.add('Pipfile');
    const pyMain = await fetchRawGitHubFile(owner, repo, branch, 'main.py', token);
    const pyApp = await fetchRawGitHubFile(owner, repo, branch, 'app.py', token);
    const pySrcMain = pyMain === null && pyApp === null ? await fetchRawGitHubFile(owner, repo, branch, 'src/main.py', token) : null;
    const pySrcApp = pyMain === null && pyApp === null ? await fetchRawGitHubFile(owner, repo, branch, 'src/app.py', token) : null;
    const envEx = await fetchRawGitHubFile(owner, repo, branch, '.env.example', token);
    if (pyMain !== null) filesSet.add('main.py');
    if (pyApp !== null) filesSet.add('app.py');
    if (pySrcMain !== null) filesSet.add('src/main.py');
    if (pySrcApp !== null) filesSet.add('src/app.py');
    return {
      detected: true,
      source: 'github-api',
      ...detectPythonProject(null, filesSet, {
        'requirements.txt': reqTxt || '',
        'pyproject.toml': pyproject || '',
        Pipfile: pipfile || '',
        'main.py': pyMain || '',
        'app.py': pyApp || '',
        'src/main.py': pySrcMain || '',
        'src/app.py': pySrcApp || '',
        '.env.example': envEx || '',
      }),
    };
  }

  if (filesSet.has('go.mod') || (await fetchRawGitHubFile(owner, repo, branch, 'go.mod', token)) !== null) {
    return {
      detected: true,
      source: 'github-api',
      language: 'go',
      framework: 'go',
      label: 'Go Service',
      domain: 'backend',
      confidence: 92,
      runtime: 'go',
      packageManager: 'go',
      installCommand: 'go mod download',
      buildCommand: 'go build -o app .',
      startCommand: './app',
      outputDirectory: '.',
      isStatic: false,
      signals: ['go.mod'],
      warnings: [],
      termuxCompatibility: evaluateTermuxCompatibility('go', ['go.mod']),
    };
  }

  const htmlRaw = await fetchRawGitHubFile(owner, repo, branch, 'index.html', token);
  if (htmlRaw !== null) {
    return {
      detected: true,
      source: 'github-index-html',
      language: 'html/css/js',
      framework: 'static',
      label: 'Static HTML / CSS / JS',
      domain: 'static',
      confidence: 95,
      runtime: 'static',
      packageManager: 'none',
      installCommand: '',
      buildCommand: '',
      startCommand: '',
      outputDirectory: '.',
      isStatic: true,
      signals: ['index.html'],
      warnings: [],
      termuxCompatibility: { compatible: true, level: 'full', notes: [], missingRuntimes: [] },
    };
  }

  return {
    detected: false,
    source: 'default',
    language: 'unknown',
    framework: 'other',
    label: 'Custom / Unrecognized Repository',
    domain: 'other',
    confidence: 30,
    runtime: 'unknown',
    packageManager: 'npm',
    installCommand: '',
    buildCommand: '',
    startCommand: '',
    outputDirectory: '.',
    isStatic: true,
    signals: [],
    warnings: ['Could not auto-detect framework from remote files. Verify branch and configure commands manually.'],
    termuxCompatibility: { compatible: true, level: 'full', notes: [], missingRuntimes: [] },
  };
}

module.exports = {
  getAvailableRuntimes,
  detectPackageManager,
  detectFrameworkFromFiles,
  detectNodeProject,
  detectPythonProject,
  detectFromGitHubRemote,
  evaluateTermuxCompatibility,
};
