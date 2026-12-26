import type { ImageSize, PhotoExif } from '@pickloupe/shared';
import type { WorkerJobRequest, WorkerJobResponse } from './imageWorker';

interface PendingTask {
  id: number;
  priority: number; // higher runs first (preview/full > exif > thumb)
  request: WorkerJobRequest;
  resolve: (res: WorkerJobResponse) => void;
  reject: (err: Error) => void;
}

interface WorkerSlot {
  worker: Worker;
  busy: boolean;
  activeTask: PendingTask | null;
}

export class ImageWorkerPool {
  private readonly maxWorkers: number;
  private readonly slots: WorkerSlot[] = [];
  private readonly queue: PendingTask[] = [];
  private nextId = 1;
  private disposed = false;

  constructor(maxWorkers?: number) {
    const cores = typeof navigator !== 'undefined' ? navigator.hardwareConcurrency || 2 : 2;
    this.maxWorkers = Math.max(1, Math.min(2, maxWorkers ?? cores));
  }

  private ensureSlot(): WorkerSlot | null {
    const free = this.slots.find((s) => !s.busy);
    if (free) return free;
    if (this.slots.length >= this.maxWorkers) return null;

    const worker = new Worker(new URL('./imageWorker.ts', import.meta.url), { type: 'module' });
    const slot: WorkerSlot = { worker, busy: false, activeTask: null };
    worker.onmessage = (event: MessageEvent<WorkerJobResponse>) => {
      const task = slot.activeTask;
      slot.activeTask = null;
      slot.busy = false;
      if (task) task.resolve(event.data);
      this.pump();
    };
    worker.onerror = (event) => {
      const task = slot.activeTask;
      slot.activeTask = null;
      slot.busy = false;
      if (task) task.reject(new Error(event.message || 'Image worker crashed'));
      this.pump();
    };
    this.slots.push(slot);
    return slot;
  }

  private enqueue(request: WorkerJobRequest, priority: number): Promise<WorkerJobResponse> {
    if (this.disposed) {
      return Promise.reject(new Error('ImageWorkerPool has been disposed'));
    }
    return new Promise((resolve, reject) => {
      const task: PendingTask = { id: request.id, priority, request, resolve, reject };
      // Insert ordered by descending priority (FIFO within same priority)
      const insertIdx = this.queue.findIndex((t) => t.priority < priority);
      if (insertIdx === -1) this.queue.push(task);
      else this.queue.splice(insertIdx, 0, task);
      this.pump();
    });
  }

  private pump(): void {
    while (this.queue.length > 0 && !this.disposed) {
      const slot = this.ensureSlot();
      if (!slot) break;
      const task = this.queue.shift()!;
      slot.busy = true;
      slot.activeTask = task;
      slot.worker.postMessage(task.request);
    }
  }

  async parseExif(file: File): Promise<PhotoExif> {
    const id = this.nextId++;
    const res = await this.enqueue({ id, type: 'exif', file }, 5);
    if (res.ok && res.kind === 'exif') return res.exif;
    return {};
  }

  async renderImage(
    file: File,
    extLower: string,
    size: ImageSize
  ): Promise<{ ok: true; blob: Blob } | { ok: false; code: 'UNSUPPORTED_FORMAT' | 'DECODE_ERROR'; message: string }> {
    const id = this.nextId++;
    const priority = size === 'full' ? 20 : size === 'preview' ? 15 : 1;
    const res = await this.enqueue({ id, type: 'render', file, extLower, size }, priority);
    if (res.ok && res.kind === 'render') {
      return { ok: true, blob: res.blob };
    }
    if (!res.ok) {
      return { ok: false, code: res.code, message: res.message };
    }
    return { ok: false, code: 'DECODE_ERROR', message: 'Unexpected worker response' };
  }

  dispose(): void {
    this.disposed = true;
    while (this.queue.length > 0) {
      const task = this.queue.shift()!;
      task.reject(new Error('ImageWorkerPool disposed'));
    }
    for (const slot of this.slots) {
      slot.worker.terminate();
    }
    this.slots.length = 0;
  }
}
