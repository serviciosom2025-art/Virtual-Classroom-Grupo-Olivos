"use client";

import { useEffect, useState, useCallback } from "react";
import { createClient } from "@/lib/supabase/client";
import { useAuth } from "@/lib/auth-context";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Field, FieldLabel } from "@/components/ui/field";
import { Spinner } from "@/components/ui/spinner";
import { FolderTree } from "@/components/folders/folder-tree";
import { isSupportedDocumentLink, normalizeDocumentLinkInput } from "@/lib/cloud-document-links";
import { FileViewer } from "@/components/viewers/file-viewer";
import {
  FolderPlus,
  Upload,
  Trash2,
  Edit2,
  MoreHorizontal,
  Link2,
  Users,
  Lock,
  X,
  ListOrdered,
  FileSpreadsheet,
  PanelLeftClose,
  PanelLeft,
  GraduationCap,
  Pencil,
} from "lucide-react";
import { FolderPermissionsDialog } from "@/components/folders/folder-permissions-dialog";
import { TeacherPermissionsDialog } from "@/components/folders/teacher-permissions-dialog";
import { FileOrderManager } from "@/components/folders/file-order-manager";
import { FolderOrderManager } from "@/components/folders/folder-order-manager";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { Folder, FileItem } from "@/lib/types";

