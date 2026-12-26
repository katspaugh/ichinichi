import { runTest } from "@ichinichi/testing";
import { Effect } from "effect";
import { describe, expect, it } from "vitest";
import { argon2id, hkdf, utf8 } from "../src/primitives";
import { runSlow, SLOW } from "./slow";

const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString("hex");
const fromHex = (text: string) => Uint8Array.from(Buffer.from(text, "hex"));

// From src/test.c of the Argon2 reference implementation (P-H-C/phc-winner-argon2).
describe("argon2id matches the reference implementation", () => {
  it.each([
    [65536, 2, 1, "password", "09316115d5cf24ed5a15a31a3ba326e5cf32edc24702987c02b6566f61913cf7"],
    [65536, 4, 1, "password", "9025d48e68ef7395cca9079da4c4ec3affb3c8911fe4f86d1a2520856f63172c"],
    [256, 2, 1, "password", "9dfeb910e80bad0311fee20f9c0e2b12c17987b4cac90c2ef54d5b3021c68bfe"],
    [256, 2, 2, "password", "6d093c501fd5999645e0ea3bf620d7b8be7fd2db59c20d9fff9539da2bf57037"],
  ])("%i KiB, %i passes, %i lanes", (memoryKiB, passes, lanes, password, expected) =>
    runSlow(
      Effect.map(
        argon2id(utf8(password), utf8("somesalt"), { memoryKiB, passes, lanes }),
        (hash) => expect(hex(hash)).toBe(expected),
      ),
    ),
    SLOW,
  );
});

const range = (from: number, length: number) => Uint8Array.from({ length }, (_, i) => from + i);

describe("hkdf matches RFC 5869", () => {
  it.each([
    [
      "test case 1",
      new Uint8Array(22).fill(0x0b),
      range(0, 13),
      range(0xf0, 10),
      "3cb25f25faacd57a90434f64d0362f2a2d2d0a90cf1a5a4c5db02d56ecc4c5bf34007208d5b887185865",
    ],
    [
      "test case 2",
      range(0, 80),
      range(0x60, 80),
      range(0xb0, 80),
      "b11e398dc80327a1c8e7f78c596a49344f012eda2d4efad8a050cc4c19afa97c" +
        "59045a99cac7827271cb41c65e590e09da3275600c2f09b8367793a9aca3db71" +
        "cc30c58179ec3e87c14c01d5c1f3434f1d87",
    ],
  ])("%s", (_name, secret, salt, info, expected) =>
    runTest(
      Effect.map(hkdf(secret, salt, info, fromHex(expected).length), (derived) =>
        expect(hex(derived)).toBe(expected),
      ),
    ),
  );
});
