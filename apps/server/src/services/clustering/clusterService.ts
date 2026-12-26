import { fork, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CLUSTER_SENSITIVITY_THRESHOLDS,
  DEFAULT_APP_SETTINGS,
  type AppSettings,
  type ClusteringStatus,
  type ClusterSensitivity,
  type PhotoCluster,
} from '@pickloupe/shared';
import type { ImagePipeline } from '../imagePipeline.js';
import type { LoadedSession } from '../sessionStore.js';
import type { AddonManager } from './addonManager.js';
import { computeCompleteLinkageClusters, type ClusterInputItem } from './clusterAlgorithm.js';
import type { WorkerRequest, WorkerResponse } from './clusterWorker.js';
import type { FeatureCache } from './featureCache.js';

const MINI_BATCH_SIZE = 8;
const CHECKPOINT_INTERVAL = 50;
const STATUS_THROTTLE_MS = 250;
const YIELD_POLL_MS = 150;

export interface ClusterServiceCallbacks {
  onStatus: (status: ClusteringStatus) => void;
  onClusters: (clusters: PhotoCluster[], status: ClusteringStatus) => void;
}

export interface ClusterServiceOptions {
  addonManager: AddonManager;
  featureCache: FeatureCache;
  imagePipeline: ImagePipeline;
  workerPath?: string;
  getSettings?: () => AppSettings;
  callbacks: ClusterServiceCallbacks;
}

interface PendingBatch {
  jobId: string;
  resolve: (results: Array<{ photoId: string; embedding?: number[]; error?: string }>) => void;
  reject: (err: Error) => void;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function getCurrentModuleUrl(): string | undefined {
  if (typeof __dirname === 'string') return undefined;
  const url = import.meta.url;
  return typeof url === 'string' && url.length > 0 ? url : undefined;
}

export class ClusterService {
  private readonly addonManager: AddonManager;
  private readonly featureCache: FeatureCache;
  private readonly imagePipeline: ImagePipeline;
  private readonly workerPathOverride?: string;
  private readonly getSettings: () => AppSettings;
  private readonly callbacks: ClusterServiceCallbacks;

  private loaded: LoadedSession | null = null;
  private activeJobId: string | null = null;
  private sensitivity: ClusterSensitivity = 'strict';
  private userPaused = false;
  private exportPauseCount = 0;
  private disposed = false;

  private embeddings = new Map<string, Float32Array>();
  private dim: number | null = null;
  private activeModelId: string | undefined;

  private worker: ChildProcess | null = null;
  private workerReady: Promise<{ dim: number; seqLen: number }> | null = null;
  private workerReadyResolve: ((info: { dim: number; seqLen: number }) => void) | null = null;
  private workerReadyReject: ((err: Error) => void) | null = null;
  private pendingBatch: PendingBatch | null = null;
  private workerAddonDir: string | null = null;

  private status: ClusteringStatus = {
    addonState: 'not_installed',
    phase: 'idle',
    completed: 0,
    total: 0,
    sensitivity: 'strict',
  };
  private lastStatusEmitMs = 0;
  private statusEmitTimer: NodeJS.Timeout | null = null;
  private loopPromise: Promise<void> | null = null;

  constructor(options: ClusterServiceOptions) {
    this.addonManager = options.addonManager;
    this.featureCache = options.featureCache;
    this.imagePipeline = options.imagePipeline;
    this.workerPathOverride = options.workerPath;
    this.getSettings = options.getSettings ?? (() => DEFAULT_APP_SETTINGS);
    this.sensitivity = this.getSettings().clustering.defaultSensitivity;
    this.callbacks = options.callbacks;
  }

  getStatus(): ClusteringStatus {
    return { ...this.status };
  }

