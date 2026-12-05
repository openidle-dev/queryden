/**
 * Folder-tree helpers for the Database Explorer (#104).
 *
 * The Rust storage layer is intentionally dumb — it persists folders as a
 * flat list with `parentId` pointers and trusts the frontend to enforce
 * invariants (no cycles, dangling folderId → root). These helpers are the
 * one place that logic lives, so it stays pure-functional and unit-testable
 * outside of Tauri.
 */
import type { Folder, DatabaseConnection } from "../contexts/ConnectionContext";
import { DEFAULT_CONNECTION_COLOR } from "../config/connectionColors";

/** A node in the rendered explorer tree. Loose shape — keeps the helper
 *  reusable from anywhere that needs to walk folders + connections. */
export interface FolderTreeNode {
  kind: "folder" | "connection";
  id: string;
  name: string;
  /** Sort key — lower = earlier among siblings. Folders sort by `order` then
   *  name; connections by insertion order (caller decides). */
  order: number;
  /** Original folder/connection object. Useful for the renderer to pull
   *  icons / context-menu IDs without re-querying state. */
  folder?: Folder;
  connection?: DatabaseConnection;
  children: FolderTreeNode[];
}

/**
 * Build a forest of folder + connection nodes from the flat lists.
 *
 * Rules:
 *  - Folders sort first within each parent (by `order`, then name).
 *  - Connections follow folders within the same parent, in input order.
 *  - A connection whose `folderId` doesn't match any folder is treated as
 *    a root connection (the folder was likely deleted before its
 *    connections were reparented; the frontend's removeFolder reparents
 *    eagerly, but defence in depth).
 *  - Cycles in the folder list (a → b → a) would cause infinite recursion;
 *    we defend with a `visited` set and silently drop any folder we've
 *    already seen in the current branch.
 */
export function buildConnectionTree(
  folders: Folder[],
  connections: DatabaseConnection[],
): FolderTreeNode[] {
  const folderIds = new Set(folders.map((f) => f.id));

  const childrenByParent = new Map<string | null, Folder[]>();
  for (const f of folders) {
    const key = f.parentId ?? null;
    const arr = childrenByParent.get(key) ?? [];
    arr.push(f);
    childrenByParent.set(key, arr);
  }
  for (const arr of childrenByParent.values()) {
    arr.sort(compareFolders);
  }

  const connsByFolder = new Map<string | null, DatabaseConnection[]>();
  for (const c of connections) {
    // Dangling folderId → root.
    const fid = c.folderId && folderIds.has(c.folderId) ? c.folderId : null;
    const arr = connsByFolder.get(fid) ?? [];
    arr.push(c);
    connsByFolder.set(fid, arr);
  }

  function build(parentId: string | null, visited: Set<string>): FolderTreeNode[] {
    const folderChildren = (childrenByParent.get(parentId) ?? [])
      .filter((f) => !visited.has(f.id))
      .map((f) => {
        const nextVisited = new Set(visited);
        nextVisited.add(f.id);
        const node: FolderTreeNode = {
          kind: "folder",
          id: f.id,
          name: f.name,
          order: f.order,
          folder: f,
          children: build(f.id, nextVisited),
        };
        return node;
      });

    const connChildren = (connsByFolder.get(parentId) ?? []).map((c, i) => ({
      kind: "connection" as const,
      id: c.id,
      name: c.name,
      // After all folders. Stable input order within the connection group.
      order: 1_000_000 + i,
      connection: c,
      children: [],
    }));

    return [...folderChildren, ...connChildren];
  }

  return build(null, new Set());
}

/**
 * Return the IDs of `folderId` and every descendant folder. Used to:
 *  - prevent picking a descendant as a folder's new parent (which would
 *    create a cycle), and
 *  - cascade-reparent on delete.
 */
export function descendantFolderIds(folderId: string, folders: Folder[]): Set<string> {
  const childrenByParent = new Map<string, Folder[]>();
  for (const f of folders) {
    if (f.parentId) {
      const arr = childrenByParent.get(f.parentId) ?? [];
      arr.push(f);
      childrenByParent.set(f.parentId, arr);
    }
  }

  const out = new Set<string>([folderId]);
  const stack = [folderId];
  while (stack.length) {
    const cur = stack.pop()!;
    for (const child of childrenByParent.get(cur) ?? []) {
      if (!out.has(child.id)) {
        out.add(child.id);
        stack.push(child.id);
      }
    }
  }
  return out;
}

