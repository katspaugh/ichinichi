import type { BrowserContext } from "@playwright/test";

/** A note with this word contains every activity, any other note none. */
export const MARK = "wordofnote";
export const isModelHost = /huggingface\.co|hf\.co/;

type Bytes = ReadonlyArray<number>;
/** The few parts of the protobuf format that a model file needs. */
const varint = (value: number): Bytes =>
  value < 128 ? [value] : [(value & 127) | 128, ...varint(value >>> 7)];
const number = (field: number, value: number): Bytes => [...varint(field << 3), ...varint(value)];
const bytes = (field: number, value: Bytes): Bytes => [
  ...varint((field << 3) | 2),
  ...varint(value.length),
  ...value,
];
const text = (field: number, value: string) => bytes(field, [...new TextEncoder().encode(value)]);

const [FLOAT, INT64] = [1, 7];
const node = (type: string, inputs: string[], output: string, ...attributes: Bytes[]) =>
  bytes(1, [
    ...inputs.flatMap((name) => text(1, name)),
    ...text(2, output),
    ...text(4, type),
    ...attributes.flatMap((attribute) => bytes(5, attribute)),
  ]);
const constant = (name: string, values: number[]) =>
  bytes(5, [
    ...number(1, 1),
    ...number(1, values.length),
    ...number(2, FLOAT),
    ...text(8, name),
    ...bytes(9, [...new Uint8Array(new Float32Array(values).buffer)]),
  ]);
const tensor = (field: number, name: string, type: number, sizes: string[]) =>
  bytes(field, [
    ...text(1, name),
    ...bytes(2, bytes(1, [
      ...number(1, type),
      ...bytes(2, sizes.flatMap((size) => bytes(1, text(2, size)))),
    ])),
  ]);

/**
 * A model in the ONNX format, which the real runtime runs. MARK has the highest number of
 * all words, 4. The score for "yes" is ten times the highest number in the text, less 35.
 */
const model = Buffer.from([
  ...number(1, 8),
  ...bytes(7, [
    ...node("Cast", ["input_ids"], "words", [...text(1, "to"), ...number(3, FLOAT), ...number(20, 2)]),
    ...node("ReduceMax", ["words"], "highest", [...text(1, "axes"), ...number(8, 1), ...number(20, 7)]),
    ...node("Mul", ["highest", "factor"], "product"),
    ...node("Add", ["product", "offset"], "logits"),
    ...text(2, "fake"),
    ...constant("factor", [10, 0]),
    ...constant("offset", [-35, 0]),
    ...tensor(11, "input_ids", INT64, ["batch", "length"]),
    ...tensor(12, "logits", FLOAT, ["batch", "labels"]),
  ]),
  ...bytes(8, number(2, 13)),
]);

const files: Readonly<Record<string, object>> = {
  "/config.json": {
    model_type: "deberta-v2",
    id2label: { 0: "entailment", 1: "not_entailment" },
    label2id: { entailment: 0, not_entailment: 1 },
  },
  "/tokenizer_config.json": { tokenizer_class: "DebertaV2Tokenizer", pad_token: "[PAD]" },
  "/tokenizer.json": {
    added_tokens: [],
    normalizer: null,
    pre_tokenizer: { type: "Whitespace" },
    post_processor: null,
    decoder: null,
    model: {
      type: "WordPiece",
      unk_token: "[UNK]",
      continuing_subword_prefix: "##",
      vocab: { "[PAD]": 0, "[UNK]": 1, "[CLS]": 2, "[SEP]": 3, [MARK]: 4 },
    },
  },
};

/** Answers in place of Hugging Face. Its files are tiny, but the runtime is the real one. */
export const fakeDownload = (context: BrowserContext) =>
  context.route(isModelHost, (route) => {
    const { pathname } = new URL(route.request().url());
    const headers = { "access-control-allow-origin": "*" };
    const name = Object.keys(files).find((end) => pathname.endsWith(end));
    if (name) return route.fulfill({ headers, json: files[name] });
    if (!pathname.endsWith("/onnx/model_quantized.onnx")) return route.fulfill({ status: 404 });
    return route.fulfill({ headers, contentType: "application/octet-stream", body: model });
  });
