import { Router, Request, Response } from 'express';
import mongoose from 'mongoose';
import { Workspace } from '../models/Workspace';
import { FileNode } from '../models/FileNode';
import { Template } from '../models/Template';

export const workspaceRouter = Router();

interface IncomingTreeNode {
  name: string;
  path: string;
  type: 'file' | 'folder';
  content?: string;
  language?: string;
  isExpanded?: boolean;
  children?: IncomingTreeNode[];
}

function isDbConnected(): boolean {
  return mongoose.connection.readyState === 1;
}

function flattenFileTree(nodes: IncomingTreeNode[], workspaceId: mongoose.Types.ObjectId) {
  const result: Array<{
    workspaceId: mongoose.Types.ObjectId;
    name: string;
    path: string;
    type: 'file' | 'folder';
    content: string;
    language: string;
    size: number;
    isExpanded: boolean;
  }> = [];

  const walk = (items: IncomingTreeNode[]) => {
    for (const item of items) {
      const content = item.content || '';
      result.push({
        workspaceId,
        name: item.name,
        path: item.path,
        type: item.type,
        content,
        language: item.language || 'plaintext',
        size: Buffer.byteLength(content, 'utf8'),
        isExpanded: Boolean(item.isExpanded),
      });
      if (Array.isArray(item.children) && item.children.length > 0) {
        walk(item.children);
      }
    }
  };

  walk(nodes);
  return result;
}

workspaceRouter.get('/', async (req: Request, res: Response) => {
  if (!isDbConnected()) {
    return res.status(503).json({ success: false, message: 'Database unavailable' });
  }

  try {
    const owner = (req.query.owner as string) || 'guest';
    const workspaces = await Workspace.find({ owner }).sort({ updatedAt: -1 });
    res.json({ success: true, data: workspaces });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Failed to fetch workspaces', error });
  }
});

workspaceRouter.post('/', async (req: Request, res: Response) => {
  if (!isDbConnected()) {
    return res.status(503).json({ success: false, message: 'Database unavailable' });
  }

  try {
    const { name, description, owner = 'guest', templateSlug } = req.body;

    if (!name) {
      return res.status(400).json({ success: false, message: 'Workspace name is required' });
    }

    let template = null;
    if (templateSlug) {
      template = await Template.findOne({ slug: templateSlug });
    }

    const workspace = await Workspace.create({
      name,
      description,
      owner,
      templateId: template?._id,
    });

    if (template && template.defaultFiles.length > 0) {
      const filesToInsert = template.defaultFiles.map((f) => ({
        workspaceId: workspace._id,
        name: f.name,
        path: f.path,
        type: f.type,
        content: f.content || '',
        language: f.language || 'plaintext',
        size: Buffer.byteLength(f.content || '', 'utf8'),
      }));
      await FileNode.insertMany(filesToInsert);
    }

    res.status(201).json({ success: true, data: workspace });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Failed to create workspace', error });
  }
});

workspaceRouter.get('/:id', async (req: Request, res: Response) => {
  if (!isDbConnected()) {
    return res.status(503).json({ success: false, message: 'Database unavailable' });
  }

  const workspaceId = String(req.params.id);
  if (!mongoose.Types.ObjectId.isValid(workspaceId)) {
    return res.status(400).json({ success: false, message: 'Invalid workspace ID' });
  }

  try {
    const workspace = await Workspace.findById(workspaceId);
    if (!workspace) {
      return res.status(404).json({ success: false, message: 'Workspace not found' });
    }

    const files = await FileNode.find({ workspaceId: workspace._id }).sort({ path: 1 });
    res.json({ success: true, data: { workspace, files } });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Failed to fetch workspace', error });
  }
});

workspaceRouter.put('/:id/files', async (req: Request, res: Response) => {
  if (!isDbConnected()) {
    return res.status(503).json({ success: false, message: 'Database unavailable' });
  }

  const workspaceId = String(req.params.id);
  if (!mongoose.Types.ObjectId.isValid(workspaceId)) {
    return res.status(400).json({ success: false, message: 'Invalid workspace ID' });
  }

  try {
    const { files } = req.body;
    if (!Array.isArray(files)) {
      return res.status(400).json({ success: false, message: 'Files array is required' });
    }

    const workspace = await Workspace.findById(workspaceId);
    if (!workspace) {
      return res.status(404).json({ success: false, message: 'Workspace not found' });
    }

    await FileNode.deleteMany({ workspaceId: workspace._id });

    const flatFiles = flattenFileTree(files, workspace._id);
    if (flatFiles.length > 0) {
      await FileNode.insertMany(flatFiles);
    }

    workspace.updatedAt = new Date();
    await workspace.save();

    res.json({ success: true, message: 'Workspace files synchronized successfully' });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Failed to sync workspace files', error });
  }
});

workspaceRouter.delete('/:id', async (req: Request, res: Response) => {
  if (!isDbConnected()) {
    return res.status(503).json({ success: false, message: 'Database unavailable' });
  }

  const workspaceId = String(req.params.id);
  if (!mongoose.Types.ObjectId.isValid(workspaceId)) {
    return res.status(400).json({ success: false, message: 'Invalid workspace ID' });
  }

  try {
    const workspace = await Workspace.findByIdAndDelete(workspaceId);
    if (!workspace) {
      return res.status(404).json({ success: false, message: 'Workspace not found' });
    }

    await FileNode.deleteMany({ workspaceId: workspace._id });
    res.json({ success: true, message: 'Workspace deleted successfully' });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Failed to delete workspace', error });
  }
});
