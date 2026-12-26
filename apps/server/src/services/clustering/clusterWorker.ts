import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';

type SharpFn = typeof import('sharp');

let sharpModule: SharpFn | null = null;

function loadSharp(sharpPath?: string): SharpFn {
  if (sharpModule) return sharpModule;
  const req = createRequire(
    typeof __filename === 'string' && __filename.length > 0 ? __filename : path.join(process.cwd(), 'package.json')
  );
  let loaded: SharpFn;
  if (sharpPath) {
    loaded = req(sharpPath) as SharpFn;
  } else {
    loaded = req('sharp') as SharpFn;
  }
  // Prevent Windows file descriptor caching so Move exports never fail with EBUSY/EPERM.
  loaded.cache(false);
  sharpModule = loaded;
  return loaded;
}

const RESIZE_SHORT_EDGE = 256;
const CROP_SIZE = 224;
const PIXELS_PER_PLANE = CROP_SIZE * CROP_SIZE;
const TENSOR_ELEMENTS = 3 * PIXELS_PER_PLANE;
const IMAGENET_MEAN = [0.485, 0.456, 0.406] as const;
const IMAGENET_STD = [0.229, 0.224, 0.225] as const;
const IDLE_TIMEOUT_MS = 60_000;

interface OrtTensor {
  data: Float32Array | number[] | Uint8Array;
  dims: readonly number[];
}

interface OrtSession {
  inputNames: readonly string[];
  outputNames: readonly string[];
  run(feeds: Record<string, OrtTensor>): Promise<Record<string, OrtTensor>>;
  release?: () => Promise<void> | void;
}

interface OrtModule {
  InferenceSession: {
    create(
      modelPath: string,
      options?: {
        executionProviders?: string[];
        intraOpNumThreads?: number;
        interOpNumThreads?: number;
        graphOptimizationLevel?: string;
      }
    ): Promise<OrtSession>;
  };
  Tensor: new (type: string, data: Float32Array, dims: number[]) => OrtTensor;
}

export type WorkerRequest =
  | {
      type: 'init';
      addonDir: string;
      modelPath: string;
      sharpPath?: string;
      threads?: number;
      batchSize?: number;
    }
  | { type: 'embed_batch'; jobId: string; items: Array<{ photoId: string; thumbPath: string }> }
  | { type: 'cancel'; jobId: string }
  | { type: 'shutdown' };

export type WorkerResponse =
  | { type: 'ready'; dim: number; seqLen: number }
  | {
      type: 'batch_result';
      jobId: string;
      results: Array<{ photoId: string; embedding?: number[]; error?: string }>;
    }
  | { type: 'error'; message: string; jobId?: string };

let ort: OrtModule | null = null;
let session: OrtSession | null = null;
let batchSize = 4;
let idleTimer: NodeJS.Timeout | null = null;
let shuttingDown = false;
const cancelledJobs = new Set<string>();
let messageQueue: Promise<void> = Promise.resolve();

function send(msg: WorkerResponse): void {
  if (typeof process.send === 'function' && process.connected) {
    process.send(msg);
  }
}

async function shutdown(code = 0): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  if (idleTimer) {
    clearTimeout(idleTimer);
    idleTimer = null;
  }
  try {
    if (session && typeof session.release === 'function') {
      await session.release();
    }
  } catch {
    // ignore release errors on shutdown
  }
  session = null;
  process.exit(code);
}

function resetIdleTimer(): void {
  if (idleTimer) clearTimeout(idleTimer);
  idleTimer = setTimeout(() => {
    void shutdown(0);
  }, IDLE_TIMEOUT_MS);
  idleTimer.unref?.();
}

async function preprocessToCHW(thumbPath: string): Promise<Float32Array> {
  const sharp = loadSharp();
  const { data: resizedBuf, info } = await sharp(thumbPath)
    .rotate()
    .resize({
      width: RESIZE_SHORT_EDGE,
      height: RESIZE_SHORT_EDGE,
      fit: 'outside',
      kernel: sharp.kernel.cubic,
    })
    .removeAlpha()
    .toColourspace('srgb')
    .raw()
    .toBuffer({ resolveWithObject: true });

  const width = info.width;
  const height = info.height;
  const channels = info.channels;

  if (width < CROP_SIZE || height < CROP_SIZE || channels < 3) {
    throw new Error(`Unexpected preprocessed dimensions ${width}x${height}x${channels}`);
  }

  const left = Math.floor((width - CROP_SIZE) / 2);
  const top = Math.floor((height - CROP_SIZE) / 2);

  const tensor = new Float32Array(TENSOR_ELEMENTS);
  const inv255 = 1 / 255;

  for (let y = 0; y < CROP_SIZE; y++) {
    const srcRowOffset = ((top + y) * width + left) * channels;
    const dstRowOffset = y * CROP_SIZE;
    for (let x = 0; x < CROP_SIZE; x++) {
      const sIdx = srcRowOffset + x * channels;
      const dIdx = dstRowOffset + x;
      tensor[dIdx] = (resizedBuf[sIdx] * inv255 - IMAGENET_MEAN[0]) / IMAGENET_STD[0];
      tensor[PIXELS_PER_PLANE + dIdx] =
        (resizedBuf[sIdx + 1] * inv255 - IMAGENET_MEAN[1]) / IMAGENET_STD[1];
      tensor[2 * PIXELS_PER_PLANE + dIdx] =
        (resizedBuf[sIdx + 2] * inv255 - IMAGENET_MEAN[2]) / IMAGENET_STD[2];
    }
  }

  return tensor;
}

