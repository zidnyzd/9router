// Regression guard for the MiniMax "sign-in gone" pool wipe (2026-11-27).
//
// MiniMax refresh tokens are single-use. Two refresh paths (background scheduler
// + request/usage path) can hold different snapshots of one connection; the loser
// sends a spent token, gets invalid_grant, and the connection used to be persisted
// as dead (isActive=0) even though the account was healthy.
//
// dedupRefresh must therefore serialise refreshes per provider: a caller that
// arrives while a refresh is in flight reuses that result instead of sending a
// second (stale) token.
import { describe, it, expect } from "vitest";
import { dedupRefresh } from "../../open-sse/services/tokenRefresh/dedup.js";

describe("dedupRefresh single-flight (single-use refresh tokens)", () => {
  it("one send for concurrent callers on the same provider", async () => {
    let sends = 0;
    const fn = async () => {
      sends += 1;
      await new Promise((r) => setTimeout(r, 30));
      return { accessToken: "at-1", refreshToken: "rt-1" };
    };

    const [a, b] = await Promise.all([
      dedupRefresh("minimax-code-global", "rt-0", fn, null),
      dedupRefresh("minimax-code-global", "rt-0", fn, null),
    ]);

    expect(sends).toBe(1);
    expect(a).toEqual(b);
  });

  it("a stale snapshot does not trigger a second send while one is in flight", async () => {
    let sends = 0;
    const fn = async () => {
      sends += 1;
      await new Promise((r) => setTimeout(r, 30));
      return { accessToken: "at-2", refreshToken: "rt-2" };
    };

    // Different token values for the same connection = the stale-writer case.
    const [first, stale] = await Promise.all([
      dedupRefresh("minimax-code-global", "rt-old", fn, null),
      dedupRefresh("minimax-code-global", "rt-stale", fn, null),
    ]);

    expect(sends).toBe(1);
    expect(stale).toEqual(first);
  });

  it("different providers still refresh independently", async () => {
    let sends = 0;
    const fn = async () => {
      sends += 1;
      await new Promise((r) => setTimeout(r, 20));
      return { accessToken: `at-${sends}` };
    };

    await Promise.all([
      dedupRefresh("minimax-code", "rt-a", fn, null),
      dedupRefresh("minimax-code-global", "rt-b", fn, null),
    ]);

    expect(sends).toBe(2);
  });
});