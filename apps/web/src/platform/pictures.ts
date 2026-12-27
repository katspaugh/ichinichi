import { Effect, Schema } from "effect";

/** Not an image, damaged, or in a format that this browser does not know. */
export class UnreadableImage extends Schema.TaggedError<UnreadableImage>()("UnreadableImage", {}) {}

/** An image as it is stored. */
export interface Picture {
  readonly bytes: Uint8Array;
  readonly type: string;
  readonly width: number;
  readonly height: number;
}

/** Every browser shows these, and none of them can carry scripts. */
const portable: ReadonlySet<string> = new Set([
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
  "image/avif",
]);


const MOST_BYTES = 2 * 1024 * 1024;
const LONGEST_SIDE = 3000;
const JPEG_QUALITY = 0.8;

const attempt = <A>(work: () => Promise<A>) =>
  Effect.tryPromise({ try: work, catch: () => new UnreadableImage() });

/** Not `createImageBitmap`, which does not read SVG. */
const decode = (file: Blob) =>
  Effect.acquireRelease(
    Effect.sync(() => URL.createObjectURL(file)),
    (url) => Effect.sync(() => URL.revokeObjectURL(url)),
  ).pipe(
    Effect.flatMap((url) =>
      attempt(async () => {
        const image = new Image();
        image.src = url;
        await image.decode();
        return image;
      }),
    ),
  );

function draw(image: HTMLImageElement, width: number, height: number) {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  const context = canvas.getContext("2d");
  if (!context) throw new Error("This browser cannot draw");
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  return { canvas, context };
}

function isTransparent(image: HTMLImageElement, width: number, height: number) {
  const { canvas, context } = draw(image, width, height);
  const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
  for (let i = 3; i < data.length; i += 4) if (data[i] < 255) return true;
  return false;
}

async function convert(
  image: HTMLImageElement,
  from: string,
  width: number,
  height: number,
): Promise<Picture> {
  let scale = Math.min(1, LONGEST_SIDE / Math.max(width, height));
  // Lines and areas of one colour look bad as JPEG, and JPEG has no transparency.
  const isDrawing = from === "image/svg+xml";
  const isPng =
    isDrawing || (from !== "image/jpeg" && isTransparent(image, width * scale, height * scale));
  const type = isPng ? "image/png" : "image/jpeg";
  for (;;) {
    const { canvas } = draw(image, width * scale, height * scale);
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, type, JPEG_QUALITY),
    );
    // The browser answers with null, or with another type, if it cannot do it.
    if (blob?.type !== type) throw new Error("This browser cannot write the image");
    const isSmall = Math.min(canvas.width, canvas.height) <= 100;
    if (blob.size <= MOST_BYTES || isSmall) {
      const bytes = new Uint8Array(await blob.arrayBuffer());
      return { bytes, type, width: canvas.width, height: canvas.height };
    }
    scale *= 0.8;
  }
}

/**
 * Prepares a file for a note. Small files stay as they are. Big ones are made
 * smaller, and formats that not every browser shows, or that can carry scripts,
 * become PNG or JPEG.
 */
export const readPicture = (file: Blob): Effect.Effect<Picture, UnreadableImage> =>
  Effect.scoped(
    Effect.gen(function* () {
      const image = yield* decode(file);
      // An SVG may not say how big it is.
      const width = image.naturalWidth || 1000;
      const height = image.naturalHeight || 1000;
      if (portable.has(file.type) && file.size <= MOST_BYTES) {
        const bytes = new Uint8Array(yield* attempt(() => file.arrayBuffer()));
        return { bytes, type: file.type, width, height };
      }
      return yield* attempt(() => convert(image, file.type, width, height));
    }),
  );

/**
 * A stored image, ready to be shown. A note may claim any type, and a page or an SVG
 * would run with the rights of the app if the user opened it in a tab of its own. So
 * other formats are converted, and what cannot be converted gets a type without meaning.
 */
export const showable = (bytes: Uint8Array, type: string): Effect.Effect<Blob> => {
  const blob = (content: Uint8Array, as: string) => new Blob([Uint8Array.from(content)], { type: as });
  if (portable.has(type)) return Effect.succeed(blob(bytes, type));
  const unknown = blob(bytes, "application/octet-stream");
  if (!type.startsWith("image/")) return Effect.succeed(unknown);
  return readPicture(blob(bytes, type)).pipe(
    Effect.map((picture) => blob(picture.bytes, picture.type)),
    Effect.orElseSucceed(() => unknown),
  );
};
