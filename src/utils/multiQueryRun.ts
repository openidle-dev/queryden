import type { MultiQueryTarget } from "./multiQueryTargets";

const SERVER_LEVEL_CONNECT_ERROR =
  /pool timed out|timed out|timeout|connection refused|could not connect|no route to host|network is unreachable|host is unreachable|name or service not known|failed to lookup address|nodename nor servname|temporary failure in name resolution|connection reset|broken pipe|ssh|tunnel|password authentication failed|authentication failed|access denied for user/i;

const DATABASE_SPECIFIC_CONNECT_ERROR =
  /database "[^"]*" does not exist|database "[^"]*" is not currently accepting connections|too many connections for database|permission denied for database|connect privilege|unknown database|to database '|pg_hba\.conf.*database "/i;

export function isServerLevelConnectError(message: string): boolean {
  return SERVER_LEVEL_CONNECT_ERROR.test(message) && !DATABASE_SPECIFIC_CONNECT_ERROR.test(message);
}

export interface ServerUnreachable {
  serverUnreachable: string;
}

export type TargetOutcome = ServerUnreachable | null;

function createLimiter(concurrency: number) {
  let running = 0;
  const waiting: Array<() => void> = [];
  return async <T>(task: () => Promise<T>): Promise<T> => {
    if (running >= concurrency) await new Promise<void>((resolve) => waiting.push(resolve));
    running++;
    try {
      return await task();
    } finally {
      running--;
      waiting.shift()?.();
    }
  };
}

export async function runTargetsPerServer<T extends MultiQueryTarget>(
  targets: readonly T[],
  run: (target: T) => Promise<TargetOutcome>,
  skip: (target: T, reason: string) => void,
  concurrency = 4,
): Promise<void> {
  const limit = createLimiter(Math.max(1, concurrency));
  const byServer = new Map<string, T[]>();
  for (const target of targets) {
    const group = byServer.get(target.connectionId);
    if (group) group.push(target);
    else byServer.set(target.connectionId, [target]);
  }
  await Promise.all(
    [...byServer.values()].map(async ([probe, ...rest]) => {
      let unreachable: string | null = null;
      const attempt = async (target: T) => {
        if (unreachable !== null) {
          skip(target, unreachable);
          return;
        }
        const outcome = await run(target);
        if (outcome && unreachable === null) unreachable = outcome.serverUnreachable;
      };
      await limit(() => attempt(probe));
      if (unreachable !== null) {
        for (const target of rest) skip(target, unreachable);
        return;
      }
      await Promise.all(rest.map((target) => limit(() => attempt(target))));
    }),
  );
}

export async function cancelUntilDelivered(
  cancel: () => Promise<boolean>,
  stillRunning: () => boolean,
  retryMs = 100,
): Promise<void> {
  while (stillRunning()) {
    if (await cancel()) return;
    await new Promise((resolve) => setTimeout(resolve, retryMs));
  }
}
