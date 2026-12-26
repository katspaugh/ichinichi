/**
 * Fixed outputs of the version 1 formats. They were computed outside this package,
 * with the Argon2 reference library and pyca/cryptography. If one of these tests
 * fails, existing users can no longer sign in or read their notes: add a new format
 * version instead of changing the value.
 */
export const EMAIL = "ada@example.com";
export const PASSWORD = "violet kettle orbit 27";
export const LOGIN_SECRET = "D2q_QXcBJsPe4y_tdwvxlk9fWHV1cI-UjDcIssGIUB4";
/** Of the email "zo\u00eb@example.com" with the password "\u00e9t\u00e9 \u3067". */
export const ACCENTED_LOGIN_SECRET = "Rl_pXrvZhbojecl2889yzlLZuMr7nhuLlddGIF7M_n0";
export const RECOVERY_KEY = "CHJP-CSV8-D5N6-PV3D-DSQQ-0WBJ-EDT7-AXKQ-YANW";
/** Raw bytes of the AES key that wrapped `DEVICE_SLOT`. */
export const DEVICE_KEY_BYTES = Uint8Array.from({ length: 32 }, (_, index) => 200 + index);

/** The journal key 00 01 02 ... 1f, wrapped. */
export const PASSWORD_SLOT = {
  v: 1,
  kind: "password",
  nonce: "AQEBAQEBAQEBAQEB",
  wrappedKey: "/UGNkGyXn25I+qupLNfk+9V3X9v2O132pbNlsYJoNBNQt6CLMj6zvkqvsqA2Ujq/",
};
/** The journal key 00 01 02 ... 1f, wrapped. */
export const RECOVERY_SLOT = {
  v: 1,
  kind: "recovery",
  nonce: "AgICAgICAgICAgIC",
  wrappedKey: "VEHMJjsY1As5+dCmfFkxONMk1uI6BzvlLoGz+C1Z97wAX8QPB9s2HXFPBtsI6uey",
};
/** The journal key 00 01 02 ... 1f, wrapped. */
export const DEVICE_SLOT = {
  v: 1,
  kind: "device",
  nonce: "AwMDAwMDAwMDAwMD",
  wrappedKey: "HvY0QROF7wj3vufIO+8mX9J1obX3sMTpZgIcVUsVFCP9KE5plz46dbgi5Sa+prJB",
};
/** The same key, wrapped with the accented email and password above. */
export const ACCENTED_PASSWORD_SLOT = {
  v: 1,
  kind: "password",
  nonce: "BgYGBgYGBgYGBgYG",
  wrappedKey: "9RFFfj9k05eFaiW+wdZ74QqocS86M2wMJohmntMckJ2MLbd6NUDp5posQiNhWShO",
};
/** Correctly sealed for `DEVICE_KEY_BYTES`, but the key inside has 31 bytes. */
export const SHORT_KEY_SLOT = {
  v: 1,
  kind: "device",
  nonce: "BwcHBwcHBwcHBwcH",
  wrappedKey: "6rB4NPOjB/Ir7fZyMgQrImqshX1icI2SSPFFhNBrlFjqK23+ATDdkdyqomltLZg=",
};

export const JOURNAL_ID = "journal-1";
export const KEY_ID = "KK9b1BvSMu3V7Tknf5tlNg";
/** Of the name "note:26-12-2026". */
export const RECORD_ID = "pAMi9y2OkFEN6EJ4ew1kPOVHIfjRzd1tg91ekePjVyQ";

export const NOTE_TEXT = "Grüße, 日々";
export const NOTE_NONCE = "BAQEBAQEBAQEBAQE";
export const NOTE_CIPHERTEXT =
  "pTqURn9iq3992Lthxe/thCbgPmQ9u+iHcTI+2swa26EoJ9luzmNq1hkPcrGyT+u3JP6Ffex0WnyfcCsf+NYiLuJMu1" +
  "/2CE+1mCVXSEM0s9cT5XoIqxPRGspYZxOulF25gS6S2HDd4jCLFR/Jwhsnj6ghKxC8hJriiYblrDIDr6BlW8+0NI3R" +
  "BKrEJo7KGTSurZ7H/nIIVZZDbZSaC9sch80FlrInBZcE1ehDOfz+0pFEKUFBQAhPPQQKlUYadF1hUlVgWUkjOFop8u" +
  "mTFlHQdgZ5MPYaIx9atDHa+E0Fz9qUF/jjQaD7GYaH07SL8mC+d+gVUxIX+wl4Z88t0dRoZ9yCHj2GBXK/7NCoIegl" +
  "RRXTGQMGsKoBQSEKv3o/aaEXquobg1O4N3gD4rUim/FVUTZWecHUuMJ6rKNAFtWLa3Eh1EwgFEC8BWHC7iTIwwTiJM" +
  "L0q/Cly124odvRmrvM66XktrWOWUXmBFFQ+FQEvysR6HBYN5vJVw/vJonrvKc9aJz2Bey56nKXdwht0/qqdHi33nFh" +
  "f0HPLFtNr3hnTajmTfMFYR/16DnrswmVFBLoGNv6USFJ1hRN9+xyx5ZZ4YbP5jj/fvxkH1pIM6rSQTZPtGzeED702U" +
  "+sC9YkcptIUxyWG9Qh93CvZCmAZwqqeW3er412Xdb+GmMuEvfmMZZpHfhFADM2bBhwjmb70yGZl7RHQucfd9NdC+9C" +
  "HlJtlecRYGuZyTZAsnpEhNK3eQBONknghUqz+dAz88JPMI7mcauJjt+xVbNctszKfhiafjgpWSTkikUyW5aCiqytxt" +
  "iGMfwvT0TZgSdVbgk4LzmRBgajcV1fD0KFOLDIxlTulIlEqKwgZ4fwXR1/uuOXZbwobHFEUGNhRdHEEoQpxH+Mwic8" +
  "MKEo6fg00uY5QyrLdFXcGGlieYMLDl87izbW8N38Jv/zANZdxPFz8jZFLrMFXesPc47dsst3nVMiNEy1dmt8sC0/Qd" +
  "UQMOFfbYfyBs8Bc+I78o4NODErpgtMYj7kCvQkJ//h/nScoapK9sSGyYERN8lf92b3513qATzY9fFnsGSyuk9qEXCn" +
  "tMvHqKcHl+bVTD1/BuA3eKWdLdf2+fOcFiVZwIFHdpcN+bFu7sZ4CaIjoO0TSKsYy4BsKWIqUYafG9qaNzIx0woapA" +
  "FMugIcfH/Fwlif/M6p8LNbYWXpLyR6ethv4N5zGF4WE5ouO1hkMxnOOvehhzU1Iomby2W6tUZc0KOdSTl0ef62vP39" +
  "TUaR6j4pFJFuwYOWRv7LM5OGQsEUN53Ir/uaxpEyOABKPV2VV47j+G6+oY38lRi5iP+vnvqa3Jvz0j2GdbB6SVTcby" +
  "Xzb8SyBzBDKw1csCzEN3pMx4in9StWlxNa6C8=";

