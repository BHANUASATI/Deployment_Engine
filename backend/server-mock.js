const express = require('express');
const cors = require('cors');
const { v4: uuidv4 } = require('uuid');
const sqlite3 = require('sqlite3').verbose();
const path = require('path');
const fs = require('fs').promises;
const { exec } = require('child_process');
const { promisify } = require('util');

const execAsync = promisify(exec);

const app = express();
const PORT = process.env.PORT || 3001;

// Middleware
app.use(cors());
app.use(express.json());

// Initialize Database
const dbPath = path.join(__dirname, '..', 'database', 'deployments.db');
const db = new sqlite3.Database(dbPath);

// Create tables
db.serialize(() => {
  db.run(`
    CREATE TABLE IF NOT EXISTS projects (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      repo_url TEXT NOT NULL,
      status TEXT DEFAULT 'pending',
      container_id TEXT,
      port INTEGER,
      url TEXT,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
    )
  `);

  db.run(`
    CREATE TABLE IF NOT EXISTS logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id TEXT,
      message TEXT,
      level TEXT DEFAULT 'info',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (project_id) REFERENCES projects (id)
    )
  `);
});

// Helper functions
function addLog(projectId, message, level = 'info') {
  db.run(
    'INSERT INTO logs (project_id, message, level) VALUES (?, ?, ?)',
    [projectId, message, level]
  );
}

async function getAvailablePort() {
  // Simple port allocation - starts from 4000
  const startPort = 4000;
  const maxPort = 5000;
  
  for (let port = startPort; port <= maxPort; port++) {
    try {
      await execAsync(`netstat -tuln | grep :${port}`);
      // Port is in use, try next
    } catch {
      // Port is available
      return port;
    }
  }
  throw new Error('No available ports found');
}

// Routes

// Get all projects
app.get('/api/projects', (req, res) => {
  db.all('SELECT * FROM projects ORDER BY created_at DESC', (err, rows) => {
    if (err) {
      res.status(500).json({ error: err.message });
      return;
    }
    res.json(rows);
  });
});

// Get project logs
app.get('/api/projects/:id/logs', (req, res) => {
  const { id } = req.params;
  db.all(
    'SELECT * FROM logs WHERE project_id = ? ORDER BY created_at DESC LIMIT 100',
    [id],
    (err, rows) => {
      if (err) {
        res.status(500).json({ error: err.message });
        return;
      }
      res.json(rows);
    }
  );
});

