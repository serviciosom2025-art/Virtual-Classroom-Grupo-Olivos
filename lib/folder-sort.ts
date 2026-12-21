import type { Folder } from "@/lib/types";

type FolderSortItem = Pick<Folder, "name" | "position">;

export function sortFolders<T extends FolderSortItem>(folders: T[]): T[] {
  const hasSavedOrder = folders.length > 0 && folders.every((folder) => typeof folder.position === "number");

  return [...folders].sort((a, b) => {
    if (hasSavedOrder && a.position !== b.position) {
      return a.position! - b.position!;
    }

    return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: "base" });
  });
}
