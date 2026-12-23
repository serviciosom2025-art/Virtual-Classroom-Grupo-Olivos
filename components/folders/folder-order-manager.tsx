"use client";

import { useEffect, useState } from "react";
import { GripVertical } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import type { Folder } from "@/lib/types";
import { sortFolders } from "@/lib/folder-sort";

interface FolderOrderManagerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  folders: Folder[];
  onSave: () => Promise<void> | void;
  parentId?: string | null;
  parentName?: string;
}

export function FolderOrderManager({ open, onOpenChange, folders, onSave, parentId, parentName }: FolderOrderManagerProps) {
  const [orderedFolders, setOrderedFolders] = useState<Folder[]>([]);
  const [draggedIndex, setDraggedIndex] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const isSubfolderOrder = Boolean(parentId);

  useEffect(() => {
    setOrderedFolders(sortFolders(folders));
    setErrorMessage(null);
  }, [folders, open]);

  const moveFolder = (from: number, to: number) => {
    if (to < 0 || to >= orderedFolders.length) return;
    const next = [...orderedFolders];
    [next[from], next[to]] = [next[to], next[from]];
    setOrderedFolders(next);
  };

  const handleSave = async () => {
    setSaving(true);
    setErrorMessage(null);
    const supabase = createClient();

    try {
      if (parentId) {
        const { error } = await supabase.rpc("reorder_subfolders", {
          p_parent_id: parentId,
          p_ordered_ids: orderedFolders.map((folder) => folder.id),
        });
        if (error) throw error;
      } else {
        const results = await Promise.all(
          orderedFolders.map((folder, index) =>
            supabase
              .from("folders")
              .update({ position: index + 1 })
              .eq("id", folder.id)
              .is("parent_id", null),
          ),
        );
        const failedUpdate = results.find(({ error }) => error);
        if (failedUpdate?.error) throw failedUpdate.error;
      }

      await onSave();
      onOpenChange(false);
    } catch (error) {
      console.error("[v0] Failed to save folder order:", error);
      setErrorMessage(error instanceof Error ? error.message : "Unable to save the folder order.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{isSubfolderOrder ? "Reorder Subfolders" : "Sort Main Folders"}</DialogTitle>
          <DialogDescription>
            {isSubfolderOrder
              ? `Drag the subfolders${parentName ? ` of "${parentName}"` : ""} into the order you want them displayed.`
              : "Drag the main folders into the order you want them displayed."}
          </DialogDescription>
        </DialogHeader>
        <div className="max-h-[360px] space-y-2 overflow-y-auto py-4">
          {orderedFolders.map((folder, index) => (
            <div
              key={folder.id}
              draggable
              onDragStart={() => setDraggedIndex(index)}
              onDragOver={(event) => event.preventDefault()}
              onDrop={() => {
                if (draggedIndex !== null) moveFolder(draggedIndex, index);
                setDraggedIndex(null);
              }}
              className="flex items-center gap-2 rounded-lg border bg-background p-2"
            >
              <GripVertical className="h-4 w-4 cursor-grab text-muted-foreground" aria-hidden="true" />
              <span className="flex-1 truncate text-sm">{folder.name}</span>
              <Button type="button" variant="ghost" size="sm" aria-label={`Move ${folder.name} up`} onClick={() => moveFolder(index, index - 1)} disabled={index === 0}>↑</Button>
              <Button type="button" variant="ghost" size="sm" aria-label={`Move ${folder.name} down`} onClick={() => moveFolder(index, index + 1)} disabled={index === orderedFolders.length - 1}>↓</Button>
            </div>
          ))}
        </div>
        {errorMessage && (
          <p role="alert" className="text-sm text-destructive">{errorMessage}</p>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={handleSave} disabled={saving}>{saving ? "Saving..." : "Save order"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

