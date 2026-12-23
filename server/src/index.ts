import http from 'http';
import express, { Request, Response } from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import { connectDB } from './config/db';
import { workspaceRouter } from './routes/workspaceRoutes';
import { templateRouter, seedTemplatesIfEmpty } from './routes/templateRoutes';
import { containerRouter } from './routes/containerRoutes';
import { runnerRouter } from './routes/runnerRoutes';
import { containerManager } from './services/containerManager';
import { ptyManager } from './services/ptyManager';
import { createTerminalWebSocketServer } from './websockets/terminalGateway';
import { createLspWebSocketServer } from './websockets/lspGateway';
import { createCollabWebSocketServer, getActiveCollabRoomCount } from './websockets/collabGateway';

dotenv.config();

const app = express();
const PORT = process.env.PORT || 5000;

app.use(cors());
app.use(express.json({ limit: '5mb' }));

app.get('/api/health', (_req: Request, res: Response) => {
  res.json({
    status: 'ok',
    timestamp: new Date().toISOString(),
    service: 'sandboxed-cloud-ide-server',
    dockerAvailable: containerManager.isAvailable(),
    activeTerminalSessions: ptyManager.getActiveCount(),
    activeCollabRooms: getActiveCollabRoomCount(),
  });
});

app.use('/api/workspaces', workspaceRouter);
app.use('/api/templates', templateRouter);
app.use('/api/containers', containerRouter);
app.use('/api/runner', runnerRouter);

async function startServer() {
  const dbConnected = await connectDB();
  if (dbConnected) {
    await seedTemplatesIfEmpty();
  }
  await containerManager.initialize();

  const server = http.createServer(app);
  const terminalWss = createTerminalWebSocketServer();
  const lspWss = createLspWebSocketServer();
  const collabWss = createCollabWebSocketServer();

  server.on('upgrade', (request, socket, head) => {
    const pathname = new URL(request.url || '/', 'http://localhost').pathname;

    if (pathname === '/ws/terminal') {
      terminalWss.handleUpgrade(request, socket, head, (ws) => {
        terminalWss.emit('connection', ws, request);
      });
    } else if (pathname === '/ws/lsp') {
      lspWss.handleUpgrade(request, socket, head, (ws) => {
        lspWss.emit('connection', ws, request);
      });
    } else if (pathname === '/ws/collab') {
      collabWss.handleUpgrade(request, socket, head, (ws) => {
        collabWss.emit('connection', ws, request);
      });
    } else {
      socket.destroy();
    }
  });

  server.listen(PORT, () => {
    console.log(`[Server] Cloud IDE Backend running on http://localhost:${PORT}`);
  });

  const shutdown = () => {
    ptyManager.cleanupAll();
    server.close(() => process.exit(0));
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

startServer();