/**
 * Returns true if reparenting `folderId` under `newParentId` would create
 * a cycle — i.e. `newParentId` is the folder itself or one of its
 * descendants. The caller should refuse the operation when this returns true.
 */
export function wouldCreateCycle(
  folderId: string,
  newParentId: string | null,
  folders: Folder[],
): boolean {
  if (newParentId === null) return false;
  if (newParentId === folderId) return true;
  return descendantFolderIds(folderId, folders).has(newParentId);
}

/** Sibling order: `order`, then name for ties. */
export function compareFolders(a: Folder, b: Folder): number {
  return a.order - b.order || a.name.localeCompare(b.name);
}

function sortedSiblings(folders: Folder[], parentId: string | null): Folder[] {
  return folders.filter((f) => (f.parentId ?? null) === parentId).sort(compareFolders);
}

/** Index of a folder among its siblings and how many siblings there are, for Move Up / Move Down. */
export function folderSiblingPosition(folders: Folder[], id: string): { index: number; count: number } {
  const target = folders.find((f) => f.id === id);
  if (!target) return { index: -1, count: 0 };
  const siblings = sortedSiblings(folders, target.parentId ?? null);
  return { index: siblings.findIndex((f) => f.id === id), count: siblings.length };
}

export type FolderPlacement =
  | { kind: "up" }
  | { kind: "down" }
  | { kind: "before"; targetId: string }
  | { kind: "after"; targetId: string };

/**
 * Move a folder among its siblings (#245), or next to a folder in another
 * parent (drag-drop). Siblings of the destination get dense orders 0..n-1, so
 * duplicate or sparse orders from older files settle. Returns `folders`
 * unchanged for a no-op or a move that would create a cycle.
 */
export function reorderFolder(folders: Folder[], id: string, placement: FolderPlacement): Folder[] {
  const moving = folders.find((f) => f.id === id);
  if (!moving) return folders;

  let parentId: string | null;
  let insertAt: number;
  let siblings: Folder[];
  if (placement.kind === "up" || placement.kind === "down") {
    parentId = moving.parentId ?? null;
    const all = sortedSiblings(folders, parentId);
    const index = all.findIndex((f) => f.id === id);
    insertAt = placement.kind === "up" ? index - 1 : index + 1;
    if (insertAt < 0 || insertAt >= all.length) return folders;
    siblings = all.filter((f) => f.id !== id);
  } else {
    const target = folders.find((f) => f.id === placement.targetId);
    if (!target || target.id === id) return folders;
    parentId = target.parentId ?? null;
    if (wouldCreateCycle(id, parentId, folders)) return folders;
    siblings = sortedSiblings(folders, parentId).filter((f) => f.id !== id);
    const targetIndex = siblings.findIndex((f) => f.id === target.id);
    insertAt = placement.kind === "before" ? targetIndex : targetIndex + 1;
  }

  const ordered = [...siblings];
  ordered.splice(insertAt, 0, moving);
  const orderById = new Map(ordered.map((f, i) => [f.id, i]));
  return folders.map((f) => {
    const order = orderById.get(f.id);
    if (order === undefined) return f;
    return f.id === id ? { ...f, parentId, order } : { ...f, order };
  });
}

/** A folder's own colour, else its nearest ancestor's (#244). */
export function effectiveFolderColor(folderId: string | null | undefined, folders: Folder[]): string | undefined {
  const byId = new Map(folders.map((f) => [f.id, f]));
  const seen = new Set<string>();
  let current = folderId ? byId.get(folderId) : undefined;
  while (current && !seen.has(current.id)) {
    if (current.color) return current.color;
    seen.add(current.id);
    current = current.parentId ? byId.get(current.parentId) : undefined;
  }
  return undefined;
}

/** The colour a connection is drawn with: its own, else its folder chain's, else the default. */
export function resolveConnectionColor(connection: Pick<DatabaseConnection, "color" | "folderId"> | null | undefined, folders: Folder[]): string {
  if (!connection) return DEFAULT_CONNECTION_COLOR;
  return connection.color || effectiveFolderColor(connection.folderId, folders) || DEFAULT_CONNECTION_COLOR;
}