  private emitStatus(next: ClusteringStatus, force = false): void {
    this.status = { ...next };
    if (this.loaded) {
      this.loaded.data.clustering = { ...this.status };
    }

    const now = Date.now();
    if (force || now - this.lastStatusEmitMs >= STATUS_THROTTLE_MS) {
      if (this.statusEmitTimer) {
        clearTimeout(this.statusEmitTimer);
        this.statusEmitTimer = null;
      }
      this.lastStatusEmitMs = now;
      this.callbacks.onStatus({ ...this.status });
      return;
    }

    if (!this.statusEmitTimer) {
      this.statusEmitTimer = setTimeout(() => {
        this.statusEmitTimer = null;
        this.lastStatusEmitMs = Date.now();
        this.callbacks.onStatus({ ...this.status });
      }, STATUS_THROTTLE_MS - (now - this.lastStatusEmitMs));
    }
  }

  private emitClusters(clusters: PhotoCluster[], next: ClusteringStatus): void {
    this.status = { ...next };
    if (this.statusEmitTimer) {
      clearTimeout(this.statusEmitTimer);
      this.statusEmitTimer = null;
    }
    this.lastStatusEmitMs = Date.now();
    if (this.loaded) {
      this.loaded.data.clusters = clusters;
      this.loaded.data.clustering = { ...this.status };
    }
    this.callbacks.onClusters(clusters, { ...this.status });
  }

  reportDownloadProgress(progress: number, totalBytes?: number): void {
    this.emitStatus(
      {
        ...this.status,
        addonState: 'downloading',
        downloadProgress: Number(progress.toFixed(3)),
        downloadSizeBytes: totalBytes,
        error: undefined,
      },
      progress >= 1 || progress === 0
    );
  }

  reportDownloadError(message: string): void {
    this.emitStatus(
      {
        ...this.status,
        addonState: 'error',
        phase: 'error',
        downloadProgress: undefined,
        error: message,
      },
      true
    );
  }

  async attachSession(
    loaded: LoadedSession | null,
    options?: { forceStart?: boolean }
  ): Promise<void> {
    this.cancelActiveJob();
    this.loaded = loaded;
    this.embeddings = new Map();
    this.dim = null;
    this.userPaused = false;

    const settings = this.getSettings();

    if (!loaded) {
      this.sensitivity = settings.clustering.defaultSensitivity;
      this.emitStatus(
        {
          addonState: this.status.addonState,
          phase: 'idle',
          completed: 0,
          total: 0,
          sensitivity: this.sensitivity,
        },
        true
      );
      return;
    }

    const total = loaded.data.photos.length;
    const validation = await this.addonManager.validateInstalledAddon();
    if (!validation.valid) {
      const info = await this.addonManager.getInfo();
      this.activeModelId = undefined;
      this.sensitivity = settings.clustering.defaultSensitivity;
      this.emitClusters([], {
        addonState: info.state,
        phase: 'idle',
        completed: 0,
        total,
        sensitivity: this.sensitivity,
        error: info.error,
      });
      return;
    }

    this.activeModelId = validation.modelId;

    // Load cached embeddings and clusters
    const cachedClusters = await this.featureCache.loadClusters(loaded.data.id, validation.modelId);
    this.sensitivity = cachedClusters?.sensitivity ?? settings.clustering.defaultSensitivity;

    const loadedFeatures = await this.featureCache.loadEmbeddings(
      loaded.data.id,
      validation.modelId,
      loaded.data.photos
    );
    this.embeddings = loadedFeatures.cached;
    this.dim = loadedFeatures.dim;

    if (loadedFeatures.missing.length === 0) {
      const clusters =
        cachedClusters && cachedClusters.sensitivity === this.sensitivity
          ? cachedClusters.clusters
          : this.computeClustersForLoaded(loaded);
      await this.featureCache.saveClusters(
        loaded.data.id,
        validation.modelId,
        this.sensitivity,
        clusters
      );
      this.emitClusters(clusters, {
        addonState: 'ready',
        phase: 'ready',
        completed: total,
        total,
        sensitivity: this.sensitivity,
        modelId: validation.modelId,
      });
      return;
    }

    if (options?.forceStart || settings.clustering.runMode === 'auto') {
      this.startIndexingLoop(
        loaded,
        validation.dir,
        validation.modelPath,
        validation.modelId,
        loadedFeatures.missing
      );
      return;
    }

    // Manual (on-request) mode: wait until user explicitly triggers clustering
    this.emitClusters([], {
      addonState: 'ready',
      phase: 'idle',
      completed: total - loadedFeatures.missing.length,
      total,
      sensitivity: this.sensitivity,
      modelId: validation.modelId,
    });
  }

