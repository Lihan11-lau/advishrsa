import { Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import { body, validationResult } from 'express-validator';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';

// Security constants
const SECURITY_CONSTANTS = {
  MAX_STRING_LENGTH: 10000,
  MAX_ARRAY_LENGTH: 100,
  MAX_FILE_SIZE: 10 * 1024 * 1024, // 10MB
  RATE_LIMIT_WINDOW: 15 * 60 * 1000, // 15 minutes
  RATE_LIMIT_MAX: 100, // max requests per window
  STRICT_RATE_LIMIT_MAX: 20, // for sensitive endpoints
  MAX_REQUEST_SIZE: 10 * 1024 * 1024, // 10MB in bytes
  ALLOWED_ORIGINS: [
    // Mobile app compatible origins - no platform dependencies
    'https://localhost:3000',
    'https://localhost:5000',
    'http://localhost:3000',
    'http://localhost:5000'
  ]
};

// Input sanitization schemas
const sanitizeString = (str: string): string => {
  if (!str || typeof str !== 'string') return '';
  
  // Remove potentially dangerous characters
  return str
    .replace(/[<>]/g, '') // Remove HTML tags
    .replace(/javascript:/gi, '') // Remove javascript: protocol
    .replace(/data:/gi, '') // Remove data: protocol (except for approved image uploads)
    .replace(/vbscript:/gi, '') // Remove vbscript: protocol
    .replace(/onload=/gi, '') // Remove onload events
    .replace(/onerror=/gi, '') // Remove onerror events
    .replace(/onclick=/gi, '') // Remove onclick events
    .slice(0, SECURITY_CONSTANTS.MAX_STRING_LENGTH); // Limit length
};

const sanitizeObject = (obj: any): any => {
  if (!obj || typeof obj !== 'object') return obj;
  
  if (Array.isArray(obj)) {
    return obj.slice(0, SECURITY_CONSTANTS.MAX_ARRAY_LENGTH).map(sanitizeObject);
  }
  
  const sanitized: any = {};
  for (const [key, value] of Object.entries(obj)) {
    if (typeof value === 'string') {
      sanitized[key] = sanitizeString(value);
    } else if (typeof value === 'object' && value !== null) {
      sanitized[key] = sanitizeObject(value);
    } else {
      sanitized[key] = value;
    }
  }
  
  return sanitized;
};

// Rate limiting middleware
export const createRateLimit = (maxRequests: number = SECURITY_CONSTANTS.RATE_LIMIT_MAX) => {
  return rateLimit({
    windowMs: SECURITY_CONSTANTS.RATE_LIMIT_WINDOW,
    max: maxRequests,
    message: {
      error: 'Too many requests from this IP, please try again later.',
      retryAfter: Math.ceil(SECURITY_CONSTANTS.RATE_LIMIT_WINDOW / 1000)
    },
    standardHeaders: true,
    legacyHeaders: false,
    skip: (req) => {
      // Skip rate limiting for health checks
      return req.path === '/health' || req.path === '/api/health';
    }
  });
};

// Strict rate limiting for sensitive endpoints
export const strictRateLimit = createRateLimit(SECURITY_CONSTANTS.STRICT_RATE_LIMIT_MAX);

// Input validation middleware
export const validateInput = (schema: z.ZodSchema) => {
  return (req: Request, res: Response, next: NextFunction) => {
    try {
      // Sanitize input before validation
      req.body = sanitizeObject(req.body);
      req.query = sanitizeObject(req.query);
      req.params = sanitizeObject(req.params);
      
      // Validate with Zod schema
      const validated = schema.parse(req.body);
      req.body = validated;
      
      next();
    } catch (error) {
      if (error instanceof z.ZodError) {
        return res.status(400).json({
          error: 'Invalid input',
          details: error.errors.map(err => ({
            field: err.path.join('.'),
            message: err.message
          }))
        });
      }
      
      return res.status(400).json({
        error: 'Invalid request format'
      });
    }
  };
};

// Security headers middleware
export const securityHeaders = (req: Request, res: Response, next: NextFunction) => {
  // Set security headers
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('X-XSS-Protection', '1; mode=block');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  
  // Remove server information
  res.removeHeader('X-Powered-By');
  res.removeHeader('Server');
  
  // CORS headers
  const origin = req.headers.origin;
  if (origin && SECURITY_CONSTANTS.ALLOWED_ORIGINS.some(allowed => 
    allowed === origin || (allowed.includes('*') && origin.includes(allowed.replace('*', '')))
  )) {
    res.setHeader('Access-Control-Allow-Origin', origin);
  }
  
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, PATCH, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Access-Control-Allow-Credentials', 'true');
  
  next();
};

// Error handling middleware
export const errorHandler = (err: any, req: Request, res: Response, next: NextFunction) => {
  // Log error details for debugging (but don't expose to client)
  console.error('Security Error:', {
    timestamp: new Date().toISOString(),
    method: req.method,
    path: req.path,
    ip: req.ip,
    userAgent: req.get('User-Agent'),
    error: err.message,
    stack: process.env.NODE_ENV === 'development' ? err.stack : undefined
  });
  
  // Don't expose internal error details in production
  const isDevelopment = process.env.NODE_ENV === 'development';
  const status = err.status || err.statusCode || 500;
  
  let message: string;
  switch (status) {
    case 400:
      message = 'Bad Request';
      break;
    case 401:
      message = 'Unauthorized';
      break;
    case 403:
      message = 'Forbidden';
      break;
    case 404:
      message = 'Not Found';
      break;
    case 429:
      message = 'Too Many Requests';
      break;
    case 500:
    default:
      message = 'Internal Server Error';
      break;
  }
  
  const errorResponse: any = {
    error: message,
    timestamp: new Date().toISOString(),
    path: req.path
  };
  
  // Only include detailed error info in development
  if (isDevelopment) {
    errorResponse.details = err.message;
    errorResponse.stack = err.stack;
  }
  
  res.status(status).json(errorResponse);
};

// Request size limiting handled by express.json() middleware

// Database query protection
export const sanitizeDbQuery = (query: any): any => {
  if (typeof query === 'string') {
    // Remove SQL injection patterns
    return query
      .replace(/['";]/g, '') // Remove quotes and semicolons
      .replace(/--/g, '') // Remove SQL comments
      .replace(/\/\*/g, '') // Remove block comments
      .replace(/\*\//g, '') // Remove block comments
      .replace(/\bUNION\b/gi, '') // Remove UNION statements
      .replace(/\bSELECT\b/gi, '') // Remove SELECT statements
      .replace(/\bINSERT\b/gi, '') // Remove INSERT statements
      .replace(/\bUPDATE\b/gi, '') // Remove UPDATE statements
      .replace(/\bDELETE\b/gi, '') // Remove DELETE statements
      .replace(/\bDROP\b/gi, '') // Remove DROP statements
      .replace(/\bCREATE\b/gi, '') // Remove CREATE statements
      .replace(/\bALTER\b/gi, '') // Remove ALTER statements
      .slice(0, SECURITY_CONSTANTS.MAX_STRING_LENGTH);
  }
  
  if (typeof query === 'object' && query !== null) {
    const sanitized: any = {};
    for (const [key, value] of Object.entries(query)) {
      sanitized[key] = sanitizeDbQuery(value);
    }
    return sanitized;
  }
  
  return query;
};

// Authentication validation middleware
export const validateAuthToken = (req: Request, res: Response, next: NextFunction) => {
  try {
    // Check for session-based auth
    if (req.session && req.session.userId) {
      // Validate session structure
      if (typeof req.session.userId !== 'string' || 
          !req.session.userRole || 
          !['user', 'admin', 'consultant'].includes(req.session.userRole)) {
        return res.status(401).json({ error: 'Invalid session' });
      }
      return next();
    }
    
    // Check for token-based auth
    if (req.user && req.user.claims) {
      if (!req.user.claims.sub || typeof req.user.claims.sub !== 'string') {
        return res.status(401).json({ error: 'Invalid token' });
      }
      return next();
    }
    
    return res.status(401).json({ error: 'Authentication required' });
  } catch (error) {
    return res.status(401).json({ error: 'Authentication failed' });
  }
};

// Health check endpoint
export const healthCheck = (req: Request, res: Response) => {
  res.json({
    status: 'healthy',
    timestamp: new Date().toISOString(),
    uptime: process.uptime(),
    memory: process.memoryUsage(),
    environment: process.env.NODE_ENV || 'development'
  });
};

// Schema validation helpers
export const commonSchemas = {
  pagination: z.object({
    page: z.number().min(1).max(1000).optional(),
    limit: z.number().min(1).max(100).optional()
  }),
  
  userProfile: z.object({
    firstName: z.string().min(1).max(100),
    lastName: z.string().min(1).max(100),
    email: z.string().email().max(255),
    companyName: z.string().max(255).optional(),
    industry: z.string().max(100).optional(),
    cellphone: z.string().max(20).optional()
  }),
  
  chatMessage: z.object({
    content: z.string().min(1).max(10000),
    sessionId: z.string().uuid(),
    messageType: z.enum(['text', 'image', 'document']).optional()
  }),
  
  booking: z.object({
    date: z.string().datetime(),
    consultantId: z.string().uuid(),
    duration: z.number().min(15).max(480), // 15 minutes to 8 hours
    description: z.string().max(1000).optional()
  })
};

export { SECURITY_CONSTANTS };