import { describeBlobStore, describeRecordStore } from "@ichinichi/testing";
import { freshLayer } from "./helpers";

describeRecordStore("IndexedDB", freshLayer);
describeBlobStore("IndexedDB", freshLayer);