  private startIndexingLoop(
    loaded: LoadedSession,
    addonDir: string,
    modelPath: string,
    modelId: string,
    missingPhotos: LoadedSession['data']['photos']
  ): void {
    const jobId = crypto.randomBytes(6).toString('hex');
    this.activeJobId = jobId;
    const total = loaded.data.photos.length;
    let completed = total - missingPhotos.length;

    this.emitStatus(
      {
        addonState: 'ready',
        phase: this.userPaused || this.exportPauseCount > 0 ? 'paused' : 'indexing',
        completed,
        total,
        sensitivity: this.sensitivity,
        modelId,
      },
      true
    );

    const run = async () => {
      let sinceCheckpoint = 0;

      try {
        const ready = await this.ensureWorker(addonDir, modelPath);
        if (this.activeJobId !== jobId || this.disposed) return;
        this.dim = ready.dim;

        for (let i = 0; i < missingPhotos.length; i += MINI_BATCH_SIZE) {
          // Yield while paused or interactive preview/full renders are active
          while (
            (this.userPaused ||
              this.exportPauseCount > 0 ||
              this.imagePipeline.hasActiveInteractiveWork()) &&
            this.activeJobId === jobId &&
            !this.disposed
          ) {
            if (this.userPaused || this.exportPauseCount > 0) {
              this.emitStatus(
                {
                  addonState: 'ready',
                  phase: 'paused',
                  completed,
                  total,
                  sensitivity: this.sensitivity,
                  modelId,
                },
                true
              );
            }
            await delay(YIELD_POLL_MS);
          }

          if (this.activeJobId !== jobId || this.disposed) return;

          const slice = missingPhotos.slice(i, i + MINI_BATCH_SIZE);
          const batchItems: Array<{ photoId: string; thumbPath: string }> = [];

          for (const photo of slice) {
            if (this.activeJobId !== jobId || this.disposed) return;
            while (
              this.imagePipeline.hasActiveInteractiveWork() &&
              this.activeJobId === jobId &&
              !this.disposed
            ) {
              await delay(YIELD_POLL_MS);
            }
            try {
              const sourcePath = loaded.source.resolveAbsolutePath(photo.relativePath);
              const thumbPath = await this.imagePipeline.ensureThumbFile(
                loaded.data.id,
                photo,
                sourcePath
              );
              batchItems.push({ photoId: photo.id, thumbPath });
            } catch {
              completed += 1;
            }
          }

          if (batchItems.length === 0) continue;

          if (this.activeJobId !== jobId || this.disposed) return;
          this.emitStatus({
            addonState: 'ready',
            phase: 'indexing',
            completed,
            total,
            sensitivity: this.sensitivity,
            modelId,
          });

          const results = await this.sendBatchToWorker(jobId, batchItems);
          if (this.activeJobId !== jobId || this.disposed) return;

          for (const res of results) {
            completed += 1;
            if (res.embedding && res.embedding.length > 0) {
              this.embeddings.set(res.photoId, Float32Array.from(res.embedding));
              sinceCheckpoint += 1;
            }
          }

          this.emitStatus({
            addonState: 'ready',
            phase: 'indexing',
            completed: Math.min(completed, total),
            total,
            sensitivity: this.sensitivity,
            modelId,
          });

          if (sinceCheckpoint >= CHECKPOINT_INTERVAL && this.dim) {
            sinceCheckpoint = 0;
            await this.featureCache.saveEmbeddings(
              loaded.data.id,
              modelId,
              this.dim,
              loaded.data.photos,
              this.embeddings
            );
          }
        }

        if (this.activeJobId !== jobId || this.disposed) return;

        if (this.dim) {
          await this.featureCache.saveEmbeddings(
            loaded.data.id,
            modelId,
            this.dim,
            loaded.data.photos,
            this.embeddings
          );
        }

        this.emitStatus(
          {
            addonState: 'ready',
            phase: 'clustering',
            completed: total,
            total,
            sensitivity: this.sensitivity,
            modelId,
          },
          true
        );

        const clusters = this.computeClustersForLoaded(loaded);
        await this.featureCache.saveClusters(
          loaded.data.id,
          modelId,
          this.sensitivity,
          clusters
        );

        if (this.activeJobId !== jobId || this.disposed) return;
        this.activeJobId = null;
        this.emitClusters(clusters, {
          addonState: 'ready',
          phase: 'ready',
          completed: total,
          total,
          sensitivity: this.sensitivity,
          modelId,
        });
      } catch (err) {
        if (this.activeJobId !== jobId || this.disposed) return;
        this.activeJobId = null;
        this.emitStatus(
          {
            addonState: 'ready',
            phase: 'error',
            completed,
            total,
            sensitivity: this.sensitivity,
            modelId,
            error: err instanceof Error ? err.message : String(err),
          },
          true
        );
      }
    };

    this.loopPromise = run();
  }

