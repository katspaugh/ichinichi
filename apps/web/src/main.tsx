import { features } from "./app/features";
import { start } from "./app/start";
import { storage } from "./app/storage";

const element = document.getElementById("root");
if (element) void start(element, storage, features);
