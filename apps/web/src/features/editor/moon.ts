const SYNODIC_MONTH = 29.53059;
/** A known new moon: 6 January 2000, 18:14 UTC. */
const NEW_MOON = Date.UTC(2000, 0, 6, 18, 14);
const phases = [
  ["🌑", "New Moon"],
  ["🌒", "Waxing Crescent"],
  ["🌓", "First Quarter"],
  ["🌔", "Waxing Gibbous"],
  ["🌕", "Full Moon"],
  ["🌖", "Waning Gibbous"],
  ["🌗", "Last Quarter"],
  ["🌘", "Waning Crescent"],
] as const;

export function moonOn(date: Date): { readonly emoji: string; readonly name: string } {
  const days = (date.getTime() - NEW_MOON) / 86_400_000;
  const age = ((days % SYNODIC_MONTH) + SYNODIC_MONTH) % SYNODIC_MONTH;
  const [emoji, name] = phases[Math.round((age / SYNODIC_MONTH) * 8) % 8];
  return { emoji, name };
}
