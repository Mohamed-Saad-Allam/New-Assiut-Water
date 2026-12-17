import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { compression } from 'vite-plugin-compression2';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');

interface SimJob {
  id: string;
  status: 'running' | 'completed' | 'failed';
  createdAt: string;
  result?: unknown;
  error?: string;
}

const simJobs = new Map<string, SimJob>();

function readRequestBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf-8')));
    req.on('error', reject);
  });
}

function resolveRepoDataFiles() {
  return {
    '/data/design_v27-final.json': path.join(repoRoot, 'design', 'design_v27-final.json'),
    '/data/results.json': path.join(repoRoot, 'simulation', 'results', 'results.json'),
    '/data/timeseries.json': path.join(repoRoot, 'simulation', 'results', 'timeseries.json'),
  } as Record<string, string>;
}

function getMtimesPayload() {
  const files = resolveRepoDataFiles();
  const out: Record<string, string | null> = {};
  for (const [urlPath, diskPath] of Object.entries(files)) {
    const key = path.basename(urlPath);
    try {
      out[key] = fs.statSync(diskPath).mtime.toISOString();
    } catch {
      out[key] = null;
    }
  }
  const derivedPath = path.join(__dirname, 'src', 'data', 'derived.json');
  try {
    out['derived.json'] = fs.statSync(derivedPath).mtime.toISOString();
  } catch {
    out['derived.json'] = null;
  }
  return out;
}

function serveRepoDataPlugin(): Plugin {
  const attachMiddleware = (middlewares: {
    use: (
      fn: (req: IncomingMessage & { url?: string; method?: string }, res: ServerResponse, next: () => void) => void,
    ) => void;
  }) => {
    middlewares.use((req, res, next) => {
      const urlPath = (req.url ?? '').split('?')[0];

      // Serve local map tiles and geo assets with long-lived cache headers for instant reload/pan
      if ((urlPath.startsWith('/tiles/') || urlPath.startsWith('/geo/')) && req.method === 'GET') {
        res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      }

      // Background simulation job submission: POST /api/simulate -> { runId, status }
      if (urlPath === '/api/simulate' && req.method === 'POST') {
        void readRequestBody(req)
          .then((body) => {
            const runId = randomUUID().slice(0, 8);
            const job: SimJob = {
              id: runId,
              status: 'running',
              createdAt: new Date().toISOString(),
            };
            simJobs.set(runId, job);

            const scriptPath = path.join(repoRoot, 'simulation', 'run_custom.py');
            const py = spawn('python', [scriptPath], {
              cwd: path.join(repoRoot, 'simulation'),
              stdio: ['pipe', 'pipe', 'pipe'],
            });

            const outChunks: Buffer[] = [];
            const errChunks: Buffer[] = [];
            py.stdout.on('data', (c: Buffer) => outChunks.push(c));
            py.stderr.on('data', (c: Buffer) => errChunks.push(c));
            py.on('error', (err) => {
              job.status = 'failed';
              job.error = err.message;
            });
            py.on('close', (code) => {
              if (code !== 0) {
                job.status = 'failed';
                job.error = Buffer.concat(errChunks).toString('utf-8') || `Python exited with ${code}`;
                return;
              }
              try {
                job.result = JSON.parse(Buffer.concat(outChunks).toString('utf-8'));
                job.status = 'completed';
              } catch (err) {
                job.status = 'failed';
                job.error = err instanceof Error ? err.message : String(err);
              }
            });

            py.stdin.write(body || '{}');
            py.stdin.end();

            res.statusCode = 202;
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.end(JSON.stringify({ runId, status: job.status }));
          })
          .catch((err) => {
            res.statusCode = 400;
            res.setHeader('Content-Type', 'application/json; charset=utf-8');
            res.end(JSON.stringify({ error: err instanceof Error ? err.message : String(err) }));
          });
        return;
      }

      // Poll simulation job status & result: GET /api/simulate/<runId>
      if (urlPath.startsWith('/api/simulate/') && req.method === 'GET') {
        const runId = urlPath.slice('/api/simulate/'.length);
        const job = simJobs.get(runId);
        if (!job) {
          res.statusCode = 404;
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.end(JSON.stringify({ error: 'Simulation run not found' }));
          return;
        }
        res.statusCode = 200;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        res.end(JSON.stringify(job));
        return;
      }

      if (urlPath === '/data/mtimes.json') {
        res.statusCode = 200;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        res.end(JSON.stringify(getMtimesPayload()));
        return;
      }
      const map = resolveRepoDataFiles();
      const target = map[urlPath];
      if (target) {
        if (!fs.existsSync(target)) {
          res.statusCode = 404;
          res.setHeader('Content-Type', 'application/json; charset=utf-8');
          res.end(JSON.stringify({ error: `Missing file: ${path.relative(repoRoot, target)}` }));
          return;
        }
        res.statusCode = 200;
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Cache-Control', 'public, max-age=300, stale-while-revalidate=86400');
        res.end(fs.readFileSync(target));
        return;
      }
      next();
    });
  };

  return {
    name: 'serve-repo-data',
    configureServer(server) {
      attachMiddleware(server.middlewares);
    },
    configurePreviewServer(server) {
      attachMiddleware(server.middlewares);
    },
    writeBundle(options) {
      const outDir = options.dir ? path.resolve(options.dir) : path.join(__dirname, 'dist');
      const dataOutDir = path.join(outDir, 'data');
      fs.mkdirSync(dataOutDir, { recursive: true });
      const map = resolveRepoDataFiles();
      for (const [urlPath, diskPath] of Object.entries(map)) {
        if (fs.existsSync(diskPath)) {
          fs.copyFileSync(diskPath, path.join(dataOutDir, path.basename(urlPath)));
        }
      }
      fs.writeFileSync(
        path.join(dataOutDir, 'mtimes.json'),
        JSON.stringify(getMtimesPayload(), null, 2),
        'utf-8',
      );
    },
  };
}

export default defineConfig({
  plugins: [
    react(),
    serveRepoDataPlugin(),
    compression({
      algorithms: ['gzip', 'brotliCompress'],
      threshold: 1024,
    }),
  ],
  worker: {
    format: 'es',
  },
  build: {
    target: 'es2022',
    sourcemap: false,
    chunkSizeWarningLimit: 700,
    rollupOptions: {
      output: {
        manualChunks(id) {
          const norm = id.replace(/\\/g, '/');
          if (norm.includes('/node_modules/')) {
            if (norm.includes('/node_modules/maplibre-gl/')) return 'vendor-maplibre';
            if (norm.includes('/node_modules/three/')) return 'vendor-three-core';
            if (norm.includes('/node_modules/@react-three/')) return 'vendor-r3f';
            if (
              norm.includes('/node_modules/react/') ||
              norm.includes('/node_modules/react-dom/') ||
              norm.includes('/node_modules/scheduler/')
            ) {
              return 'vendor-react';
            }
            if (norm.includes('/node_modules/zod/') || norm.includes('/node_modules/zustand/')) {
              return 'vendor-state';
            }
            return 'vendor-misc';
          }
          return undefined;
        },
      },
    },
  },
});
