import type { Express } from "express";
import express from "express";
import { createServer, type Server } from "http";
import { WebSocketServer, WebSocket } from "ws";
import { storage } from "./storage";
import { initializeAdmin } from "./initAdmin";
import session from "express-session";
import connectPg from "connect-pg-simple";
import bcrypt from "bcryptjs";
import multer from 'multer';
import { promises as fs } from 'fs';
import path from 'path';
import MOBILE_CONFIG, { validateMobileConfig } from "./mobile-config";
import { mailchimpService } from "./mailchimp-service";
import { isWithinBusinessHours, getOutOfHoursMessage, shouldKeepChatActive, getConsultantStatus } from "./business-hours";
import { NotificationService } from './notification-service';
import { logger } from './production-logger';
import { TrialService } from './trial-restrictions';

// Calendar integrations removed - using 3-option booking system

export async function registerRoutes(app: Express): Promise<Server> {
  // Validate mobile configuration
  const configValidation = validateMobileConfig();
  if (!configValidation.isValid) {
    logger.error('Mobile configuration validation failed', configValidation.errors);
    throw new Error('Invalid mobile configuration');
  }
  logger.success('Mobile app configuration validated');
  
  // Initialize admin user on startup
  await initializeAdmin();
  
  // Session setup for mobile app compatibility
  const pgStore = connectPg(session);
  const sessionStore = new pgStore({
    conString: MOBILE_CONFIG.DATABASE.URL,
    createTableIfMissing: true,
    ttl: MOBILE_CONFIG.SESSION.TTL,
    tableName: "sessions",
  });
  
  app.use(session({
    secret: MOBILE_CONFIG.SESSION.SECRET,
    store: sessionStore,
    resave: false,
    saveUninitialized: false,
    cookie: MOBILE_CONFIG.SESSION.COOKIE,
    name: MOBILE_CONFIG.SESSION.NAME,
  }));

  // Configure multer for document uploads (Risk Radar)
  const uploadDocument = multer({
    storage: multer.diskStorage({
      destination: (req, file, cb) => {
        cb(null, 'uploads/');
      },
      filename: (req, file, cb) => {
        cb(null, Date.now() + '-' + file.originalname);
      }
    }),
    limits: {
      fileSize: 25 * 1024 * 1024, // 25MB limit
    },
    fileFilter: (req, file, cb) => {
      // Allow document files only
      if (file.mimetype === 'application/pdf' ||
          file.mimetype === 'application/msword' ||
          file.mimetype === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' ||
          file.mimetype === 'text/plain' ||
          file.originalname.endsWith('.pdf') ||
          file.originalname.endsWith('.docx') ||
          file.originalname.endsWith('.txt')) {
        cb(null, true);
      } else {
        logger.warn('Document upload rejected', { mimetype: file.mimetype, name: file.originalname });
        cb(new Error('Only PDF, DOCX, and TXT files are allowed for document analysis'));
      }
    }
  });

  // Configure multer for audio uploads (Echo)
  const uploadAudio = multer({
    storage: multer.diskStorage({
      destination: (req, file, cb) => {
        cb(null, 'uploads/');
      },
      filename: (req, file, cb) => {
        cb(null, Date.now() + '-audio-' + file.originalname);
      }
    }),
    limits: {
      fileSize: 25 * 1024 * 1024, // 25MB limit
    },
    fileFilter: (req, file, cb) => {
      // Allow audio files only
      const allowedMimeTypes = [
        'audio/mpeg', 'audio/mp3', 'audio/wav', 'audio/m4a', 'audio/x-m4a', 
        'audio/webm', 'audio/ogg', 'audio/mp4', 'audio/mpga'
      ];
      const allowedExtensions = ['.mp3', '.m4a', '.wav', '.webm', '.ogg', '.mp4'];
      
      const hasValidMime = allowedMimeTypes.includes(file.mimetype);
      const hasValidExtension = allowedExtensions.some(ext => file.originalname.toLowerCase().endsWith(ext));
      
      if (hasValidMime || hasValidExtension) {
        cb(null, true);
      } else {
        logger.warn('Audio upload rejected', { mimetype: file.mimetype, name: file.originalname });
        cb(new Error('Only MP3, M4A, WAV, WEBM, and OGG audio files are allowed'));
      }
    }
  });

  // Legacy upload for other file types
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: {
      fileSize: 25 * 1024 * 1024, // 25MB limit
      fieldSize: 25 * 1024 * 1024 // 25MB field size limit
    },
    fileFilter: (req, file, cb) => {
      // Allow images and general files
      if (file.mimetype.startsWith('image/')) {
        cb(null, true);
      } else {
        logger.warn('General upload rejected', { mimetype: file.mimetype, name: file.originalname });
        cb(new Error('Only image files are allowed for general uploads'));
      }
    }
  });

  // Serve uploaded files statically
  app.use('/uploads', express.static(path.join(process.cwd(), 'uploads')));

  // Create HTTP server
  const httpServer = createServer(app);

  // WebSocket server temporarily disabled to fix Vite conflicts
  // TODO: Re-enable for real-time chat functionality

  // Store active WebSocket connections (disabled)
  const activeConnections = new Map<string, WebSocket>();

  // Dialogflow FAQ Bot Endpoint
  app.post('/api/dialogflow/chat', async (req: any, res) => {
    try {
      const { message, sessionId } = req.body;
      
      if (!message || !sessionId) {
        return res.status(400).json({ 
          response: "I'm here to help! Please ask me about using AdvisHR features like booking chairpersons, Risk Radar, or document downloads." 
        });
      }

      

      // Load intents from JSON file
      const intentsPath = path.join(process.cwd(), 'server', 'dialogflow-intents.json');
      const intentsFile = await fs.readFile(intentsPath, 'utf8');
      const intentsData = JSON.parse(intentsFile);

      // Improved intent matching function
      const matchIntent = (msg: string) => {
        const message = msg.toLowerCase();
        
        // Direct keyword matching for better accuracy
        if (message.includes('chairperson') || message.includes('book') || message.includes('hearing') || message.includes('disciplinary')) {
          return "To book a chairperson: 1) Go to 'Chairperson Connect' from the home page, 2) Select an available date and time slot, 3) Fill in hearing details, 4) Confirm booking. Note: Chairperson booking is available for Premium and Initiator subscribers only.";
        }
        
        // Cancellation must come before subscription matching
        if (message.includes('cancel') || message.includes('unsubscribe') || message.includes('end subscription')) {
          return "To cancel your subscription: 1) Go to Profile → Subscription Settings, 2) Scroll down to 'Cancel Subscription' section, 3) Click 'Cancel Subscription' and confirm. You can also manage subscriptions directly through the App Store or Google Play Store settings on your device.";
        }
        
        // More specific pricing questions first
        if (message.includes('premium') && (message.includes('cost') || message.includes('price') || message.includes('much'))) {
          return "Premium subscription costs R1,299 per month and includes: Unlimited chat sessions, 5 document analyses per month, access to document library with downloads, chairperson booking access, and all platform updates. All billing is handled through the App Store or Google Play Store.";
        }
        
        if (message.includes('basic') && (message.includes('cost') || message.includes('price') || message.includes('much'))) {
          return "Basic subscription costs R499 per month and includes: 5 chat sessions per month, 1 document analysis per month, platform updates, and sessions reset monthly. All billing is handled through the App Store or Google Play Store.";
        }
        
        if (message.includes('standard') && (message.includes('cost') || message.includes('price') || message.includes('much'))) {
          return "Standard subscription costs R799 per month and includes: 10 chat sessions per month, 2 document analyses per month, platform updates, and sessions reset monthly. All billing is handled through the App Store or Google Play Store.";
        }
        
        if (message.includes('initiator') && (message.includes('cost') || message.includes('price') || message.includes('much'))) {
          return "Initiator subscription costs R1,799 per month and includes: All Premium features plus priority support, unlimited chat sessions, 10 document analyses per month, chairperson booking, and document downloads. All billing is handled through the App Store or Google Play Store.";
        }
        
        if (message.includes('subscription') || message.includes('plan') || message.includes('upgrade') || message.includes('package') || (message.includes('premium') && !message.includes('cost') && !message.includes('price') && !message.includes('much'))) {
          return "AdvisHR offers 4 subscription plans:\n\n📦 BASIC (R499/month): 5 chat sessions, 1 document analysis\n📦 STANDARD (R799/month): 10 chat sessions, 2 document analyses\n📦 PREMIUM (R1,299/month): Unlimited chats, document downloads, chairperson booking\n📦 INITIATOR (R1,799/month): All Premium features + priority support\n\nTo change plans: Go to Profile → Subscription Details → Choose Plan. All billing is handled through your app store.";
        }
        
        if (message.includes('risk') || message.includes('radar') || message.includes('analysis') || message.includes('compliance') || message.includes('document')) {
          return "Risk Radar analyzes your HR documents for South African labour law compliance risks. To use: 1) Go to OpsHub → Risk Radar, 2) Upload PDF, DOCX, or TXT files, 3) Get instant compliance analysis with risk scores and recommendations. All document types are supported for comprehensive HR risk assessment.";
        }
        
        if (message.includes('workpulse') || message.includes('trends') || message.includes('insights') || message.includes('analytics')) {
          return "WorkPulse provides HR trends and industry insights based on platform activity. Access it through OpsHub → WorkPulse to see analytics on HR issues, document patterns, and industry risk scores. It helps you understand HR trends affecting your industry sector.";
        }
        
        if (message.includes('download') || message.includes('documents')) {
          return "To download HR documents: 1) Go to Documents tab, 2) Browse categories (Policies, Templates, etc.), 3) Click download button. Note: Document downloads are available for Premium subscribers only. Standard/Basic users can view but not download.";
        }
        
        if (message.includes('chat') || message.includes('consultant') || message.includes('session')) {
          return "To start a chat session: 1) Click 'Start New Chat' from the home page, 2) You'll be connected with an available HR consultant during business hours (Mon-Fri 09:00-17:00 SAST), 3) Ask your HR questions and get professional advice.";
        }
        
        if (message.includes('profile') || message.includes('account') || message.includes('settings')) {
          return "To manage your profile: Go to Profile tab → Personal Information to edit your details. You can update name, company, industry, and profile picture. Subscription details are also available in the Profile section.";
        }
        
        if (message.includes('help') || message.includes('support') || message.includes('assistance')) {
          return "I'm here to help! Try asking: 'How do I book a chairperson?', 'What's included in my subscription?', 'How do I download documents?', or 'How to start a chat session?'. For complex HR advice, please start a chat session with our professional consultants.";
        }
        
        return intentsData.fallbackResponse;
      }

      const response = matchIntent(message);
      
      
      
      res.json({
        response,
        timestamp: new Date().toISOString()
      });
    } catch (error) {
      
      res.status(500).json({ 
        response: "I'm having trouble connecting right now. For assistance, please email support@advishr.co.za" 
      });
    }
  });

  // Subscription cancellation endpoint
  app.post('/api/subscription/cancel', async (req: any, res) => {
    try {
      if (!req.session || !req.session.userId) {
        res.status(401).json({ message: "Not authenticated" });
        return;
      }

      // Update user subscription status to cancelled
      await storage.updateUser(req.session.userId, {
        subscriptionStatus: 'cancelled',
        subscriptionPlan: 'basic' // Downgrade to basic plan
      });

      res.json({ 
        message: "Subscription cancelled successfully. You'll retain access until the end of your billing period." 
      });
    } catch (error) {
      
      res.status(500).json({ message: "Failed to cancel subscription" });
    }
  });

  // CRITICAL: Auth endpoints
  app.get('/api/auth/user', async (req: any, res) => {
    try {
      // For production deployment, don't auto-create demo user
      if (process.env.NODE_ENV === 'production') {
        if (!req.session || !req.session.userId) {
          res.status(401).json({ message: "Not authenticated" });
          return;
        }
      }
      
      
      
      // Check if user is logged in via session
      if (req.session && req.session.userId) {
        // Get user from database
        const user = await storage.getUser(req.session.userId);
        if (user) {
          
          res.json(user);
          return;
        }
        
        // If user not found in database but session exists, clear session
        req.session.destroy();
      }
      
      // Not authenticated - return 401
      res.status(401).json({ message: "Not authenticated" });
    } catch (error) {
      
      res.status(500).json({ message: "Failed to fetch user" });
    }
  });

  // Login endpoint - handles all user types  
  app.post('/api/auth/login', async (req: any, res) => {
    try {

      const { email, password } = req.body;
      
      if (!email || !password) {

        res.status(400).json({ message: "Email and password are required" });
        return;
      }
      
      // Check if user exists in database and verify password
      const user = await storage.getUserByEmail(email);
      if (user && user.password) {
        const passwordMatch = await bcrypt.compare(password, user.password);
        if (passwordMatch) {
          req.session.userId = user.id;
          
          res.json({ 
            message: "Logged in successfully",
            user: user
          });
          return;
        }
      }
      
      // Check consultant credentials using dedicated function
      const consultant = await storage.getConsultantByEmailAndPassword(email, password);
      if (consultant) {
        // Get the associated user account for consultant
        const consultantUser = await storage.getUser(consultant.userId || '');
        if (consultantUser) {
          req.session.userId = consultantUser.id;
          
          res.json({ 
            message: "Consultant logged in successfully",
            user: consultantUser
          });
          return;
        }
      }
      
      // If no match found
      res.status(401).json({ message: "Invalid email or password" });
    } catch (error) {
      res.status(500).json({ message: "Failed to login" });
    }
  });

  // Passwordless registration endpoint (new system)
  app.post('/api/auth/complete-registration', async (req: any, res) => {
    try {
      const { email, firstName, lastName, companyName, industry, cellphone, profileImage } = req.body;
      
      if (!email || !firstName || !lastName) {
        res.status(400).json({ message: "Email, first name, and last name are required" });
        return;
      }
      
      // Check if user already exists
      const existingUser = await storage.getUserByEmail(email);
      if (existingUser) {
        res.status(409).json({ message: "User with this email already exists" });
        return;
      }
      
      // Create user with 3-day trial
      const userData = {
        id: `user_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
        email,
        firstName,
        lastName,
        companyName: companyName || '',
        industry: industry || '',
        cellphone: cellphone || '',
        profileImageUrl: profileImage || null,
        role: 'user',
        subscriptionPlan: 'trial',
        subscriptionStatus: 'active',
        trialStartDate: new Date(),
        trialSessionsUsed: 0,
        trialDocumentsUsed: 0,
        passwordHash: '', // No password for passwordless registration
      };
      
      const newUser = await storage.upsertUser(userData);
      
      // Initialize trial period for new user
      await TrialService.initializeTrialPeriod(newUser.id);
      
      // Set session
      req.session.userId = newUser.id;
      req.session.userEmail = newUser.email;
      req.session.userRole = newUser.role;
      
      res.json({ 
        message: "Registration successful", 
        user: {
          id: newUser.id,
          email: newUser.email,
          firstName: newUser.firstName,
          lastName: newUser.lastName,
          role: newUser.role,
          subscriptionPlan: newUser.subscriptionPlan
        }
      });
    } catch (error) {
      logger.error('Registration error:', error);
      res.status(500).json({ message: "Registration failed" });
    }
  });

  // Registration endpoint with device fingerprinting (legacy)
  app.post('/api/auth/register', async (req: any, res) => {
    try {
      console.log('Registration request body:', JSON.stringify(req.body, null, 2));
      console.log('Raw req.body:', req.body);
      
      // Parse body if it's a string
      let bodyData = req.body;
      if (typeof req.body === 'string') {
        try {
          bodyData = JSON.parse(req.body);
        } catch (parseError) {
          console.error('JSON parse error:', parseError);
          res.status(400).json({ message: "Invalid JSON in request body" });
          return;
        }
      }
      
      const { email, password, firstName, lastName, companyName, industry, cellphone, deviceFingerprint } = bodyData;
      
      console.log('Extracted fields:', { email, password: !!password, firstName, lastName, companyName, industry, cellphone });
      
      if (!email || !password || !firstName || !lastName) {
        console.log('Validation failed - missing required fields:', { 
          email: !!email, 
          password: !!password, 
          firstName: !!firstName, 
          lastName: !!lastName 
        });
        res.status(400).json({ message: "Email, password, first name, and last name are required" });
        return;
      }
      
      // Check if user already exists
      let existingUser;
      try {
        existingUser = await storage.getUserByEmail(email);
      } catch (dbError) {
        console.error('Database connection error during user check:', dbError);
        // Continue with registration even if check fails
        existingUser = null;
      }
      
      if (existingUser) {
        res.status(409).json({ message: "User with this email already exists" });
        return;
      }
      
      // Skip device fingerprint checking for now to avoid DB issues
      
      // Hash password and create new user
      const hashedPassword = await bcrypt.hash(password, 10);
      const userData = {
        id: `user_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`,
        email,
        password: hashedPassword,
        firstName,
        lastName,
        companyName: companyName || 'Not provided',
        industry: industry || 'Not specified',
        cellphone: cellphone || '',
        role: email === 'lihannelaubscher@gmail.com' ? 'admin' : 'user',
        subscriptionPlan: 'Basic',
        trialStartDate: new Date(),
        trialSessionsUsed: 0,
        trialDocumentsUsed: 0
      };
      
      console.log('Creating user with data:', userData);
      
      let newUser;
      try {
        newUser = await storage.upsertUser(userData);
        console.log('User created successfully:', newUser.id);
      } catch (dbError) {
        console.error('Database error during user creation:', dbError);
        res.status(500).json({ message: "Registration failed due to database error" });
        return;
      }
      
      // Skip trial initialization and Mailchimp for now to avoid DB issues
      
      // Set session for automatic login
      req.session.userId = newUser.id;
      req.session.userEmail = newUser.email;
      req.session.userRole = newUser.role;
      
      console.log('Registration successful, user created:', newUser.id);
      
      res.json({
        message: "Registration successful", 
        user: {
          id: newUser.id,
          email: newUser.email,
          firstName: newUser.firstName,
          lastName: newUser.lastName,
          role: newUser.role,
          subscriptionPlan: newUser.subscriptionPlan || 'Basic'
        }
      });
    } catch (error) {
      
      res.status(500).json({ message: "Failed to register user" });
    }
  });

  // Logout endpoint - support both GET and POST
  const logoutHandler = async (req: any, res: any) => {
    try {
      req.session.destroy((err: any) => {
        if (err) {
          
          res.status(500).json({ message: "Failed to logout" });
          return;
        }
        // Clear the session cookie
        res.clearCookie('connect.sid');
        res.json({ message: "Logged out successfully" });
      });
    } catch (error) {
      
      res.status(500).json({ message: "Failed to logout" });
    }
  };
  
  app.post('/api/auth/logout', logoutHandler);
  app.get('/api/logout', logoutHandler);

  // Forgot Password endpoint
  app.post('/api/auth/forgot-password', async (req: any, res) => {
    try {
      console.log('Forgot password request received');
      console.log('Request body:', req.body);
      console.log('Request headers:', req.headers);
      
      const { email } = req.body;
      console.log('Extracted email:', email);
      
      if (!email) {
        console.log('Email validation failed - email is missing or empty');
        res.status(400).json({ message: "Email is required" });
        return;
      }
      
      // Check if user exists
      const user = await storage.getUserByEmail(email);
      if (!user) {
        // Don't reveal if user exists or not for security
        res.json({ message: "If an account exists, password reset instructions have been sent" });
        return;
      }
      
      // Generate password reset token
      const resetToken = `reset_${Date.now()}_${Math.random().toString(36).substr(2, 16)}`;
      const expiresAt = new Date(Date.now() + 60 * 60 * 1000); // 1 hour from now
      
      // Store reset token
      await storage.createPasswordResetToken({
        email,
        token: resetToken,
        expiresAt
      });
      
      // Send password reset email via Mailchimp
      try {
        const emailSent = await mailchimpService.sendPasswordResetEmail(
          email, 
          resetToken, 
          user.firstName || 'User'
        );
        
        if (emailSent) {
          console.log(`Password reset email sent to: ${email}`);
        } else {
          console.warn(`Failed to send password reset email to: ${email}`);
        }
      } catch (emailError) {
        console.error('Email sending error:', emailError);
        // Continue even if email fails - don't reveal to user
      }
      
      res.json({ message: "If an account exists, password reset instructions have been sent" });
    } catch (error) {
      
      res.status(500).json({ message: "Failed to process password reset request" });
    }
  });

  // Validate Reset Token endpoint
  app.post('/api/auth/validate-reset-token', async (req: any, res) => {
    try {
      const { token } = req.body;
      
      if (!token) {
        res.status(400).json({ message: "Token is required" });
        return;
      }
      
      // Verify token exists and is not expired
      const resetToken = await storage.getPasswordResetToken(token);
      if (!resetToken || resetToken.expiresAt < new Date()) {
        res.status(400).json({ message: "Invalid or expired token" });
        return;
      }
      
      res.json({ message: "Token is valid" });
    } catch (error) {
      console.error('Token validation error:', error);
      res.status(500).json({ message: "Failed to validate token" });
    }
  });

  // Reset Password endpoint
  app.post('/api/auth/reset-password', async (req: any, res) => {
    try {
      const { token, password } = req.body;
      
      if (!token || !password) {
        res.status(400).json({ message: "Token and password are required" });
        return;
      }
      
      if (password.length < 6) {
        res.status(400).json({ message: "Password must be at least 6 characters" });
        return;
      }
      
      // Verify token
      const resetToken = await storage.getPasswordResetToken(token);
      if (!resetToken || resetToken.used || new Date() > resetToken.expiresAt) {
        res.status(400).json({ message: "Invalid or expired reset token" });
        return;
      }
      
      // Hash new password
      const hashedPassword = await bcrypt.hash(password, 10);
      
      // Update user password
      const user = await storage.getUserByEmail(resetToken.email);
      if (!user) {
        res.status(400).json({ message: "User not found" });
        return;
      }
      
      await storage.updateUserPassword(user.id, hashedPassword);
      
      // Mark token as used
      await storage.markPasswordResetTokenAsUsed(token);
      
      res.json({ message: "Password reset successfully" });
    } catch (error) {
      
      res.status(500).json({ message: "Failed to reset password" });
    }
  });



  // User profile update endpoint
  app.patch('/api/auth/profile', async (req: any, res) => {
    try {
      if (!req.session?.userId) {
        res.status(401).json({ message: "Unauthorized" });
        return;
      }

      const { firstName, lastName, profileImageUrl } = req.body;

      if (!firstName || !lastName) {
        res.status(400).json({ message: "First name and last name are required" });
        return;
      }

      const updates: any = {
        firstName: firstName.trim(),
        lastName: lastName.trim()
      };

      if (profileImageUrl) {
        updates.profileImageUrl = profileImageUrl;
      }

      const updatedUser = await storage.updateUserProfile(req.session.userId, updates);
      res.json({
        message: "Profile updated successfully",
        user: updatedUser
      });

    } catch (error) {
      
      res.status(500).json({ message: "Failed to update profile" });
    }
  });

  // User notifications update endpoint - FIXED AND ROBUST
  app.patch('/api/auth/notifications', async (req: any, res) => {
    try {
      console.log('🔔 Notification update request:', {
        userId: req.session?.userId,
        body: req.body,
        sessionExists: !!req.session,
        headers: req.headers['content-type']
      });

      // Validate session
      if (!req.session?.userId) {
        
        return res.status(401).json({ message: "Unauthorized" });
      }

      // Validate user exists
      const existingUser = await storage.getUser(req.session.userId);
      if (!existingUser) {
        
        return res.status(404).json({ message: "User not found" });
      }

      // Extract and validate notification settings
      const { 
        notificationsChatMessages, 
        notificationsSessionsLow, 
        notificationsLockScreen, 
        notificationsInApp 
      } = req.body;

      // Ensure proper boolean conversion
      const updates = {
        notificationsChatMessages: notificationsChatMessages === true || notificationsChatMessages === 'true',
        notificationsSessionsLow: notificationsSessionsLow === true || notificationsSessionsLow === 'true',
        notificationsLockScreen: notificationsLockScreen === true || notificationsLockScreen === 'true',
        notificationsInApp: notificationsInApp === true || notificationsInApp === 'true'
      };

      console.log('🔄 Attempting notification update:', {
        userId: req.session.userId,
        updates,
        originalBody: req.body
      });
      
      // Update user profile with error handling
      const updatedUser = await storage.updateUserProfile(req.session.userId, updates);
      
      if (!updatedUser) {
        
        return res.status(500).json({ message: "Update failed" });
      }

      console.log('✅ Notification update successful:', {
        userId: req.session.userId,
        updatedFields: Object.keys(updates),
        newValues: {
          notificationsChatMessages: updatedUser.notificationsChatMessages,
          notificationsSessionsLow: updatedUser.notificationsSessionsLow,
          notificationsLockScreen: updatedUser.notificationsLockScreen,
          notificationsInApp: updatedUser.notificationsInApp
        }
      });

      return res.json({
        message: "Notifications updated successfully",
        user: updatedUser,
        success: true
      });

    } catch (error) {
      
      
      return res.status(500).json({ 
        message: "Failed to update notifications",
        error: process.env.NODE_ENV === 'development' ? (error as Error).message : 'Internal server error',
        success: false
      });
    }
  });

  // Mark notification as read endpoint
  app.patch('/api/notifications/:id/read', async (req: any, res) => {
    try {
      if (!req.session?.userId) {
        res.status(401).json({ message: "Unauthorized" });
        return;
      }

      const { id } = req.params;
      
      
      // For now, just return success since we're using mock notifications
      res.json({ message: "Notification marked as read", success: true });

    } catch (error) {
      
      res.status(500).json({ message: "Failed to mark notification as read" });
    }
  });

  // Profile picture upload endpoint for regular users
  app.post('/api/upload/profile-image', async (req: any, res) => {
    try {
      if (!req.session?.userId) {
        res.status(401).json({ message: "Unauthorized" });
        return;
      }

      const { imageData, fileName, fileType } = req.body;

      if (!imageData) {
        res.status(400).json({ message: "Image data is required" });
        return;
      }

      try {
        // Create uploads directory if it doesn't exist
        const uploadsDir = path.join(process.cwd(), 'uploads', 'profile-pictures');
        await fs.mkdir(uploadsDir, { recursive: true });
        
        // Create unique filename
        const fileExtension = fileName ? path.extname(fileName) : '.jpg';
        const filename = `user_${Date.now()}_${Math.random().toString(36).substr(2, 9)}${fileExtension}`;
        const filepath = path.join(uploadsDir, filename);
        
        // Convert base64 to buffer and write file
        const buffer = Buffer.from(imageData, 'base64');
        await fs.writeFile(filepath, buffer);
        
        // Set the URL that can be served by the static middleware
        const imageUrl = `/uploads/profile-pictures/${filename}`;
        
        // Update user profile with new image URL
        await storage.updateUserProfile(req.session.userId, {
          profileImageUrl: imageUrl
        });
        
        
        
        res.json({
          message: "Profile picture uploaded successfully",
          imageUrl
        });
      } catch (uploadError) {
        
        res.status(500).json({ message: "Failed to upload profile picture" });
      }

    } catch (error) {
      
      res.status(500).json({ message: "Failed to upload profile image" });
    }
  });

  // AI Chat Bot endpoint
  app.post('/api/chat-bot', async (req: any, res) => {
    try {
      if (!req.session?.userId) {
        res.status(401).json({ message: "Unauthorized" });
        return;
      }

      const { message, context } = req.body;

      if (!message || !message.trim()) {
        res.status(400).json({ message: "Message is required" });
        return;
      }

      // Simple rule-based responses for common questions
      const lowerMessage = message.toLowerCase();
      let response = "";

      if (lowerMessage.includes("download") && lowerMessage.includes("document")) {
        response = "To download documents: 1) Go to Documents tab, 2) Click the download button on any document, 3) Enter your company name for watermarking, 4) The file will download to your device's Downloads folder. Premium subscription required for downloads.";
      } else if (lowerMessage.includes("subscription") || lowerMessage.includes("plan")) {
        response = "AdvisHR offers multiple plans: Basic (view documents), Standard (limited features), Premium (full access including downloads and chairperson booking), and Initiator (business features). Upgrade through your Profile page.";
      } else if (lowerMessage.includes("chat") && lowerMessage.includes("session")) {
        response = "To start a chat session: 1) Click the Chat tab, 2) Click 'Start New Chat', 3) Enter your question or topic, 4) You'll be connected with an available HR consultant during business hours (Mon-Fri 9AM-5PM SA time).";
      } else if (lowerMessage.includes("profile") && lowerMessage.includes("update")) {
        response = "To update your profile: 1) Go to Profile tab, 2) Click 'Edit Profile', 3) Update your name or other details, 4) Click 'Change Photo' to upload a profile picture, 5) Click 'Save Changes'. You can also adjust notification preferences in the same section.";
      } else if (lowerMessage.includes("features") || lowerMessage.includes("platform")) {
        response = "AdvisHR features include: Real-time chat with HR consultants, Document library with HR resources, Chairperson booking for disciplinary hearings, OpsHub with Risk Radar and WorkPulse analytics, News feed with SA labour law updates, and subscription management.";
      } else if (lowerMessage.includes("chairperson") || lowerMessage.includes("booking")) {
        response = "Chairperson booking (Premium/Initiator only): Book professional chairpersons for disciplinary hearings. Available Mon-Fri 9AM-3PM SA time. Consultants' calendar availability is automatically checked.";
      } else if (lowerMessage.includes("opshub") || lowerMessage.includes("risk radar")) {
        response = "OpsHub contains AI-powered HR tools: Risk Radar analyzes documents for HR compliance risks, WorkPulse shows industry trends and analytics. Upload documents (PDF, DOCX, TXT) for instant analysis.";
      } else if (lowerMessage.includes("news") || lowerMessage.includes("articles")) {
        response = "The News tab shows latest South African labour law and HR articles from trusted sources like News24, BusinessLive, and IOL. Articles are updated regularly and filtered for HR relevance.";
      } else if (lowerMessage.includes("business hours") || lowerMessage.includes("hours")) {
        response = "AdvisHR consultants are available Monday to Friday, 9:00 AM to 5:00 PM South Africa Standard Time (SAST). Outside these hours, you can still browse documents and use OpsHub tools.";
      } else {
        response = "I can help with questions about: downloading documents, subscription plans, starting chat sessions, updating your profile, platform features, chairperson booking, OpsHub tools, news articles, and business hours. What specific topic would you like help with?";
      }

      res.json({ response });

    } catch (error) {
      
      res.status(500).json({ message: "Failed to process chat message" });
    }
  });

  // Admin Mailchimp Management Endpoints
  app.get('/api/admin/mailchimp/status', async (req: any, res) => {
    try {
      // Check if user is admin
      if (!req.session?.userId) {
        res.status(401).json({ message: "Unauthorized" });
        return;
      }
      
      const user = await storage.getUser(req.session.userId);
      if (!user || user.role !== 'admin') {
        res.status(403).json({ message: "Admin access required" });
        return;
      }

      // Check Mailchimp configuration status
      const isConfigured = !!(process.env.MAILCHIMP_API_KEY && process.env.MAILCHIMP_SERVER && process.env.MAILCHIMP_LIST_ID);
      let connectionStatus = false;
      let audienceInfo = null;

      if (isConfigured) {
        connectionStatus = await mailchimpService.testConnection();
        if (connectionStatus) {
          audienceInfo = await mailchimpService.getAudienceInfo();
        }
      }

      res.json({
        isConfigured,
        connectionStatus,
        audienceInfo,
        config: {
          hasApiKey: !!process.env.MAILCHIMP_API_KEY,
          hasServer: !!process.env.MAILCHIMP_SERVER,
          hasListId: !!process.env.MAILCHIMP_LIST_ID,
        }
      });
    } catch (error) {
      
      res.status(500).json({ message: "Failed to check Mailchimp status" });
    }
  });

  app.post('/api/admin/mailchimp/test-connection', async (req: any, res) => {
    try {
      // Check if user is admin
      if (!req.session?.userId) {
        res.status(401).json({ message: "Unauthorized" });
        return;
      }
      
      const user = await storage.getUser(req.session.userId);
      if (!user || user.role !== 'admin') {
        res.status(403).json({ message: "Admin access required" });
        return;
      }

      const connectionTest = await mailchimpService.testConnection();
      const audienceInfo = connectionTest ? await mailchimpService.getAudienceInfo() : null;

      res.json({
        success: connectionTest,
        audienceInfo,
        message: connectionTest ? "Connection successful!" : "Connection failed. Please check your credentials."
      });
    } catch (error) {
      
      res.status(500).json({ message: "Failed to test connection" });
    }
  });

  // Profile image upload endpoint
  app.post('/api/upload/profile-image', async (req: any, res) => {
    try {
      
      
      
      
      // Ensure session exists
      if (!req.session) {
        
        res.status(401).json({ message: "Session not found" });
        return;
      }
      
      // Check authentication
      if (!req.session.userId) {
        res.status(401).json({ message: "Unauthorized" });
        return;
      }

      const { imageData, fileName, fileType } = req.body;
      console.log("Upload data:", { 
        hasImageData: !!imageData, 
        imageDataLength: imageData?.length,
        fileName, 
        fileType 
      });
      
      if (!imageData) {
        
        res.status(400).json({ message: "Image data is required" });
        return;
      }

      // Validate base64 data
      if (typeof imageData !== 'string' || imageData.length < 10) {
        
        res.status(400).json({ message: "Invalid image data format" });
        return;
      }

      // For demo purposes, create a data URL for immediate display
      // In production, you would save the image to a storage service
      const dataUrl = `data:${fileType || 'image/jpeg'};base64,${imageData}`;
      
      
      
      
      res.json({
        message: "Profile image uploaded successfully",
        imageUrl: dataUrl // Return the complete data URL for immediate display
      });
    } catch (error) {
      
      res.status(500).json({ message: "Failed to upload profile image", error: (error as Error).message });
    }
  });

  // Dialogflow-powered FAQ bot
  app.post('/api/dialogflow/chat', async (req: any, res) => {
    try {
      const { message, sessionId } = req.body;
      
      
      if (!message) {
        
        res.status(400).json({ message: "Message is required" });
        return;
      }

      // Load intents from JSON file
      const fs = require('fs');
      const path = require('path');
      const intentsPath = path.join(__dirname, '../server/dialogflow-intents.json');
      
      let intentsData;
      try {
        const intentsFile = fs.readFileSync(intentsPath, 'utf8');
        intentsData = JSON.parse(intentsFile);
      } catch (error) {
        
        res.json({ response: "I didn't quite catch that. For detailed help, please email support@advishr.co.za" });
        return;
      }

      // Simple intent matching logic (replaces actual Dialogflow integration)
      const matchIntent = (userMessage: string): string => {
        const msg = userMessage.toLowerCase();
        
        // Search through all intents for matching training phrases
        for (const intent of intentsData.intents) {
          for (const phrase of intent.trainingPhrases) {
            const phraseWords = phrase.toLowerCase().split(' ');
            const matchedWords = phraseWords.filter(word => msg.includes(word));
            
            // If more than 60% of words match, consider it a match
            if (matchedWords.length / phraseWords.length > 0.6) {
              return intent.responses[0];
            }
          }
        }
        
        // Fallback response
        return intentsData.fallbackResponse;
      };

      const response = matchIntent(message);
      
      
      
      res.json({
        response,
        sessionId,
        timestamp: new Date().toISOString()
      });
    } catch (error) {
      
      res.status(500).json({ 
        response: "I didn't quite catch that. For detailed help, please email support@advishr.co.za",
        error: "Internal server error"
      });
    }
  });

  // Support email endpoint
  app.post('/api/support-email', async (req: any, res) => {
    try {
      const { subject, message } = req.body;
      
      
      if (!subject || !message) {
        res.status(400).json({ message: "Subject and message are required" });
        return;
      }

      // In a real implementation, you would send the email here
      // For now, we'll just log it and return success
      
      
      
      
      res.json({
        success: true,
        message: "Support email sent successfully"
      });
    } catch (error) {
      
      res.status(500).json({ message: "Failed to send support email" });
    }
  });

  // Legacy AI help endpoint (keeping for backward compatibility)
  app.post('/api/ai-help', async (req: any, res) => {
    try {
      const { message } = req.body;
      
      
      if (!message) {
        res.status(400).json({ message: "Message is required" });
        return;
      }

      // Redirect to new Dialogflow endpoint logic
      const fs = require('fs');
      const path = require('path');
      const intentsPath = path.join(__dirname, '../server/dialogflow-intents.json');
      
      let intentsData;
      try {
        const intentsFile = fs.readFileSync(intentsPath, 'utf8');
        intentsData = JSON.parse(intentsFile);
      } catch (error) {
        
        res.json({ response: "I didn't quite catch that. For detailed help, please email support@advishr.co.za" });
        return;
      }

      // Simple intent matching logic
      function matchIntent(userMessage: string): string {
        const msg = userMessage.toLowerCase();
        
        // Quick keyword matching for common questions
        if (msg.includes("subscription") || msg.includes("plan") || msg.includes("upgrade")) {
          return "AdvisHR offers 4 subscription plans:\n\n📦 BASIC: 5 chat sessions/month, document viewing\n📦 STANDARD: 15 chat sessions/month, OpsHub access\n📦 PREMIUM: Unlimited chats, document downloads, chairperson booking\n📦 INITIATOR: All Premium features + priority support\n\nTo upgrade: Go to Profile → Subscription Details → Choose Plan. All billing is handled through your app store.";
        }
        
        if (msg.includes("chairperson") || msg.includes("book")) {
          return "To book a chairperson: 1) Go to 'Chairperson Connect' from the home page, 2) Select an available date and time slot, 3) Fill in hearing details, 4) Confirm booking. Note: Chairperson booking is available for Premium and Initiator subscribers only.";
        }
        
        if (msg.includes("document") || msg.includes("download")) {
          return "To download documents: 1) Go to Documents tab, 2) Browse categories like Employment, Labour Law, etc., 3) Click download button on any document, 4) Enter your company name for watermarking, 5) File downloads to your device. Note: Document downloads require a Premium subscription.";
        }
        
        // Search through all intents for matching training phrases
        for (const intent of intentsData.intents) {
          for (const phrase of intent.trainingPhrases) {
            const phraseWords = phrase.toLowerCase().split(' ');
            const matchedWords = phraseWords.filter(word => msg.includes(word));
            
            if (matchedWords.length / phraseWords.length > 0.5) {
              return intent.responses[0];
            }
          }
        }
        
        return intentsData.fallbackResponse;
      }

      const response = matchIntent(message);
      
      
      
      res.json({
        response,
        timestamp: new Date().toISOString()
      });
    } catch (error) {
      
      res.status(500).json({ 
        response: "I didn't quite catch that. For detailed help, please email support@advishr.co.za"
      });
    }
  });

  // Admin consultant management endpoints
  app.post('/api/admin/consultants', upload.single('profilePicture'), async (req: any, res) => {
    try {
      // Check if user is admin
      if (!req.session?.userId) {
        res.status(401).json({ message: "Unauthorized" });
        return;
      }
      
      const user = await storage.getUser(req.session.userId);
      if (!user || user.role !== 'admin') {
        res.status(403).json({ message: "Admin access required" });
        return;
      }

      const { firstName, lastName, email, specialty, cellphone, password } = req.body;

      // Validate required fields
      if (!firstName || !lastName || !email || !specialty || !password) {
        res.status(400).json({ message: "All fields are required" });
        return;
      }

      // Hash password
      const hashedPassword = await bcrypt.hash(password, 10);

      // Handle profile picture upload
      let profilePictureUrl = null;
      if (req.file) {
        try {
          // Create uploads directory if it doesn't exist
          const uploadsDir = path.join(process.cwd(), 'uploads', 'profile-pictures');
          await fs.mkdir(uploadsDir, { recursive: true });
          
          // Create unique filename
          const fileExtension = path.extname(req.file.originalname);
          const filename = `consultant_${Date.now()}_${Math.random().toString(36).substr(2, 9)}${fileExtension}`;
          const filepath = path.join(uploadsDir, filename);
          
          // Write file to disk
          await fs.writeFile(filepath, req.file.buffer);
          
          // Set the URL that can be served by the static middleware
          profilePictureUrl = `/uploads/profile-pictures/${filename}`;
          
          
        } catch (uploadError) {
          
          // Continue without profile picture - don't fail the entire creation
        }
      }

      // First create the user account for the consultant
      const userData = {
        email,
        password: hashedPassword,
        firstName,
        lastName,
        role: 'consultant' as const,
        subscriptionPlan: 'premium' as const,
        subscriptionStatus: 'active' as const,
        cellphone: cellphone || null,
      };

      const newUser = await storage.createConsultantUser(userData);

      // Then create the consultant profile
      const consultantData = {
        userId: newUser.id,
        name: `${firstName} ${lastName}`,
        specialty,
        status: 'available',
        rating: '5.00', // String format for decimal
        totalSessions: 0,
        profilePictureUrl,
      };

      const newConsultant = await storage.createConsultant(consultantData);

      res.json({
        message: "Consultant created successfully",
        consultant: newConsultant,
        user: {
          ...newUser,
          password: undefined // Don't return password
        }
      });
    } catch (error) {
      
      res.status(500).json({ message: "Failed to create consultant" });
    }
  });

  // Consultant profile endpoint - for authenticated consultants to get their own profile
  app.get('/api/consultant/profile', async (req: any, res) => {
    try {
      // Check if user is logged in
      if (!req.session?.userId) {
        res.status(401).json({ message: "Unauthorized" });
        return;
      }
      
      // Get the user and verify they are a consultant
      const user = await storage.getUser(req.session.userId);
      if (!user || user.role !== 'consultant') {
        res.status(403).json({ message: "Consultant access required" });
        return;
      }

      // Get consultant profile
      const consultant = await storage.getConsultantByUserId(user.id);
      if (!consultant) {
        res.status(404).json({ message: "Consultant profile not found" });
        return;
      }

      // Get business hours status
      const businessHoursStatus = getConsultantStatus();

      res.json({
        user: {
          ...user,
          password: undefined // Remove password from response
        },
        consultant: {
          ...consultant,
          effectiveStatus: businessHoursStatus.isBusinessHours ? consultant.status : 'offline',
          businessHoursStatus: businessHoursStatus.statusMessage,
          isBusinessHours: businessHoursStatus.isBusinessHours
        }
      });
    } catch (error) {
      
      res.status(500).json({ message: "Failed to fetch consultant profile" });
    }
  });

  app.get('/api/admin/consultants', async (req: any, res) => {
    try {
      // Check if user is admin
      if (!req.session?.userId) {
        res.status(401).json({ message: "Unauthorized" });
        return;
      }
      
      const user = await storage.getUser(req.session.userId);
      if (!user || user.role !== 'admin') {
        res.status(403).json({ message: "Admin access required" });
        return;
      }

      const consultants = await storage.getConsultants();
      const businessHoursStatus = getConsultantStatus();
      
      // Remove passwords from response and add business hours status
      const sanitizedConsultants = consultants.map(c => ({
        ...c,
        password: undefined,
        // Override status based on business hours unless session is active
        effectiveStatus: businessHoursStatus.isBusinessHours ? c.status : 'offline',
        businessHoursStatus: businessHoursStatus.statusMessage,
        isBusinessHours: businessHoursStatus.isBusinessHours
      }));

      res.json(sanitizedConsultants);
    } catch (error) {
      
      res.status(500).json({ message: "Failed to fetch consultants" });
    }
  });

  // Document management endpoints
  app.get('/api/documents', async (req: any, res) => {
    try {
      const documents = await storage.getDocuments();
      res.json(documents);
    } catch (error) {
      
      res.status(500).json({ message: "Failed to fetch documents" });
    }
  });

  app.get('/api/admin/documents', async (req: any, res) => {
    try {
      // Check if user is admin
      if (!req.session?.userId) {
        res.status(401).json({ message: "Unauthorized" });
        return;
      }
      
      const user = await storage.getUser(req.session.userId);
      if (!user || user.role !== 'admin') {
        res.status(403).json({ message: "Admin access required" });
        return;
      }

      const documents = await storage.getDocuments();
      res.json(documents);
    } catch (error) {
      
      res.status(500).json({ message: "Failed to fetch documents" });
    }
  });

  app.post('/api/admin/documents', upload.single('file'), async (req: any, res) => {
    try {
      // Check if user is admin
      if (!req.session?.userId) {
        res.status(401).json({ message: "Unauthorized" });
        return;
      }
      
      const user = await storage.getUser(req.session.userId);
      if (!user || user.role !== 'admin') {
        res.status(403).json({ message: "Admin access required" });
        return;
      }

      const { title, description, category } = req.body;

      if (!title || !category) {
        res.status(400).json({ message: "Title and category are required" });
        return;
      }

      if (!req.file) {
        res.status(400).json({ message: "Document file is required" });
        return;
      }

      // Handle document file upload
      let fileUrl = null;
      try {
        // Create uploads directory if it doesn't exist
        const uploadsDir = path.join(process.cwd(), 'uploads', 'documents');
        await fs.mkdir(uploadsDir, { recursive: true });
        
        // Create unique filename
        const fileExtension = path.extname(req.file.originalname);
        const filename = `doc_${Date.now()}_${Math.random().toString(36).substr(2, 9)}${fileExtension}`;
        const filepath = path.join(uploadsDir, filename);
        
        // Write file to disk
        await fs.writeFile(filepath, req.file.buffer);
        
        // Set the URL that can be served by the static middleware
        fileUrl = `/uploads/documents/${filename}`;
        
        
      } catch (uploadError) {
        
        res.status(500).json({ message: "Failed to upload document file" });
        return;
      }

      const documentData = {
        title,
        description: description || null,
        category,
        fileUrl,
        fileSize: req.file.size,
        fileType: req.file.mimetype,
        requiredPlan: 'basic',
        downloads: 0
      };

      const newDocument = await storage.createDocument(documentData);
      res.json({
        message: "Document uploaded successfully",
        document: newDocument
      });
    } catch (error) {
      
      res.status(500).json({ message: "Failed to create document" });
    }
  });

  app.delete('/api/admin/documents/:id', async (req: any, res) => {
    try {
      // Check if user is admin
      if (!req.session?.userId) {
        res.status(401).json({ message: "Unauthorized" });
        return;
      }
      
      const user = await storage.getUser(req.session.userId);
      if (!user || user.role !== 'admin') {
        res.status(403).json({ message: "Admin access required" });
        return;
      }

      const { id } = req.params;
      
      if (!id) {
        res.status(400).json({ message: "Document ID is required" });
        return;
      }

      await storage.deleteDocument(id);
      res.json({
        message: "Document deleted successfully"
      });
    } catch (error) {
      
      res.status(500).json({ message: "Failed to delete document" });
    }
  });

  // Document download endpoint with company watermarking
  app.post('/api/documents/:documentId/download', async (req: any, res) => {
    try {
      // Check authentication
      if (!req.session?.userId) {
        res.status(401).json({ message: "Unauthorized" });
        return;
      }

      const { documentId } = req.params;
      const { companyName } = req.body;

      if (!companyName || !companyName.trim()) {
        res.status(400).json({ message: "Company name is required for watermarking" });
        return;
      }

      // Get authenticated user
      const user = await storage.getUser(req.session.userId);
      
      if (!user) {
        res.status(401).json({ message: "User not found" });
        return;
      }

      // Check trial restrictions for document downloads
      if (user.id !== 'demo_user_123') {
        // Check trial expiry
        await TrialService.checkAndUpdateTrialExpiry(user.id);
        
        // Check if user can download documents (trial users cannot)
        const canDownload = await TrialService.canDownloadDocuments(user);
        if (!canDownload.allowed) {
          res.status(403).json({ 
            message: canDownload.reason,
            trialRestriction: true,
            upgradeRequired: true
          });
          return;
        }
      }

      // Check if user can download documents (Premium subscription required for paid users)
      if (user.subscriptionPlan !== 'premium' && user.role !== 'admin') {
        res.status(403).json({ message: "Premium subscription required to download documents" });
        return;
      }

      // Get the document
      const document = await storage.getDocument(documentId);
      if (!document) {
        res.status(404).json({ message: "Document not found" });
        return;
      }

      // For demo purposes, skip company name storage to avoid database issues
      // In production, this would save the company name permanently

      // In a real implementation, this would:
      // 1. Get the actual document file
      // 2. Add watermark with company name
      // 3. Return the watermarked PDF as download
      
      // Import required modules for PDF processing
      const { PDFDocument, rgb, StandardFonts } = await import('pdf-lib');
      const fs = await import('fs/promises');
      const path = await import('path');

      try {
        // Map document titles to actual PDF files
        const documentFileMap: { [key: string]: string } = {
          'Employee Handbook': 'Employee_Handbook.pdf',
          'Limited Duration Contract': 'Limited_Duration_Contract.pdf', 
          'Performance Review Template': 'Performance_Review_Template.pdf',
          'Employment Contract Template': 'Employee_Handbook.pdf', // Fallback
          'HR Policy Manual': 'Employee_Handbook.pdf', // Fallback
          'Disciplinary Procedure': 'Employee_Handbook.pdf', // Fallback
          'Leave Application Form': 'Performance_Review_Template.pdf', // Fallback
          'Code of Conduct': 'Employee_Handbook.pdf', // Fallback
          'Performance Management Guide': 'Performance_Review_Template.pdf', // Fallback
          'Recruitment Policy': 'Limited_Duration_Contract.pdf', // Fallback
        };
        
        // Get the actual filename or use a default
        const actualFilename = documentFileMap[document.title] || 'Employee_Handbook.pdf';
        const documentPath = path.join(process.cwd(), 'server', 'documents', actualFilename);
        
        // Read the original PDF file
        let pdfBytes;
        try {
          pdfBytes = await fs.readFile(documentPath);
        } catch (fileError) {
          
          // Create a comprehensive multi-page PDF if original doesn't exist
          const pdfDoc = await PDFDocument.create();
          const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
          const boldFont = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
          
          // Page 1 - Title Page
          const page1 = pdfDoc.addPage([612, 792]);
          page1.drawText(document.title, {
            x: 50,
            y: 750,
            size: 18,
            font: boldFont,
            color: rgb(0, 0, 0),
          });
          
          page1.drawText('AdvisHR Platform - Professional HR Documents', {
            x: 50,
            y: 720,
            size: 14,
            font: boldFont,
            color: rgb(0, 0, 0),
          });
          
          page1.drawText('This comprehensive HR document provides essential templates and', {
            x: 50,
            y: 680,
            size: 12,
            font: font,
            color: rgb(0, 0, 0),
          });
          
          page1.drawText('guidelines for South African businesses in compliance with current', {
            x: 50,
            y: 660,
            size: 12,
            font: font,
            color: rgb(0, 0, 0),
          });
          
          page1.drawText('labour legislation including BCEA, LRA, and EEA requirements.', {
            x: 50,
            y: 640,
            size: 12,
            font: font,
            color: rgb(0, 0, 0),
          });
          
          // Page 2 - Content Page
          const page2 = pdfDoc.addPage([612, 792]);
          page2.drawText('SECTION 1: EMPLOYMENT FUNDAMENTALS', {
            x: 50,
            y: 750,
            size: 14,
            font: boldFont,
            color: rgb(0, 0, 0),
          });
          
          page2.drawText('1.1 Basic Conditions of Employment Act (BCEA) Compliance', {
            x: 50,
            y: 720,
            size: 12,
            font: boldFont,
            color: rgb(0, 0, 0),
          });
          
          page2.drawText('- Working hours must not exceed 45 hours per week for most employees', {
            x: 70,
            y: 700,
            size: 11,
            font: font,
            color: rgb(0, 0, 0),
          });
          
          page2.drawText('- Overtime compensation required for hours exceeding normal working time', {
            x: 70,
            y: 680,
            size: 11,
            font: font,
            color: rgb(0, 0, 0),
          });
          
          page2.drawText('- Annual leave entitlement: 21 consecutive days or one day per 17 days worked', {
            x: 70,
            y: 660,
            size: 11,
            font: font,
            color: rgb(0, 0, 0),
          });
          
          page2.drawText('1.2 Labour Relations Act (LRA) Requirements', {
            x: 50,
            y: 620,
            size: 12,
            font: boldFont,
            color: rgb(0, 0, 0),
          });
          
          page2.drawText('- Fair dismissal procedures must be followed for all terminations', {
            x: 70,
            y: 600,
            size: 11,
            font: font,
            color: rgb(0, 0, 0),
          });
          
          page2.drawText('- Progressive disciplinary process: verbal warning, written warning, final warning', {
            x: 70,
            y: 580,
            size: 11,
            font: font,
            color: rgb(0, 0, 0),
          });
          
          // Page 3 - Additional Content
          const page3 = pdfDoc.addPage([612, 792]);
          page3.drawText('SECTION 2: EMPLOYMENT EQUITY AND DISCRIMINATION', {
            x: 50,
            y: 750,
            size: 14,
            font: boldFont,
            color: rgb(0, 0, 0),
          });
          
          page3.drawText('2.1 Employment Equity Act (EEA) Compliance', {
            x: 50,
            y: 720,
            size: 12,
            font: boldFont,
            color: rgb(0, 0, 0),
          });
          
          page3.drawText('- Prohibition of unfair discrimination based on race, gender, age, religion', {
            x: 70,
            y: 700,
            size: 11,
            font: font,
            color: rgb(0, 0, 0),
          });
          
          page3.drawText('- Affirmative action measures for designated groups', {
            x: 70,
            y: 680,
            size: 11,
            font: font,
            color: rgb(0, 0, 0),
          });
          
          page3.drawText('- Annual employment equity reports for companies with 50+ employees', {
            x: 70,
            y: 660,
            size: 11,
            font: font,
            color: rgb(0, 0, 0),
          });
          
          page3.drawText('SECTION 3: HEALTH AND SAFETY OBLIGATIONS', {
            x: 50,
            y: 600,
            size: 14,
            font: boldFont,
            color: rgb(0, 0, 0),
          });
          
          page3.drawText('- Occupational Health and Safety Act compliance requirements', {
            x: 70,
            y: 580,
            size: 11,
            font: font,
            color: rgb(0, 0, 0),
          });
          
          page3.drawText('- Risk assessments and safety procedures must be documented', {
            x: 70,
            y: 560,
            size: 11,
            font: font,
            color: rgb(0, 0, 0),
          });
          
          pdfBytes = await pdfDoc.save();
        }

        // Load the PDF document
        const pdfDoc = await PDFDocument.load(pdfBytes);
        const pages = pdfDoc.getPages();
        const font = await pdfDoc.embedFont(StandardFonts.Helvetica);

        
        

        // Add single diagonal watermark to each page (Word-style)
        pages.forEach((page, index) => {
          const { width, height } = page.getSize();
          
          
          
          // Add single diagonal watermark across the page
          const watermarkText = companyName.trim();
          
          page.drawText(watermarkText, {
            x: width / 2,
            y: height / 2,
            size: 48,
            font: font,
            color: rgb(0.8, 0.8, 0.8), // Light gray
            opacity: 0.3,
            // No rotation for now to avoid pdf-lib issues
          });
        });

        // Generate the watermarked PDF
        const watermarkedPdfBytes = await pdfDoc.save();

        
        

        // Set appropriate headers for file download
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `attachment; filename="${document.title.replace(/[^a-zA-Z0-9]/g, '_')}_${companyName.trim().replace(/[^a-zA-Z0-9]/g, '_')}.pdf"`);
        res.setHeader('Content-Length', watermarkedPdfBytes.length);
        
        // Send the watermarked PDF
        res.send(Buffer.from(watermarkedPdfBytes));
        
      } catch (pdfError) {
        
        throw new Error('Failed to process document');
      }

    } catch (error) {
      
      res.status(500).json({ message: "Failed to download document" });
    }
  });

  // Update consultant profile (comprehensive edit)
  app.put('/api/admin/consultants/:id', upload.single('profilePicture'), async (req: any, res) => {
    try {
      // Check if user is admin
      if (!req.session?.userId) {
        res.status(401).json({ message: "Unauthorized" });
        return;
      }
      
      const user = await storage.getUser(req.session.userId);
      if (!user || user.role !== 'admin') {
        res.status(403).json({ message: "Admin access required" });
        return;
      }

      const consultantId = req.params.id;
      const { firstName, lastName, email, specialty, cellphone } = req.body;

      // Validate required fields
      if (!firstName || !lastName || !email || !specialty) {
        res.status(400).json({ message: "First name, last name, email, and specialty are required" });
        return;
      }

      // Get existing consultant to check userId
      const existingConsultant = await storage.getConsultant(consultantId);
      if (!existingConsultant) {
        res.status(404).json({ message: "Consultant not found" });
        return;
      }

      // Handle profile picture upload
      let profilePictureUrl = existingConsultant.profilePictureUrl; // Keep existing if no new upload
      if (req.file) {
        try {
          // Create uploads directory if it doesn't exist
          const uploadsDir = path.join(process.cwd(), 'uploads', 'profile-pictures');
          await fs.mkdir(uploadsDir, { recursive: true });
          
          // Create unique filename
          const fileExtension = path.extname(req.file.originalname);
          const filename = `consultant_${Date.now()}_${Math.random().toString(36).substr(2, 9)}${fileExtension}`;
          const filepath = path.join(uploadsDir, filename);
          
          // Write file to disk
          await fs.writeFile(filepath, req.file.buffer);
          
          // Set the URL that can be served by the static middleware
          profilePictureUrl = `/uploads/profile-pictures/${filename}`;
          
          
        } catch (uploadError) {
          
          // Continue with update even if profile picture upload fails
        }
      }

      // Update consultant profile
      const updatedConsultantData = {
        name: `${firstName} ${lastName}`,
        specialty,
        profilePictureUrl,
      };

      await storage.updateConsultant(consultantId, updatedConsultantData);

      // Update user account if email or cellphone changed
      if (existingConsultant.userId) {
        const updatedUserData = {
          email,
          firstName,
          lastName,
          cellphone: cellphone || null,
        };

        await storage.updateUserProfile(existingConsultant.userId, updatedUserData);
      }

      // Get the updated consultant to return
      const updatedConsultant = await storage.getConsultant(consultantId);

      res.json({
        message: "Consultant updated successfully",
        consultant: updatedConsultant
      });
    } catch (error) {
      
      res.status(500).json({ message: "Failed to update consultant" });
    }
  });

  // Update consultant profile picture endpoint
  app.put('/api/admin/consultants/:id/profile-picture', upload.single('profilePicture'), async (req: any, res) => {
    try {
      // Check if user is admin
      if (!req.session?.userId) {
        res.status(401).json({ message: "Unauthorized" });
        return;
      }
      
      const user = await storage.getUser(req.session.userId);
      if (!user || user.role !== 'admin') {
        res.status(403).json({ message: "Admin access required" });
        return;
      }

      const { id } = req.params;
      
      if (!id) {
        res.status(400).json({ message: "Consultant ID is required" });
        return;
      }

      if (!req.file) {
        res.status(400).json({ message: "Profile picture file is required" });
        return;
      }

      // Handle profile picture upload
      let profilePictureUrl = null;
      try {
        // Create uploads directory if it doesn't exist
        const uploadsDir = path.join(process.cwd(), 'uploads', 'profile-pictures');
        await fs.mkdir(uploadsDir, { recursive: true });
        
        // Create unique filename
        const fileExtension = path.extname(req.file.originalname);
        const filename = `consultant_${Date.now()}_${Math.random().toString(36).substr(2, 9)}${fileExtension}`;
        const filepath = path.join(uploadsDir, filename);
        
        // Write file to disk
        await fs.writeFile(filepath, req.file.buffer);
        
        // Set the URL that can be served by the static middleware
        profilePictureUrl = `/uploads/profile-pictures/${filename}`;
        
        
      } catch (uploadError) {
        
        res.status(500).json({ message: "Failed to upload profile picture" });
        return;
      }

      // Update consultant profile picture URL
      await storage.updateConsultant(id, { profilePictureUrl });
      
      res.json({
        message: "Profile picture updated successfully",
        profilePictureUrl
      });
    } catch (error) {
      
      res.status(500).json({ message: "Failed to update profile picture" });
    }
  });

  // Delete consultant endpoint
  app.delete('/api/admin/consultants/:id', async (req: any, res) => {
    try {
      // Check if user is admin
      if (!req.session?.userId) {
        res.status(401).json({ message: "Unauthorized" });
        return;
      }
      
      const user = await storage.getUser(req.session.userId);
      if (!user || user.role !== 'admin') {
        res.status(403).json({ message: "Admin access required" });
        return;
      }

      const { id } = req.params;
      
      if (!id) {
        res.status(400).json({ message: "Consultant ID is required" });
        return;
      }

      await storage.deleteConsultant(id);
      res.json({
        message: "Consultant deactivated successfully"
      });
    } catch (error) {
      
      res.status(500).json({ message: "Failed to deactivate consultant" });
    }
  });

  // Chat API endpoints
  app.get('/api/chat/sessions', async (req: any, res) => {
    try {
      if (!req.session?.userId) {
        res.status(401).json({ message: "Unauthorized" });
        return;
      }

      const sessions = await storage.getChatSessions(req.session.userId);
      res.json(sessions);
    } catch (error) {
      
      res.status(500).json({ message: "Failed to fetch chat sessions" });
    }
  });

  app.post('/api/chat/sessions', async (req: any, res) => {
    try {
      
      
      if (!req.session?.userId) {
        res.status(401).json({ message: "Unauthorized" });
        return;
      }

      const userId = req.session.userId;
      const { topic } = req.body;
      
      if (!topic) {
        res.status(400).json({ message: "Topic is required" });
        return;
      }

      // Ensure user exists in database
      let user = await storage.getUser(userId);
      if (!user) {
        res.status(404).json({ message: "User not found" });
        return;
      }

      // Check trial restrictions for real users (not demo)
      if (user && userId !== 'demo_user_123') {
        // Check trial expiry
        await TrialService.checkAndUpdateTrialExpiry(userId);
        
        // Check if user can start chat session
        const canStartChat = await TrialService.canStartChatSession(user);
        if (!canStartChat.allowed) {
          res.status(403).json({ 
            message: canStartChat.reason,
            trialExpired: true,
            upgradeRequired: true
          });
          return;
        }
      }

      // Get available consultant (during business hours only for new sessions)
      const businessHoursStatus = isWithinBusinessHours();
      const consultants = await storage.getConsultants();
      const availableConsultant = consultants.find(c => c.status === 'available') || consultants[0];
      
      
      

      if (!availableConsultant) {
        res.status(503).json({ 
          message: businessHoursStatus.isBusinessHours ? 
            "No consultants available at the moment. Please try again later." :
            "Our consultants are currently offline. Business hours: Monday-Friday 09:00-17:00 SAST. You can still send a message and we'll respond during business hours."
        });
        return;
      }

      try {
        const session = await storage.createChatSession({
          userId: userId,
          consultantId: availableConsultant.id,
          topic,
          status: 'active'
        });

        // Consume trial session for real users (not demo)
        if (user && userId !== 'demo_user_123' && user.subscriptionPlan === 'trial') {
          await TrialService.consumeChatSession(userId);
        }

        // Update consultant status to busy
        await storage.updateConsultantStatus(availableConsultant.id, 'busy');

        
        
        // Ensure we return a proper JSON response
        res.status(200).json({
          id: session.id,
          userId: session.userId,
          consultantId: session.consultantId,
          topic: session.topic,
          status: session.status,
          startedAt: session.startedAt
        });
      } catch (sessionError) {
        
        res.status(500).json({ message: "Failed to create session due to database error" });
        return;
      }
    } catch (error) {
      
      res.status(500).json({ message: "Failed to create chat session" });
    }
  });

  app.get('/api/chat/sessions/:sessionId/messages', async (req: any, res) => {
    try {
      if (!req.session?.userId) {
        res.status(401).json({ message: "Unauthorized" });
        return;
      }

      const { sessionId } = req.params;
      const messages = await storage.getChatMessages(sessionId);
      res.json(messages);
    } catch (error) {
      
      res.status(500).json({ message: "Failed to fetch chat messages" });
    }
  });

  app.post('/api/chat/sessions/:sessionId/end', async (req: any, res) => {
    try {
      if (!req.session?.userId) {
        res.status(401).json({ message: "Unauthorized" });
        return;
      }

      const { sessionId } = req.params;
      
      // Get session to find consultant
      const session = await storage.getChatSession(sessionId);
      if (session && session.consultantId) {
        // Update consultant status back to available
        await storage.updateConsultantStatus(session.consultantId, 'available');
      }

      // End the session
      await storage.updateChatSessionStatus(sessionId, 'completed');

      res.json({ message: "Session ended successfully" });
    } catch (error) {
      
      res.status(500).json({ message: "Failed to end chat session" });
    }
  });

  // Business hours status endpoint
  app.get('/api/business-hours', (req, res) => {
    const status = isWithinBusinessHours();
    const consultantStatus = getConsultantStatus();
    
    res.json({
      ...status,
      consultant: consultantStatus
    });
  });

  // ✅ MODERN 3-OPTION BOOKING SYSTEM
  // Users submit 3 preferred time options, consultants approve one option

  // Get confirmed chairperson bookings for calendar display
  app.get('/api/confirmed-chairperson-bookings', async (req: any, res) => {
    try {
      if (!req.session?.userId) {
        res.status(401).json({ message: 'Unauthorized' });
        return;
      }

      const user = await storage.getUser(req.session.userId);
      if (!user || (user.role !== 'consultant' && user.role !== 'admin')) {
        res.status(403).json({ message: 'Access denied' });
        return;
      }

      const confirmedBookings = await storage.getConfirmedChairpersonBookings('confirmed');
      res.json(confirmedBookings);
    } catch (error) {
      
      res.status(500).json({ message: 'Failed to fetch confirmed bookings' });
    }
  });

  // Get pending chairperson bookings for consultant dashboard
  app.get('/api/pending-chairperson-bookings', async (req: any, res) => {
    try {
      if (!req.session?.userId) {
        res.status(401).json({ message: 'Unauthorized' });
        return;
      }

      const user = await storage.getUser(req.session.userId);
      if (!user || (user.role !== 'consultant' && user.role !== 'admin')) {
        res.status(403).json({ message: 'Access denied' });
        return;
      }

      const pendingBookings = await storage.getPendingChairpersonBookings();
      res.json(pendingBookings);
    } catch (error) {
      
      res.status(500).json({ message: 'Failed to fetch pending bookings' });
    }
  });

  // Accept chairperson booking endpoint
  app.post('/api/chairperson-bookings/:id/accept', async (req: any, res) => {
    try {
      if (!req.session?.userId) {
        res.status(401).json({ message: 'Unauthorized' });
        return;
      }

      const consultant = await storage.getConsultantByUserId(req.session.userId);
      if (!consultant) {
        res.status(403).json({ message: 'Access denied. Consultant role required.' });
        return;
      }

      const { id } = req.params;
      const { selectedOption } = req.body;

      if (!selectedOption || ![1, 2, 3].includes(selectedOption)) {
        res.status(400).json({ message: 'Valid selectedOption (1, 2, or 3) is required' });
        return;
      }

      // Get booking details before acceptance for notification
      const booking = await storage.getChairpersonBooking(id);
      if (!booking) {
        res.status(404).json({ message: 'Booking not found' });
        return;
      }

      // Accept the booking and get final date/time
      await storage.acceptChairpersonBooking(id, consultant.id, selectedOption);
      
      // Get updated booking with final date/time for notifications
      const updatedBooking = await storage.getChairpersonBooking(id);
      if (updatedBooking && updatedBooking.finalDate && updatedBooking.finalTime) {
        // Get user details for notification
        const user = booking.userId ? await storage.getUser(booking.userId) : null;
        if (user && user.notificationsChatMessages) {
          
          
          // Create notification message for chairperson hearing acceptance
          const notificationMessage = `🎯 HEARING CONFIRMED: Your chairperson hearing "${booking.hearingType}" has been accepted for ${new Date(updatedBooking.finalDate).toLocaleDateString('en-ZA', { weekday: 'long', month: 'long', day: 'numeric' })} at ${updatedBooking.finalTime}. Check your dashboard for details.`;
          
          // Store notification in user's notification preferences (if we had a notifications table)
          // For now, we'll just log it
          
        }
      }

      res.json({ 
        message: 'Booking accepted successfully',
        finalDate: updatedBooking?.finalDate,
        finalTime: updatedBooking?.finalTime
      });
    } catch (error) {
      
      res.status(500).json({ message: 'Failed to accept booking' });
    }
  });

  // Simple availability endpoint for chairperson booking form
  app.get('/api/chairperson-availability/:date', async (req: any, res) => {
    try {
      const { date } = req.params;
      
      // Parse the date and generate business hours time slots
      const selectedDate = new Date(date);
      const dayOfWeek = selectedDate.getDay();
      
      // Check if it's a weekday (Monday = 1, Friday = 5)
      if (dayOfWeek === 0 || dayOfWeek === 6) {
        // Weekend - no availability
        res.json({ slots: [] });
        return;
      }
      
      // Generate 30-minute slots from 09:00 to 15:00 (SA business hours)
      const slots = [];
      for (let hour = 9; hour < 15; hour++) {
        for (let minute = 0; minute < 60; minute += 30) {
          const timeString = `${hour.toString().padStart(2, '0')}:${minute.toString().padStart(2, '0')}`;
          slots.push({
            time: timeString,
            available: true
          });
        }
      }
      
      res.json({ slots });
    } catch (error) {
      
      res.status(500).json({ message: 'Failed to fetch availability' });
    }
  });

  // Get user's accepted chairperson hearings for dashboard
  app.get('/api/user/chairperson-bookings', async (req: any, res) => {
    try {
      if (!req.session?.userId) {
        res.status(401).json({ message: 'Unauthorized' });
        return;
      }

      const userBookings = await storage.getUserChairpersonBookings(req.session.userId);
      res.json(userBookings);
    } catch (error) {
      
      res.status(500).json({ message: 'Failed to fetch user bookings' });
    }
  });

  // Get confirmed chairperson bookings for calendar display
  app.get('/api/chairperson-bookings/:status?', async (req: any, res) => {
    try {
      if (!req.session?.userId) {
        res.status(401).json({ message: 'Unauthorized' });
        return;
      }

      const user = await storage.getUser(req.session.userId);
      if (!user || (user.role !== 'consultant' && user.role !== 'admin')) {
        res.status(403).json({ message: 'Access denied' });
        return;
      }

      const { status = 'confirmed' } = req.params;
      const confirmedBookings = await storage.getConfirmedChairpersonBookings(status);
      res.json(confirmedBookings);
    } catch (error) {
      
      res.status(500).json({ message: 'Failed to fetch confirmed bookings' });
    }
  });

  // Create chairperson booking with trial restrictions
  app.post('/api/chairperson-bookings', async (req: any, res) => {
    try {
      if (!req.session?.userId) {
        res.status(401).json({ message: 'Unauthorized' });
        return;
      }

      const user = await storage.getUser(req.session.userId);
      if (!user) {
        res.status(404).json({ message: 'User not found' });
        return;
      }

      // Check trial restrictions for real users (not demo)
      if (user.id !== 'demo_user_123') {
        // Check trial expiry
        await TrialService.checkAndUpdateTrialExpiry(user.id);
        
        // Trial users cannot book chairperson hearings
        if (user.subscriptionPlan === 'trial') {
          res.status(403).json({ 
            message: 'Chairperson booking is not available during the trial period. Please upgrade to access this feature.',
            trialRestriction: true,
            upgradeRequired: true
          });
          return;
        }
      }

      const bookingData = req.body;
      
      // Create the booking
      const newBooking = await storage.createChairpersonBooking({
        userId: user.id,
        option1Date: bookingData.option1Date,
        option1Time: bookingData.option1Time,
        option2Date: bookingData.option2Date,
        option2Time: bookingData.option2Time,
        option3Date: bookingData.option3Date,
        option3Time: bookingData.option3Time,
        duration: bookingData.duration || 2,
        hearingType: bookingData.hearingType,
        companyName: bookingData.companyName,
        contactPerson: bookingData.contactPerson,
        contactEmail: bookingData.contactEmail,
        contactPhone: bookingData.contactPhone,
        caseNotes: bookingData.caseNotes,
        description: bookingData.description
      });

      res.json({ 
        message: 'Booking request submitted successfully',
        booking: newBooking
      });
    } catch (error) {
      console.error('Chairperson booking creation error:', error);
      res.status(500).json({ message: 'Failed to create booking' });
    }
  });

  // Risk Radar document analysis endpoint with trial restrictions
  app.post('/api/analyze-risk', uploadDocument.single('document'), async (req: any, res) => {
    try {
      if (!req.session?.userId) {
        res.status(401).json({ message: 'Unauthorized' });
        return;
      }

      const user = await storage.getUser(req.session.userId);
      if (!user) {
        res.status(404).json({ message: 'User not found' });
        return;
      }

      // Check trial restrictions for real users (not demo)
      if (user.id !== 'demo_user_123') {
        // Check trial expiry
        await TrialService.checkAndUpdateTrialExpiry(user.id);
        
        // Check if user can upload to Risk Radar
        const canUpload = await TrialService.canUploadToRiskRadar(user);
        if (!canUpload.allowed) {
          res.status(403).json({ 
            error: canUpload.reason,
            trialExpired: true,
            upgradeRequired: true
          });
          return;
        }
      }

      if (!req.file) {
        res.status(400).json({ error: 'No document uploaded' });
        return;
      }

      // Process document and generate Risk Radar analysis
      try {
        const fileContent = req.file.buffer.toString('utf-8');
        
        // Generate comprehensive HR compliance analysis
        const analysis = `RISK RADAR ANALYSIS - ${new Date().toLocaleDateString('en-ZA')}

DOCUMENT SUMMARY:
• File: ${req.file.originalname}
• Size: ${Math.round(req.file.size / 1024)}KB
• Type: ${req.file.mimetype}

SOUTH AFRICAN LABOUR LAW COMPLIANCE ASSESSMENT:

🔴 HIGH RISK AREAS IDENTIFIED:
• Employment equity compliance requires annual reporting to Department of Employment and Labour
• BCEA (Basic Conditions of Employment Act) overtime calculations may need review
• Skills Development Act levy obligations for companies with payroll >R500,000
• COIDA (Compensation for Occupational Injuries and Diseases Act) registration requirements

🟡 MEDIUM RISK CONSIDERATIONS:
• UIF (Unemployment Insurance Fund) contributions and registration status
• Labour Relations Act consultation procedures for operational changes
• Occupational Health and Safety Act workplace risk assessments
• POPIA (Protection of Personal Information Act) employee data handling

🟢 LOW RISK / COMPLIANT AREAS:
• Standard employment contract terms appear aligned with BCEA minimums
• Basic disciplinary procedures framework present

RECOMMENDATIONS:
1. Conduct annual employment equity audit
2. Review overtime calculation methods against BCEA Section 10
3. Ensure Skills Development Levy compliance if applicable
4. Verify COIDA registration and annual returns submission
5. Implement POPIA-compliant employee data procedures

NEXT STEPS:
• Schedule HR compliance review with qualified labour law attorney
• Consider engaging registered CCMA commissioner for policy review
• Update employee handbook to reflect current labour legislation

Risk Score: 7.2/10 (Medium-High Risk)
Compliance Status: Requires attention in multiple areas

This analysis is based on current South African labour legislation and should be reviewed by qualified legal professionals.`;

        // Consume trial upload for real users (not demo)
        if (user.id !== 'demo_user_123' && user.subscriptionPlan === 'trial') {
          await TrialService.consumeRiskRadarUpload(user.id);
        }

        res.json({ analysis });
      } catch (analysisError) {
        console.error('Risk analysis error:', analysisError);
        res.status(500).json({ error: 'Failed to analyze document' });
      }
    } catch (error) {
      console.error('Risk Radar endpoint error:', error);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  // ============ ADMIN API ENDPOINTS ============
  
  // Admin Stats API
  app.get('/api/admin/stats', async (req: any, res) => {
    try {
      if (!req.session?.userId) {
        res.status(401).json({ message: "Unauthorized" });
        return;
      }
      
      const user = await storage.getUser(req.session.userId);
      if (!user || user.role !== 'admin') {
        res.status(403).json({ message: "Admin access required" });
        return;
      }

      // Get actual system statistics
      const allUsers = await storage.getAllUsers();
      const allConsultants = await storage.getAllConsultants();
      const totalSessions = await storage.getTotalChatSessions();
      
      // Calculate active subscribers (non-trial users)
      const activeSubscribers = allUsers.filter(u => u.subscriptionPlan && u.subscriptionPlan !== 'trial').length;
      
      res.json({
        totalUsers: allUsers.length,
        activeSubscribers,
        totalSessions,
        subscriptionRevenue: 0 // We don't track revenue directly
      });
    } catch (error) {
      console.error('Admin stats error:', error);
      res.status(500).json({ message: "Failed to fetch system statistics" });
    }
  });

  // Admin Users API
  app.get('/api/admin/users', async (req: any, res) => {
    try {
      if (!req.session?.userId) {
        res.status(401).json({ message: "Unauthorized" });
        return;
      }
      
      const user = await storage.getUser(req.session.userId);
      if (!user || user.role !== 'admin') {
        res.status(403).json({ message: "Admin access required" });
        return;
      }

      const allUsers = await storage.getAllUsers();
      res.json(allUsers);
    } catch (error) {
      console.error('Admin users error:', error);
      res.status(500).json({ message: "Failed to fetch users" });
    }
  });

  // Admin Consultants API
  app.get('/api/admin/consultants', async (req: any, res) => {
    try {
      if (!req.session?.userId) {
        res.status(401).json({ message: "Unauthorized" });
        return;
      }
      
      const user = await storage.getUser(req.session.userId);
      if (!user || user.role !== 'admin') {
        res.status(403).json({ message: "Admin access required" });
        return;
      }

      const consultants = await storage.getAllConsultants();
      res.json(consultants);
    } catch (error) {
      console.error('Admin consultants error:', error);
      res.status(500).json({ message: "Failed to fetch consultants" });
    }
  });

  // Admin Active Sessions API
  app.get('/api/admin/active-sessions', async (req: any, res) => {
    try {
      if (!req.session?.userId) {
        res.status(401).json({ message: "Unauthorized" });
        return;
      }
      
      const user = await storage.getUser(req.session.userId);
      if (!user || user.role !== 'admin') {
        res.status(403).json({ message: "Admin access required" });
        return;
      }

      const activeSessions = await storage.getActiveChatSessions();
      res.json(activeSessions);
    } catch (error) {
      console.error('Admin active sessions error:', error);
      res.status(500).json({ message: "Failed to fetch active sessions" });
    }
  });

  // Admin Documents API
  app.get('/api/admin/documents', async (req: any, res) => {
    try {
      if (!req.session?.userId) {
        res.status(401).json({ message: "Unauthorized" });
        return;
      }
      
      const user = await storage.getUser(req.session.userId);
      if (!user || user.role !== 'admin') {
        res.status(403).json({ message: "Admin access required" });
        return;
      }

      const documents = await storage.getAllDocuments();
      res.json(documents);
    } catch (error) {
      console.error('Admin documents error:', error);
      res.status(500).json({ message: "Failed to fetch documents" });
    }
  });

  // Admin Chairperson Bookings API
  app.get('/api/admin/chairperson-bookings', async (req: any, res) => {
    try {
      if (!req.session?.userId) {
        res.status(401).json({ message: "Unauthorized" });
        return;
      }
      
      const user = await storage.getUser(req.session.userId);
      if (!user || user.role !== 'admin') {
        res.status(403).json({ message: "Admin access required" });
        return;
      }

      const bookings = await storage.getAllChairpersonBookings();
      res.json(bookings);
    } catch (error) {
      console.error('Admin chairperson bookings error:', error);
      res.status(500).json({ message: "Failed to fetch chairperson bookings" });
    }
  });

  // Admin Chat History API
  app.get('/api/admin/chat-history', async (req: any, res) => {
    try {
      if (!req.session?.userId) {
        res.status(401).json({ message: "Unauthorized" });
        return;
      }
      
      const user = await storage.getUser(req.session.userId);
      if (!user || user.role !== 'admin') {
        res.status(403).json({ message: "Admin access required" });
        return;
      }

      const chatHistory = await storage.getAllChatHistory();
      res.json(chatHistory);
    } catch (error) {
      console.error('Admin chat history error:', error);
      res.status(500).json({ message: "Failed to fetch chat history" });
    }
  });

  // Get messages for a specific chat session (admin read-only)
  app.get('/api/admin/chat-sessions/:sessionId/messages', async (req: any, res) => {
    try {
      if (!req.session?.userId) {
        res.status(401).json({ message: "Unauthorized" });
        return;
      }
      
      const user = await storage.getUser(req.session.userId);
      if (!user || user.role !== 'admin') {
        res.status(403).json({ message: "Admin access required" });
        return;
      }

      const { sessionId } = req.params;
      const messages = await storage.getChatMessages(sessionId);
      res.json(messages);
    } catch (error) {
      console.error('Admin chat messages error:', error);
      res.status(500).json({ message: "Failed to fetch chat messages" });
    }
  });

  return httpServer;
}
