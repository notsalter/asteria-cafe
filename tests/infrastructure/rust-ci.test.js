import test from 'node:test';
import assert from 'node:assert/strict';
import { chmod, copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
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
    ]);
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
    const pythonLog = path.join(fixture, 'python-args');
    const pythonEnvLog = path.join(fixture, 'python-env');
    const docker = path.join(bin, 'docker');
    const python = path.join(bin, 'python3');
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
      '    */lib64/.) mkdir -p "$destination"; printf fake-library > "$destination/libssl.so.3" ;;',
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
    await writeFile(python, '#!/bin/sh\\nprintf \'%s\\0\' "$@" > "$PYTHON_CALL_LOG"\\nprintf \'%s\' "${ASTERIA_TEST_ENV:-}" > "$PYTHON_ENV_LOG"\\n');
    await Promise.all([chmod(docker, 0o700), chmod(python, 0o700)]);
    await run({ fixture, helper: path.join(scripts, 'rust-check.sh'), bin, dockerLog, dockerSnapshot, pythonLog, pythonEnvLog });
  } finally {
    await rm(fixture, { recursive: true, force: true });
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
  await withWrapperFixture(async ({ fixture, helper, bin, dockerLog, dockerSnapshot }) => {
    const state = path.join(fixture, '.local');
    const binary = path.join(state, 'rust-target/debug/asteria-cafe-rust');
    const envFile = path.join(state, 'rust.env');
    await mkdir(path.dirname(binary), { recursive: true });
    await writeFile(binary, 'test binary placeholder', { mode: 0o700 });
    await writeFile(envFile, 'APP_ENV=test\nDATABASE_URL=mysql://asteria_ci:smoke-token-marker@127.0.0.1:13370/asteria_rust\n', { mode: 0o600 });

    const result = spawnHelper(helper, ['smoke', envFile], {
      bin: bin.toString(),
      DOCKER_CALL_LOG: dockerLog,
      DOCKER_STAGE_SNAPSHOT: dockerSnapshot,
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
    assert.doesNotMatch(args.join('\n') + result.stdout + result.stderr, /smoke-token-marker/);
    assert.ok(!args.some((arg) => /docker\.sock|\.git|mysql\.env/.test(arg)));
  });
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
    '127.0.0.1',
    '/up',
    '/api/menu.php',
  ]) assert.ok(guide.includes(expected), `runtime guide omits ${expected}`);
  assert.match(guide, /0 Rust (unit )?tests|no Rust (unit )?tests/i);
  assert.doesNotMatch(guide, /MYSQL_PASSWORD=\S|DATABASE_URL=mysql[^\s]*:[^\s]*@/);
});
