import { Cause, Schema } from "effect";

/** A bug in the app. Kept as a value, so the screen can say so and offer a way on. */
export class Crashed extends Schema.TaggedError<Crashed>()("Crashed", {
  message: Schema.String,
}) {}

export const crashed = (cause: Cause.Cause<unknown>) =>
  new Crashed({ message: String(Cause.squash(cause)) });