  private computeClustersForLoaded(loaded: LoadedSession): PhotoCluster[] {
    if (!this.dim || this.embeddings.size < 2) return [];
    const dim = this.dim;
    const items: ClusterInputItem[] = [];
    const vectors: Float32Array[] = [];

    for (let i = 0; i < loaded.data.photos.length; i++) {
      const p = loaded.data.photos[i];
      const vec = this.embeddings.get(p.id);
      if (vec && vec.length === dim) {
        items.push({ id: p.id, subfolder: p.subfolder, sortIndex: i });
        vectors.push(vec);
      }
    }

    if (items.length < 2) return [];

    const packed = new Float32Array(items.length * dim);
    for (let i = 0; i < vectors.length; i++) {
      packed.set(vectors[i], i * dim);
    }

    const threshold = CLUSTER_SENSITIVITY_THRESHOLDS[this.sensitivity];
    return computeCompleteLinkageClusters(items, packed, dim, threshold);
  }

  async setSensitivity(sensitivity: ClusterSensitivity): Promise<void> {
    this.sensitivity = sensitivity;
    if (!this.loaded) {
      this.emitStatus({ ...this.status, sensitivity }, true);
      return;
    }

    const clusters = this.computeClustersForLoaded(this.loaded);
    if (this.activeModelId && this.status.phase === 'ready') {
      await this.featureCache.saveClusters(
        this.loaded.data.id,
        this.activeModelId,
        sensitivity,
        clusters
      );
    }
    this.emitClusters(clusters, {
      ...this.status,
      sensitivity,
    });
  }

  async control(action: 'start' | 'pause' | 'resume'): Promise<void> {
    if (!this.loaded) return;

    if (action === 'pause') {
      this.userPaused = true;
      if (this.status.phase === 'indexing') {
        this.emitStatus({ ...this.status, phase: 'paused' }, true);
      }
      return;
    }

    if (action === 'resume') {
      this.userPaused = false;
      if (this.activeJobId) {
        this.emitStatus({ ...this.status, phase: 'indexing' }, true);
      } else {
        await this.attachSession(this.loaded, { forceStart: true });
      }
      return;
    }

    if (action === 'start') {
      this.userPaused = false;
      await this.attachSession(this.loaded, { forceStart: true });
    }
  }

  async onSettingsUpdated(settings: AppSettings): Promise<void> {
    if (!this.loaded) {
      this.sensitivity = settings.clustering.defaultSensitivity;
      this.emitStatus({ ...this.status, sensitivity: this.sensitivity }, true);
      return;
    }

    if (
      settings.clustering.runMode === 'auto' &&
      this.status.addonState === 'ready' &&
      this.status.phase === 'idle' &&
      this.status.completed < this.status.total
    ) {
      await this.attachSession(this.loaded, { forceStart: true });
      return;
    }

    if (settings.clustering.runMode === 'manual' && this.status.phase === 'indexing') {
      this.userPaused = true;
      this.emitStatus({ ...this.status, phase: 'paused' }, true);
    }
  }

