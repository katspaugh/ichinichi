import { features } from "./app/features";
import { start } from "./app/start";
import { openStorage } from "./app/storage";

/**
 * Which journal is open. A database holds one journal, so another one needs a
 * name of its own. This is the only place that chooses. [Task 5 decides it]
 */
const JOURNAL = "local";

const element = document.getElementById("root");
if (element) void start(element, openStorage(JOURNAL), features);
