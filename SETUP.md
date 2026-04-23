# Setup Guide - One-Command Deployment Engine

## Prerequisites

1. **Docker** - Install from [docker.com](https://docker.com)
2. **Docker Compose** - Usually comes with Docker
3. **Git** - For repository cloning

## Quick Start (5 minutes)

### 1. Clone & Setup
```bash
# Navigate to project directory
cd DockerProject

# Make setup script executable (if on Linux/Mac)
chmod +x setup.sh

# Run setup script
./setup.sh
```

### 2. Start the Engine
```bash
# Start all services
docker-compose up -d

# Check status
docker-compose ps
```

### 3. Access Dashboard
- **Frontend**: http://localhost:3000
- **Backend API**: http://localhost:3001
- **Main Entry**: http://localhost (Nginx)

## Manual Setup (if setup.sh fails)

### 1. Install Dependencies
```bash
# Backend dependencies
cd backend
npm install

# Frontend dependencies
cd ../frontend
npm install
cd ..
```

### 2. Create Directories
```bash
mkdir -p deployments database
```

### 3. Start Services
```bash
# Start everything
docker-compose up -d

# Build images (if needed)
docker-compose build
```

## Usage

### Deploy Your First App

1. **Open Dashboard**: http://localhost:3000
2. **Fill Form**:
   - Project Name: "My Test App"
   - GitHub URL: `https://github.com/username/repo`
3. **Click "Deploy Project"**
4. **Watch Logs** in real-time
5. **Access App** when status shows "running"

### Supported Project Types

**Node.js Projects** (Auto-detected):
- package.json present
- Default Dockerfile created automatically
- Port 3000 exposed

**Custom Projects**:
- Add your own `Dockerfile`
- Expose port 3000
- Follow standard Docker conventions

### Example Projects to Test

```bash
# Simple Node.js app
https://github.com/vercel/next.js/tree/canary/examples/hello-world

# Express server
https://github.com/expressjs/express

# React app (needs build step)
https://github.com/facebook/create-react-app
```

## API Endpoints

| Method | Endpoint | Description |
|--------|----------|-------------|
| POST | `/api/deploy` | Start new deployment |
| GET | `/api/projects` | List all projects |
| GET | `/api/projects/:id/logs` | Get project logs |
| POST | `/api/projects/:id/restart` | Restart project |
| DELETE | `/api/projects/:id` | Stop/Delete project |

## Troubleshooting

### Common Issues

1. **Port Already in Use**
   ```bash
   # Check what's using port 3000-5000
   netstat -tuln | grep :300
   
   # Stop conflicting services
   docker-compose down
   ```

2. **Docker Permission Error**
   ```bash
   # Add user to docker group (Linux/Mac)
   sudo usermod -aG docker $USER
   
   # Restart terminal
   ```

3. **Build Failures**
   ```bash
   # Check logs
   docker-compose logs backend
   
   # Rebuild
   docker-compose build --no-cache
   ```

4. **Git Clone Issues**
   - Make sure repo is public
   - Check URL format: `https://github.com/user/repo`
   - No trailing `.git` needed but works

### Reset Everything

```bash
# Stop all services
docker-compose down

# Remove all data (WARNING: deletes all deployed apps)
sudo rm -rf deployments database

# Restart fresh
docker-compose up -d
```

## Architecture Details

### Directory Structure
```
DockerProject/
  backend/           # Node.js API server
  frontend/          # React dashboard  
  database/          # SQLite database
  deployments/       # Cloned repos (auto-created)
  nginx/            # Reverse proxy config
  docker-compose.yml # All services definition
```

### What Happens When You Deploy?

1. **Git Clone**: Repository cloned to `deployments/{project-id}/`
2. **Dockerfile Check**: Looks for existing Dockerfile
3. **Build**: Creates Docker image `project-{id}`
4. **Port Allocation**: Finds free port (4000-5000 range)
5. **Container Start**: Runs container with mapped port
6. **URL Generation**: Creates `http://localhost:{port}`
7. **Status Update**: Updates database with running status

### Security Notes

- **Sandboxed**: Each app runs in isolated Docker container
- **Port Limits**: Apps only get ports 4000-5000
- **No Root**: Containers run as non-root user (when possible)
- **Resource Limits**: Can add memory/CPU limits in docker-compose

## Production Deployment

### Environment Variables
```bash
# .env file
NODE_ENV=production
DATABASE_URL=postgresql://user:pass@host:5432/db
DOMAIN=yourdomain.com
SSL_CERT_PATH=/etc/ssl/certs
```

### SSL Setup
```bash
# Add to nginx/nginx.conf
listen 443 ssl;
ssl_certificate /path/to/cert.pem;
ssl_certificate_key /path/to/key.pem;
```

### Scaling
- Add multiple backend instances
- Use external database (PostgreSQL)
- Add load balancer
- Implement user authentication

## Support

**Check Logs First**:
```bash
# Backend logs
docker-compose logs backend

# Frontend logs  
docker-compose logs frontend

# All logs
docker-compose logs
```

**Common Debug Commands**:
```bash
# Check running containers
docker ps

# Check container details
docker inspect [container-id]

# Access container shell
docker exec -it [container-id] sh
```

---

**Remember**: This is a mini Heroku/Render clone. Start simple, then add features as needed!
