import { Router, Request, Response } from 'express';
import { Template } from '../models/Template';

export const templateRouter = Router();

const DEFAULT_TEMPLATES = [
  {
    name: 'Node.js TypeScript',
    slug: 'nodejs-ts',
    description: 'TypeScript environment with Node 20 runtime and ts-node',
    dockerImage: 'node:20-alpine',
    defaultRunCommand: 'npm start',
    defaultFiles: [
      {
        name: 'index.ts',
        path: '/src/index.ts',
        type: 'file',
        language: 'typescript',
        content: `console.log("Hello from Sandboxed Node.js!");\n`,
      },
      {
        name: 'package.json',
        path: '/package.json',
        type: 'file',
        language: 'json',
        content: `{\n  "name": "sandbox-app",\n  "scripts": { "start": "ts-node src/index.ts" }\n}\n`,
      },
    ],
  },
  {
    name: 'Python 3',
    slug: 'python3',
    description: 'Python 3.11 isolated execution environment',
    dockerImage: 'python:3.11-alpine',
    defaultRunCommand: 'python main.py',
    defaultFiles: [
      {
        name: 'main.py',
        path: '/main.py',
        type: 'file',
        language: 'python',
        content: `print("Hello from Sandboxed Python!")\n`,
      },
    ],
  },
];

export async function seedTemplatesIfEmpty(): Promise<void> {
  try {
    const count = await Template.countDocuments();
    if (count === 0) {
      await Template.insertMany(DEFAULT_TEMPLATES);
      console.log('[Database] Seeded default environment templates');
    }
  } catch (err) {
    console.error('[Database] Template seed check failed:', err);
  }
}

templateRouter.get('/', async (_req: Request, res: Response) => {
  try {
    const templates = await Template.find().sort({ name: 1 });
    res.json({ success: true, data: templates });
  } catch (error) {
    res.status(500).json({ success: false, message: 'Failed to fetch templates', error });
  }
});