function l2NormalizeCopy(src: Float32Array | number[] | Uint8Array, offset: number, dim: number): number[] {
  const out = new Array<number>(dim);
  let normSq = 0;
  for (let d = 0; d < dim; d++) {
    const v = Number(src[offset + d]);
    out[d] = v;
    normSq += v * v;
  }
  const invNorm = normSq > 0 ? 1 / Math.sqrt(normSq) : 0;
  for (let d = 0; d < dim; d++) {
    out[d] *= invNorm;
  }
  return out;
}

async function runInferenceBatch(
  tensors: Float32Array[]
): Promise<{ vectors: number[][]; dim: number; seqLen: number }> {
  if (!ort || !session) {
    throw new Error('Worker session is not initialized');
  }
  const bCount = tensors.length;
  const batched = new Float32Array(bCount * TENSOR_ELEMENTS);
  for (let i = 0; i < bCount; i++) {
    batched.set(tensors[i], i * TENSOR_ELEMENTS);
  }

  const inputName = session.inputNames[0] ?? 'pixel_values';
  const outputName = session.outputNames[0] ?? 'last_hidden_state';
  const inputTensor = new ort.Tensor('float32', batched, [bCount, 3, CROP_SIZE, CROP_SIZE]);

  const outputs = await session.run({ [inputName]: inputTensor });
  const outTensor = outputs[outputName];
  if (!outTensor) {
    throw new Error(`Model output '${outputName}' not found`);
  }

  const dims = outTensor.dims;
  const is3D = dims.length === 3;
  const seqLen = is3D ? dims[1] : 1;
  const dim = is3D ? dims[2] : dims[1];
  const stride = seqLen * dim;

  const vectors: number[][] = [];
  for (let b = 0; b < bCount; b++) {
    vectors.push(l2NormalizeCopy(outTensor.data, b * stride, dim));
  }

  return { vectors, dim, seqLen };
}

async function handleInit(msg: Extract<WorkerRequest, { type: 'init' }>): Promise<void> {
  loadSharp(msg.sharpPath);
  const addonRequire = createRequire(path.join(msg.addonDir, 'package.json'));
  const ortPath = path.join(msg.addonDir, 'node_modules', 'onnxruntime-node');
  ort = addonRequire(ortPath) as OrtModule;

  const defaultThreads = Math.max(1, Math.min(4, Math.floor(os.cpus().length / 2)));
  const intraOpNumThreads =
    typeof msg.threads === 'number' && msg.threads >= 1 ? Math.floor(msg.threads) : defaultThreads;
  batchSize =
    typeof msg.batchSize === 'number' && msg.batchSize >= 1 ? Math.floor(msg.batchSize) : 4;

  session = await ort.InferenceSession.create(msg.modelPath, {
    executionProviders: ['cpu'],
    intraOpNumThreads,
    interOpNumThreads: 1,
    graphOptimizationLevel: 'all',
  });

  // Run one lightweight dummy forward pass to report exact model output dim/seqLen
  const dummy = new Float32Array(TENSOR_ELEMENTS);
  const probe = await runInferenceBatch([dummy]);
  send({ type: 'ready', dim: probe.dim, seqLen: probe.seqLen });
}

async function handleEmbedBatch(
  msg: Extract<WorkerRequest, { type: 'embed_batch' }>
): Promise<void> {
  if (!session || !ort) {
    send({ type: 'error', jobId: msg.jobId, message: 'Worker is not initialized' });
    return;
  }

  const results: Array<{ photoId: string; embedding?: number[]; error?: string }> = [];
  if (cancelledJobs.has(msg.jobId)) {
    cancelledJobs.delete(msg.jobId);
    send({ type: 'batch_result', jobId: msg.jobId, results });
    return;
  }

  // Preprocess items individually so corrupt files never abort the whole batch
  const validItems: Array<{ photoId: string; tensor: Float32Array }> = [];
  for (const item of msg.items) {
    if (cancelledJobs.has(msg.jobId)) break;
    try {
      const tensor = await preprocessToCHW(item.thumbPath);
      validItems.push({ photoId: item.photoId, tensor });
    } catch (err) {
      results.push({
        photoId: item.photoId,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  for (let start = 0; start < validItems.length; start += batchSize) {
    if (cancelledJobs.has(msg.jobId)) break;
    const chunk = validItems.slice(start, start + batchSize);
    try {
      const { vectors } = await runInferenceBatch(chunk.map((c) => c.tensor));
      for (let i = 0; i < chunk.length; i++) {
        results.push({ photoId: chunk[i].photoId, embedding: vectors[i] });
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      for (const c of chunk) {
        results.push({ photoId: c.photoId, error: message });
      }
    }
  }

  cancelledJobs.delete(msg.jobId);
  send({ type: 'batch_result', jobId: msg.jobId, results });
}

process.on('message', (raw: WorkerRequest) => {
  if (!raw || typeof raw !== 'object') return;
  if (raw.type === 'cancel') {
    cancelledJobs.add(raw.jobId);
    return;
  }
  if (raw.type === 'shutdown') {
    void shutdown(0);
    return;
  }

  resetIdleTimer();
  messageQueue = messageQueue
    .then(async () => {
      if (shuttingDown) return;
      if (raw.type === 'init') {
        await handleInit(raw);
      } else if (raw.type === 'embed_batch') {
        await handleEmbedBatch(raw);
      }
    })
    .catch((err) => {
      send({
        type: 'error',
        jobId: 'jobId' in raw ? raw.jobId : undefined,
        message: err instanceof Error ? err.message : String(err),
      });
    })
    .finally(() => {
      if (!shuttingDown) resetIdleTimer();
    });
});

process.on('disconnect', () => {
  void shutdown(0);
});

resetIdleTimer();
