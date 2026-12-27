import type { WorkerLike } from "../../src/features/autotags/classifier";

/** Stands in for the worker with the model: finds the tags that `answer` returns. */
export class FakeWorker implements WorkerLike {
  onmessage: WorkerLike["onmessage"] = null;
  onerror: WorkerLike["onerror"] = null;
  isEnded = false;
  readonly texts: string[] = [];

  constructor(readonly answer: (text: string) => unknown) {}

  postMessage({ text }: { readonly text: string }) {
    this.texts.push(text);
    queueMicrotask(() => {
      if (this.isEnded) return;
      this.say({ type: "progress", message: "Passage 1/1" });
      const answer = this.answer(text);
      if (answer !== undefined) this.say(answer);
    });
  }
  say(data: unknown) {
    this.onmessage?.call(this as unknown as Worker, { data } as MessageEvent);
  }
  terminate() {
    this.isEnded = true;
  }
}

/** Creates workers and keeps them for a test to look at. */
export function fakeModel(answer: (text: string) => unknown) {
  const workers: FakeWorker[] = [];
  const createWorker = () => {
    const worker = new FakeWorker(answer);
    workers.push(worker);
    return worker;
  };
  return { workers, createWorker };
}
export const found = (...tags: string[]) => ({ type: "result", tags });