export default function FoldersPage() {
  const { user } = useAuth();
  const [folders, setFolders] = useState<Folder[]>([]);
  const [files, setFiles] = useState<FileItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedFolderId, setSelectedFolderId] = useState<string | null>(null);
  const [selectedFile, setSelectedFile] = useState<FileItem | null>(null);
  const [expandedFolders, setExpandedFolders] = useState<Set<string>>(new Set());

  // Dialog states
  const [createFolderOpen, setCreateFolderOpen] = useState(false);
  const [uploadFileOpen, setUploadFileOpen] = useState(false);
  const [editFolderOpen, setEditFolderOpen] = useState(false);
  const [externalLinkOpen, setExternalLinkOpen] = useState(false);
  const [permissionsDialogOpen, setPermissionsDialogOpen] = useState(false);
  const [teacherPermissionsDialogOpen, setTeacherPermissionsDialogOpen] = useState(false);
  const [fileOrderDialogOpen, setFileOrderDialogOpen] = useState(false);
  const [folderOrderDialogOpen, setFolderOrderDialogOpen] = useState(false);
  const [folderOrderParentId, setFolderOrderParentId] = useState<string | null>(null);
  const [formLoading, setFormLoading] = useState(false);

  // Form states
  const [newFolderName, setNewFolderName] = useState("");
  const [editFolderName, setEditFolderName] = useState("");
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [uploadFileType, setUploadFileType] = useState<string>("video");
  
  // External link states
  const [externalLinkName, setExternalLinkName] = useState("");
  const [externalLinkUrl, setExternalLinkUrl] = useState("");
  
  // Document link states (Google Drive PDFs/PPTs)
  const [documentLinkOpen, setDocumentLinkOpen] = useState(false);
  const [documentLinkName, setDocumentLinkName] = useState("");
  const [documentLinkUrl, setDocumentLinkUrl] = useState("");

  // External classroom link states
  const [classroomLinkOpen, setClassroomLinkOpen] = useState(false);
  const [classroomLinkName, setClassroomLinkName] = useState("");
  const [classroomLinkUrl, setClassroomLinkUrl] = useState("");
  
  // Rename file dialog state
  const [renameFileOpen, setRenameFileOpen] = useState(false);
  const [renameFileName, setRenameFileName] = useState("");
  
  // Folder panel collapse state
  const [folderPanelCollapsed, setFolderPanelCollapsed] = useState(false);

  const supabase = createClient();

  const fetchData = useCallback(async () => {
    try {
      const [foldersRes, filesRes] = await Promise.all([
        supabase.from("folders").select("*").order("position", { ascending: true, nullsFirst: false }).order("name"),
        supabase.from("files").select("*").order("position, name"),
      ]);

      setFolders(foldersRes.data || []);
      setFiles(filesRes.data || []);
    } catch (error) {
      console.error("Error fetching data:", error);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const handleCreateFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    setFormLoading(true);

    const { error } = await supabase.from("folders").insert({
      name: newFolderName,
      parent_id: selectedFolderId,
      created_by: user.id,
    });

    if (!error) {
      setNewFolderName("");
      setCreateFolderOpen(false);
      fetchData();
    }
    setFormLoading(false);
  };

  const handleEditFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedFolderId) return;
    setFormLoading(true);

    const { error } = await supabase
      .from("folders")
      .update({ name: editFolderName })
      .eq("id", selectedFolderId);

    if (!error) {
      setEditFolderName("");
      setEditFolderOpen(false);
      fetchData();
    }
    setFormLoading(false);
  };

  const handleDeleteFolder = async () => {
    if (!selectedFolderId) return;
    if (!confirm("Are you sure? This will delete all contents inside this folder.")) return;

    const { error } = await supabase
      .from("folders")
      .delete()
      .eq("id", selectedFolderId);

    if (!error) {
      setSelectedFolderId(null);
      fetchData();
    }
  };

  const handleUploadFile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!uploadFile || !selectedFolderId || !user) return;
    setFormLoading(true);

    try {
      // Generate unique filename
      const fileName = `${Date.now()}-${uploadFile.name.replace(/[^a-zA-Z0-9.-]/g, '_')}`;
      
      // Upload to Supabase Storage with upsert option
      const { data: uploadData, error: uploadError } = await supabase.storage
        .from("course-materials")
        .upload(fileName, uploadFile, {
          cacheControl: '3600',
          upsert: false
        });

      if (uploadError) {
        console.error("Storage upload error:", uploadError);
        throw new Error(uploadError.message || "Failed to upload to storage");
      }

      // Get public URL
      const { data: urlData } = supabase.storage
        .from("course-materials")
        .getPublicUrl(uploadData.path);

      // Save file record to database
      const { error: fileError } = await supabase.from("files").insert({
        name: uploadFile.name,
        type: uploadFileType,
        file_url: urlData.publicUrl,
        folder_id: selectedFolderId,
        uploaded_by: user.id,
        file_size: uploadFile.size,
      });

      if (fileError) {
        console.error("Database insert error:", fileError);
        throw new Error(fileError.message || "Failed to save file record");
      }

      setUploadFile(null);
      setUploadFileOpen(false);
      fetchData();
    } catch (error: any) {
      console.error("Upload error:", error);
      alert("Failed to upload file: " + (error.message || "Unknown error"));
    }
    setFormLoading(false);
  };

  const handleAddExternalLink = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!externalLinkName.trim() || !externalLinkUrl.trim() || !selectedFolderId || !user) return;

    // Validate URL is from Google Drive or OneDrive
    const isGoogleDrive = externalLinkUrl.includes("drive.google.com");
    const isOneDrive = externalLinkUrl.includes("onedrive.live.com") ||
                       externalLinkUrl.includes("onedrive.com") ||
                       externalLinkUrl.includes("1drv.ms") ||
                       externalLinkUrl.includes("sharepoint.com");

    if (!isGoogleDrive && !isOneDrive) {
      alert("Please enter a valid Google Drive or OneDrive link");
      return;
    }

    setFormLoading(true);

    const { error } = await supabase.from("files").insert({
      name: externalLinkName,
      type: "external_video",
      file_url: "",
      external_url: externalLinkUrl,
      is_external: true,
      folder_id: selectedFolderId,
      uploaded_by: user.id,
      file_size: 0,
    });

    if (!error) {
      setExternalLinkName("");
      setExternalLinkUrl("");
      setExternalLinkOpen(false);
      fetchData();
    } else {
      alert("Failed to add external link: " + error.message);
    }
    setFormLoading(false);
  };

  const handleAddClassroomLink = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!classroomLinkName.trim() || !classroomLinkUrl.trim() || !selectedFolderId || !user) return;

    try {
      const parsedUrl = new URL(classroomLinkUrl.trim());
      if (parsedUrl.protocol !== "https:") throw new Error("invalid protocol");
    } catch {
      alert("Please enter a valid HTTPS link");
      return;
    }

    setFormLoading(true);
    const { error } = await supabase.from("files").insert({
      name: classroomLinkName.trim(),
      type: "external_link",
      file_url: "",
      external_url: classroomLinkUrl.trim(),
      is_external: true,
      folder_id: selectedFolderId,
      uploaded_by: user.id,
      file_size: 0,
    });

    if (!error) {
      setClassroomLinkName("");
      setClassroomLinkUrl("");
      setClassroomLinkOpen(false);
      fetchData();
    } else {
      alert("Failed to add external link: " + error.message);
    }
    setFormLoading(false);
  };

  const handleAddDocumentLink = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!documentLinkName.trim() || !documentLinkUrl.trim() || !selectedFolderId || !user) return;

    // Document links support Google Drive, Google Docs, Apps Script web apps, and OneDrive/SharePoint.
    const normalizedLink = normalizeDocumentLinkInput(documentLinkUrl);

    if (!isSupportedDocumentLink(normalizedLink)) {
      alert("Please enter a valid Google Drive or OneDrive document link");
      return;
    }

    setFormLoading(true);

    const { error } = await supabase.from("files").insert({
      name: documentLinkName,
      type: "google_drive_document",
      file_url: "",
      external_url: normalizedLink,
      is_external: true,
      folder_id: selectedFolderId,
      uploaded_by: user.id,
      file_size: 0,
    });

    if (!error) {
      setDocumentLinkName("");
      setDocumentLinkUrl("");
      setDocumentLinkOpen(false);
      fetchData();
    } else {
      alert("Failed to add document link: " + error.message);
    }
    setFormLoading(false);
  };

  const handleDeleteFile = async (fileId: string) => {
    if (formLoading) return;
    if (!confirm("Are you sure you want to delete this file?")) return;

    setFormLoading(true);
    try {
      const { error } = await supabase.from("files").delete().eq("id", fileId);

      if (!error) {
        setSelectedFile(null);
        await fetchData();
      }
    } finally {
      setFormLoading(false);
    }
  };

  const handleRenameFile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedFile || !renameFileName.trim()) return;
    setFormLoading(true);

    const { error } = await supabase
      .from("files")
      .update({ name: renameFileName.trim() })
      .eq("id", selectedFile.id);

    if (!error) {
      setRenameFileName("");
      setRenameFileOpen(false);
      // Update the selected file with new name
      setSelectedFile({ ...selectedFile, name: renameFileName.trim() });
      fetchData();
    }
    setFormLoading(false);
  };

  const openRenameFileDialog = () => {
    if (selectedFile) {
      setRenameFileName(selectedFile.name);
      setRenameFileOpen(true);
    }
  };

  const toggleFolder = (folderId: string) => {
    setExpandedFolders((prev) => {
      const newSet = new Set(prev);
      if (newSet.has(folderId)) {
        newSet.delete(folderId);
      } else {
        newSet.add(folderId);
      }
      return newSet;
    });
  };

  const selectedFolderData = folders.find((f) => f.id === selectedFolderId);

  return (
    <div className="h-[calc(100vh-8rem)] flex gap-6">
      {/* Sidebar - Folder Tree */}
      {!folderPanelCollapsed ? (
        <Card className="w-80 flex-shrink-0 bg-white shadow-sm flex flex-col">
          <CardHeader className="pb-3 border-b flex-shrink-0">
            <div className="flex items-center justify-between">
              <CardTitle className="text-lg">Course Materials</CardTitle>
              <div className="flex items-center gap-1">
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    setFolderOrderParentId(null);
                    setFolderOrderDialogOpen(true);
                  }}
                  title="Sort main folders"
                  aria-label="Sort main folders"
                >
                  <ListOrdered className="w-4 h-4" />
                </Button>
                <Dialog open={createFolderOpen} onOpenChange={setCreateFolderOpen}>
              <DialogTrigger asChild>
                <Button size="sm" variant="ghost">
                  <FolderPlus className="w-4 h-4" />
                </Button>
              </DialogTrigger>
              <DialogContent>
                <DialogHeader>
                  <DialogTitle>Create Folder</DialogTitle>
                  <DialogDescription>
                    {selectedFolderId
                      ? `Creating inside: ${selectedFolderData?.name}`
                      : "Creating at root level"}
                  </DialogDescription>
                </DialogHeader>
                <form onSubmit={handleCreateFolder} className="space-y-4 mt-4">
                  <Field>
                    <FieldLabel>Folder Name</FieldLabel>
                    <Input
                      value={newFolderName}
                      onChange={(e) => setNewFolderName(e.target.value)}
                      placeholder="e.g., Week 1"
                      required
                    />
                  </Field>
                  <div className="flex justify-end gap-2">
                    <Button type="button" variant="outline" onClick={() => setCreateFolderOpen(false)}>
                      Cancel
                    </Button>
                    <Button type="submit" disabled={formLoading} className="bg-blue-600 hover:bg-blue-700">
                      {formLoading && <Spinner className="w-4 h-4 mr-2" />}
                      Create
                    </Button>
                  </div>
                </form>
              </DialogContent>
                </Dialog>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setFolderPanelCollapsed(true)}
                  title="Collapse folder panel"
                >
                  <PanelLeftClose className="w-4 h-4" />
                </Button>
              </div>
            </div>
          </CardHeader>
          <CardContent className="flex-1 overflow-auto p-3">
            {loading ? (
              <div className="flex justify-center py-8">
                <Spinner className="w-6 h-6 text-blue-600" />
              </div>
            ) : (
              <FolderTree
                folders={folders}
                files={files}
                selectedFolderId={selectedFolderId}
                selectedFileId={selectedFile?.id || null}
                onSelectFolder={setSelectedFolderId}
                onSelectFile={setSelectedFile}
                expandedFolders={expandedFolders}
                onToggleFolder={toggleFolder}
                onReorderSubfolders={(folder) => {
                  setFolderOrderParentId(folder.id);
                  setFolderOrderDialogOpen(true);
                }}
              />
            )}
          </CardContent>
        </Card>
      ) : (
        <Card className="w-12 flex-shrink-0 bg-white shadow-sm">
          <CardContent className="p-2">
            <Button
              variant="ghost"
              size="icon"
              onClick={() => setFolderPanelCollapsed(false)}
              title="Show folder panel"
            >
              <PanelLeft className="w-4 h-4" />
            </Button>
          </CardContent>
        </Card>
      )}

      {/* Main Content */}
      <div className="flex-1 flex flex-col">
        {/* Toolbar */}
        <Card className="bg-white shadow-sm mb-4">
          <CardContent className="py-3 px-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                {selectedFolderId && (
                  <>
                    <Dialog open={classroomLinkOpen} onOpenChange={setClassroomLinkOpen}>
            <DialogTrigger asChild>
              <Button size="sm" variant="outline">
                <Link2 className="w-4 h-4 mr-2" />
                Add External Link
              </Button>
            </DialogTrigger>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>Add External Link</DialogTitle>
                <DialogDescription>Display a web app in the classroom and open it in another window.</DialogDescription>
              </DialogHeader>
              <form onSubmit={handleAddClassroomLink} className="space-y-4 mt-4">
                <Field>
                  <FieldLabel>Link Name</FieldLabel>
                  <Input value={classroomLinkName} onChange={(e) => setClassroomLinkName(e.target.value)} placeholder="Enter a name for this link" required />
                </Field>
                <Field>
                  <FieldLabel>Web Link</FieldLabel>
                  <Input value={classroomLinkUrl} onChange={(e) => setClassroomLinkUrl(e.target.value)} placeholder="https://..." required />
                </Field>
                <div className="flex justify-end gap-2">
                  <Button type="button" variant="outline" onClick={() => setClassroomLinkOpen(false)}>Cancel</Button>
                  <Button type="submit" disabled={formLoading}>{formLoading ? "Adding..." : "Add External Link"}</Button>
                </div>
              </form>
            </DialogContent>
          </Dialog>

          <Dialog open={documentLinkOpen} onOpenChange={setDocumentLinkOpen}>
                      <DialogTrigger asChild>
                        <Button size="sm" variant="outline">
                          <FileSpreadsheet className="w-4 h-4 mr-2" />
                          Add Document Link
                        </Button>
                      </DialogTrigger>
                      <DialogContent>
                        <DialogHeader>
                          <DialogTitle>Add Document Link</DialogTitle>
                          <DialogDescription>
                            Add a PDF or PowerPoint from Google Drive or OneDrive to: {selectedFolderData?.name}
                          </DialogDescription>
                        </DialogHeader>
                        <form onSubmit={handleAddDocumentLink} className="space-y-4 mt-4">
                          <Field>
                            <FieldLabel>Document Name</FieldLabel>
                            <Input
                              value={documentLinkName}
                              onChange={(e) => setDocumentLinkName(e.target.value)}
                              placeholder="Enter a name for this document"
                              required
                            />
                          </Field>
                          <Field>
                            <FieldLabel>Document Link</FieldLabel>
                            <Input
                              value={documentLinkUrl}
                              onChange={(e) => setDocumentLinkUrl(e.target.value)}
                              placeholder="Paste Google Drive or OneDrive sharing link"
                              required
                            />
                            <p className="text-xs text-muted-foreground mt-1">
                              Supports: Google Drive (PDFs, PowerPoints, Docs, Slides) and OneDrive/SharePoint (PDFs, PowerPoints)
                            </p>
                          </Field>
                          <div className="bg-muted/50 p-3 rounded-lg">
                            <p className="text-sm font-medium mb-2">How to get the link:</p>
                            <ul className="text-xs text-muted-foreground space-y-1">
                              <li>1. Open your file in Google Drive or OneDrive</li>
                              <li>2. Click Share and set access to "Anyone with the link can view"</li>
                              <li>3. Click "Copy link" and paste it here</li>
                              <li>4. OneDrive/SharePoint: if the link does not load, use Share → Embed and paste the embed link or iframe code</li>
                            </ul>
                          </div>
                          <div className="flex justify-end gap-2">
                            <Button type="button" variant="outline" onClick={() => setDocumentLinkOpen(false)}>
                              Cancel
                            </Button>
                            <Button type="submit" disabled={formLoading} className="bg-blue-600 hover:bg-blue-700">
                              {formLoading && <Spinner className="w-4 h-4 mr-2" />}
                              Add Document
                            </Button>
                          </div>
                        </form>
                      </DialogContent>
                    </Dialog>

                    <Dialog open={externalLinkOpen} onOpenChange={setExternalLinkOpen}>
                      <DialogTrigger asChild>
                        <Button size="sm" variant="outline">
                          <Link2 className="w-4 h-4 mr-2" />
                          Add Video Link
                        </Button>
                      </DialogTrigger>
                      <DialogContent>
                        <DialogHeader>
                          <DialogTitle>Add External Video Link</DialogTitle>
                          <DialogDescription>
                            Add a video from Google Drive or OneDrive to: {selectedFolderData?.name}
                          </DialogDescription>
                        </DialogHeader>
                        <form onSubmit={handleAddExternalLink} className="space-y-4 mt-4">
                          <Field>
                            <FieldLabel>Video Name</FieldLabel>
                            <Input
                              value={externalLinkName}
                              onChange={(e) => setExternalLinkName(e.target.value)}
                              placeholder="Enter a name for this video"
                              required
                            />
                          </Field>
                          <Field>
                            <FieldLabel>Video Link</FieldLabel>
                            <Input
                              value={externalLinkUrl}
                              onChange={(e) => setExternalLinkUrl(e.target.value)}
                              placeholder="Paste Google Drive or OneDrive link"
                              required
                            />
                            <p className="text-xs text-muted-foreground mt-1">
                              Supported: Google Drive sharing links, OneDrive/SharePoint links
                            </p>
                          </Field>
                          <div className="bg-muted/50 p-3 rounded-lg">
                            <p className="text-sm font-medium mb-2">How to get the link:</p>
                            <ul className="text-xs text-muted-foreground space-y-1">
                              <li><strong>Google Drive:</strong> Right-click → Share → Copy link</li>
                              <li><strong>OneDrive:</strong> Right-click → Share → Copy link</li>
                            </ul>
                          </div>
                          <div className="flex justify-end gap-2">
                            <Button type="button" variant="outline" onClick={() => setExternalLinkOpen(false)}>
                              Cancel
                            </Button>
                            <Button type="submit" disabled={formLoading} className="bg-blue-600 hover:bg-blue-700">
                              {formLoading && <Spinner className="w-4 h-4 mr-2" />}
                              Add Video Link
                            </Button>
                          </div>
                        </form>
                      </DialogContent>
                    </Dialog>

                    <Dialog open={uploadFileOpen} onOpenChange={setUploadFileOpen}>
                      <DialogTrigger asChild>
                        <Button size="sm" className="bg-blue-600 hover:bg-blue-700">
                          <Upload className="w-4 h-4 mr-2" />
                          Upload File
                        </Button>
                      </DialogTrigger>
                      <DialogContent>
                        <DialogHeader>
                          <DialogTitle>Upload File</DialogTitle>
                          <DialogDescription>
                            Upload to: {selectedFolderData?.name}
                          </DialogDescription>
                        </DialogHeader>
                        <form onSubmit={handleUploadFile} className="space-y-4 mt-4">
                          <Field>
                            <FieldLabel>File Type</FieldLabel>
                            <Select value={uploadFileType} onValueChange={setUploadFileType}>
                              <SelectTrigger>
                                <SelectValue />
                              </SelectTrigger>
                              <SelectContent>
                                <SelectItem value="video">Video</SelectItem>
                                <SelectItem value="pdf">PDF</SelectItem>
                                <SelectItem value="powerpoint">PowerPoint</SelectItem>
                              </SelectContent>
                            </Select>
                          </Field>
                          <Field>
                            <FieldLabel>File</FieldLabel>
                            <Input
                              type="file"
                              accept={
                                uploadFileType === "video"
                                  ? "video/*"
                                  : uploadFileType === "pdf"
                                  ? ".pdf"
                                  : ".ppt,.pptx"
                              }
                              onChange={(e) => setUploadFile(e.target.files?.[0] || null)}
                              required
                            />
                          </Field>
                          <div className="flex justify-end gap-2">
                            <Button type="button" variant="outline" onClick={() => setUploadFileOpen(false)}>
                              Cancel
                            </Button>
                            <Button type="submit" disabled={formLoading} className="bg-blue-600 hover:bg-blue-700">
                              {formLoading && <Spinner className="w-4 h-4 mr-2" />}
                              Upload
                            </Button>
                          </div>
                        </form>
                      </DialogContent>
                    </Dialog>

                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button size="sm" variant="outline">
                          <MoreHorizontal className="w-4 h-4" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent>
                        <DropdownMenuItem
                          onClick={() => {
                            setEditFolderName(selectedFolderData?.name || "");
                            setEditFolderOpen(true);
                          }}
                        >
                          <Edit2 className="w-4 h-4 mr-2" />
                          Rename Folder
                        </DropdownMenuItem>
