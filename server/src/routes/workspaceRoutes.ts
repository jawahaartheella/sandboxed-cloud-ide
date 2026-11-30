import { Router, Request, Response } from 'express';
import { Workspace } from '../models/Workspace';
import { FileNode } from '../models/FileNode';
import { Template } from '../models/Template';

export const workspaceRouter = Router();

workspaceRouter.get('/', async (req: Request, res: Response) => {
  try {
    const owner = (req.query.owner as string) || 'guest';
    const workspaces = await Workspace.find({ owner }).sort({ updatedAt: -1 });
    res.json({ success: true, data: workspaces });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Failed to fetch workspaces', error });
  }
});

workspaceRouter.post('/', async (req: Request, res: Response) => {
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
  try {
    const workspace = await Workspace.findById(req.params.id);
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
  try {
    const { files } = req.body;
    if (!Array.isArray(files)) {
      return res.status(400).json({ success: false, message: 'Files array is required' });
    }

    const workspace = await Workspace.findById(req.params.id);
    if (!workspace) {
      return res.status(404).json({ success: false, message: 'Workspace not found' });
    }

    await FileNode.deleteMany({ workspaceId: workspace._id });

    const newFiles = files.map((f: any) => ({
      workspaceId: workspace._id,
      name: f.name,
      path: f.path,
      type: f.type,
      content: f.content || '',
      language: f.language || 'plaintext',
      size: Buffer.byteLength(f.content || '', 'utf8'),
      isExpanded: Boolean(f.isExpanded),
    }));

    await FileNode.insertMany(newFiles);
    workspace.updatedAt = new Date();
    await workspace.save();

    res.json({ success: true, message: 'Workspace files synchronized successfully' });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Failed to sync workspace files', error });
  }
});

workspaceRouter.delete('/:id', async (req: Request, res: Response) => {
  try {
    const workspace = await Workspace.findByIdAndDelete(req.params.id);
    if (!workspace) {
      return res.status(404).json({ success: false, message: 'Workspace not found' });
    }

    await FileNode.deleteMany({ workspaceId: workspace._id });
    res.json({ success: true, message: 'Workspace deleted successfully' });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Failed to delete workspace', error });
  }
});
