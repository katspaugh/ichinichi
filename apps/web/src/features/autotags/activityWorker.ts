import { env, pipeline } from "@huggingface/transformers";
import { ACTIVITY_MODEL, passagesOf, tagsFrom, type Candidate } from "./activities";

export interface WorkerRequest {
  readonly text: string;
  readonly candidates: ReadonlyArray<Candidate>;
}

const say = (message: unknown) => self.postMessage(message);
const progress = (message: string) => say({ type: "progress", message });

env.allowLocalModels = false;
env.useBrowserCache = true;
const { wasm } = env.backends.onnx;
if (wasm) {
  wasm.numThreads = 1;
  wasm.proxy = false;
  // The library would fetch its runtime from another site. The one in our build is used.
  wasm.wasmPaths = undefined;
}

const load = () =>
  pipeline("zero-shot-classification", ACTIVITY_MODEL.name, {
    dtype: "q8",
    device: "wasm",
    revision: ACTIVITY_MODEL.revision,
    progress_callback: (step) => {
      if (step.status !== "progress" || !Number.isFinite(step.progress)) return;
      progress(`Downloading the model: ${Math.round(step.progress)}% (${step.file})`);
    },
  });
let loading: ReturnType<typeof load> | undefined;

/** At most this often, in milliseconds. */
const PACE = 300;

async function classify({ text, candidates }: WorkerRequest) {
  if (!loading) progress("Loading the model…");
  loading ??= load();
  const model = await loading;
  const tags = new Set<string>();
  const passages = passagesOf(text);
  let last = -PACE;
  for (const [place, passage] of passages.entries()) {
    for (const [index, candidate] of candidates.entries()) {
      if (tags.has(candidate.type)) continue;
      if (performance.now() - last >= PACE) {
        last = performance.now();
        progress(
          `Passage ${place + 1} of ${passages.length}, activity ${index + 1} of ${candidates.length}`,
        );
      }
      const output = await model(passage, [candidate.label], {
        multi_label: true,
        hypothesis_template: ACTIVITY_MODEL.hypothesis,
      });
      for (const result of [output].flat()) {
        for (const tag of tagsFrom(result, [candidate])) tags.add(tag);
      }
    }
  }
  return [...tags];
}

self.onmessage = ({ data }: MessageEvent<WorkerRequest>) => {
  classify(data).then(
    (tags) => say({ type: "result", tags }),
    // Without the error itself: it could quote the note.
    () => say({ type: "error" }),
  );
};
