import type { Feature } from "../../ui/feature";
import { Updates } from "./service";
import { UpdatePrompt } from "./UpdatePrompt";

export const updates: Feature = { name: "updates", layer: Updates.layer, Overlay: UpdatePrompt };