// Deploy new project
app.post('/api/deploy', async (req, res) => {
  const { repoUrl, projectName } = req.body;
  
  if (!repoUrl || !projectName) {
    return res.status(400).json({ error: 'repoUrl and projectName are required' });
  }

  const projectId = uuidv4();
  const projectPath = path.join('./deployments', projectId);

  try {
    // Insert project into database
    db.run(
      'INSERT INTO projects (id, name, repo_url, status) VALUES (?, ?, ?, ?)',
      [projectId, projectName, repoUrl, 'cloning'],
      function(err) {
        if (err) {
          return res.status(500).json({ error: err.message });
        }
        
        addLog(projectId, `Starting deployment for ${projectName}`);
        addLog(projectId, `Repository URL: ${repoUrl}`);
        
        // Start mock deployment process in background
        mockDeployProject(projectId, repoUrl, projectPath, projectName);
        
        res.json({ 
          message: 'Deployment started', 
          projectId,
          status: 'cloning'
        });
      }
    );
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Restart project
app.post('/api/projects/:id/restart', async (req, res) => {
  const { id } = req.params;
  
  try {
    const project = await new Promise((resolve, reject) => {
      db.get('SELECT * FROM projects WHERE id = ?', [id], (err, row) => {
        if (err) reject(err);
        else resolve(row);
      });
    });

    if (!project) {
      return res.status(404).json({ error: 'Project not found' });
    }

    addLog(id, 'Restarting project...');

    // Mock restart process
    await mockRestartProject(id, project.repo_url, project.name);

    res.json({ message: 'Project restart initiated' });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Stop/Delete project
app.delete('/api/projects/:id', async (req, res) => {
  const { id } = req.params;
  
  try {
    const project = await new Promise((resolve, reject) => {
      db.get('SELECT * FROM projects WHERE id = ?', [id], (err, row) => {
        if (err) reject(err);
        else resolve(row);
      });
    });

    if (!project) {
      return res.status(404).json({ error: 'Project not found' });
    }

    addLog(id, 'Stopping project...');

    // Mock stop process
    await mockStopProject(id);

    res.json({ message: 'Project stopped and deleted' });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Mock deployment function that simulates the process without Docker
async function mockDeployProject(projectId, repoUrl, projectPath, projectName) {
  try {
    // Update status
    db.run('UPDATE projects SET status = ? WHERE id = ?', ['cloning', projectId]);
    addLog(projectId, 'Cloning repository...');

    // Simulate cloning delay
    await new Promise(resolve => setTimeout(resolve, 2000));
    addLog(projectId, 'Repository cloned successfully');

    // Create project directory
    await fs.mkdir(projectPath, { recursive: true });

    // Check for Dockerfile
    const dockerfilePath = path.join(projectPath, 'Dockerfile');
    try {
      await fs.access(dockerfilePath);
      addLog(projectId, 'Dockerfile found');
    } catch {
      addLog(projectId, 'No Dockerfile found, creating default...', 'warning');
      
      // Create default Dockerfile for Node.js
      const defaultDockerfile = `FROM node:18-alpine
WORKDIR /app
COPY package*.json ./
RUN npm ci --only=production
COPY . .
EXPOSE 3000
CMD ["npm", "start"]`;
      
      await fs.writeFile(dockerfilePath, defaultDockerfile);
      addLog(projectId, 'Default Dockerfile created for Node.js');
    }

    // Update status to building
    db.run('UPDATE projects SET status = ? WHERE id = ?', ['building', projectId]);
    addLog(projectId, 'Building Docker image...');

    // Simulate build delay
    await new Promise(resolve => setTimeout(resolve, 3000));
    addLog(projectId, 'Docker image built successfully');

    // Get available port
    const port = await getAvailablePort();
    addLog(projectId, `Port allocated: ${port}`);

    // Update status to running
    db.run('UPDATE projects SET status = ? WHERE id = ?', ['running', projectId]);
    addLog(projectId, 'Starting container...');

    // Simulate container start delay
    await new Promise(resolve => setTimeout(resolve, 1000));
    addLog(projectId, 'Container started successfully');

    // Update database with container info
    const containerId = `mock-${projectId}`;
    const url = `http://localhost:${port}`;
    
    db.run(
      'UPDATE projects SET container_id = ?, port = ?, url = ?, status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
      [containerId, port, url, 'running', projectId]
    );

    addLog(projectId, `Deployment complete! App available at: ${url}`);
    addLog(projectId, 'Project is now live!');

  } catch (error) {
    addLog(projectId, `Deployment failed: ${error.message}`, 'error');
    db.run('UPDATE projects SET status = ? WHERE id = ?', ['failed', projectId]);
  }
}

// Mock restart function
async function mockRestartProject(projectId, repoUrl, projectName) {
  try {
    addLog(projectId, 'Stopping existing container...');
    await new Promise(resolve => setTimeout(resolve, 1000));
    
    addLog(projectId, 'Starting new container...');
    await new Promise(resolve => setTimeout(resolve, 2000));
    
    addLog(projectId, 'Project restarted successfully');
    
    // Update status
    db.run('UPDATE projects SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', ['running', projectId]);
    
  } catch (error) {
    addLog(projectId, `Restart failed: ${error.message}`, 'error');
    db.run('UPDATE projects SET status = ? WHERE id = ?', ['failed', projectId]);
  }
}

// Mock stop function
async function mockStopProject(projectId) {
  try {
    addLog(projectId, 'Stopping container...');
    await new Promise(resolve => setTimeout(resolve, 1000));
    
    addLog(projectId, 'Container stopped and removed');
    
    // Remove project directory
    const projectPath = path.join('./deployments', projectId);
    try {
      await fs.rmdir(projectPath, { recursive: true });
      addLog(projectId, 'Project files removed');
    } catch (error) {
      addLog(projectId, `Error removing files: ${error.message}`, 'error');
    }

    // Update status
    db.run('UPDATE projects SET status = ? WHERE id = ?', ['stopped', projectId]);

  } catch (error) {
    addLog(projectId, `Stop failed: ${error.message}`, 'error');
  }
}

// Health check
app.get('/health', (req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

app.listen(PORT, () => {
  console.log(`Deployment Engine Backend (Mock Mode) running on port ${PORT}`);
  console.log('Note: This is running in mock mode - no actual Docker containers will be created');
});
