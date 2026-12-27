import { Effect, Schema } from "effect";
import { roundIfValid, type RoundedPosition } from "./place";

/** The user or the browser refused, or nobody knows. */
export class NotShared extends Schema.TaggedError<NotShared>()("NotShared", {}) {}

/** The browser asks the user the first time. The exact position goes no further than this. */
export const locate = (
  geolocation: Pick<Geolocation, "getCurrentPosition"> | undefined,
): Effect.Effect<RoundedPosition, NotShared> =>
  Effect.callback<RoundedPosition, NotShared>((resume) => {
    const refuse = () => resume(Effect.fail(new NotShared()));
    if (!geolocation) return refuse();
    try {
      geolocation.getCurrentPosition(
        ({ coords }) => {
          const position = roundIfValid(coords);
          if (position) resume(Effect.succeed(position));
          else refuse();
        },
        refuse,
        { enableHighAccuracy: false, timeout: 10_000, maximumAge: 300_000 },
      );
    } catch {
      // INTENTIONAL: the same as a refusal. The weather of the guessed city stays.
      refuse();
    }
  }).pipe(
    // The browser's own limit only starts once the user has answered.
    Effect.timeoutOrElse({
      duration: "1 minute",
      orElse: () => Effect.fail(new NotShared()),
    }),
  );
