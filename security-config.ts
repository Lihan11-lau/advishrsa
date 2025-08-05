// Security configuration for production deployment
export const SECURITY_CONFIG = {
  // Rate limiting
  RATE_LIMITS: {
    GENERAL: 100,        // General endpoints
    STRICT: 20,          // Sensitive endpoints (login, registration)
    ADMIN: 50,           // Admin endpoints
    FILE_UPLOAD: 5,      // File upload endpoints
    CHAT: 30,            // Chat endpoints
    SEARCH: 25           // Search endpoints
  },
  
  // Input validation
  LIMITS: {
    STRING_MAX: 10000,
    ARRAY_MAX: 100,
    FILE_SIZE: 10 * 1024 * 1024, // 10MB
    REQUEST_SIZE: '10mb',
    PASSWORD_MIN: 8,
    PASSWORD_MAX: 128,
    EMAIL_MAX: 255,
    NAME_MAX: 100,
    DESCRIPTION_MAX: 1000
  },
  
  // Database security
  DB_SECURITY: {
    TIMEOUT: 30000,      // 30 seconds
    MAX_CONNECTIONS: 20,
    IDLE_TIMEOUT: 10000, // 10 seconds
    SANITIZE_INPUTS: true,
    PREVENT_SQL_INJECTION: true
  },
  
  // Session security - Mobile app compatible
  SESSION: {
    TTL: 7 * 24 * 60 * 60 * 1000, // 1 week
    SECURE_COOKIE: process.env.NODE_ENV === 'production',
    HTTP_ONLY: true,
    SAME_SITE: 'lax' as const // Mobile app compatibility
  },
  
  // CORS configuration - Mobile app compatible
  CORS: {
    ORIGINS: [
      'http://localhost:3000',
      'http://localhost:5000',
      'https://localhost:3000',
      'https://localhost:5000'
    ],
    METHODS: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'],
    HEADERS: ['Content-Type', 'Authorization', 'X-Requested-With'],
    CREDENTIALS: true
  },
  
  // Security headers
  HEADERS: {
    CONTENT_TYPE_OPTIONS: 'nosniff',
    FRAME_OPTIONS: 'DENY',
    XSS_PROTECTION: '1; mode=block',
    REFERRER_POLICY: 'strict-origin-when-cross-origin',
    PERMISSIONS_POLICY: 'camera=(), microphone=(), geolocation=()'
  },
  
  // Content Security Policy
  CSP: {
    DEFAULT_SRC: ["'self'"],
    STYLE_SRC: ["'self'", "'unsafe-inline'"],
    SCRIPT_SRC: ["'self'", "'unsafe-inline'"],
    IMG_SRC: ["'self'", "data:", "https:"],
    CONNECT_SRC: ["'self'", "ws:", "wss:"],
    FONT_SRC: ["'self'"],
    OBJECT_SRC: ["'none'"],
    MEDIA_SRC: ["'self'"],
    FRAME_SRC: ["'none'"]
  },
  
  // Error handling
  ERROR_HANDLING: {
    EXPOSE_STACK_TRACE: process.env.NODE_ENV === 'development',
    LOG_ERRORS: true,
    RATE_LIMIT_ERRORS: true,
    SANITIZE_ERROR_MESSAGES: true
  },
  
  // Monitoring
  MONITORING: {
    LOG_REQUESTS: true,
    LOG_ERRORS: true,
    TRACK_PERFORMANCE: true,
    ALERT_THRESHOLDS: {
      ERROR_RATE: 0.05,      // 5% error rate
      RESPONSE_TIME: 5000,   // 5 seconds
      MEMORY_USAGE: 0.85     // 85% memory usage
    }
  }
};

// Environment-specific overrides
if (process.env.NODE_ENV === 'production') {
  SECURITY_CONFIG.RATE_LIMITS.GENERAL = 200;
  SECURITY_CONFIG.RATE_LIMITS.STRICT = 50;
  SECURITY_CONFIG.SESSION.SECURE_COOKIE = true;
  SECURITY_CONFIG.ERROR_HANDLING.EXPOSE_STACK_TRACE = false;
}

export default SECURITY_CONFIG;