  async pauseForExport(): Promise<void> {
    this.exportPauseCount += 1;
    // Wait for any single in-flight mini-batch (max 8 small thumbs) to settle before Move runs
    if (this.pendingBatch) {
      try {
        await delay(50);
        if (this.pendingBatch) {
          const waiter = new Promise<void>((resolve) => {
            const check = () => {
              if (!this.pendingBatch || this.disposed) resolve();
              else setTimeout(check, 50);
            };
            check();
          });
          await Promise.race([waiter, delay(5000)]);
        }
      } catch {
        // ignore
      }
    }
  }

  resumeAfterExport(): void {
    this.exportPauseCount = Math.max(0, this.exportPauseCount - 1);
  }

  async onAddonInstalled(): Promise<void> {
    if (this.loaded) {
      await this.attachSession(this.loaded);
    } else {
      const info = await this.addonManager.getInfo();
      this.emitStatus(
        {
          ...this.status,
          addonState: info.state,
          downloadProgress: undefined,
          error: info.error,
        },
        true
      );
    }
  }

  async onAddonRemoved(): Promise<void> {
    this.cancelActiveJob();
    await this.stopWorker();
    this.embeddings = new Map();
    this.dim = null;
    this.activeModelId = undefined;
    this.emitClusters([], {
      addonState: 'not_installed',
      phase: 'idle',
      completed: 0,
      total: this.loaded?.data.photos.length ?? 0,
      sensitivity: this.sensitivity,
    });
  }

  private cancelActiveJob(): void {
    const oldJobId = this.activeJobId;
    this.activeJobId = null;
    if (oldJobId && this.worker && this.worker.connected) {
      this.worker.send({ type: 'cancel', jobId: oldJobId } satisfies WorkerRequest);
    }
    if (this.pendingBatch && this.pendingBatch.jobId === oldJobId) {
      const pending = this.pendingBatch;
      this.pendingBatch = null;
      pending.resolve([]);
    }
  }

  private resolveSharpPath(): string | undefined {
    try {
      const metaUrl = getCurrentModuleUrl();
      const req = metaUrl
        ? createRequire(metaUrl)
        : createRequire(path.join(typeof __dirname === 'string' ? __dirname : process.cwd(), 'package.json'));
      const resolved = req.resolve('sharp');
      return resolved.replace(/app\.asar([\\/])/, 'app.asar.unpacked$1');
    } catch {
      return undefined;
    }
  }

  private resolveWorkerEntry(): { scriptPath: string; execArgv: string[] } {
    if (this.workerPathOverride && fs.existsSync(this.workerPathOverride)) {
      return { scriptPath: this.workerPathOverride, execArgv: [] };
    }

    const metaUrl = getCurrentModuleUrl();
    const thisDir = metaUrl
      ? path.dirname(fileURLToPath(metaUrl))
      : typeof __dirname === 'string'
        ? __dirname
        : process.cwd();
    const unpackedDir = thisDir.replace(/app\.asar([\\/])/, 'app.asar.unpacked$1');
    const candidates = [
      { scriptPath: path.join(unpackedDir, 'cluster-worker.cjs'), execArgv: [] },
      { scriptPath: path.join(thisDir, 'clusterWorker.js'), execArgv: [] },
      { scriptPath: path.join(thisDir, 'clusterWorker.ts'), execArgv: ['--import', 'tsx'] },
    ];

    for (const candidate of candidates) {
      if (fs.existsSync(candidate.scriptPath)) {
        return candidate;
      }
    }

    throw new Error(`Clustering worker script not found relative to ${thisDir}`);
  }

