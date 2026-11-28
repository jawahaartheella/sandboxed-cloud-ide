import express, { Request, Response } from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import { connectDB } from './config/db';
import { workspaceRouter } from './routes/workspaceRoutes';
import { templateRouter, seedTemplatesIfEmpty } from './routes/templateRoutes';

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
  });
});

app.use('/api/workspaces', workspaceRouter);
app.use('/api/templates', templateRouter);

async function startServer() {
  await connectDB();
  await seedTemplatesIfEmpty();

  app.listen(PORT, () => {
    console.log(`[Server] Cloud IDE Backend running on http://localhost:${PORT}`);
  });
}

startServer();
