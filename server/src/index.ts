import express, { Request, Response } from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import { connectDB } from './config/db';
import { workspaceRouter } from './routes/workspaceRoutes';
import { templateRouter, seedTemplatesIfEmpty } from './routes/templateRoutes';
import { containerRouter } from './routes/containerRoutes';
import { containerManager } from './services/containerManager';

dotenv.config();

const app = express();
const PORT = process.env.PORT || 5000;

app.use(cors());
app.use(express.json());

app.get('/api/health', (_req: Request, res: Response) => {
  res.json({
    status: 'ok',
    timestamp: new Date().toISOString(),
    service: 'sandboxed-cloud-ide-server',
    dockerAvailable: containerManager.isAvailable(),
  });
});

app.use('/api/workspaces', workspaceRouter);
app.use('/api/templates', templateRouter);
app.use('/api/containers', containerRouter);

async function startServer() {
  await connectDB();
  await seedTemplatesIfEmpty();
  await containerManager.initialize();

  app.listen(PORT, () => {
    console.log(`[Server] Cloud IDE Backend running on http://localhost:${PORT}`);
  });
}

startServer();
