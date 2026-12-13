import { execFileSync, spawn } from 'node:child_process';
import process from 'node:process';

const backendPort = process.env.BACKEND_PORT?.trim() || '5000';
const frontendPort = process.env.FRONTEND_PORT?.trim() || '3000';

const backendEnv = {
  ...process.env,
  PORT: backendPort,
  CORS_ORIGINS: process.env.CORS_ORIGINS?.trim() || `http://localhost:${frontendPort}`,
  CLERK_AUTHORIZED_PARTIES:
    process.env.CLERK_AUTHORIZED_PARTIES?.trim() ||
    `http://localhost:${frontendPort},http://localhost:3000`,
};

const frontendEnv = {
  ...process.env,
  PORT: frontendPort,
  NEXT_PUBLIC_API_URL:
    process.env.NEXT_PUBLIC_API_URL?.trim() || `http://localhost:${backendPort}/api/v1`,
};

const services = [
  {
    name: 'backend',
    color: '\x1b[36m', // cyan
    command: 'npm',
    args: ['run', 'dev', '--workspace=backend'],
    env: backendEnv,
  },
  {
    name: 'frontend',
    color: '\x1b[35m', // magenta
    command: 'npm',
    args: ['run', 'dev', '--workspace=frontend', '--', '-p', frontendPort],
    env: frontendEnv,
  },
];

const resetColor = '\x1b[0m';
const children = [];
let shuttingDown = false;

function prefixStream(stream, prefix, target) {
  let buffer = '';
  stream.on('data', (chunk) => {
    buffer += chunk.toString();
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() ?? '';
    for (const line of lines) {
      target.write(`${prefix} ${line}\n`);
    }
  });
  stream.on('end', () => {
    if (buffer.length > 0) {
      target.write(`${prefix} ${buffer}\n`);
    }
  });
}

function terminateChild(child) {
  if (!child.pid || child.exitCode !== null) return;
  if (process.platform === 'win32') {
    try {
      execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], {
        stdio: 'ignore',
      });
    } catch {
      child.kill();
    }
    return;
  }
  child.kill('SIGTERM');
}

function shutdown(exitCode = 0) {
  if (shuttingDown) return;
  shuttingDown = true;

  for (const child of children) {
    terminateChild(child);
  }

  setTimeout(() => {
    for (const child of children) {
      if (child.exitCode === null) {
        child.kill('SIGKILL');
      }
    }
    process.exit(exitCode);
  }, 1500).unref();
}

for (const svc of services) {
  const prefix = `${svc.color}[${svc.name}]${resetColor}`;
  const child = spawn(svc.command, svc.args, {
    stdio: ['ignore', 'pipe', 'pipe'],
    shell: process.platform === 'win32',
    env: svc.env,
  });

  children.push(child);

  if (child.stdout) prefixStream(child.stdout, prefix, process.stdout);
  if (child.stderr) prefixStream(child.stderr, prefix, process.stderr);

  child.on('exit', (code, signal) => {
    if (!shuttingDown) {
      const reason = signal ? `signal ${signal}` : `code ${code ?? 0}`;
      console.error(`${prefix} exited unexpectedly (${reason}). Stopping workspace...`);
      shutdown(code && code !== 0 ? code : 1);
    }
  });
}

process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));
