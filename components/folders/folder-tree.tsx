"use client";

import { useState } from "react";
import { cn } from "@/lib/utils";
import { ArrowUpDown, ChevronRight, Folder, FolderOpen, FileVideo, FileText, Presentation, Lock, CheckCircle, PlayCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { Folder as FolderType, FileItem } from "@/lib/types";
import { sortFolders } from "@/lib/folder-sort";
import { getOneDriveFileKind } from "@/lib/cloud-document-links";

interface FolderTreeProps {
  folders: FolderType[];
  files: FileItem[];
  selectedFolderId: string | null;
  selectedFileId: string | null;
  onSelectFolder: (folderId: string | null) => void;
  onSelectFile: (file: FileItem) => void;
  expandedFolders: Set<string>;
  onToggleFolder: (folderId: string) => void;
  completedFileIds?: Set<string>;
  isStudentView?: boolean;
  onReorderSubfolders?: (folder: FolderType) => void;
}

export function FolderTree({
  folders,
  files,
  selectedFolderId,
  selectedFileId,
  onSelectFolder,
  onSelectFile,
  expandedFolders,
  onToggleFolder,
  completedFileIds = new Set(),
  isStudentView = false,
  onReorderSubfolders,
}: FolderTreeProps) {
  // Build folder hierarchy
  const buildTree = (parentId: string | null): FolderType[] => {
    return sortFolders(folders.filter((f) => f.parent_id === parentId)).map((folder) => ({
        ...folder,
        children: buildTree(folder.id),
        files: files
          .filter((f) => f.folder_id === folder.id)
          .sort((a, b) => (a.position || 0) - (b.position || 0)),
      }));
  };

  // Check if a file is locked due to sequential order
  const isFileLocked = (folder: FolderType, fileIndex: number): boolean => {
    if (!isStudentView || !folder.sequential_order) return false;
    if (!folder.files || folder.files.length === 0) return false;
    
    // Check if all previous files are completed
    for (let i = 0; i < fileIndex; i++) {
      const prevFile = folder.files[i];
      if (!completedFileIds.has(prevFile.id)) {
        return true; // Previous file not completed, this one is locked
      }
    }
    return false;
  };

  const tree = buildTree(null);

  const getFileIcon = (file: FileItem) => {
    const type = file.type;
    const url = file.external_url || "";
    const name = file.name.toLowerCase();
    
    // Handle Google Drive documents - detect Video vs PPT vs PDF
    if (type === "google_drive_document") {
      const oneDriveKind = getOneDriveFileKind(url);
      if (oneDriveKind === "powerpoint") {
        return <Presentation className="w-4 h-4 text-orange-500" />;
      }
      if (oneDriveKind === "pdf") {
        return <FileText className="w-4 h-4 text-red-500" />;
      }
      // Check if it's a video link (YouTube, Vimeo, or video file)
      const isVideo = url.includes("youtube.com") || 
                      url.includes("youtu.be") || 
                      url.includes("vimeo.com") ||
                      url.includes("drive.google.com/file") && (name.endsWith(".mp4") || name.endsWith(".webm") || name.endsWith(".mov"));
      const isPPT = url.includes("/presentation/") || 
                    url.includes("docs.google.com/presentation") ||
                    name.endsWith(".pptx") || 
                    name.endsWith(".ppt");
      const isPDF = (url.includes("/file/d/") && !isPPT && !isVideo) ||
                    name.endsWith(".pdf");
      
      if (isVideo) {
        return <PlayCircle className="w-4 h-4 text-purple-500" />;
      } else if (isPPT) {
        return <Presentation className="w-4 h-4 text-orange-500" />;
      } else if (isPDF) {
        return <FileText className="w-4 h-4 text-red-500" />;
      }
      // Default for Google Drive docs (could be Google Docs, Sheets, etc.)
      return <FileText className="w-4 h-4 text-green-500" />;
    }
    
    switch (type) {
      case "video":
        return <FileVideo className="w-4 h-4 text-purple-500" />;
      case "external_video":
        return <PlayCircle className="w-4 h-4 text-purple-500" />;
      case "pdf":
        return <FileText className="w-4 h-4 text-red-500" />;
      case "powerpoint":
        return <Presentation className="w-4 h-4 text-orange-500" />;
      default:
        return <FileText className="w-4 h-4 text-slate-500" />;
    }
  };

  const renderFolder = (folder: FolderType, depth: number = 0) => {
    const isExpanded = expandedFolders.has(folder.id);
    const isSelected = selectedFolderId === folder.id;
    const hasChildren = (folder.children && folder.children.length > 0) || (folder.files && folder.files.length > 0);

    return (
      <div key={folder.id}>
        <div
          className={cn(
            "group flex items-center gap-2 py-1.5 px-2 rounded-md cursor-pointer transition-colors",
            isSelected ? "bg-blue-100 text-blue-700" : "hover:bg-slate-100"
          )}
          style={{ paddingLeft: `${depth * 16 + 8}px` }}
          onClick={() => {
            onSelectFolder(folder.id);
            if (hasChildren) {
              onToggleFolder(folder.id);
            }
          }}
        >
          {hasChildren ? (
            <ChevronRight
              className={cn(
                "w-4 h-4 text-slate-400 transition-transform flex-shrink-0",
                isExpanded && "rotate-90"
              )}
            />
          ) : (
            <span className="w-4" />
          )}
          {isExpanded ? (
            <FolderOpen className="w-4 h-4 text-blue-500 flex-shrink-0" />
          ) : (
            <Folder className="w-4 h-4 text-blue-500 flex-shrink-0" />
          )}
          <span className="truncate text-sm flex-1">{folder.name}</span>
          {onReorderSubfolders && (folder.children?.length ?? 0) > 1 && (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="h-6 w-6 flex-shrink-0 opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100"
              title="Reorder Subfolders"
              aria-label={`Reorder subfolders of ${folder.name}`}
              onClick={(event) => {
                event.stopPropagation();
                onReorderSubfolders(folder);
              }}
            >
              <ArrowUpDown className="h-3 w-3 text-muted-foreground" />
            </Button>
          )}
        </div>

        {isExpanded && (
          <div>
            {folder.children?.map((child) => renderFolder(child, depth + 1))}
            {folder.files?.map((file, fileIndex) => {
              const locked = isFileLocked(folder, fileIndex);
              const completed = completedFileIds.has(file.id);
              
              return (
                <div
                  key={file.id}
                  className={cn(
                    "flex items-center gap-2 py-1.5 px-2 rounded-md transition-colors",
                    locked ? "opacity-60 cursor-not-allowed" : "cursor-pointer",
                    selectedFileId === file.id ? "bg-blue-100 text-blue-700" : locked ? "" : "hover:bg-slate-100"
                  )}
                  style={{ paddingLeft: `${(depth + 1) * 16 + 24}px` }}
                  onClick={() => !locked && onSelectFile(file)}
                  title={locked ? "Complete previous files first" : undefined}
                >
                  {getFileIcon(file)}
                  <span className="truncate text-sm flex-1">{file.name}</span>
                  {isStudentView && locked && (
                    <Lock className="w-3 h-3 text-amber-500 flex-shrink-0" />
                  )}
                  {isStudentView && completed && !locked && (
                    <CheckCircle className="w-3 h-3 text-emerald-500 flex-shrink-0" />
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    );
  };

  if (tree.length === 0) {
    return (
      <div className="text-center py-8 text-slate-500 text-sm">
        No folders yet. Create one to get started.
      </div>
    );
  }

  return <div className="space-y-0.5">{tree.map((folder) => renderFolder(folder, 0))}</div>;
}
