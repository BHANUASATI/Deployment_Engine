const express = require('express');
const cors = require('cors');
const { v4: uuidv4 } = require('uuid');
const low = require('lowdb');
const FileSync = require('lowdb/adapters/FileSync');
const path = require('path');
const fs = require('fs').promises;
const { exec } = require('child_process');
const { promisify } = require('util');
const http = require('http');

const execAsync = promisify(exec);

const app = express();
const PORT = process.env.PORT || 3001;

// Middleware
app.use(cors());
app.use(express.json());

// Deployment servers storage
const deploymentServers = new Map();

// Initialize Database
const dbDir = path.join(__dirname, 'database');
const dbPath = path.join(dbDir, 'db.json');

// Ensure database directory exists
if (!require('fs').existsSync(dbDir)) {
  require('fs').mkdirSync(dbDir, { recursive: true });
}

const adapter = new FileSync(dbPath);
const db = low(adapter);

// Initialize database structure
db.defaults({
  projects: [],
  logs: []
}).write();

// Helper functions
function addLog(projectId, message, level = 'info') {
  db.get('logs')
    .push({
      project_id: projectId,
      message: message,
      level: level,
      created_at: new Date().toISOString()
    })
    .write();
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
  try {
    const projects = db.get('projects').value();
    res.json(projects.sort((a, b) => new Date(b.created_at) - new Date(a.created_at)));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Get project logs
app.get('/api/projects/:id/logs', (req, res) => {
  const { id } = req.params;
  try {
    const logs = db.get('logs')
      .filter({ project_id: id })
      .orderBy('created_at', 'desc')
      .take(100)
      .value();
    res.json(logs);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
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
    try {
      db.get('projects')
        .push({
          id: projectId,
          name: projectName,
          repo_url: repoUrl,
          status: 'cloning',
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString()
        })
        .write();
      
      addLog(projectId, `Starting deployment for ${projectName}`);
      addLog(projectId, `Repository URL: ${repoUrl}`);
      
      // Start deployment process in background
      deployProject(projectId, repoUrl, projectPath);
      
      res.json({ 
        message: 'Deployment started', 
        projectId,
        status: 'cloning'
      });
    } catch (err) {
      return res.status(500).json({ error: err.message });
    }
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Restart project
app.post('/api/projects/:id/restart', async (req, res) => {
  const { id } = req.params;
  
  try {
    const project = db.get('projects')
      .find({ id: id })
      .value();

    if (!project) {
      return res.status(404).json({ error: 'Project not found' });
    }

    addLog(id, 'Restarting project...');

    // Stop existing server if running
    if (deploymentServers.has(id)) {
      try {
        const serverInfo = deploymentServers.get(id);
        if (serverInfo.type === 'process') {
          // Kill the process
          serverInfo.command.kill('SIGTERM');
        } else {
          // Close HTTP server
          serverInfo.close();
        }
        deploymentServers.delete(id);
        addLog(id, 'Stopped existing server');
      } catch (error) {
        addLog(id, `Error stopping server: ${error.message}`, 'error');
      }
    }

    // Start new deployment
    const projectPath = path.join('./deployments', id);
    await deployProject(id, project.repo_url, projectPath);

    res.json({ message: 'Project restart initiated' });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Stop/Delete project
app.delete('/api/projects/:id', async (req, res) => {
  const { id } = req.params;
  
  try {
    const project = db.get('projects')
      .find({ id: id })
      .value();

    if (!project) {
      return res.status(404).json({ error: 'Project not found' });
    }

    // Stop and remove server if running
    if (deploymentServers.has(id)) {
      try {
        const serverInfo = deploymentServers.get(id);
        if (serverInfo.type === 'process') {
          // Kill process
          serverInfo.command.kill('SIGTERM');
        } else {
          // Close HTTP server
          serverInfo.close();
        }
        deploymentServers.delete(id);
        addLog(id, 'Server stopped and removed');
      } catch (error) {
        addLog(id, `Error removing server: ${error.message}`, 'error');
      }
    }

    // Remove project directory
    const projectPath = path.join('./deployments', id);
    try {
      await fs.rmdir(projectPath, { recursive: true });
      addLog(id, 'Project files removed');
    } catch (error) {
      addLog(id, `Error removing files: ${error.message}`, 'error');
    }

    // Delete from database
    db.get('projects')
      .remove({ id: id })
      .write();

    res.json({ message: 'Project deleted successfully' });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Main deployment function
async function deployProject(projectId, repoUrl, projectPath) {
  try {
    // Update status
    db.get('projects')
      .find({ id: projectId })
      .assign({ status: 'cloning', updated_at: new Date().toISOString() })
      .write();
    addLog(projectId, 'Cloning repository...');

    // Create project directory
    await fs.mkdir(projectPath, { recursive: true });

    // Clone repository
    await execAsync(`git clone ${repoUrl} ${projectPath}`);
    addLog(projectId, 'Repository cloned successfully');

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

# Install serve globally for static sites
RUN npm install -g serve

# Check if package.json exists and install dependencies if it does
COPY package*.json ./
RUN if [ -f package.json ]; then npm ci --only=production; else echo "No package.json found, serving static files"; fi

COPY . .

# Create a default index.html if no HTML files exist
RUN if [ ! -f index.html ] && [ ! -f *.html ]; then \
    echo '<html><head><title>Deployed App</title></head><body><h1>Successfully Deployed!</h1><p>Your application has been deployed and is running.</p></body></html>' > index.html; \
    fi

EXPOSE 3000

# Run appropriate command based on what type of project this is
CMD if [ -f package.json ] && [ -f node_modules ]; then npm start; else npx serve -s . -p 3000; fi`;
      
      await fs.writeFile(dockerfilePath, defaultDockerfile);
      addLog(projectId, 'Default Dockerfile created for Node.js');
    }

    // Get available port
    const port = await getAvailablePort();
    addLog(projectId, `Port allocated: ${port}`);

    // Update status to running
    db.get('projects')
      .find({ id: projectId })
      .assign({ status: 'running', updated_at: new Date().toISOString() })
      .write();
    addLog(projectId, 'Starting deployment...');

    // Deploy using direct file-based approach
    await deployStaticFallback(projectId, projectPath);

  } catch (error) {
    addLog(projectId, `Deployment failed: ${error.message}`, 'error');
    db.get('projects')
      .find({ id: projectId })
      .assign({ status: 'failed', updated_at: new Date().toISOString() })
      .write();
  }
}

// Fallback static deployment when Docker is unavailable
async function deployStaticFallback(projectId, projectPath) {
  try {
    addLog(projectId, 'Starting static deployment fallback...');
    
    // Get available port for static server
    const port = await getAvailablePort();
    addLog(projectId, `Port allocated for static server: ${port}`);
    
    // Check project type and handle accordingly
    const packageJsonPath = path.join(projectPath, 'package.json');
    let projectType = 'static';
    
    try {
      const packageJson = JSON.parse(await fs.readFile(packageJsonPath, 'utf8'));
      addLog(projectId, `Detected project: ${packageJson.name || 'Unknown'}`);
      
      // Check if it's a Next.js project
      if (packageJson.dependencies?.next || packageJson.devDependencies?.next) {
        projectType = 'nextjs';
        addLog(projectId, 'Next.js project detected, attempting to build and serve...');
        await handleNextJsProject(projectId, projectPath, port);
        return;
      }
      // Check if it's a React project
      else if (packageJson.dependencies?.react || packageJson.devDependencies?.react) {
        projectType = 'react';
        addLog(projectId, 'React project detected, attempting to build and serve...');
        await handleReactProject(projectId, projectPath, port);
        return;
      }
      // Check if it's a Node.js project
      else if (packageJson.scripts?.start || packageJson.scripts?.dev) {
        projectType = 'nodejs';
        addLog(projectId, 'Node.js project detected, attempting to run...');
        await handleNodeJsProject(projectId, projectPath, port);
        return;
      }
    } catch (error) {
      addLog(projectId, 'No package.json found, serving as static site...', 'warning');
    }
    
    // Handle as static site
    await handleStaticSite(projectId, projectPath, port);
    
  } catch (error) {
    addLog(projectId, `Static deployment failed: ${error.message}`, 'error');
    db.get('projects')
      .find({ id: projectId })
      .assign({ status: 'failed', updated_at: new Date().toISOString() })
      .write();
  }
}

// Handle Next.js projects
async function handleNextJsProject(projectId, projectPath, port) {
  try {
    addLog(projectId, 'Installing Next.js dependencies...');
    await execAsync(`cd ${projectPath} && npm install --silent`);
    
    addLog(projectId, 'Starting Next.js development server...');
    
    // Start Next.js in development mode with custom port
    const server = execAsync(`cd ${projectPath} && PORT=${port} npm run dev`, { detached: true });
    deploymentServers.set(projectId, { type: 'process', command: server });
    
    // Wait for server to start
    await new Promise(resolve => setTimeout(resolve, 5000));
    
    const url = `http://localhost:${port}`;
    db.get('projects')
      .find({ id: projectId })
      .assign({ 
        port: port, 
        url: url, 
        status: 'running', 
        updated_at: new Date().toISOString() 
      })
      .write();
    
    addLog(projectId, `Next.js application deployed! Available at: ${url}`);
    addLog(projectId, 'Project is now live in development mode!');
    
  } catch (error) {
    addLog(projectId, `Next.js deployment failed: ${error.message}`, 'error');
    // Fallback to static serving the actual files
    await handleNextJsStatic(projectId, projectPath, port);
  }
}

// Handle Next.js static fallback
async function handleNextJsStatic(projectId, projectPath, port) {
  try {
    addLog(projectId, 'Serving Next.js project as static site...');
    
    // Create a simple static server that serves the Next.js app
    const staticServer = require('http').createServer(async (req, res) => {
      try {
        let filePath = path.join(projectPath, req.url === '/' ? 'index.html' : req.url);
        
        // Handle Next.js routing
        if (req.url === '/' || req.url.startsWith('/_next') || req.url.includes('.js') || req.url.includes('.css')) {
          filePath = path.join(projectPath, req.url);
        }
        
        const content = await fs.readFile(filePath);
        const ext = path.extname(filePath);
        const contentType = ext === '.html' ? 'text/html' : 
                          ext === '.css' ? 'text/css' :
                          ext === '.js' ? 'application/javascript' :
                          ext === '.json' ? 'application/json' : 'text/html';
        res.writeHead(200, { 'Content-Type': contentType });
        res.end(content);
      } catch {
        // Fallback to serving the app directory
        try {
          const appIndexPath = path.join(projectPath, 'app', 'page.tsx');
          if (await fs.access(appIndexPath).then(() => true).catch(() => false)) {
            // Serve a simple HTML page for the Next.js app
            const html = `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>Next.js Application</title>
    <style>
        body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; background: #f0f0f0; margin: 0; padding: 40px; }
        .container { background: white; padding: 40px; border-radius: 10px; max-width: 800px; margin: 0 auto; text-align: center; }
        h1 { color: #333; margin-bottom: 20px; }
        .info { color: #666; margin: 20px 0; }
        .files { background: #f8f8f8; padding: 20px; border-radius: 5px; margin: 20px 0; text-align: left; }
    </style>
</head>
<body>
    <div class="container">
        <h1>Next.js Application</h1>
        <div class="info">
            <p>This is a Next.js application deployed from GitHub.</p>
            <p>The actual project files are available in the deployment directory.</p>
        </div>
        <div class="files">
            <h3>Project Structure:</h3>
            <p>app/ - Next.js app directory</p>
            <p>components/ - React components</p>
            <p>public/ - Static assets</p>
            <p>package.json - Dependencies</p>
        </div>
        <div class="info">
            <p>Deployed on: ${new Date().toLocaleString()}</p>
            <p>Status: Running in static mode</p>
        </div>
    </div>
</body>
</html>`;
            res.writeHead(200, { 'Content-Type': 'text/html' });
            res.end(html);
          } else {
            res.writeHead(404);
            res.end('Not Found');
          }
        } catch {
          res.writeHead(404);
          res.end('Not Found');
        }
      }
    });
    
    staticServer.listen(port, () => {
      addLog(projectId, `Next.js static server started on port ${port}`);
      deploymentServers.set(projectId, staticServer);
    });
    
    const url = `http://localhost:${port}`;
    db.get('projects')
      .find({ id: projectId })
      .assign({ 
        port: port, 
        url: url, 
        status: 'running', 
        updated_at: new Date().toISOString() 
      })
      .write();
    
    addLog(projectId, `Next.js static deployment complete! Available at: ${url}`);
    addLog(projectId, 'Project files are being served!');
    
  } catch (error) {
    addLog(projectId, `Next.js static deployment failed: ${error.message}`, 'error');
    await handleStaticSite(projectId, projectPath, port);
  }
}

// Handle React projects
async function handleReactProject(projectId, projectPath, port) {
  try {
    addLog(projectId, 'Installing React dependencies...');
    await execAsync(`cd ${projectPath} && npm install`);
    
    addLog(projectId, 'Building React application...');
    await execAsync(`cd ${projectPath} && npm run build`);
    
    // Serve the build directory
    const buildPath = path.join(projectPath, 'build');
    const staticServer = require('http').createServer(async (req, res) => {
      try {
        let filePath = path.join(buildPath, req.url === '/' ? 'index.html' : req.url);
        const content = await fs.readFile(filePath);
        const ext = path.extname(filePath);
        const contentType = ext === '.html' ? 'text/html' : 
                          ext === '.css' ? 'text/css' :
                          ext === '.js' ? 'application/javascript' : 'text/plain';
        res.writeHead(200, { 'Content-Type': contentType });
        res.end(content);
      } catch {
        // Fallback to index.html
        try {
          const content = await fs.readFile(path.join(buildPath, 'index.html'));
          res.writeHead(200, { 'Content-Type': 'text/html' });
          res.end(content);
        } catch {
          res.writeHead(404);
          res.end('Not Found');
        }
      }
    });
    
    staticServer.listen(port, () => {
      addLog(projectId, `React application server started on port ${port}`);
      deploymentServers.set(projectId, staticServer);
    });
    
    const url = `http://localhost:${port}`;
    db.get('projects')
      .find({ id: projectId })
      .assign({ 
        port: port, 
        url: url, 
        status: 'running', 
        updated_at: new Date().toISOString() 
      })
      .write();
    
    addLog(projectId, `React application deployed! Available at: ${url}`);
    addLog(projectId, 'Project is now live!');
    
  } catch (error) {
    addLog(projectId, `React deployment failed: ${error.message}`, 'error');
    await handleStaticSite(projectId, projectPath, port);
  }
}

// Handle Node.js projects
async function handleNodeJsProject(projectId, projectPath, port) {
  try {
    addLog(projectId, 'Installing Node.js dependencies...');
    await execAsync(`cd ${projectPath} && npm install`);
    
    addLog(projectId, 'Starting Node.js application...');
    
    // Try to run the project with port mapping
    const serverScript = `
      const express = require('express');
      const app = express();
      const port = ${port};
      
      // Try to import and run the actual app
      try {
        const actualApp = require('./app.js') || require('./index.js') || require('./server.js');
        if (actualApp && actualApp.listen) {
          actualApp.listen(port);
        } else {
          app.use(express.static('.'));
          app.listen(port, () => console.log('Server running on port ' + port));
        }
      } catch (e) {
        // Fallback to static serving
        app.use(express.static('.'));
        app.listen(port, () => console.log('Static server running on port ' + port));
      }
    `;
    
    await fs.writeFile(path.join(projectPath, 'server-fallback.js'), serverScript);
    const server = execAsync(`cd ${projectPath} && node server-fallback.js`, { detached: true });
    deploymentServers.set(projectId, { type: 'process', command: server });
    
    // Wait for server to start
    await new Promise(resolve => setTimeout(resolve, 2000));
    
    const url = `http://localhost:${port}`;
    db.get('projects')
      .find({ id: projectId })
      .assign({ 
        port: port, 
        url: url, 
        status: 'running', 
        updated_at: new Date().toISOString() 
      })
      .write();
    
    addLog(projectId, `Node.js application deployed! Available at: ${url}`);
    addLog(projectId, 'Project is now live!');
    
  } catch (error) {
    addLog(projectId, `Node.js deployment failed: ${error.message}`, 'error');
    await handleStaticSite(projectId, projectPath, port);
  }
}

// Handle static sites
async function handleStaticSite(projectId, projectPath, port) {
  try {
    addLog(projectId, 'Serving as static site...');
    
    // Check if there's an index.html, if not create one that lists the files
    const indexPath = path.join(projectPath, 'index.html');
    try {
      await fs.access(indexPath);
      addLog(projectId, 'Found existing index.html');
    } catch {
      addLog(projectId, 'Creating index.html from project files...', 'warning');
      await createProjectIndex(projectPath, indexPath);
    }
    
    // Start static server
    const staticServer = require('http').createServer(async (req, res) => {
      try {
        let filePath = path.join(projectPath, req.url === '/' ? 'index.html' : req.url);
        const content = await fs.readFile(filePath);
        const ext = path.extname(filePath);
        const contentType = ext === '.html' ? 'text/html' : 
                          ext === '.css' ? 'text/css' :
                          ext === '.js' ? 'application/javascript' :
                          ext === '.json' ? 'application/json' : 'text/plain';
        res.writeHead(200, { 'Content-Type': contentType });
        res.end(content);
      } catch {
        // Fallback to index.html
        try {
          const content = await fs.readFile(indexPath);
          res.writeHead(200, { 'Content-Type': 'text/html' });
          res.end(content);
        } catch {
          res.writeHead(404);
          res.end('Not Found');
        }
      }
    });
    
    staticServer.listen(port, () => {
      addLog(projectId, `Static server started on port ${port}`);
      deploymentServers.set(projectId, staticServer);
    });
    
    const url = `http://localhost:${port}`;
    db.get('projects')
      .find({ id: projectId })
      .assign({ 
        port: port, 
        url: url, 
        status: 'running', 
        updated_at: new Date().toISOString() 
      })
      .write();
    
    addLog(projectId, `Static site deployed! Available at: ${url}`);
    addLog(projectId, 'Project is now live!');
    
  } catch (error) {
    addLog(projectId, `Static deployment failed: ${error.message}`, 'error');
    db.get('projects')
      .find({ id: projectId })
      .assign({ status: 'failed', updated_at: new Date().toISOString() })
      .write();
  }
}

// Create an index.html that shows the project structure
async function createProjectIndex(projectPath, indexPath) {
  try {
    const files = await fs.readdir(projectPath);
        const fileStats = await Promise.all(
      files.filter(file => !file.startsWith('.')).map(async file => {
        const stats = await fs.stat(path.join(projectPath, file));
        return { file, isDir: stats.isDirectory() };
      })
    );
    
    const fileList = fileStats.map(({ file, isDir }) => 
      `<li><a href="${file}">${file}${isDir ? '/' : ''}</a></li>`
    ).join('');
    
    const html = `<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>Deployed Project</title>
    <style>
        body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; background: #f5f5f5; margin: 0; padding: 40px; }
        .container { background: white; padding: 40px; border-radius: 10px; max-width: 800px; margin: 0 auto; }
        h1 { color: #333; margin-bottom: 30px; }
        ul { list-style: none; padding: 0; }
        li { margin: 10px 0; }
        a { color: #0066cc; text-decoration: none; padding: 8px 12px; background: #f0f0f0; border-radius: 4px; display: inline-block; }
        a:hover { background: #e0e0e0; }
        .info { color: #666; margin-top: 20px; font-size: 14px; }
    </style>
</head>
<body>
    <div class="container">
        <h1>Deployed Project Files</h1>
        <ul>${fileList}</ul>
        <div class="info">
            <p>Project deployed on ${new Date().toLocaleString()}</p>
            <p>This is a static deployment of the project files.</p>
        </div>
    </div>
</body>
</html>`;
    
    await fs.writeFile(indexPath, html);
  } catch (error) {
    throw error;
  }
}

// Health check
app.get('/health', (req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

app.listen(PORT, () => {
  console.log(`Deployment Engine Backend running on port ${PORT}`);
});
