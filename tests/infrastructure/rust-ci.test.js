import test from 'node:test';
import assert from 'node:assert/strict';
import { chmod, copyFile, lstat, mkdir, mkdtemp, readFile, readdir, readlink, rm, symlink, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const rustImage = 'rust:1.99-slim@sha256:f6c4a35d21dbb3c89d7a8d056c193e94fc09037f2b58dd858b09c39a47dd02d7';
const mysqlImage = 'mysql:8.4@sha256:8c233bad33d520a7aae1c1e619c3a9775f4a1ba2d463d692fada04ec7f40be00';
const pythonImage = 'python:3.14-slim-trixie@sha256:f57c4c23b985d95deea5bc5249e2f9c8a512b4cc9d5d3fd31900cbd2f5f0a604';
const checkoutAction = 'actions/checkout@11d5960a326750d5838078e36cf38b85af677262';

async function readRepoFile(relativePath) {
  return readFile(path.join(root, relativePath), 'utf8');
}

test('Rust workflow is additive, read-only, narrowly triggered, and uses full-SHA checkout', async () => {
  const workflow = await readRepoFile('.github/workflows/rust.yml');

  assert.match(workflow, /^name: Rust foundation CI$/m);
  assert.match(workflow, /^  push:\n    branches: \[main\]$/m);
  assert.match(workflow, /^  pull_request:\n    branches: \[main\]$/m);
  assert.match(workflow, /^permissions:\n  contents: read$/m);
  assert.match(workflow, new RegExp(`uses: ${checkoutAction.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`));
  assert.doesNotMatch(workflow, /pull_request_target|workflow_run|deployments:\s*write|contents:\s*write|id-token:\s*write/);
  assert.doesNotMatch(workflow, /\$\{\{\s*secrets\./);
  assert.match(workflow, /scripts\/rust-check\.sh check/);
  assert.match(workflow, /scripts\/rust-check\.sh smoke/);
});

test('Rust workflow uses actual pinned MySQL and the wrapper pins both multi-architecture runtimes', async () => {
  const workflow = await readRepoFile('.github/workflows/rust.yml');
  const helper = await readRepoFile('scripts/rust-check.sh');

  assert.ok(workflow.includes(mysqlImage));
  assert.ok(helper.includes(rustImage));
  assert.ok(helper.includes(mysqlImage));
  assert.ok(helper.includes(pythonImage));
  assert.doesNotMatch(workflow + helper, /mariadb|postgres(?:ql)?|sqlite/i);
  assert.match(workflow, /secrets\.token_hex\(32\)/);
  assert.match(workflow, /0o600/);
  assert.match(helper, /ASTERIA_TEST_ENV/);
  assert.match(workflow, /asteria_test_ci/);
  assert.match(workflow, /docker rm --force/);
  assert.match(workflow, /--tmpfs \/var\/lib\/mysql/);
});

async function withWrapperFixture(run) {
  const fixture = await mkdtemp(path.join(os.tmpdir(), 'asteria-rust-ci-test-'));
  try {
    const scripts = path.join(fixture, 'scripts');
    const rust = path.join(fixture, 'rust');
    const data = path.join(fixture, 'data');
    const bin = path.join(fixture, 'bin');
    await Promise.all([
      mkdir(scripts, { recursive: true }),
      mkdir(path.join(rust, 'src'), { recursive: true }),
      mkdir(path.join(rust, 'database/migrations'), { recursive: true }),
      mkdir(path.join(rust, 'tests'), { recursive: true }),
      mkdir(data, { recursive: true }),
      mkdir(bin, { recursive: true }),
      mkdir(path.join(fixture, 'mysql-lib64/pm-utils/module.d'), { recursive: true }),
    ]);
    await writeFile(path.join(fixture, 'mysql-lib64/libssl.so.3'), 'fake shared library');
    await writeFile(path.join(fixture, 'mysql-lib64/pm-utils/module.d/libmysqlclient.so.24'), 'nested client library');
    await copyFile(path.join(root, 'scripts/rust-check.sh'), path.join(scripts, 'rust-check.sh'));
    await chmod(path.join(scripts, 'rust-check.sh'), 0o700);
    await writeFile(path.join(rust, 'Cargo.toml'), '[package]\nname="fixture"\n');
    await writeFile(path.join(rust, 'Cargo.lock'), '# fixture lockfile\n');
    await writeFile(path.join(rust, 'build.rs'), 'fn main() {}\n');
    await writeFile(path.join(rust, 'src/main.rs'), 'fn main() {}\n');
    await writeFile(path.join(data, 'menu.json'), '[]\n');
    await writeFile(path.join(rust, 'tests/menu_smoke.py'), '# fixture\n');
    const dockerLog = path.join(fixture, 'docker-args');
    const dockerSnapshot = path.join(fixture, 'stage-snapshot');
    const libraryTree = path.join(fixture, 'mysql-lib64');
    const pythonLog = path.join(fixture, 'python-args');
    const pythonEnvLog = path.join(fixture, 'python-env');
    const docker = path.join(bin, 'docker');
    const python = path.join(bin, 'python3');
    const hostPython = spawnSync('sh', ['-c', 'command -v python3'], { encoding: 'utf8' });
    await writeFile(docker, [
      '#!/bin/sh',
      'if [ "$1" = create ]; then printf fixture-mysql-client; exit 0; fi',
      'if [ "$1" = rm ]; then exit 0; fi',
      'if [ "$1" = cp ]; then',
      '  source="$2"',
      '  destination="$3"',
      '  mkdir -p "$(dirname "$destination")"',
      '  case "$source" in',
      '    */usr/bin/mysql) printf fake-mysql-client > "$destination" ;;',
      '    */lib64/.)',
      '      if [ "$destination" = "-" ]; then',
      '        tar -C "$MYSQL_FIXTURE_LIB64" -cf - .',
      '      else',
      '        printf \'mkdirat %s/pm-utils/module.d: permission denied\\n\' "$destination" >&2',
      '        exit 1',
      '      fi',
      '      ;;',
      '    */usr/share/mysql-8.4/charsets) mkdir -p "$destination"; printf fake-charset > "$destination/Index.xml" ;;',
      '    *) exit 1 ;;',
      '  esac',
      '  exit 0',
      'fi',
      'if [ "$1" = run ]; then',
      '  rust_source=""',
      '  nested_target=0',
      '  for arg do',
      '    case "$arg" in',
      '      type=bind,source=*,target=/workspace/rust,readonly)',
      '        rust_source="${arg#type=bind,source=}"',
      '        rust_source="${rust_source%,target=/workspace/rust,readonly}"',
      '        ;;',
      '      type=bind,source=*,target=/workspace/rust/target)',
      '        nested_target=1',
      '        ;;',
      '    esac',
      '  done',
      '  if [ "$nested_target" = 1 ] && [ ! -d "$rust_source/target" ]; then',
      '    printf \'docker: failed to create mountpoint /workspace/rust/target: read-only filesystem\\n\' >&2',
      '    exit 125',
      '  fi',
      'fi',
      'printf \'%s\\0\' "$@" > "$DOCKER_CALL_LOG"',
      'if [ -n "${DOCKER_STAGE_SNAPSHOT:-}" ]; then',
      '  for arg do',
      '    case "$arg" in',
      '      type=bind,source=*,target=/workspace,readonly)',
      '        source="${arg#type=bind,source=}"',
      '        source="${source%,target=/workspace,readonly}"',
      '        cp -R "$source" "$DOCKER_STAGE_SNAPSHOT"',
      '        ;;',
      '    esac',
      '  done',
      'fi',
      '',
    ].join('\n'));
    await writeFile(python, [
      '#!/bin/sh',
      'if [ "$1" = "-c" ] || [ "$1" = "-" ]; then exec "$HOST_PYTHON3" "$@"; fi',
      'printf \'%s\\0\' "$@" > "$PYTHON_CALL_LOG"',
      'printf \'%s\' "${ASTERIA_TEST_ENV:-}" > "$PYTHON_ENV_LOG"',
      '',
    ].join('\n'));
    await Promise.all([chmod(docker, 0o700), chmod(python, 0o700)]);
    await run({ fixture, helper: path.join(scripts, 'rust-check.sh'), bin, dockerLog, dockerSnapshot, pythonLog, pythonEnvLog, hostPython: hostPython.stdout.trim(), libraryTree });
  } finally {
    for (const relativePath of ['mysql-lib64/pm-utils', 'mysql-lib64/pm-utils/module.d']) {
      const directory = path.join(fixture, relativePath);
      try {
        if ((await lstat(directory)).isDirectory()) await chmod(directory, 0o755);
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
    }
    await rm(fixture, { recursive: true, force: true });
    await assert.rejects(lstat(fixture), { code: 'ENOENT' });
  }
}

function spawnHelper(helper, args, fixtureEnv = {}) {
  return spawnSync('bash', [helper, ...args], {
    cwd: path.dirname(path.dirname(helper)),
    encoding: 'utf8',
    env: {
      ...process.env,
      PATH: `${fixtureEnv.bin ?? ''}${path.delimiter}${process.env.PATH}`,
      ...fixtureEnv,
    },
  });
}

function spawnHelperWithoutDacOverride(helper, args, fixtureEnv = {}) {
  const restrictedRoot = process.getuid?.() === 0;
  const command = restrictedRoot ? 'setpriv' : 'bash';
  const commandArgs = restrictedRoot
    ? ['--bounding-set=-dac_override,-dac_read_search', '--no-new-privs', 'bash', helper, ...args]
    : [helper, ...args];
  const result = spawnSync(command, commandArgs, {
    cwd: path.dirname(path.dirname(helper)),
    encoding: 'utf8',
    env: {
      ...process.env,
      PATH: `${fixtureEnv.bin ?? ''}${path.delimiter}${process.env.PATH}`,
      ...fixtureEnv,
    },
  });
  if (restrictedRoot) assert.equal(result.error, undefined, 'setpriv must be available to run without DAC override');
  return result;
}

test('Rust wrapper help is local and does not need Docker or expose environment values', async () => {
  await withWrapperFixture(async ({ helper }) => {
    const result = spawnSync('bash', [helper, '--help'], { encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /scripts\/rust-check\.sh check/);
    assert.match(result.stdout, /scripts\/rust-check\.sh smoke PRIVATE_ENV_FILE/);
    assert.doesNotMatch(result.stdout, /DATABASE_URL=mysql|MYSQL_PASSWORD=/);
  });
});

test('build checks run only in a restricted digest-pinned Rust container with exact inputs', async () => {
  await withWrapperFixture(async ({ fixture, helper, bin, dockerLog }) => {
    const result = spawnHelper(helper, ['check'], { bin: bin.toString(), DOCKER_CALL_LOG: dockerLog });
    assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
    const args = (await readFile(dockerLog)).toString().split('\0').filter(Boolean);

    for (const required of [
      'run', '--rm', '--pull=missing', '--cpus=2', '--memory=6g', '--cap-drop=ALL',
      '--security-opt=no-new-privileges', '--pids-limit=256', rustImage,
    ]) assert.ok(args.includes(required), `missing Docker argument: ${required}`);
    assert.ok(args.includes('--env') && args.includes('CARGO_BUILD_JOBS=2'));
    assert.ok(args.includes('CARGO_TARGET_DIR=/workspace/rust-target'));
    assert.ok(args.some((arg) => arg.includes(`source=${fixture}/rust,target=/workspace/rust,readonly`)));
    assert.ok(args.some((arg) => arg.includes(`source=${fixture}/data/menu.json,target=/workspace/data/menu.json,readonly`)));
    assert.ok(args.some((arg) => arg.includes(`${fixture}/.local/rust-target,target=/workspace/rust-target`)));
    assert.ok(!args.some((arg) => arg.includes('target=/workspace/rust/target')));
    assert.ok(args.some((arg) => arg.includes(`${fixture}/.local/rust-cargo,target=/cache/cargo`)));
    assert.ok(args.some((arg) => arg.includes(`${fixture}/.local/rust-rustup,target=/cache/rustup`)));
    assert.ok(!args.some((arg) => /docker\.sock|\.git|\.local\/rust\.env|mysql\.env/.test(arg)));
    const command = args.at(-1);
    const commands = [
      'rustup toolchain install 1.99.1 --profile minimal --component rustfmt,clippy --no-self-update',
      'cargo fmt --check',
      'cargo test --locked',
      'cargo clippy --locked --all-targets -- -D warnings',
      'cargo build --locked',
    ];
    let previous = -1;
    for (const expected of commands) {
      const position = command.indexOf(expected);
      assert.ok(position > previous, `missing or out-of-order command: ${expected}`);
      previous = position;
    }
  });
});

test('process smoke runs in the pinned runtime with only a private staged env file', async () => {
  await withWrapperFixture(async ({ fixture, helper, bin, dockerLog, dockerSnapshot, hostPython, libraryTree }) => {
    assert.ok(hostPython, 'Python 3 is required for smoke staging tests');
    const state = path.join(fixture, '.local');
    const binary = path.join(state, 'rust-target/debug/asteria-cafe-rust');
    const envFile = path.join(state, 'rust.env');
    const password = crypto.randomBytes(32).toString('hex');
    await mkdir(path.dirname(binary), { recursive: true });
    await writeFile(binary, 'test binary placeholder', { mode: 0o700 });
    await writeFile(path.join(state, 'mysql.env'), [
      'MYSQL_DATABASE=asteria_rust',
      'MYSQL_USER=asteria_rust_app',
      `MYSQL_PASSWORD=${password}`,
      `MYSQL_ROOT_PASSWORD=${crypto.randomBytes(32).toString('hex')}`,
      '',
    ].join('\n'), { mode: 0o600 });
    await writeFile(envFile, `APP_ENV=test\nDATABASE_URL=mysql://asteria_rust_app:${password}@127.0.0.1:13370/asteria_rust\n`, { mode: 0o600 });

    const result = spawnHelper(helper, ['smoke', envFile], {
      bin: bin.toString(),
      DOCKER_CALL_LOG: dockerLog,
      DOCKER_STAGE_SNAPSHOT: dockerSnapshot,
      HOST_PYTHON3: hostPython,
      MYSQL_FIXTURE_LIB64: libraryTree,
    });
    assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
    const args = (await readFile(dockerLog)).toString().split('\0').filter(Boolean);
    const stageMount = args.find((arg) => arg.startsWith('type=bind,source=') && arg.endsWith(',target=/workspace,readonly'));
    assert.ok(stageMount);
    const mountedStage = stageMount.slice('type=bind,source='.length, ',target=/workspace,readonly'.length * -1);
    assert.ok(mountedStage.startsWith(`${state}/rust-smoke.`));
    const stage = dockerSnapshot;
    for (const required of [
      'run', '--rm', '--pull=missing', '--network=host', '--cpus=2', '--memory=2g',
      '--cap-drop=ALL', '--security-opt=no-new-privileges', '--pids-limit=128',
      '--tmpfs', '/workspace/rust/target:rw,nosuid,nodev,size=128m', pythonImage,
      'ASTERIA_TEST_ENV=/workspace/.local/rust.env',
      'APP_ENV=test',
      'ASTERIA_TEST_ALLOW_PROJECT_DB=asteria_rust',
      'python3', '/workspace/rust/tests/menu_smoke.py', '/workspace/rust/bin/asteria-cafe-rust',
    ]) assert.ok(args.includes(required), `missing smoke argument: ${required}`);
    assert.ok(args.includes(stageMount));
    assert.equal(await readFile(path.join(stage, '.local/rust.env'), 'utf8'), await readFile(envFile, 'utf8'));
    assert.equal(await readFile(path.join(stage, 'data/menu.json'), 'utf8'), '[]\n');
    assert.equal(await readFile(path.join(stage, 'rust/bin/asteria-cafe-rust'), 'utf8'), 'test binary placeholder');
    assert.ok(!args.some((arg) => /docker\.sock|\.git|mysql\.env/.test(arg)));
    assert.doesNotMatch(args.join('\n') + result.stdout + result.stderr, new RegExp(password));
  });
});

test('smoke stages nested non-writable MySQL libraries without DAC override and cleans the private stage', async () => {
  await withWrapperFixture(async ({ fixture, helper, bin, dockerLog, dockerSnapshot, hostPython }) => {
    assert.ok(hostPython, 'Python 3 is required for smoke staging tests');
    const state = path.join(fixture, '.local');
    const binary = path.join(state, 'rust-target/debug/asteria-cafe-rust');
    const envFile = path.join(state, 'rust.env');
    const libraryTree = path.join(fixture, 'mysql-lib64');
    const nested = path.join(libraryTree, 'pm-utils/module.d');
    const password = crypto.randomBytes(32).toString('hex');
    await mkdir(path.dirname(binary), { recursive: true });
    await mkdir(nested, { recursive: true });
    await writeFile(binary, 'test binary placeholder', { mode: 0o700 });
    await writeFile(path.join(state, 'mysql.env'), [
      'MYSQL_DATABASE=asteria_rust',
      'MYSQL_USER=asteria_rust_app',
      `MYSQL_PASSWORD=${password}`,
      `MYSQL_ROOT_PASSWORD=${crypto.randomBytes(32).toString('hex')}`,
      '',
    ].join('\n'), { mode: 0o600 });
    await writeFile(envFile, `APP_ENV=test\nDATABASE_URL=mysql://asteria_rust_app:${password}@127.0.0.1:13370/asteria_rust\n`, { mode: 0o600 });
    await writeFile(path.join(libraryTree, 'libssl.so.3'), 'fake shared library');
    await writeFile(path.join(libraryTree, 'libc.so.6'), 'glibc shadow must be removed');
    await writeFile(path.join(nested, 'libmysqlclient.so.24'), 'nested client library');
    await symlink('libssl.so.3', path.join(libraryTree, 'libssl.so'));
    await symlink('/etc/asteria-placeholder', path.join(libraryTree, 'libnssckbi.so'));
    await chmod(path.join(libraryTree, 'pm-utils'), 0o555);
    await chmod(nested, 0o555);

    const result = spawnHelperWithoutDacOverride(helper, ['smoke', envFile], {
      bin: bin.toString(),
      DOCKER_CALL_LOG: dockerLog,
      DOCKER_STAGE_SNAPSHOT: dockerSnapshot,
      HOST_PYTHON3: hostPython,
      MYSQL_FIXTURE_LIB64: libraryTree,
    });
    assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
    assert.doesNotMatch(result.stderr, /pm-utils\/module\.d: permission denied/i);
    assert.equal(await readFile(path.join(dockerSnapshot, 'mysql/lib64/pm-utils/module.d/libmysqlclient.so.24'), 'utf8'), 'nested client library');
    assert.equal(await readlink(path.join(dockerSnapshot, 'mysql/lib64/libssl.so')), 'libssl.so.3');
    assert.equal(await readlink(path.join(dockerSnapshot, 'mysql/lib64/libnssckbi.so')), '/etc/asteria-placeholder');
    await assert.rejects(lstat(path.join(dockerSnapshot, 'mysql/lib64/libc.so.6')), { code: 'ENOENT' });
    assert.deepEqual((await readdir(state)).filter((name) => name.startsWith('rust-smoke.')), []);
    const args = (await readFile(dockerLog)).toString().split('\0').filter(Boolean);
    assert.ok(args.includes('ASTERIA_TEST_ENV=/workspace/.local/rust.env'));
    assert.doesNotMatch(args.join('\n') + result.stdout + result.stderr, new RegExp(password));
  });
});

test('menu smoke stores its temporary MySQL config outside the read-only project target', async () => {
  const fixture = await mkdtemp(path.join(os.tmpdir(), 'asteria-rust-menu-smoke-test-'));
  const project = path.join(fixture, 'project');
  const smokeDir = path.join(project, 'rust/tests');
  const target = path.join(project, 'rust/target');
  const bin = path.join(fixture, 'bin');
  const tmp = path.join(fixture, 'tmp');
  const mysql = path.join(bin, 'mysql');
  const probe = path.join(fixture, 'probe.py');
  try {
    await mkdir(smokeDir, { recursive: true });
    await mkdir(target, { mode: 0o555 });
    await mkdir(bin, { recursive: true });
    await mkdir(tmp, { mode: 0o700 });
    await copyFile(path.join(root, 'rust/tests/menu_smoke.py'), path.join(smokeDir, 'menu_smoke.py'));
    await writeFile(mysql, '#!/bin/sh\nexit 0\n', { mode: 0o700 });
    await writeFile(probe, [
      'import importlib.util',
      'import pathlib',
      'import sys',
      '',
      'source = pathlib.Path(sys.argv[1])',
      'spec = importlib.util.spec_from_file_location("menu_smoke", source)',
      'module = importlib.util.module_from_spec(spec)',
      'spec.loader.exec_module(module)',
      'client = module.MysqlClient({"DATABASE_URL": "mysql://asteria_ci:test@127.0.0.1:3306/asteria_test"})',
      'with client:',
      '    assert client.option_file is not None',
      '    assert client.option_file.exists()',
      '    assert client.option_file.stat().st_mode & 0o777 == 0o600',
      '    assert client.option_file.parent == pathlib.Path(sys.argv[3])',
      '    print(client.option_file.parent)',
      'assert not client.option_file.exists()',
      '',
    ].join('\n'));

    const restricted = process.getuid?.() === 0;
    const command = restricted ? 'setpriv' : 'python3';
    const args = restricted
      ? ['--bounding-set=-dac_override,-dac_read_search', '--no-new-privs', 'python3', probe, path.join(smokeDir, 'menu_smoke.py'), target, tmp]
      : [probe, path.join(smokeDir, 'menu_smoke.py'), target, tmp];
    const result = spawnSync(command, args, {
      cwd: fixture,
      encoding: 'utf8',
      env: { ...process.env, PATH: `${bin}${path.delimiter}${process.env.PATH}`, TMPDIR: tmp },
    });
    assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
    assert.equal(result.stdout.trim(), tmp);
  } finally {
    await chmod(target, 0o755);
    await rm(fixture, { recursive: true, force: true });
    await assert.rejects(lstat(fixture), { code: 'ENOENT' });
  }
});

test('project-database exception requires the matching private credential pair', async () => {
  await withWrapperFixture(async ({ fixture, helper, bin, dockerLog, hostPython, libraryTree }) => {
    const state = path.join(fixture, '.local');
    const binary = path.join(state, 'rust-target/debug/asteria-cafe-rust');
    const envFile = path.join(state, 'rust.env');
    await mkdir(path.dirname(binary), { recursive: true });
    await writeFile(binary, 'test binary placeholder', { mode: 0o700 });
    await writeFile(envFile, 'APP_ENV=test\nDATABASE_URL=mysql://asteria_rust_app:test@127.0.0.1:13370/asteria_rust\n', { mode: 0o600 });

    const result = spawnHelper(helper, ['smoke', envFile], {
      bin: bin.toString(),
      DOCKER_CALL_LOG: dockerLog,
      HOST_PYTHON3: hostPython,
      MYSQL_FIXTURE_LIB64: libraryTree,
    });
    assert.notEqual(result.status, 0, 'the project database exception must fail closed without its paired credentials');
    await assert.rejects(lstat(dockerLog), { code: 'ENOENT' });
  });
});

test('project-database exception accepts only the helper-generated credential pair', async () => {
  await withWrapperFixture(async ({ fixture, helper, bin, dockerLog, hostPython, libraryTree }) => {
    const state = path.join(fixture, '.local');
    const binary = path.join(state, 'rust-target/debug/asteria-cafe-rust');
    const envFile = path.join(state, 'rust.env');
    const password = crypto.randomBytes(32).toString('hex');
    const rootPassword = crypto.randomBytes(32).toString('hex');
    await mkdir(path.dirname(binary), { recursive: true });
    await writeFile(binary, 'test binary placeholder', { mode: 0o700 });
    await writeFile(path.join(state, 'mysql.env'), [
      'MYSQL_DATABASE=asteria_rust',
      'MYSQL_USER=asteria_rust_app',
      `MYSQL_PASSWORD=${password}`,
      `MYSQL_ROOT_PASSWORD=${rootPassword}`,
      '',
    ].join('\n'), { mode: 0o600 });
    await writeFile(envFile, `APP_ENV=test\nDATABASE_URL=mysql://asteria_rust_app:${password}@127.0.0.1:13370/asteria_rust\n`, { mode: 0o600 });

    const result = spawnHelper(helper, ['smoke', envFile], {
      bin: bin.toString(),
      DOCKER_CALL_LOG: dockerLog,
      HOST_PYTHON3: hostPython,
      MYSQL_FIXTURE_LIB64: libraryTree,
    });
    assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
    const args = (await readFile(dockerLog)).toString().split('\0').filter(Boolean);
    assert.ok(args.includes('ASTERIA_TEST_ALLOW_PROJECT_DB=asteria_rust'));
    assert.doesNotMatch(args.join('\n') + result.stdout + result.stderr, new RegExp(password));
  });
});

test('project-database exception rejects a mismatched or unsafe credential pair', async (t) => {
  const cases = [
    ['password mismatch', async (state, password, rootPassword) => {
      await writeFile(path.join(state, 'mysql.env'), [
        'MYSQL_DATABASE=asteria_rust',
        'MYSQL_USER=asteria_rust_app',
        `MYSQL_PASSWORD=${password}`,
        `MYSQL_ROOT_PASSWORD=${rootPassword}`,
        '',
      ].join('\n'), { mode: 0o600 });
      await writeFile(path.join(state, 'rust.env'), `APP_ENV=test\nDATABASE_URL=mysql://asteria_rust_app:${crypto.randomBytes(32).toString('hex')}@127.0.0.1:13370/asteria_rust\n`, { mode: 0o600 });
    }],
    ['database mismatch', async (state, password, rootPassword) => {
      await writeFile(path.join(state, 'mysql.env'), [
        'MYSQL_DATABASE=asteria_rust',
        'MYSQL_USER=asteria_rust_app',
        `MYSQL_PASSWORD=${password}`,
        `MYSQL_ROOT_PASSWORD=${rootPassword}`,
        '',
      ].join('\n'), { mode: 0o600 });
      await writeFile(path.join(state, 'rust.env'), `APP_ENV=test\nDATABASE_URL=mysql://asteria_rust_app:${password}@127.0.0.1:13370/other_database\n`, { mode: 0o600 });
    }],
    ['group-readable credentials', async (state, password, rootPassword) => {
      await writeFile(path.join(state, 'mysql.env'), [
        'MYSQL_DATABASE=asteria_rust',
        'MYSQL_USER=asteria_rust_app',
        `MYSQL_PASSWORD=${password}`,
        `MYSQL_ROOT_PASSWORD=${rootPassword}`,
        '',
      ].join('\n'), { mode: 0o640 });
      await writeFile(path.join(state, 'rust.env'), `APP_ENV=test\nDATABASE_URL=mysql://asteria_rust_app:${password}@127.0.0.1:13370/asteria_rust\n`, { mode: 0o600 });
    }],
  ];

  for (const [label, prepare] of cases) {
    await t.test(label, async () => {
      await withWrapperFixture(async ({ fixture, helper, bin, dockerLog, hostPython, libraryTree }) => {
        const state = path.join(fixture, '.local');
        const binary = path.join(state, 'rust-target/debug/asteria-cafe-rust');
        const envFile = path.join(state, 'rust.env');
        await mkdir(path.dirname(binary), { recursive: true });
        await writeFile(binary, 'test binary placeholder', { mode: 0o700 });
        await prepare(state, crypto.randomBytes(32).toString('hex'), crypto.randomBytes(32).toString('hex'));

        const result = spawnHelper(helper, ['smoke', envFile], {
          bin: bin.toString(),
          DOCKER_CALL_LOG: dockerLog,
          HOST_PYTHON3: hostPython,
          MYSQL_FIXTURE_LIB64: libraryTree,
        });
        assert.notEqual(result.status, 0, `${label} must fail closed`);
        await assert.rejects(lstat(dockerLog), { code: 'ENOENT' });
      });
    });
  }
});

test('project-database exception mirrors the consumer parser', async (t) => {
  const variants = [
    ['indented duplicate DATABASE_URL', (url) => `APP_ENV=test\nDATABASE_URL=${url}\n DATABASE_URL=mysql://root:foreign@127.0.0.1:13370/asteria_rust\n`],
    ['space-padded duplicate key', (url) => `APP_ENV=test\nDATABASE_URL=${url}\nDATABASE_URL =mysql://root:foreign@127.0.0.1:13370/asteria_rust\n`],
    ['tab-prefixed duplicate key', (url) => `APP_ENV=test\nDATABASE_URL=${url}\n\tDATABASE_URL=mysql://root:foreign@127.0.0.1:13370/asteria_rust\n`],
    ['unknown key', (url) => `APP_ENV=test\nDATABASE_URL=${url}\nMYSQL_PWD=foreign\n`],
    ['non-test APP_ENV', (url) => `APP_ENV=production\nDATABASE_URL=${url}\n`],
  ];

  for (const [label, build] of variants) {
    await t.test(label, async () => {
      await withWrapperFixture(async ({ fixture, helper, bin, dockerLog, hostPython, libraryTree }) => {
        const state = path.join(fixture, '.local');
        const binary = path.join(state, 'rust-target/debug/asteria-cafe-rust');
        const envFile = path.join(state, 'rust.env');
        const password = crypto.randomBytes(32).toString('hex');
        const url = `mysql://asteria_rust_app:${password}@127.0.0.1:13370/asteria_rust`;
        await mkdir(path.dirname(binary), { recursive: true });
        await writeFile(binary, 'test binary placeholder', { mode: 0o700 });
        await writeFile(path.join(state, 'mysql.env'), [
          'MYSQL_DATABASE=asteria_rust',
          'MYSQL_USER=asteria_rust_app',
          `MYSQL_PASSWORD=${password}`,
          `MYSQL_ROOT_PASSWORD=${crypto.randomBytes(32).toString('hex')}`,
          '',
        ].join('\n'), { mode: 0o600 });
        await writeFile(envFile, build(url), { mode: 0o600 });

        const result = spawnHelper(helper, ['smoke', envFile], {
          bin: bin.toString(),
          DOCKER_CALL_LOG: dockerLog,
          HOST_PYTHON3: hostPython,
          MYSQL_FIXTURE_LIB64: libraryTree,
        });
        assert.notEqual(result.status, 0, `${label} must fail closed`);
        await assert.rejects(lstat(dockerLog), { code: 'ENOENT' });
      });
    });
  }
});

test('CI registers credential cleanup before writing any private env file', async () => {
  const workflow = await readRepoFile('.github/workflows/rust.yml');
  const trapPosition = workflow.indexOf('trap cleanup EXIT');
  assert.ok(trapPosition > -1, 'workflow must register an EXIT cleanup trap');
  const writePosition = workflow.indexOf('write_private(\n');
  assert.ok(writePosition > -1, 'workflow must write the private env files through write_private');
  assert.ok(trapPosition < writePosition, 'cleanup must be registered before the first private write');
  assert.match(workflow, /rm -rf? --? ?"?\$PRIVATE_DIR/);
});

test('migration goal document stays repository-relative', async () => {
  const goal = await readRepoFile('docs/RUST-MIGRATION-GOAL.md');
  assert.doesNotMatch(goal, /\/root\//, 'goal document must not contain author-machine absolute paths');
  assert.doesNotMatch(goal, /\/home\//, 'goal document must not contain author-machine absolute paths');
});

test('runtime guide gives reproducible local build, test, actual-MySQL smoke and serve steps', async () => {
  const guide = await readRepoFile('docs/RUST-RUNTIME.md');

  for (const expected of [
    'scripts/rust-db.sh up',
    'scripts/rust-check.sh check',
    'scripts/rust-check.sh smoke .local/rust.env',
    'cargo fmt --check',
    'cargo test --locked',
    'cargo clippy --locked --all-targets -- -D warnings',
    'cargo build --locked',
    'MySQL 8.4',
    'rust:1.99-slim',
    'Host Python 3',
    '127.0.0.1',
    '/up',
    '/api/menu.php',
  ]) assert.ok(guide.includes(expected), `runtime guide omits ${expected}`);
  assert.match(guide, /0 Rust (unit )?tests|no Rust (unit )?tests/i);
  assert.doesNotMatch(guide, /MYSQL_PASSWORD=\S|DATABASE_URL=mysql[^\s]*:[^\s]*@/);
});