  private async ensureWorker(
    addonDir: string,
    modelPath: string
  ): Promise<{ dim: number; seqLen: number }> {
    if (this.worker && this.worker.connected && this.workerReady && this.workerAddonDir === addonDir) {
      return this.workerReady;
    }

    await this.stopWorker();

    const { scriptPath, execArgv } = this.resolveWorkerEntry();
    const child = fork(scriptPath, [], {
      execArgv,
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
      stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
    });

    this.worker = child;
    this.workerAddonDir = addonDir;

    this.workerReady = new Promise<{ dim: number; seqLen: number }>((resolve, reject) => {
      this.workerReadyResolve = resolve;
      this.workerReadyReject = reject;
    });

    let stderrTail = '';
    child.stderr?.on('data', (chunk: Buffer) => {
      stderrTail = (stderrTail + chunk.toString('utf8')).slice(-1024);
    });

    child.on('message', (msg: WorkerResponse) => {
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === 'ready') {
        this.workerReadyResolve?.({ dim: msg.dim, seqLen: msg.seqLen });
        this.workerReadyResolve = null;
        this.workerReadyReject = null;
      } else if (msg.type === 'batch_result') {
        if (this.pendingBatch && this.pendingBatch.jobId === msg.jobId) {
          const p = this.pendingBatch;
          this.pendingBatch = null;
          p.resolve(msg.results);
        }
      } else if (msg.type === 'error') {
        const err = new Error(msg.message);
        if (this.workerReadyReject) {
          this.workerReadyReject(err);
          this.workerReadyResolve = null;
          this.workerReadyReject = null;
        }
        if (this.pendingBatch && (!msg.jobId || this.pendingBatch.jobId === msg.jobId)) {
          const p = this.pendingBatch;
          this.pendingBatch = null;
          p.reject(err);
        }
      }
    });

    child.on('exit', (code, signal) => {
      const wasCurrent = this.worker === child;
      if (wasCurrent) {
        this.worker = null;
        this.workerReady = null;
        this.workerAddonDir = null;
      }
      const exitMsg = `Clustering worker exited (code=${code ?? 'null'}, signal=${signal ?? 'null'})${
        stderrTail ? `: ${stderrTail.trim()}` : ''
      }`;
      if (this.workerReadyReject && wasCurrent) {
        this.workerReadyReject(new Error(exitMsg));
        this.workerReadyResolve = null;
        this.workerReadyReject = null;
      }
      if (this.pendingBatch && wasCurrent) {
        const p = this.pendingBatch;
        this.pendingBatch = null;
        p.reject(new Error(exitMsg));
      }
    });

    const threads = Math.max(1, Math.min(4, Math.floor(os.cpus().length / 2)));
    child.send({
      type: 'init',
      addonDir,
      modelPath,
      sharpPath: this.resolveSharpPath(),
      threads,
      batchSize: 4,
    } satisfies WorkerRequest);

    return this.workerReady;
  }

  private sendBatchToWorker(
    jobId: string,
    items: Array<{ photoId: string; thumbPath: string }>
  ): Promise<Array<{ photoId: string; embedding?: number[]; error?: string }>> {
    if (!this.worker || !this.worker.connected) {
      return Promise.reject(new Error('Clustering worker is not running'));
    }
    return new Promise((resolve, reject) => {
      this.pendingBatch = { jobId, resolve, reject };
      this.worker!.send({
        type: 'embed_batch',
        jobId,
        items,
      } satisfies WorkerRequest);
    });
  }

  private async stopWorker(): Promise<void> {
    const child = this.worker;
    this.worker = null;
    this.workerReady = null;
    this.workerReadyResolve = null;
    this.workerReadyReject = null;
    this.workerAddonDir = null;

    if (this.pendingBatch) {
      const p = this.pendingBatch;
      this.pendingBatch = null;
      p.reject(new Error('Clustering worker stopped'));
    }

    if (!child || child.exitCode !== null || child.killed) {
      return;
    }

    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        try {
          child.kill();
        } catch {
          // ignore
        }
        resolve();
      }, 1500);
      timer.unref?.();

      child.once('exit', () => {
        clearTimeout(timer);
        resolve();
      });

      try {
        if (child.connected) {
          child.send({ type: 'shutdown' } satisfies WorkerRequest);
        } else {
          child.kill();
        }
      } catch {
        try {
          child.kill();
        } catch {
          // ignore
        }
        clearTimeout(timer);
        resolve();
      }
    });
  }

  async dispose(): Promise<void> {
    this.disposed = true;
    this.cancelActiveJob();
    if (this.statusEmitTimer) {
      clearTimeout(this.statusEmitTimer);
      this.statusEmitTimer = null;
    }
    await this.stopWorker();
    await this.loopPromise?.catch(() => {});
  }
}