<DropdownMenuItem onClick={() => setPermissionsDialogOpen(true)}>
                          <Users className="w-4 h-4 mr-2" />
                          Student Access
                          {selectedFolderData?.is_restricted && (
                            <Lock className="w-3 h-3 ml-2 text-amber-500" />
                          )}
                        </DropdownMenuItem>
                        <DropdownMenuItem onClick={() => setTeacherPermissionsDialogOpen(true)}>
                          <GraduationCap className="w-4 h-4 mr-2" />
                          Teacher Access
                        </DropdownMenuItem>
                        <DropdownMenuItem onClick={() => setFileOrderDialogOpen(true)}>
                          <ListOrdered className="w-4 h-4 mr-2" />
                          File Order
                          {selectedFolderData?.sequential_order && (
                            <Lock className="w-3 h-3 ml-2 text-amber-500" />
                          )}
                        </DropdownMenuItem>
                        <DropdownMenuItem onClick={handleDeleteFolder} className="text-red-600">
                          <Trash2 className="w-4 h-4 mr-2" />
                          Delete Folder
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </>
                )}
              </div>
              {selectedFile && (
                <div className="flex gap-2">
                  <Button size="sm" variant="outline" onClick={openRenameFileDialog}>
                    <Pencil className="w-4 h-4 mr-2" />
                    Rename File
                  </Button>
                  <Button size="sm" variant="destructive" onClick={() => handleDeleteFile(selectedFile.id)}>
                    <Trash2 className="w-4 h-4 mr-2" />
                    Delete File
                  </Button>
                </div>
              )}
            </div>
          </CardContent>
        </Card>

        {/* Edit Folder Dialog */}
        <Dialog open={editFolderOpen} onOpenChange={setEditFolderOpen}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Rename Folder</DialogTitle>
            </DialogHeader>
            <form onSubmit={handleEditFolder} className="space-y-4 mt-4">
              <Field>
                <FieldLabel>Folder Name</FieldLabel>
                <Input
                  value={editFolderName}
                  onChange={(e) => setEditFolderName(e.target.value)}
                  required
                />
              </Field>
              <div className="flex justify-end gap-2">
                <Button type="button" variant="outline" onClick={() => setEditFolderOpen(false)}>
                  Cancel
                </Button>
                <Button type="submit" disabled={formLoading} className="bg-blue-600 hover:bg-blue-700">
                  {formLoading && <Spinner className="w-4 h-4 mr-2" />}
                  Save
                </Button>
              </div>
            </form>
          </DialogContent>
        </Dialog>

        {/* Rename File Dialog */}
        <Dialog open={renameFileOpen} onOpenChange={setRenameFileOpen}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Rename File</DialogTitle>
              <DialogDescription>
                Enter a new name for this file.
              </DialogDescription>
            </DialogHeader>
            <form onSubmit={handleRenameFile} className="space-y-4 mt-4">
              <Field>
                <FieldLabel>File Name</FieldLabel>
                <Input
                  value={renameFileName}
                  onChange={(e) => setRenameFileName(e.target.value)}
                  placeholder="Enter file name"
                  required
                />
              </Field>
              <div className="flex justify-end gap-2">
                <Button type="button" variant="outline" onClick={() => setRenameFileOpen(false)}>
                  Cancel
                </Button>
                <Button type="submit" disabled={formLoading || !renameFileName.trim()} className="bg-blue-600 hover:bg-blue-700">
                  {formLoading && <Spinner className="w-4 h-4 mr-2" />}
                  Rename
                </Button>
              </div>
            </form>
          </DialogContent>
        </Dialog>

        {/* File Viewer */}
        <Card className="flex-1 bg-white shadow-sm overflow-hidden flex flex-col">
          {selectedFile && (
            <div className="flex items-center justify-between px-4 py-2 border-b bg-muted/30 flex-shrink-0">
              <div>
                <span className="font-medium text-sm">File Preview</span>
                <p className="text-xs text-muted-foreground truncate">{selectedFile.name}</p>
              </div>
              <Button
                variant="ghost"
                size="icon"
                className="h-8 w-8 flex-shrink-0"
                onClick={() => setSelectedFile(null)}
              >
                <X className="h-4 w-4" />
              </Button>
            </div>
          )}
          <CardContent className="flex-1 h-full p-0 overflow-hidden">
            {selectedFile ? (
              <FileViewer file={selectedFile} />
            ) : (
              <div className="h-full flex items-center justify-center text-slate-500">
                <div className="text-center">
                  <p className="text-lg font-medium">No file selected</p>
                  <p className="text-sm">Select a file from the folder tree to view it</p>
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Folder Permissions Dialog (Students) */}
      {selectedFolderId && selectedFolderData && (
        <FolderPermissionsDialog
          open={permissionsDialogOpen}
          onOpenChange={setPermissionsDialogOpen}
          folderId={selectedFolderId}
          folderName={selectedFolderData.name}
          isRestricted={selectedFolderData.is_restricted || false}
          onSave={fetchData}
        />
      )}

      {/* Teacher Permissions Dialog */}
      {selectedFolderId && selectedFolderData && (
        <TeacherPermissionsDialog
          open={teacherPermissionsDialogOpen}
          onOpenChange={setTeacherPermissionsDialogOpen}
          folderId={selectedFolderId}
          folderName={selectedFolderData.name}
          isTeacherRestricted={selectedFolderData.is_teacher_restricted || false}
          onSave={fetchData}
        />
      )}

      <FolderOrderManager
        open={folderOrderDialogOpen}
        onOpenChange={setFolderOrderDialogOpen}
        folders={
          folderOrderParentId
            ? folders.filter((folder) => folder.parent_id === folderOrderParentId)
            : folders.filter((folder) => folder.parent_id === null)
        }
        parentId={folderOrderParentId}
        parentName={folders.find((folder) => folder.id === folderOrderParentId)?.name}
        onSave={fetchData}
      />

  {/* File Order Manager Dialog */}
  {selectedFolderId && selectedFolderData && (
        <FileOrderManager
          open={fileOrderDialogOpen}
          onOpenChange={setFileOrderDialogOpen}
          folderId={selectedFolderId}
          folderName={selectedFolderData.name}
          files={files.filter(f => f.folder_id === selectedFolderId)}
          sequentialOrder={selectedFolderData.sequential_order || false}
          onSave={fetchData}
        />
      )}
    </div>
  );
}
