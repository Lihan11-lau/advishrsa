import express, { type Request, Response, NextFunction } from "express";
import { registerRoutes } from "./routes";
// Calendly routes removed for production
import { setupVite, serveStatic, log } from "./vite";
import { securityHeaders, errorHandler, createRateLimit, healthCheck } from "./security";
import helmet from 'helmet';
import * as fs from 'fs';
import * as path from 'path';
import MOBILE_CONFIG from "./mobile-config";

// Load environment variables from .env file
const envPath = path.join(process.cwd(), '.env');
if (fs.existsSync(envPath)) {
  const envContent = fs.readFileSync(envPath, 'utf8');
  envContent.split('\n').forEach(line => {
    const [key, value] = line.split('=');
    if (key && value) {
      process.env[key.trim()] = value.trim();
    }
  });
  
}

// For production deployment, force production mode
if (process.env.REPLIT_DEPLOYMENT) {
  process.env.NODE_ENV = 'production';
  
}

const app = express();

// Security middleware - mobile app compatible
app.use(helmet({
  contentSecurityPolicy: {
    directives: MOBILE_CONFIG.SECURITY.CSP,
  },
  crossOriginEmbedderPolicy: false
}));
app.use(securityHeaders);
// Temporarily disable rate limiting for development
if (process.env.NODE_ENV === 'production') {
  app.use(createRateLimit());
}
// Body parsing with size limits - mobile app compatible
app.use(express.json({ limit: "10mb", strict: false }));
app.use(express.urlencoded({ extended: true, limit: "10mb" }));

app.use((req, res, next) => {
  const start = Date.now();
  const path = req.path;
  let capturedJsonResponse: Record<string, any> | undefined = undefined;

  const originalResJson = res.json;
  res.json = function (bodyJson, ...args) {
    capturedJsonResponse = bodyJson;
    return originalResJson.apply(res, [bodyJson, ...args]);
  };

  res.on("finish", () => {
    const duration = Date.now() - start;
    if (path.startsWith("/api")) {
      let logLine = `${req.method} ${path} ${res.statusCode} in ${duration}ms`;
      if (capturedJsonResponse) {
        logLine += ` :: ${JSON.stringify(capturedJsonResponse)}`;
      }

      if (logLine.length > 80) {
        logLine = logLine.slice(0, 79) + "…";
      }

      log(logLine);
    }
  });

  next();
});

(async () => {
  const server = await registerRoutes(app);

  // Calendly integration removed for 3-option booking system

  // Health check endpoint
  app.get('/health', healthCheck);
  app.get('/api/health', healthCheck);

  // Global error handler - must be last
  app.use(errorHandler);

  // importantly only setup vite in development and after
  // setting up all the other routes so the catch-all route
  // doesn't interfere with the other routes
  if (app.get("env") === "development") {
    await setupVite(app, server);
  } else {
    serveStatic(app);
  }

  // Mobile app compatible server configuration
  server.listen({
    port: MOBILE_CONFIG.SERVER.PORT,
    host: MOBILE_CONFIG.SERVER.HOST,
    reusePort: true,
  }, () => {
    log(`🚀 AdvisHR backend serving on port ${MOBILE_CONFIG.SERVER.PORT}`);
    log(`📱 Mobile app compatibility: ENABLED`);
    log(`🔒 Security level: ${MOBILE_CONFIG.IS_PRODUCTION ? 'PRODUCTION' : 'DEVELOPMENT'}`);


  });
})();
