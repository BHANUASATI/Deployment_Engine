# Direct Deployment Engine

> "Deploy your apps with a single click - no Docker required!"

## Project Overview

This is a lightweight deployment engine that deploys GitHub repositories directly to your local machine without Docker containers. Perfect for development, testing, and simple deployment scenarios.

### Flow:
1. User GitHub repo link deta hai
2. "Deploy" button click karta hai  
3. Backend repo clone karta hai
4. Direct deployment & server start
5. Live URL generate karta hai

## Architecture

```
project/
├── backend/          # Node.js + Express API
├── frontend/         # React Dashboard  
├── database/         # JSON file storage
├── deployments/       # Deployed project files
└── .gitignore        # Git ignore rules
```

## Features

- 🚀 **Direct File Deployment**: No Docker overhead, faster deployments
- 📁 **GitHub Integration**: Clone and deploy any GitHub repository
- 🔧 **Smart Project Detection**: Automatically detects Next.js, React, Node.js, and static sites
- 🌐 **Port Management**: Automatic port allocation and URL generation
- 📊 **Real-time Logs**: Live deployment logs and monitoring
- ⚡ **Zero Configuration**: Works out of the box
- 🔄 **Project Management**: Restart, stop, and delete deployments

## Tech Stack

- **Backend**: Node.js, Express, lowdb (JSON database)
- **Frontend**: React, TailwindCSS, Axios
- **Database**: JSON file-based storage (no SQL required)
- **Deployment**: Direct HTTP servers and process management

## Quick Start

### Prerequisites
- Node.js 16+ 
- Git
- npm

### Installation & Setup

1. **Clone the repository**
   ```bash
   git clone <repository-url>
   cd deployment-engine
   ```

2. **Install dependencies**
   ```bash
   # Backend
   cd backend
   npm install
   
   # Frontend  
   cd ../frontend
   npm install
   ```

3. **Start the services**
   ```bash
   # Terminal 1: Start Backend
   cd backend
   npm start &
   
   # Terminal 2: Start Frontend
   cd ../frontend  
   npm start &
   ```

4. **Access the application**
   - Frontend Dashboard: http://localhost:3000
   - Backend API: http://localhost:3001
   - Health Check: http://localhost:3001/health

## Usage

### Deploying a Project

1. **Open the dashboard**: Navigate to http://localhost:3000
2. **Enter repository URL**: Paste any GitHub repository URL
3. **Enter project name**: Give your deployment a name
4. **Click Deploy**: Watch real-time deployment logs
5. **Access your app**: Once deployed, access via the generated URL

### Project Types Supported

- **Next.js**: Automatic dependency installation and dev server startup
- **React**: Build and serve with static server
- **Node.js**: Direct server execution with fallback options
- **Static Sites**: Serve files directly with static HTTP server
- **Custom**: Attempts to run `npm start` or serves static files

## API Endpoints

- `POST /api/deploy` - Start new deployment
- `GET /api/projects` - List all deployments
- `GET /api/projects/:id/logs` - Get deployment logs
- `POST /api/projects/:id/restart` - Restart deployment
- `DELETE /api/projects/:id` - Stop/Delete deployment
- `GET /api/health` - Health check