export const BLOB_ID = "blob-1";
export const BLOB_BYTES = Uint8Array.of(1, 2, 3);
export const BLOB_NONCE = "BQUFBQUFBQUFBQUF";
export const BLOB_CIPHERTEXT =
  "ubHXOK+Jwe4geuSFhTmszmtmbv5ebWjfgACitqTSEoi4U84Hb3WRqH17kEbIxP+ZXTuIyiinZCVWvZ15t8GlN4nWfc" +
  "LF/aCVA88kCRdUoY5llXKXwqERmGy/PHzrsASDM5EYW/usuvO5dOquveSYk6d3s6rm/KQJ5r5Yo4nD//CBYKzAj1nt" +
  "v7ScVfMS1SSzzxtmDDpphYipLXvyOL1bQITPPc4nwYe/GHgCSxDSJX1KcF8n4BPCdEVf8FwM8FAqgp69tUb/6WApof" +
  "pcPWasliWJjWB1LinkbJRY1O0LviLBWsq3g2a48GcOefRP6iEDjX4u/EWMElt4kJZdlKJlPqcrK3mJYbruAjyC+RnD" +
  "+vAw9osMxMBaJPD5v4ybhPTlbqyEhEyMRPS0KzIyyw+/fcJ+1eNOgmQFhDRcKuYfrg+ox4EFPJk0L4p+Fc/EP8AOk1" +
  "7Amt2D3LQrz/pWaD7fpb76qr+iXH/fNE3f3stonbXP6eBgXdwxQaj8egIR3NDKLdOTiEOJ6KQ5g6g3xFKW6zISAO3d" +
  "G3C04aPQ64uESGOnKbmMRZ7AxspMAzyRk07HKKQTXkdVTEbW255BKNuRZ0LyQWWEvpQskXnFTULvcsJWG9yQdeyc4e" +
  "kOeOfqmJgAkd88W/GD1NS3DBfwC1JYxEuLbbJxFX6+bYZljUu75evzRPSWG57l9oHZtcu0NmH4ov7SxBaIuueHzvzu" +
  "I3i5afYtjSL8ad1qjDHjC4xlRFD48lpVL6s+/aQTLnbtrZLkOKC6kap2xK8QO73+ESon16C6YpKVvInQ5fXuJJYu3o" +
  "xKaNp9p9dgTpb4siMfU/MtImLp4OHex1gmXI0G749MWrtpCLrGPaSW2plI927s1XWXlcqzjfOnTwIhW86AGY3IkDHv" +
  "mPA7WpJtjxliApRfg0ofAhxWAw1r9FLlBvnVQb5HyAIg1YIwPVLIjvwGBFZm25DRjoXzFM+yBXJ9m1SNymWRMCxjhO" +
  "mXK0bX8iQmfPpbvsLUwjT+RL4KTDgO3cpsM23DOh6dU+frm6RYfNi+mEVfXU8nHnTGwlm1hDnfn3ai3U+X386L5u1i" +
  "+kw+RZXnu2ath/IwzmzbHA1m/ThKNyyUcm5D6bwKzJl8Oo0zYJ3lfxtGI85TQ0qDSK5M+S1zn8Gh3nyEmumuX6vo/I" +
  "6wgSeacgAE4kdo4ax0oMsIJsQxSiawI1trSRvk/B2SRqBKVSEFC9pfs41G3VBBUF1LyQDMrzBru1IZ0BXT9TzUpHlX" +
  "N4PxT/spQuIQ0iu4CawrV2BmQ5SAe4o4HLdcGn80tP+2IKc3kAKr3jyzj1AegEgbHj1/wv9hGj1KT1yltkhEQQ3Tco" +
  "byF8HANE/tkM0LusJeuRbkoMHS++Y3cHXrjjg=";

/** For `JOURNAL_ID`, under the journal key 00 01 02 ... 1f. */
export const RECEIPT = { v: 1, nonce: "CAgICAgICAgICAgI", proof: "otK7UtLNjlFrS0egC08DMA==" };
