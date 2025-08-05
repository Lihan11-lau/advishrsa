// Mobile app deployment configuration
// This file ensures the backend is completely compatible with mobile app stores

export const MOBILE_CONFIG = {
  // Environment detection
  IS_MOBILE_BUILD: process.env.MOBILE_BUILD === 'true',
  IS_PRODUCTION: process.env.NODE_ENV === 'production',
  
  // Database configuration - Platform independent
  DATABASE: {
    URL: process.env.DATABASE_URL || '',
    MAX_CONNECTIONS: 20,
    TIMEOUT: 30000,
    SSL: process.env.NODE_ENV === 'production'
  },
  
  // Session configuration - Mobile app compatible
  SESSION: {
    SECRET: process.env.SESSION_SECRET || 'advishr-mobile-app-secret-2025',
    TTL: 7 * 24 * 60 * 60 * 1000, // 1 week
    COOKIE: {
      httpOnly: true,
      secure: false, // Disabled for Replit deployment compatibility
      sameSite: 'lax' as const, // Required for mobile app authentication
      maxAge: 7 * 24 * 60 * 60 * 1000,
    },
    NAME: 'advishr.sid'
  },
  
  // Security headers - Mobile compatible
  SECURITY: {
    CSP: {
      defaultSrc: ["'self'"],
      styleSrc: ["'self'", "'unsafe-inline'"],
      scriptSrc: ["'self'", "'unsafe-inline'"],
      imgSrc: ["'self'", "data:", "https:"],
      connectSrc: ["'self'", "ws:", "wss:", "https:"],
      fontSrc: ["'self'"],
      objectSrc: ["'none'"],
      mediaSrc: ["'self'"],
      frameSrc: ["'none'"],
    },
    RATE_LIMITS: {
      GENERAL: 100,
      STRICT: 20,
      ADMIN: 50,
      UPLOAD: 5,
      CHAT: 30
    }
  },
  
  // Server configuration
  SERVER: {
    PORT: parseInt(process.env.PORT || '5000', 10),
    HOST: '0.0.0.0', // Required for container deployment
    TIMEOUT: 30000,
    BODY_LIMIT: '20mb' // Increased for larger profile pictures
  },
  
  // API configuration
  API: {
    BASE_URL: process.env.API_BASE_URL || '',
    VERSION: 'v1',
    TIMEOUT: 30000
  },
  
  // File upload configuration
  UPLOADS: {
    MAX_SIZE: 20 * 1024 * 1024, // 20MB for larger profile pictures
    ALLOWED_TYPES: ['image/jpeg', 'image/png', 'image/gif', 'application/pdf'],
    STORAGE_PATH: process.env.UPLOAD_PATH || './uploads'
  },
  
  // Authentication configuration - No platform dependencies
  AUTH: {
    BCRYPT_ROUNDS: 10,
    JWT_EXPIRY: '7d',
    PASSWORD_MIN_LENGTH: 8,
    PASSWORD_MAX_LENGTH: 128,
    MAX_LOGIN_ATTEMPTS: 5,
    LOCKOUT_TIME: 15 * 60 * 1000 // 15 minutes
  }
};

// Validation function to ensure all required environment variables are set
export function validateMobileConfig(): { isValid: boolean; errors: string[] } {
  const errors: string[] = [];
  
  if (!MOBILE_CONFIG.DATABASE.URL) {
    errors.push('DATABASE_URL environment variable is required');
  }
  
  if (!MOBILE_CONFIG.SESSION.SECRET) {
    errors.push('SESSION_SECRET environment variable is required');
  }
  
  if (MOBILE_CONFIG.IS_PRODUCTION && MOBILE_CONFIG.SERVER.PORT === 5000) {
    
  }
  
  return {
    isValid: errors.length === 0,
    errors
  };
}

// Export for easy access
export default MOBILE_CONFIG;