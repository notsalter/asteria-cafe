import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir, mkdtemp, mkdir, writeFile, copyFile, chmod, rm, stat, symlink } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { spawnSync, execFileSync } from 'node:child_process';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const compose = await readFile(path.join(root, 'compose.rust.yml'), 'utf8');

test('Rust stack is isolated, digest-pinned MySQL/phpMyAdmin with loopback-only ports', () => {
  assert.match(compose, /image:\s*mysql:8\.4@sha256:8c233bad33d520a7aae1c1e619c3a9775f4a1ba2d463d692fada04ec7f40be00/);
  assert.match(compose, /image:\s*phpmyadmin:5\.2@sha256:fdc649bd0f1aeef696807e6fe26fb727ccb82aea8505cf2740719b0132ab4fcd/);
  assert.match(compose, /127\.0\.0\.1:13370:3306/);
  assert.match(compose, /127\.0\.0\.1:18085:80/);
  assert.match(compose, /MYSQL_DATABASE:\s*\$\{MYSQL_DATABASE:\?/);
  assert.match(compose, /MYSQL_USER:\s*\$\{MYSQL_USER:\?/);
  assert.match(compose, /PMA_HOST:\s*mysql/);
  assert.match(compose, /PMA_ARBITRARY:\s*['"]?0/);
  assert.doesNotMatch(compose, /PMA_(?:USER|PASSWORD|HOSTS):/);
  assert.match(compose, /name:\s*asteria-rust-mysql/);
  assert.match(compose, /healthcheck:/);
});

test('private local credentials and Rust build caches are ignored', async () => {
  const ignore = await readFile(path.join(root, '.gitignore'), 'utf8');
  assert.match(ignore, /^\.local\/?$/m);
  assert.match(ignore, /^\/rust\/target\/?$/m);
  assert.doesNotMatch(ignore, /^\/rust\/Cargo\.lock$/m, 'Cargo.lock should remain tracked for reproducibility');
});

test('Rust database helper documents safe commands without printing secrets', () => {
  const helper = path.join(root, 'scripts/rust-db.sh');
  assert.ok(existsSync(helper), 'scripts/rust-db.sh exists');
  const result = spawnSync('bash', [helper, '--help'], { cwd: root, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /up\|down\|status\|env/);
  assert.doesNotMatch(result.stdout, /MYSQL_PASSWORD|DATABASE_URL=/);
});

test('Rust setup guide documents private env path and host connection without secret values', async () => {
  const guide = await readFile(path.join(root, 'docs/RUST-SETUP.md'), 'utf8');
  assert.match(guide, /\.local\/rust\.env/);
  assert.match(guide, /127\.0\.0\.1:13370/);
  assert.match(guide, /18085/);
  assert.match(guide, /cookie/i);
  assert.match(guide, /MySQL 8\.4/);
  assert.match(guide, /multi-architecture|multi-arch/i);
  assert.match(guide, /index digest/i);
  assert.doesNotMatch(guide, /ARM64 image-manifest digests for the current ARM64 development host/i);
  assert.doesNotMatch(guide, /MYSQL_PASSWORD=\S|DATABASE_URL=mysql[^\s]*:[^\s]*@/);
});

async function withIsolatedHelper(run) {
  const tempRoot = await mkdtemp(path.join(os.tmpdir(), 'asteria-rust-helper-test-'));
  try {
    await mkdir(path.join(tempRoot, 'scripts'), { recursive: true });
    await mkdir(path.join(tempRoot, 'bin'), { recursive: true });
    await copyFile(path.join(root, 'scripts/rust-db.sh'), path.join(tempRoot, 'scripts/rust-db.sh'));
    await chmod(path.join(tempRoot, 'scripts/rust-db.sh'), 0o700);
    await writeFile(path.join(tempRoot, 'compose.rust.yml'), 'services: {}\n');
    const docker = path.join(tempRoot, 'bin/docker');
    await writeFile(docker, '#!/bin/sh\nprintf called >> "$DOCKER_CALL_LOG"\nexit 0\n');
    await chmod(docker, 0o700);
    await run({ tempRoot, helper: path.join(tempRoot, 'scripts/rust-db.sh'), dockerPath: path.join(tempRoot, 'bin') });
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
}

function invokeHelper(helper, args, dockerPath) {
  return spawnSync('bash', [helper, ...args], {
    encoding: 'utf8',
    env: {
      ...process.env,
      PATH: `${dockerPath}${path.delimiter}${process.env.PATH}`,
      DOCKER_CALL_LOG: path.join(path.dirname(dockerPath), 'docker-calls'),
    },
  });
}

test('helper refuses to follow a symlinked private directory', async () => {
  const outside = await mkdtemp(path.join(os.tmpdir(), 'asteria-rust-outside-'));
  try {
    await writeFile(path.join(outside, 'mysql.env'), 'MYSQL_DATABASE=asteria_rust\n', { mode: 0o600 });
    await withIsolatedHelper(async ({ tempRoot, helper, dockerPath }) => {
      await symlink(outside, path.join(tempRoot, '.local'));

      for (const command of ['up', 'down', 'status', 'env']) {
        const result = invokeHelper(helper, [command], dockerPath);
        assert.equal(result.status, 1, `${command} must refuse a symlinked private directory`);
        assert.match(result.stderr, /symlink/i, command);
        assert.equal(existsSync(path.join(tempRoot, 'docker-calls')), false, command);
      }
      assert.equal(existsSync(path.join(outside, 'rust.env')), false);
    });
  } finally {
    await rm(outside, { recursive: true, force: true });
  }
});

test('helper rejects unknown commands with exit 2', async () => {
  await withIsolatedHelper(({ helper, dockerPath }) => {
    const result = invokeHelper(helper, ['nope'], dockerPath);
    assert.equal(result.status, 2);
  });
});

test('helper creates private credentials once and env prints only its private path', async () => {
  await withIsolatedHelper(async ({ tempRoot, helper, dockerPath }) => {
    const first = invokeHelper(helper, ['up'], dockerPath);
    assert.equal(first.status, 0, 'initial helper setup succeeds');
    const local = path.join(tempRoot, '.local');
    const mysqlPath = path.join(local, 'mysql.env');
    const rustPath = path.join(local, 'rust.env');
    assert.equal((await stat(mysqlPath)).mode & 0o777, 0o600);
    assert.equal((await stat(rustPath)).mode & 0o777, 0o600);
    const mysqlText = await readFile(mysqlPath, 'utf8');
    const rustText = await readFile(rustPath, 'utf8');
    assert.deepEqual(mysqlText.split('\n').filter(Boolean).map((line) => line.split('=', 1)[0]), [
      'MYSQL_DATABASE', 'MYSQL_USER', 'MYSQL_PASSWORD', 'MYSQL_ROOT_PASSWORD',
    ]);
    assert.equal(/^DATABASE_URL=mysql:\/\/asteria_rust_app:[a-f0-9]{64}@127\.0\.0\.1:13370\/asteria_rust\n$/.test(rustText), true);
    assert.equal(/MYSQL_PASSWORD=|DATABASE_URL=mysql/.test(first.stdout + first.stderr), false);

    const hash = (content) => crypto.createHash('sha256').update(content).digest('hex');
    const before = [hash(mysqlText), hash(rustText)];
    const second = invokeHelper(helper, ['up'], dockerPath);
    assert.equal(second.status, 0, 'repeated helper setup succeeds');
    assert.deepEqual([hash(await readFile(mysqlPath)), hash(await readFile(rustPath))], before);

    const envResult = invokeHelper(helper, ['env'], dockerPath);
    assert.equal(envResult.status, 0);
    assert.equal(envResult.stdout, `${rustPath}\n`);
    assert.equal(envResult.stderr, '');
  });
});

test('helper refuses existing MySQL credentials when the paired Rust env is missing', async () => {
  await withIsolatedHelper(async ({ tempRoot, helper, dockerPath }) => {
    const initial = invokeHelper(helper, ['up'], dockerPath);
    assert.equal(initial.status, 0, 'initial helper setup succeeds');
    const mysqlPath = path.join(tempRoot, '.local/mysql.env');
    const dockerLog = path.join(tempRoot, 'docker-calls');
    const mysqlContents = await readFile(mysqlPath, 'utf8');
    const before = crypto.createHash('sha256').update(mysqlContents).digest('hex');
    const privateValues = mysqlContents.split('\n')
      .filter((line) => line.startsWith('MYSQL_PASSWORD=') || line.startsWith('MYSQL_ROOT_PASSWORD='))
      .map((line) => line.split('=', 2)[1]);
    const callsBefore = await readFile(dockerLog, 'utf8');
    await rm(path.join(tempRoot, '.local/rust.env'));
    const result = invokeHelper(helper, ['up'], dockerPath);
    assert.equal(result.status, 1);
    assert.equal(result.stderr, 'Credential pair is incomplete; refusing to rotate or infer credentials.\n');
    assert.equal(result.stdout, '');
    assert.equal(crypto.createHash('sha256').update(await readFile(mysqlPath)).digest('hex'), before);
    assert.equal(await readFile(dockerLog, 'utf8'), callsBefore);
    for (const value of privateValues) {
      assert.equal((result.stdout + result.stderr).includes(value), false);
    }
  });
});

test('helper refuses to overwrite a Rust env when the MySQL env is missing', async () => {
  await withIsolatedHelper(async ({ tempRoot, helper, dockerPath }) => {
    const local = path.join(tempRoot, '.local');
    await mkdir(local, { mode: 0o700 });
    const rustPath = path.join(local, 'rust.env');
    const rustContents = 'DATABASE_URL=mysql://existing-user:abc123@127.0.0.1:13370/asteria_rust\n';
    await writeFile(rustPath, rustContents, { mode: 0o600 });
    const before = crypto.createHash('sha256').update(rustContents).digest('hex');

    const result = invokeHelper(helper, ['up'], dockerPath);

    assert.equal(result.status, 1);
    assert.equal(result.stderr, 'Credential pair is incomplete; refusing to rotate or infer credentials.\n');
    assert.equal(result.stdout, '');
    assert.equal(existsSync(path.join(local, 'mysql.env')), false);
    assert.equal(crypto.createHash('sha256').update(await readFile(rustPath)).digest('hex'), before);
    assert.equal(existsSync(path.join(tempRoot, 'docker-calls')), false);
    assert.equal((result.stdout + result.stderr).includes('abc123'), false);
  });
});

test('helper rejects inconsistent credentials before Docker without changing either env file', async () => {
  const appPassword = crypto.randomBytes(32).toString('hex');
  const rootPassword = crypto.randomBytes(32).toString('hex');
  const base = {
    mysqlDatabase: 'asteria_rust',
    mysqlUser: 'asteria_rust_app',
    mysqlPassword: appPassword,
    rustDatabase: 'asteria_rust',
    rustUser: 'asteria_rust_app',
    rustPassword: appPassword,
    rustHost: '127.0.0.1',
    rustPort: '13370',
  };
  const mismatches = [
    ['MySQL database mismatch', { mysqlDatabase: 'other_database' }],
    ['MySQL app user mismatch', { mysqlUser: 'other_app' }],
    ['MySQL password mismatch', { mysqlPassword: crypto.randomBytes(32).toString('hex') }],
    ['Rust URL database mismatch', { rustDatabase: 'other_database' }],
    ['Rust URL app user mismatch', { rustUser: 'other_app' }],
    ['Rust URL password mismatch', { rustPassword: crypto.randomBytes(32).toString('hex') }],
    ['Rust URL percent-encoded password representation', { rustPasswordEncoded: true }],
    ['Rust URL endpoint mismatch', { rustHost: 'localhost' }],
    ['Rust URL port mismatch', { rustPort: '13371' }],
  ];

  for (const [label, changes] of mismatches) {
    await withIsolatedHelper(async ({ tempRoot, helper, dockerPath }) => {
      const local = path.join(tempRoot, '.local');
      await mkdir(local, { mode: 0o700 });
      const mysqlPath = path.join(local, 'mysql.env');
      const rustPath = path.join(local, 'rust.env');
      const values = { ...base, ...changes };
      const mysqlContents = [
        `MYSQL_DATABASE=${values.mysqlDatabase}`,
        `MYSQL_USER=${values.mysqlUser}`,
        `MYSQL_PASSWORD=${values.mysqlPassword}`,
        `MYSQL_ROOT_PASSWORD=${rootPassword}`,
        '',
      ].join('\n');
      const rustUser = values.rustUser;
      const rustPassword = changes.rustPasswordEncoded
        ? `%${values.rustPassword.charCodeAt(0).toString(16)}${values.rustPassword.slice(1)}`
        : values.rustPassword;
      const rustContents = `DATABASE_URL=mysql://${rustUser}:${rustPassword}@${values.rustHost}:${values.rustPort}/${values.rustDatabase}\n`;
      await writeFile(mysqlPath, mysqlContents, { mode: 0o600 });
      await writeFile(rustPath, rustContents, { mode: 0o600 });
      const before = [mysqlContents, rustContents].map((contents) => crypto.createHash('sha256').update(contents).digest('hex'));

      const result = invokeHelper(helper, ['up'], dockerPath);

      assert.equal(result.status, 1, label);
      assert.equal(result.stderr, 'Existing credential pair is invalid or inconsistent; refusing to start.\n', label);
      assert.equal(result.stdout, '', label);
      assert.equal(existsSync(path.join(tempRoot, 'docker-calls')), false, label);
      const after = await Promise.all([mysqlPath, rustPath].map(async (file) =>
        crypto.createHash('sha256').update(await readFile(file)).digest('hex')));
      assert.deepEqual(after, before, label);
      for (const value of new Set([values.mysqlPassword, values.rustPassword, rootPassword])) {
        assert.equal((result.stdout + result.stderr).includes(value), false, label);
      }
    });
  }
});

test('helper rejects Compose-normalized application credentials before Docker without changing either env file', async (t) => {
  const safeAppPassword = crypto.randomBytes(32).toString('hex');
  const rootPassword = crypto.randomBytes(32).toString('hex');
  const normalizedInputs = [
    ['quoted app password', `"${safeAppPassword}"`],
    ['interpolated app password', '${ASTERIA_TEST_PASSWORD}'],
    ['whitespace and inline comment in app password', ` ${safeAppPassword} # comment`],
  ];

  for (const [label, appPassword] of normalizedInputs) {
    await t.test(label, async () => {
    await withIsolatedHelper(async ({ tempRoot, helper, dockerPath }) => {
      const local = path.join(tempRoot, '.local');
      await mkdir(local, { mode: 0o700 });
      const mysqlPath = path.join(local, 'mysql.env');
      const rustPath = path.join(local, 'rust.env');
      const mysqlContents = [
        'MYSQL_DATABASE=asteria_rust',
        'MYSQL_USER=asteria_rust_app',
        `MYSQL_PASSWORD=${appPassword}`,
        `MYSQL_ROOT_PASSWORD=${rootPassword}`,
        '',
      ].join('\n');
      const rustContents = `DATABASE_URL=mysql://asteria_rust_app:${encodeURIComponent(appPassword)}@127.0.0.1:13370/asteria_rust\n`;
      await writeFile(mysqlPath, mysqlContents, { mode: 0o600 });
      await writeFile(rustPath, rustContents, { mode: 0o600 });
      const before = await Promise.all([mysqlPath, rustPath].map(async (file) =>
        crypto.createHash('sha256').update(await readFile(file)).digest('hex')));

      const result = invokeHelper(helper, ['up'], dockerPath);

      assert.equal(result.status, 1, label);
      assert.equal(result.stderr, 'Existing credential pair is invalid or inconsistent; refusing to start.\n', label);
      assert.equal(result.stdout, '', label);
      assert.equal(existsSync(path.join(tempRoot, 'docker-calls')), false, label);
      const after = await Promise.all([mysqlPath, rustPath].map(async (file) =>
        crypto.createHash('sha256').update(await readFile(file)).digest('hex')));
      assert.deepEqual(after, before, label);
    });
    });
  }
});

test('helper rejects Compose-normalized root passwords before Docker without changing either env file', async (t) => {
  const appPassword = crypto.randomBytes(32).toString('hex');
  const normalizedRootPasswords = [
    ['quoted root password', `"${crypto.randomBytes(32).toString('hex')}"`],
    ['interpolated root password', '${ASTERIA_TEST_ROOT_PASSWORD}'],
    ['whitespace and inline comment in root password', ` ${crypto.randomBytes(32).toString('hex')} # comment`],
  ];

  for (const [label, rootPassword] of normalizedRootPasswords) {
    await t.test(label, async () => {
    await withIsolatedHelper(async ({ tempRoot, helper, dockerPath }) => {
      const local = path.join(tempRoot, '.local');
      await mkdir(local, { mode: 0o700 });
      const mysqlPath = path.join(local, 'mysql.env');
      const rustPath = path.join(local, 'rust.env');
      const mysqlContents = [
        'MYSQL_DATABASE=asteria_rust',
        'MYSQL_USER=asteria_rust_app',
        `MYSQL_PASSWORD=${appPassword}`,
        `MYSQL_ROOT_PASSWORD=${rootPassword}`,
        '',
      ].join('\n');
      const rustContents = `DATABASE_URL=mysql://asteria_rust_app:${appPassword}@127.0.0.1:13370/asteria_rust\n`;
      await writeFile(mysqlPath, mysqlContents, { mode: 0o600 });
      await writeFile(rustPath, rustContents, { mode: 0o600 });
      const before = await Promise.all([mysqlPath, rustPath].map(async (file) =>
        crypto.createHash('sha256').update(await readFile(file)).digest('hex')));

      const result = invokeHelper(helper, ['up'], dockerPath);

      assert.equal(result.status, 1, label);
      assert.equal(result.stderr, 'Existing credential pair is invalid or inconsistent; refusing to start.\n', label);
      assert.equal(result.stdout, '', label);
      assert.equal(existsSync(path.join(tempRoot, 'docker-calls')), false, label);
      const after = await Promise.all([mysqlPath, rustPath].map(async (file) =>
        crypto.createHash('sha256').update(await readFile(file)).digest('hex')));
      assert.deepEqual(after, before, label);
    });
    });
  }
});


test('the serve script refuses malformed secrets without echoing them and stays restricted', async () => {
  const tempRoot = await mkdtemp(path.join(os.tmpdir(), 'asteria-serve-'));
  const scripts = path.join(tempRoot, 'scripts');
  const local = path.join(tempRoot, '.local');
  const bin = path.join(tempRoot, 'bin');
  const argvLog = path.join(tempRoot, 'argv.log');
  await mkdir(scripts);
  await mkdir(path.join(local, 'rust-target', 'debug'), { recursive: true });
  await mkdir(bin);
  await mkdir(path.join(tempRoot, 'public'));
  await mkdir(path.join(tempRoot, 'data'));
  await copyFile(new URL('../../scripts/rust-serve.sh', import.meta.url), path.join(scripts, 'rust-serve.sh'));
  await chmod(path.join(scripts, 'rust-serve.sh'), 0o755);
  await writeFile(path.join(local, 'rust-target', 'debug', 'asteria-cafe-rust'), '#!/bin/sh\nexit 0\n', { mode: 0o700 });
  await writeFile(
    path.join(bin, 'docker'),
    `#!/bin/sh\nprintf '%s\\n' "$@" >> ${JSON.stringify(argvLog)}\necho '----' >> ${JSON.stringify(argvLog)}\n`,
    { mode: 0o755 },
  );
  const env = { ...process.env, PATH: `${bin}:${process.env.PATH}` };
  const serve = (...args) => spawnSync(path.join(scripts, 'rust-serve.sh'), args, { encoding: 'utf8', env });

  try {
    const help = serve('--help');
    assert.equal(help.status, 0, '--help must work without a private environment file');
    assert.match(help.stdout, /scripts\/rust-serve\.sh/);

    const malformedFiles = {
      'missing name': '=TOPSECRET123\n',
      'byte order mark': '\ufeffDATABASE_URL=mysql://u:TOPSECRET@h/db\n',
      'carriage return key': 'DATABASE_URL\r=mysql://u:TOPSECRET@h/db\n',
      'control byte': 'DATABASE_URL=mysql://u:\u0001TOPSECRET@h/db\n',
      'over-long line': `DATABASE_URL=mysql://u:${'a'.repeat(5000)}TOPSECRET@h/db\n`,
    };
    for (const [name, body] of Object.entries(malformedFiles)) {
      await writeFile(path.join(local, 'rust.env'), body, { mode: 0o600 });
      const malformed = serve();
      assert.equal(malformed.status, 1, `${name} must be refused`);
      assert.doesNotMatch(
        `${malformed.stdout}${malformed.stderr}`,
        /TOPSECRET/,
        `${name} must not be echoed`,
      );
    }

    await writeFile(path.join(local, 'rust.env'), 'DATABASE_URL=mysql://u:p@127.0.0.1:13370/db\n', { mode: 0o600 });
    const served = serve();
    assert.equal(served.status, 0, served.stderr);
    const argv = await readFile(argvLog, 'utf8');
    assert.ok(argv.split('\n').includes('--read-only'), 'the container must be read-only');
    assert.ok(argv.split('\n').includes('--cap-drop=ALL'), 'all capabilities must be dropped');
    assert.ok(argv.split('\n').includes('--security-opt=no-new-privileges'));
    for (const forbidden of [
      '--privileged',
      '--cap-add',
      '--device',
      '--pid=host',
      'docker.sock',
      '--read-only=false',
      '--volume',
    ]) {
      assert.ok(!argv.includes(forbidden), `the serve container must not use ${forbidden}`);
    }
    const flags = argv.split('\n');
    assert.ok(!flags.some(flag => flag === '-v' || flag.startsWith('-v ')), 'no short volume flag');
    assert.ok(!flags.some(flag => flag.startsWith('-v=')), 'no short volume flag');
    assert.ok(flags.some(flag => flag.startsWith('/tmp:') && flag.includes('noexec')), 'tmpfs must be noexec');
    assert.ok(flags.includes('--memory=2g') && flags.includes('--memory-swap=2g'), 'memory limits must be bounded');
    assert.ok(flags.includes('--pids-limit=128'), 'pids must be limited');
    const mounts = flags.filter(value => value.startsWith('type=bind'));
    assert.equal(mounts.length, 3, 'exactly the three expected bind mounts');
    for (const line of mounts) {
      assert.match(line, /,readonly$/, `every bind mount must be read-only: ${line}`);
    }
    assert.ok(argv.includes('APP_ENV=production'), 'serving must run as production');

    const prepared = serve('--prepare');
    assert.equal(prepared.status, 0, prepared.stderr);
    const prepareArgv = await readFile(argvLog, 'utf8');
    assert.ok(prepareArgv.includes('migrate') && prepareArgv.includes('db:seed'), 'prepare must migrate and seed');
    assert.ok(prepareArgv.includes('APP_ENV=local'), 'prepare must not run as production');
  } finally {
    await rm(tempRoot, { recursive: true, force: true });
  }
});

test('the PHP runtime is retired from the repository and CI', async () => {
  const root = path.join(import.meta.dirname, '../..');
  const tracked = execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8' })
    .split('\0')
    .filter(Boolean);
  assert.ok(tracked.length > 30, 'git ls-files must list the repository');

  // Structural checks that do not depend on naming conventions: an executable
  // tracked file or one without a known extension is where a reintroduced
  // interpreter or source would hide.
  const entries = execFileSync('git', ['ls-files', '-s', '-z'], { cwd: root, encoding: 'utf8' })
    .split('\0')
    .filter(Boolean)
    .map(line => {
      const [meta, ...rest] = line.split('\t');
      const [mode] = meta.split(' ');
      return { mode, file: rest.join('\t') };
    });
  const executable = entries.filter(entry => entry.mode === '100755');
  for (const entry of executable) {
    assert.match(
      entry.file,
      /^scripts\/[\w.-]+\.(sh|py|mjs)$/,
      `${entry.file} must not be executable`
    );
  }
  const extensionless = entries.filter(entry => !path.basename(entry.file).includes('.'));
  const allowedExtensionless = new Set(['Dockerfile', 'LICENSE']);
  for (const entry of extensionless) {
    assert.ok(
      allowedExtensionless.has(entry.file),
      `${entry.file} must not lack an extension`
    );
  }

  const phpFile = /\.(php\d*|phtml|phar|pht)$/i;
  assert.deepEqual(tracked.filter(file => phpFile.test(file)), [], 'no tracked PHP file may remain');

  for (const directory of ['public/api', 'bin', 'src', 'tests/backend', 'database']) {
    assert.equal(existsSync(path.join(root, directory)), false, `${directory} must be gone`);
  }
  assert.equal(existsSync(path.join(root, 'compose.yml')), false, 'the PHP compose stack must be gone');

  // Every place a PHP runtime could be started again: any compose file at any
  // depth, every CI definition, and container build definitions.
  const configuration = tracked.filter(file =>
    /(^|\/)(docker-)?compose[^/]*\.ya?ml$/.test(file) ||
    file.startsWith('.github/workflows/') ||
    file.startsWith('.github/actions/') ||
    /(^|\/)(\.gitlab-ci\.ya?ml|\.circleci\/[^/]+\.ya?ml|Jenkinsfile)$/.test(file)
  );
  assert.ok(configuration.length >= 3, 'compose files and CI definitions must be scanned');
  for (const file of configuration) {
    const text = await readFile(path.join(root, file), 'utf8');
    assert.doesNotMatch(text, /\bphp\b|mariadb/i, `${file} must not start PHP or MariaDB`);
  }

  // Known ways a tracked file starts PHP again: a bare or versioned
  // interpreter with or without a flag, an env shebang, an image base, a
  // package script, or an embedded `<?php` tag. This is a regression gate for
  // the forms that actually existed, not a sandbox against arbitrary code.
  const invocationPatterns = [
    /\bphp(?:\d+(?:\.\d+)?)?(?:-fpm|-cgi)?\s+-[A-Za-z]/, // php -S / php8.3 -l / php -r
    /(?:^|[\s"'`;|&(])php(?:\d+(?:\.\d+)?)?\s+(?![-=])/, // php app/index (no flag)
    /^#!.*\benv\s+php\b/m, // #!/usr/bin/env php
    /\/[\w.\/-]*\/php(?:\d+(?:\.\d+)?)?\b/, // absolute interpreter path
    /\bphp-cgi\b|\bphpdbg\b/,
    /(?:^|[\s"'=])php:\s*\d/, // FROM php:8.3 or image: php:8.3
    /\bFROM\s+php\b/i,
    /\bphp-fpm\b/i,
    /"[^"]*"\s*:\s*"[^"]*\bphp\s+[^"]*"/ // package.json script
  ];
  // A PHP source file without a .php extension is still source.
  const phpOpenTag = /<\?php\b/;
  // Exemptions: two historical logs that quote retired commands, the gate's own
  // source (it names the patterns it forbids) and the smoke test that asserts
  // `<?php` is never served. Every other tracked file must be free of them.
  const historical = new Set([
    'docs/RUST-MIGRATION.md',
    'docs/GOAL.md',
    'tests/infrastructure/rust-stack.test.js', // this file names the patterns it forbids
    'rust/tests/menu_smoke.py' // asserts that `<?php` is never served
  ]);
  const imageFile = /\.(png|jpe?g|gif|ico|woff2?|ttf|otf|webp|avif)$/i;
  for (const file of tracked) {
    if (historical.has(file) || imageFile.test(file)) continue;
    const bytes = await readFile(path.join(root, file));
    // A NUL byte does not stop bash or PHP from running a file, so strip NULs
    // instead of skipping the file.
    const text = bytes.toString('utf8').replaceAll('\0', '');
    for (const pattern of invocationPatterns) {
      assert.doesNotMatch(text, pattern, `${file} must not start PHP`);
    }
    assert.doesNotMatch(text, phpOpenTag, `${file} must not contain PHP source`);
  }
  for (const file of tracked.filter(name => name.endsWith('.md'))) {
    const text = await readFile(path.join(root, file), 'utf8');
    assert.doesNotMatch(
      text,
      /PHP sources are retained|retained PHP (application|app|sources?)|PHP files? remain/i,
      `${file} must not claim the PHP sources are retained`
    );
  }
});

