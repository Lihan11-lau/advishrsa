import 'express-session';

declare module 'express-session' {
  interface SessionData {
    userId?: string;
    userRole?: 'admin' | 'consultant' | 'user';
    returnTo?: string;
  }
}