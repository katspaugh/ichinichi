import { features } from "./app/features";
import { start } from "./app/start";
import { storage } from "./features/account";

const element = document.getElementById("root");
if (element) void start(element, storage, features);
