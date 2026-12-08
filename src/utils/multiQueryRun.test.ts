import { describe, expect, it } from "vitest";
import { cancelUntilDelivered, isServerLevelConnectError, runTargetsPerServer, type TargetOutcome } from "./multiQueryRun";

const t = (connectionId: string, database: string) => ({ connectionId, database });

describe("isServerLevelConnectError", () => {
  it("treats pool timeouts and network failures as the whole server being unreachable", () => {
    expect(isServerLevelConnectError("pool timed out while waiting for an open connection")).toBe(true);
    expect(isServerLevelConnectError("error communicating with database: Connection refused (os error 111)")).toBe(true);
    expect(isServerLevelConnectError('password authentication failed for user "odoo"')).toBe(true);
  });

  it("keeps errors about one database local to that database", () => {
    expect(isServerLevelConnectError('database "shop" does not exist')).toBe(false);
    expect(isServerLevelConnectError("Unknown database 'shop'")).toBe(false);
    expect(isServerLevelConnectError("Access denied for user 'app'@'%' to database 'shop'")).toBe(false);
    expect(isServerLevelConnectError('permission denied for database "shop"')).toBe(false);
    expect(isServerLevelConnectError('database "shop" is not currently accepting connections')).toBe(false);
  });

  it("does not skip a server's other databases on an error it does not recognise", () => {
    expect(isServerLevelConnectError("something unexpected happened")).toBe(false);
  });
});

describe("runTargetsPerServer", () => {
  it("skips the rest of an unreachable server without trying them, and still runs every other server", async () => {
    const ran: string[] = [];
    const skipped: Array<[string, string]> = [];
    await runTargetsPerServer(
      [t("dead", "a"), t("live", "x"), t("dead", "b"), t("live", "y"), t("dead", "c")],
      async (target): Promise<TargetOutcome> => {
        ran.push(`${target.connectionId}/${target.database}`);
        return target.connectionId === "dead" ? { serverUnreachable: "pool timed out" } : null;
      },
      (target, reason) => skipped.push([`${target.connectionId}/${target.database}`, reason]),
    );
    expect(ran.sort()).toEqual(["dead/a", "live/x", "live/y"]);
    expect(skipped).toEqual([["dead/b", "pool timed out"], ["dead/c", "pool timed out"]]);
  });

  it("keeps running a server's other databases after a database-level failure", async () => {
    const ran: string[] = [];
    await runTargetsPerServer(
      [t("s", "missing"), t("s", "ok")],
      async (target) => {
        ran.push(target.database);
        return null;
      },
      () => { throw new Error("nothing should be skipped"); },
    );
    expect(ran).toEqual(["missing", "ok"]);
  });

  it("lets live servers finish while an unreachable server is still timing out", async () => {
    let releaseDead!: () => void;
    const deadProbe = new Promise<void>((resolve) => { releaseDead = resolve; });
    const finished: string[] = [];
    const run = runTargetsPerServer(
      [t("dead", "a"), t("live", "x"), t("live", "y"), t("live", "z")],
      async (target): Promise<TargetOutcome> => {
        if (target.connectionId === "dead") {
          await deadProbe;
          return { serverUnreachable: "pool timed out" };
        }
        finished.push(target.database);
        return null;
      },
      () => {},
      2,
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(finished.sort()).toEqual(["x", "y", "z"]);
    releaseDead();
    await run;
  });

  it("never runs more than the concurrency limit at once", async () => {
    let active = 0;
    let peak = 0;
    await runTargetsPerServer(
      Array.from({ length: 10 }, (_, i) => t(`s${i % 3}`, `db${i}`)),
      async () => {
        active++;
        peak = Math.max(peak, active);
        await new Promise((resolve) => setTimeout(resolve, 1));
        active--;
        return null;
      },
      () => {},
      4,
    );
    expect(peak).toBeLessThanOrEqual(4);
  });

  it("skips a server's queued targets once a later target finds the server unreachable", async () => {
    const ran: string[] = [];
    const skipped: string[] = [];
    await runTargetsPerServer(
      [t("s", "probe"), t("s", "dies"), t("s", "queued1"), t("s", "queued2"), t("o", "other")],
      async (target): Promise<TargetOutcome> => {
        ran.push(`${target.connectionId}/${target.database}`);
        return target.database === "dies" ? { serverUnreachable: "connection refused" } : null;
      },
      (target, reason) => skipped.push(`${target.database}: ${reason}`),
      1,
    );
    expect(ran.sort()).toEqual(["o/other", "s/dies", "s/probe"]);
    expect(skipped).toEqual(["queued1: connection refused", "queued2: connection refused"]);
  });
});

describe("cancelUntilDelivered", () => {
  it("resends a cancel the native side dropped because the session was not open yet", async () => {
    const answers = [false, false, true];
    let sent = 0;
    await cancelUntilDelivered(async () => answers[sent++], () => true, 0);
    expect(sent).toBe(3);
  });

  it("stops resending once the target is no longer running", async () => {
    let sent = 0;
    let running = true;
    await cancelUntilDelivered(async () => { sent++; running = false; return false; }, () => running, 0);
    expect(sent).toBe(1);
  });
});
