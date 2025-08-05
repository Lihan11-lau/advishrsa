import {
  users,
  consultants,
  chatSessions,
  chatMessages,
  documents,
  chairpersonBookings,
  passwordResetTokens,
  deviceFingerprints,
  hrMetadata,
  weeklyTrends,

  type User,
  type UpsertUser,
  type Consultant,
  type InsertConsultant,
  type ChatSession,
  type InsertChatSession,
  type ChatMessage,
  type InsertChatMessage,
  type Document,
  type InsertDocument,
  type ChairpersonBooking,
  type InsertChairpersonBooking,
  type SelectHrMetadata,
  type InsertHrMetadata,
  type SelectWeeklyTrends,
  type InsertWeeklyTrends,

} from "@shared/schema";
import { db } from "./db";
import { eq, desc, and, sql, like, or, gte } from "drizzle-orm";
import { sanitizeDbQuery } from './security';

export interface IStorage {
  // User operations (required for Replit Auth)
  getUser(id: string): Promise<User | undefined>;
  getUserByEmail(email: string): Promise<User | undefined>;

  upsertUser(user: UpsertUser): Promise<User>;
  updateUser(id: string, updates: Partial<User>): Promise<User>;
  updateUserProfile(id: string, updates: Partial<User>): Promise<User>;
  updateUserPassword(id: string, password: string): Promise<void>;
  createConsultantUser(userData: any): Promise<User>;
  
  // Password reset operations
  createPasswordResetToken(data: { email: string; token: string; expiresAt: Date }): Promise<void>;
  getPasswordResetToken(token: string): Promise<{ email: string; expiresAt: Date; used: boolean } | undefined>;
  markPasswordResetTokenAsUsed(token: string): Promise<void>;
  
  // Consultant operations
  getConsultants(): Promise<Consultant[]>;
  getAllConsultants(): Promise<Consultant[]>;
  getConsultantByUserId(userId: string): Promise<Consultant | undefined>;
  getConsultantByEmailAndPassword(email: string, password: string): Promise<Consultant | undefined>;
  createConsultant(consultant: InsertConsultant): Promise<Consultant>;
  updateConsultantStatus(id: string, status: string): Promise<void>;
  updateConsultant(id: string, updates: Partial<Consultant>): Promise<void>;
  getConsultant(id: string): Promise<Consultant | undefined>;
  deleteConsultant(id: string): Promise<void>;
  getConsultantBookings(consultantId: string, startDate: Date, endDate: Date): Promise<any[]>;
  
  // Chat operations
  getChatSessions(userId: string): Promise<ChatSession[]>;
  createChatSession(session: InsertChatSession): Promise<ChatSession>;
  getChatSession(id: string): Promise<ChatSession | undefined>;
  updateChatSessionStatus(id: string, status: string): Promise<void>;
  
  // Message operations
  getChatMessages(sessionId: string): Promise<ChatMessage[]>;
  createChatMessage(message: InsertChatMessage): Promise<ChatMessage>;
  

  
  // Document operations
  getDocuments(category?: string): Promise<Document[]>;
  getDocument(id: string): Promise<Document | undefined>;
  createDocument(document: InsertDocument): Promise<Document>;
  updateDocumentDownloads(id: string): Promise<void>;
  deleteDocument(id: string): Promise<void>;
  
  // Device fingerprint operations (trial abuse prevention)
  checkDeviceFingerprint(fingerprint: string): Promise<{ hasUsedTrial: boolean; trialCount: number }>;
  recordDeviceFingerprint(fingerprint: string, userId: string): Promise<void>;
  
  // WorkPulse HR metadata operations
  recordHrMetadata(metadata: InsertHrMetadata): Promise<SelectHrMetadata>;
  getWeeklyTrends(week?: string): Promise<SelectWeeklyTrends | undefined>;
  updateWeeklyTrends(trends: InsertWeeklyTrends): Promise<SelectWeeklyTrends>;
  generateWeeklyTrends(week: string): Promise<SelectWeeklyTrends>;
  updateDeviceTrialUsage(fingerprint: string): Promise<void>;
  
  // Session exclusivity operations
  getActiveSessionForUser(userId: string): Promise<ChatSession | undefined>;
  isConsultantAvailableForUser(consultantId: string, userId: string): Promise<boolean>;
  
  // Admin operations
  getSystemStats(): Promise<{
    totalUsers: number;
    activeSubscribers: number;
    totalSessions: number;
    monthlyRevenue: number;
  }>;
  getSubscriptionRevenue(): Promise<number>;
  getActiveChatSessions(): Promise<any[]>;
  getAllUsers(): Promise<User[]>;
  getAllChatHistory(): Promise<any[]>;
  getTotalChatSessions(): Promise<number>;
  getAllDocuments(): Promise<Document[]>;
  getAllChairpersonBookings(): Promise<any[]>;
  
  // Consultant operations
  getConsultantStats(consultantId: string): Promise<any>;
  getConsultantSessions(consultantId: string): Promise<any[]>;
  getConsultantChatHistory(consultantId: string): Promise<any[]>;
  
  // Chairperson booking operations
  getChairpersonBookings(userId: string): Promise<ChairpersonBooking[]>;
  createChairpersonBooking(booking: InsertChairpersonBooking): Promise<ChairpersonBooking>;
  getChairpersonBooking(id: string): Promise<ChairpersonBooking | undefined>;
  updateChairpersonBookingStatus(id: string, status: string): Promise<void>;
  getChairpersonAvailability(date: string): Promise<string[]>;
  getPendingChairpersonBookings(): Promise<ChairpersonBooking[]>;
  acceptChairpersonBooking(bookingId: string, consultantId: string, selectedOption?: number): Promise<void>;
  getConsultantCalendar(consultantId: string): Promise<ChairpersonBooking[]>;
  getConfirmedChairpersonBookings(status?: string): Promise<ChairpersonBooking[]>;
  getUserChairpersonBookings(userId: string): Promise<ChairpersonBooking[]>;


}

export class DatabaseStorage implements IStorage {
  // User operations
  async getUser(id: string): Promise<User | undefined> {
    const [user] = await db.select().from(users).where(eq(users.id, id));
    return user;
  }

  async getUserByEmail(email: string): Promise<User | undefined> {
    const [user] = await db.select().from(users).where(eq(users.email, email));
    return user;
  }



  async upsertUser(userData: UpsertUser): Promise<User> {
    // First try to find existing user by email
    const existingUser = await this.getUserByEmail(userData.email!);
    
    if (existingUser) {
      // Update existing user
      const [user] = await db
        .update(users)
        .set({
          ...userData,
          updatedAt: new Date(),
        })
        .where(eq(users.email, userData.email!))
        .returning();
      return user;
    } else {
      // Create new user
      const [user] = await db
        .insert(users)
        .values({
          ...userData,
          // Set trial defaults for new users
          subscriptionPlan: "trial",
          subscriptionStatus: "trial",
          sessionsRemaining: 1,
          isTrialActive: true,
          trialExpiresAt: new Date(Date.now() + 3 * 24 * 60 * 60 * 1000), // 3 days from now
        })
        .returning();
      return user;
    }
  }

  async updateUser(id: string, updates: Partial<User>): Promise<User> {
    const [user] = await db
      .update(users)
      .set({
        ...updates,
        updatedAt: new Date(),
      })
      .where(eq(users.id, id))
      .returning();
    return user;
  }

  async updateUserProfile(id: string, updates: Partial<User>): Promise<User> {
    const [user] = await db
      .update(users)
      .set({
        ...updates,
        updatedAt: new Date(),
      })
      .where(eq(users.id, id))
      .returning();
    return user;
  }

  async updateUserPassword(id: string, password: string): Promise<void> {
    await db
      .update(users)
      .set({ 
        password,
        updatedAt: new Date(),
      })
      .where(eq(users.id, id));
  }

  async createUser(userData: any): Promise<User> {
    const [user] = await db
      .insert(users)
      .values({
        ...userData,
        createdAt: new Date(),
        updatedAt: new Date(),
      })
      .returning();
    return user;
  }

  async createConsultantUser(userData: any): Promise<User> {
    const [user] = await db
      .insert(users)
      .values({
        id: userData.email, // Use email as ID for now
        email: userData.email,
        password: userData.password, // CRITICAL: Save the hashed password!
        firstName: userData.firstName,
        lastName: userData.lastName,
        cellphone: userData.cellphone,
        role: userData.role,
        subscriptionPlan: userData.subscriptionPlan || 'premium',
        subscriptionStatus: userData.subscriptionStatus || 'active',
        sessionsUsed: 0,
        sessionsRemaining: 0,
        isTrialActive: false,
        createdAt: new Date(),
        updatedAt: new Date(),
      })
      .returning();
    return user;
  }

  // Password reset operations
  async createPasswordResetToken(data: { email: string; token: string; expiresAt: Date }): Promise<void> {
    await db
      .insert(passwordResetTokens)
      .values({
        email: data.email,
        token: data.token,
        expiresAt: data.expiresAt,
        used: false,
      });
  }

  async getPasswordResetToken(token: string): Promise<{ email: string; expiresAt: Date; used: boolean } | undefined> {
    const [resetToken] = await db
      .select()
      .from(passwordResetTokens)
      .where(eq(passwordResetTokens.token, token));
    
    if (!resetToken) return undefined;
    
    return {
      email: resetToken.email,
      expiresAt: resetToken.expiresAt,
      used: resetToken.used || false
    };
  }

  async markPasswordResetTokenAsUsed(token: string): Promise<void> {
    await db
      .update(passwordResetTokens)
      .set({ used: true })
      .where(eq(passwordResetTokens.token, token));
  }

  // Consultant operations
  async getConsultants(): Promise<Consultant[]> {
    return await db.select().from(consultants).orderBy(desc(consultants.createdAt));
  }

  async getConsultantByUserId(userId: string): Promise<Consultant | undefined> {
    const [consultant] = await db
      .select()
      .from(consultants)
      .where(eq(consultants.userId, userId));
    return consultant;
  }

  async getConsultantByEmailAndPassword(email: string, password: string): Promise<Consultant | undefined> {
    // Import bcrypt here since we need it for password comparison
    const bcrypt = await import('bcryptjs');
    
    // Find the user first by email and role
    const [user] = await db
      .select()
      .from(users)
      .where(and(eq(users.email, email), eq(users.role, 'consultant')));
    
    if (!user || !user.password) return undefined;
    
    // Verify password using bcrypt
    const passwordMatch = await bcrypt.compare(password, user.password);
    if (!passwordMatch) return undefined;
    
    // Then get the consultant profile for this user
    const [consultant] = await db
      .select()
      .from(consultants)
      .where(eq(consultants.userId, user.id));
    
    return consultant;
  }

  async createConsultant(consultant: InsertConsultant): Promise<Consultant> {
    const [newConsultant] = await db
      .insert(consultants)
      .values(consultant)
      .returning();
    return newConsultant;
  }

  async updateConsultantStatus(id: string, status: string): Promise<void> {
    await db
      .update(consultants)
      .set({ status, updatedAt: new Date() })
      .where(eq(consultants.id, id));
  }

  async deleteConsultant(id: string): Promise<void> {
    await db
      .delete(consultants)
      .where(eq(consultants.id, id));
  }

  async getConsultant(id: string): Promise<Consultant | undefined> {
    const [consultant] = await db
      .select()
      .from(consultants)
      .where(eq(consultants.id, id));
    return consultant;
  }

  async updateConsultant(consultantId: string, updates: Partial<any>): Promise<void> {
    await db.update(consultants)
      .set({ ...updates, updatedAt: new Date() })
      .where(eq(consultants.id, consultantId));
  }

  async getAllConsultants(): Promise<Consultant[]> {
    return await db.select().from(consultants).orderBy(desc(consultants.createdAt));
  }

  async getConsultantBookings(consultantId: string, startDate: Date, endDate: Date): Promise<any[]> {
    return await db
      .select()
      .from(chairpersonBookings)
      .where(
        and(
          eq(chairpersonBookings.consultantId, consultantId),
          eq(chairpersonBookings.status, "confirmed")
        )
      )
      .orderBy(desc(chairpersonBookings.createdAt));
  }

  // Chat operations
  async getChatSessions(userId: string): Promise<ChatSession[]> {
    return await db
      .select()
      .from(chatSessions)
      .where(eq(chatSessions.userId, userId))
      .orderBy(desc(chatSessions.createdAt));
  }

  async createChatSession(session: InsertChatSession): Promise<ChatSession> {
    try {
      
      const [newSession] = await db
        .insert(chatSessions)
        .values({
          userId: session.userId,
          consultantId: session.consultantId,
          topic: session.topic,
          status: session.status || 'active'
        })
        .returning();
      
      
      return newSession;
    } catch (error) {
      
      throw new Error(`Failed to create chat session: ${error instanceof Error ? error.message : 'Unknown error'}`);
    }
  }

  async getChatSession(id: string): Promise<any> {
    const [session] = await db
      .select({
        id: chatSessions.id,
        userId: chatSessions.userId,
        consultantId: chatSessions.consultantId,
        topic: chatSessions.topic,
        status: chatSessions.status,
        startedAt: chatSessions.startedAt,
        endedAt: chatSessions.endedAt,
        rating: chatSessions.rating,
        createdAt: chatSessions.createdAt,
        updatedAt: chatSessions.updatedAt,
        user: {
          id: users.id,
          email: users.email,
          firstName: users.firstName,
          lastName: users.lastName,
          companyName: users.companyName,
          industry: users.industry,
          cellphone: users.cellphone,
          subscriptionPlan: users.subscriptionPlan,
          sessionsUsed: users.sessionsUsed,
          sessionsRemaining: users.sessionsRemaining,
          createdAt: users.createdAt,
        }
      })
      .from(chatSessions)
      .leftJoin(users, eq(chatSessions.userId, users.id))
      .where(eq(chatSessions.id, id));
    return session;
  }

  async updateChatSessionStatus(id: string, status: string): Promise<void> {
    await db
      .update(chatSessions)
      .set({ status, updatedAt: new Date() })
      .where(eq(chatSessions.id, id));
  }

  // Message operations
  async getChatMessages(sessionId: string): Promise<ChatMessage[]> {
    return await db
      .select()
      .from(chatMessages)
      .where(eq(chatMessages.sessionId, sessionId))
      .orderBy(chatMessages.createdAt);
  }

  async createChatMessage(message: InsertChatMessage): Promise<ChatMessage> {
    const [newMessage] = await db
      .insert(chatMessages)
      .values(message)
      .returning();
    return newMessage;
  }



  // Document operations
  async getDocuments(category?: string): Promise<Document[]> {
    const query = db.select().from(documents);
    
    if (category) {
      return await query.where(eq(documents.category, category)).orderBy(desc(documents.createdAt));
    }
    
    return await query.orderBy(desc(documents.createdAt));
  }

  async getDocument(id: string): Promise<Document | undefined> {
    const [document] = await db
      .select()
      .from(documents)
      .where(eq(documents.id, id));
    return document;
  }

  async createDocument(document: InsertDocument): Promise<Document> {
    const [newDocument] = await db
      .insert(documents)
      .values(document)
      .returning();
    return newDocument;
  }

  async updateDocumentDownloads(id: string): Promise<void> {
    await db
      .update(documents)
      .set({ downloads: sql`${documents.downloads} + 1` })
      .where(eq(documents.id, id));
  }

  async deleteDocument(id: string): Promise<void> {
    await db
      .delete(documents)
      .where(eq(documents.id, id));
  }

  // Admin operations
  // Session reset functionality
  async resetMonthlySessions(): Promise<void> {
    const now = new Date();
    const firstOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
    
    // Get all users who need session reset
    const usersToReset = await db.select().from(users).where(
      and(
        sql`${users.lastSessionReset} < ${firstOfMonth}`,
        sql`${users.subscriptionStatus} = 'active'`
      )
    );
    
    // Reset sessions based on subscription plan
    for (const user of usersToReset) {
      let newSessionCount = 0;
      switch (user.subscriptionPlan) {
        case 'basic':
          newSessionCount = 5;
          break;
        case 'standard':
          newSessionCount = 10;
          break;
        case 'premium':
          newSessionCount = 15;
          break;
        case 'initiator':
          newSessionCount = 4;
          break;
      }
      
      await db.update(users)
        .set({
          sessionsRemaining: newSessionCount,
          sessionsUsed: 0,
          lastSessionReset: now,
          updatedAt: now,
        })
        .where(eq(users.id, user.id));
    }
  }

  async getSystemStats(): Promise<{
    totalUsers: number;
    activeSubscribers: number;
    totalSessions: number;
    monthlyRevenue: number;
  }> {
    const [totalUsersResult] = await db
      .select({ count: sql<number>`count(*)` })
      .from(users);
    
    const [activeSubscribersResult] = await db
      .select({ count: sql<number>`count(*)` })
      .from(users)
      .where(eq(users.subscriptionStatus, "active"));
    
    const [totalSessionsResult] = await db
      .select({ count: sql<number>`count(*)` })
      .from(chatSessions);

    const monthlyRevenue = await this.getSubscriptionRevenue();

    return {
      totalUsers: totalUsersResult.count,
      activeSubscribers: activeSubscribersResult.count,
      totalSessions: totalSessionsResult.count,
      monthlyRevenue,
    };
  }

  async getSubscriptionRevenue(): Promise<number> {
    // Get all active subscribers with their subscription plans
    const activeSubscribers = await db
      .select({ 
        subscriptionPlan: users.subscriptionPlan 
      })
      .from(users)
      .where(eq(users.subscriptionStatus, "active"));

    // Calculate monthly revenue based on subscription plan prices
    let totalRevenue = 0;
    const planPrices = {
      basic: 499,      // R499/month
      standard: 799,   // R799/month  
      premium: 1299,   // R1299/month
      initiator: 599   // R599/month
    };

    activeSubscribers.forEach(subscriber => {
      const planPrice = planPrices[subscriber.subscriptionPlan as keyof typeof planPrices];
      if (planPrice) {
        totalRevenue += planPrice;
      }
    });

    return totalRevenue;
  }

  async getActiveChatSessions(): Promise<any[]> {
    const activeSessions = await db
      .select({
        id: chatSessions.id,
        topic: chatSessions.topic,
        startedAt: chatSessions.startedAt,
        consultant: {
          id: consultants.id,
          userId: consultants.userId,
          specialty: consultants.specialty,
        },
        user: {
          id: users.id,
          email: users.email,
          firstName: users.firstName,
          lastName: users.lastName,
        },
      })
      .from(chatSessions)
      .leftJoin(consultants, eq(chatSessions.consultantId, consultants.id))
      .leftJoin(users, eq(chatSessions.userId, users.id))
      .where(eq(chatSessions.status, "active"))
      .orderBy(desc(chatSessions.startedAt));

    return activeSessions;
  }

  async getAllUsers(): Promise<User[]> {
    return await db.select().from(users);
  }

  async getAllChatHistory(): Promise<any[]> {
    const sessions = await db
      .select({
        id: chatSessions.id,
        topic: chatSessions.topic,
        status: chatSessions.status,
        createdAt: chatSessions.createdAt,
        updatedAt: chatSessions.updatedAt,
        userId: chatSessions.userId,
        consultantId: chatSessions.consultantId,
        clientFirstName: users.firstName,
        clientLastName: users.lastName,
        clientEmail: users.email,
      })
      .from(chatSessions)
      .leftJoin(users, eq(chatSessions.userId, users.id))
      .orderBy(desc(chatSessions.createdAt));

    // Get consultant details for each session
    const enrichedSessions = await Promise.all(
      sessions.map(async (session) => {
        let consultantInfo = null;
        if (session.consultantId) {
          const consultant = await this.getUser(session.consultantId);
          const consultantProfile = await this.getConsultantByUserId(session.consultantId);
          consultantInfo = {
            firstName: consultant?.firstName,
            lastName: consultant?.lastName,
            email: consultant?.email,
            specialty: consultantProfile?.specialty,
          };
        }

        // Get message count for this session
        const [messageCount] = await db
          .select({ count: sql<number>`count(*)` })
          .from(chatMessages)
          .where(eq(chatMessages.sessionId, session.id));

        // Get last message timestamp
        const [lastMessage] = await db
          .select({ createdAt: chatMessages.createdAt })
          .from(chatMessages)
          .where(eq(chatMessages.sessionId, session.id))
          .orderBy(desc(chatMessages.createdAt))
          .limit(1);

        return {
          ...session,
          consultantInfo,
          messageCount: messageCount.count,
          lastMessage: lastMessage?.createdAt,
        };
      })
    );

    return enrichedSessions;
  }

  async getTotalChatSessions(): Promise<number> {
    const [result] = await db
      .select({ count: sql<number>`count(*)` })
      .from(chatSessions);
    return result.count;
  }

  async getAllDocuments(): Promise<Document[]> {
    return await db.select().from(documents).orderBy(desc(documents.createdAt));
  }

  async getAllChairpersonBookings(): Promise<any[]> {
    // Use direct SQL query to match actual database columns
    const result = await db.execute(sql`
      SELECT 
        cb.id,
        cb.user_id as "userId",
        cb.consultant_id as "consultantId",
        cb.hearing_type as "hearingType",
        cb.company_name as "companyName",
        cb.contact_person as "contactPerson",
        cb.contact_email as "contactEmail",
        cb.contact_phone as "contactPhone",
        cb.date as "finalDate",
        cb.time as "finalTime",
        cb.status,
        cb.duration,
        cb.description,
        cb.created_at as "createdAt",
        cb.updated_at as "updatedAt",
        u.first_name as "userFirstName",
        u.last_name as "userLastName",
        u.email as "userEmail",
        u.company_name as "userCompany"
      FROM chairperson_bookings cb
      LEFT JOIN users u ON cb.user_id = u.id
      ORDER BY cb.created_at DESC
    `);

    const bookings = result.rows;

    // Enrich with consultant information
    const enrichedBookings = await Promise.all(
      bookings.map(async (booking) => {
        let consultantInfo = null;
        if (booking.consultantId) {
          const consultant = await this.getUser(booking.consultantId);
          const consultantProfile = await this.getConsultantByUserId(booking.consultantId);
          consultantInfo = {
            firstName: consultant?.firstName,
            lastName: consultant?.lastName,
            email: consultant?.email,
            specialty: consultantProfile?.specialty,
          };
        }

        return {
          ...booking,
          consultantInfo,
        };
      })
    );

    return enrichedBookings as any[];
  }

  async getConsultantStats(consultantId: string): Promise<any> {
    const consultant = await db.query.consultants.findFirst({
      where: eq(consultants.id, consultantId),
      with: {
        user: true
      }
    });

    if (!consultant) {
      return null;
    }

    // Get sessions separately
    const sessions = await db.query.chatSessions.findMany({
      where: eq(chatSessions.consultantId, consultantId)
    });

    const completedSessions = sessions.filter(s => s.status === 'completed').length;
    const totalSessions = sessions.length;
    const avgResponseTime = 5;
    const totalClients = new Set(sessions.map(s => s.userId)).size;

    return {
      totalSessions,
      completedSessions,
      averageRating: consultant.rating || 0,
      avgResponseTime,
      totalClients,
      monthlyEarnings: completedSessions * 50,
      clients: [],
    };
  }

  async getConsultantSessions(consultantId: string): Promise<any[]> {
    return await db.query.chatSessions.findMany({
      where: eq(chatSessions.consultantId, consultantId),
      with: {
        user: true
      },
      orderBy: [desc(chatSessions.createdAt)]
    });
  }

  async getConsultantChatHistory(consultantId: string): Promise<any[]> {
    return await db.query.chatSessions.findMany({
      where: and(
        eq(chatSessions.consultantId, consultantId),
        eq(chatSessions.status, 'completed')
      ),
      with: {
        user: true
      },
      orderBy: [desc(chatSessions.createdAt)]
    });
  }

  // Chairperson booking operations
  async getChairpersonBookings(userId: string): Promise<ChairpersonBooking[]> {
    const bookings = await db.query.chairpersonBookings.findMany({
      where: eq(chairpersonBookings.userId, userId),
      with: {
        consultant: {
          with: {
            user: true,
          },
        },
      },
      orderBy: [desc(chairpersonBookings.createdAt)],
    });
    return bookings;
  }

  async createChairpersonBooking(booking: InsertChairpersonBooking): Promise<ChairpersonBooking> {
    // Calculate estimated cost for record keeping
    const duration = booking.duration || 1;
    const costPerHour = 950;
    const subtotal = duration * costPerHour;
    const vat = subtotal * 0.15;
    const totalCost = subtotal + vat;

    const [newBooking] = await db
      .insert(chairpersonBookings)
      .values({
        ...booking,
        totalCost: totalCost.toString(),
        status: "pending",
      })
      .returning();

    return newBooking;
  }

  async getChairpersonBooking(id: string): Promise<ChairpersonBooking | undefined> {
    const booking = await db.query.chairpersonBookings.findFirst({
      where: eq(chairpersonBookings.id, id),
      with: {
        consultant: {
          with: {
            user: true,
          },
        },
      },
    });
    return booking;
  }

  async updateChairpersonBookingStatus(id: string, status: string): Promise<void> {
    await db
      .update(chairpersonBookings)
      .set({ status, updatedAt: new Date() })
      .where(eq(chairpersonBookings.id, id));
  }



  async getPendingChairpersonBookings(): Promise<ChairpersonBooking[]> {
    const bookings = await db
      .select({
        id: chairpersonBookings.id,
        userId: chairpersonBookings.userId,
        option1Date: chairpersonBookings.option1Date,
        option1Time: chairpersonBookings.option1Time,
        option2Date: chairpersonBookings.option2Date,
        option2Time: chairpersonBookings.option2Time,
        option3Date: chairpersonBookings.option3Date,
        option3Time: chairpersonBookings.option3Time,
        finalDate: chairpersonBookings.finalDate,
        finalTime: chairpersonBookings.finalTime,
        selectedOption: chairpersonBookings.selectedOption,
        duration: chairpersonBookings.duration,
        hearingType: chairpersonBookings.hearingType,
        expectedCharge: chairpersonBookings.expectedCharge,
        companyName: chairpersonBookings.companyName,
        contactPerson: chairpersonBookings.contactPerson,
        contactEmail: chairpersonBookings.contactEmail,
        contactPhone: chairpersonBookings.contactPhone,
        caseNotes: chairpersonBookings.caseNotes,
        description: chairpersonBookings.description,
        totalCost: chairpersonBookings.totalCost,
        status: chairpersonBookings.status,
        createdAt: chairpersonBookings.createdAt,
        updatedAt: chairpersonBookings.updatedAt,
        acceptedAt: chairpersonBookings.acceptedAt,
        acceptedBy: chairpersonBookings.acceptedBy,
        consultantId: chairpersonBookings.consultantId,
        userFirstName: users.firstName,
        userLastName: users.lastName,
        userEmail: users.email,
        userCompany: users.companyName,
      })
      .from(chairpersonBookings)
      .leftJoin(users, eq(chairpersonBookings.userId, users.id))
      .where(eq(chairpersonBookings.status, 'pending'))
      .orderBy(desc(chairpersonBookings.createdAt));

    return bookings;
  }

  async acceptChairpersonBooking(bookingId: string, consultantId: string, selectedOption: number): Promise<void> {
    // First get the booking to extract the selected date/time
    const booking = await this.getChairpersonBooking(bookingId);
    if (!booking) throw new Error('Booking not found');

    let finalDate: string;
    let finalTime: string;

    switch (selectedOption) {
      case 1:
        finalDate = booking.option1Date;
        finalTime = booking.option1Time;
        break;
      case 2:
        finalDate = booking.option2Date;
        finalTime = booking.option2Time;
        break;
      case 3:
        finalDate = booking.option3Date;
        finalTime = booking.option3Time;
        break;
      default:
        throw new Error('Invalid option selected');
    }

    await db
      .update(chairpersonBookings)
      .set({
        status: 'confirmed',
        consultantId: consultantId,
        selectedOption: selectedOption,
        finalDate: finalDate,
        finalTime: finalTime,
        acceptedAt: new Date(),
        acceptedBy: consultantId,
        updatedAt: new Date(),
      })
      .where(eq(chairpersonBookings.id, bookingId));
  }

  async getConsultantCalendar(consultantId: string): Promise<any[]> {
    const bookings = await db
      .select({
        id: chairpersonBookings.id,
        userId: chairpersonBookings.userId,
        finalDate: chairpersonBookings.finalDate,
        finalTime: chairpersonBookings.finalTime,
        duration: chairpersonBookings.duration,
        hearingType: chairpersonBookings.hearingType,
        companyName: chairpersonBookings.companyName,
        contactPerson: chairpersonBookings.contactPerson,
        contactEmail: chairpersonBookings.contactEmail,
        contactPhone: chairpersonBookings.contactPhone,
        description: chairpersonBookings.description,
        totalCost: chairpersonBookings.totalCost,
        status: chairpersonBookings.status,
        createdAt: chairpersonBookings.createdAt,
        updatedAt: chairpersonBookings.updatedAt,
        acceptedAt: chairpersonBookings.acceptedAt,
        acceptedBy: chairpersonBookings.acceptedBy,
        consultantId: chairpersonBookings.consultantId,
        userFirstName: users.firstName,
        userLastName: users.lastName,
        userEmail: users.email,
        userCompany: users.companyName,
      })
      .from(chairpersonBookings)
      .leftJoin(users, eq(chairpersonBookings.userId, users.id))
      .where(eq(chairpersonBookings.consultantId, consultantId))
      .orderBy(desc(chairpersonBookings.createdAt));

    return bookings as any[];
  }

  async getUserChairpersonBookings(userId: string): Promise<ChairpersonBooking[]> {
    // Direct SQL query to avoid schema conflicts
    const result = await db.execute(sql`
      SELECT 
        cb.id,
        cb.user_id as "userId",
        cb.date as "finalDate",
        cb.time as "finalTime", 
        cb.duration,
        cb.hearing_type as "hearingType",
        cb.company_name as "companyName",
        cb.contact_person as "contactPerson",
        cb.contact_email as "contactEmail",
        cb.contact_phone as "contactPhone",
        cb.description,
        cb.status,
        cb.created_at as "createdAt",
        cb.accepted_at as "acceptedAt",
        cb.consultant_id as "consultantId",
        c.name as "consultantName"
      FROM chairperson_bookings cb
      LEFT JOIN consultants c ON cb.consultant_id = c.id
      WHERE cb.user_id = ${userId} 
        AND cb.status = 'confirmed'
      ORDER BY cb.accepted_at DESC, cb.created_at DESC
    `);

    return result.rows as any[];
  }

  async getConfirmedChairpersonBookings(status: string = 'confirmed'): Promise<any[]> {
    const bookings = await db
      .select({
        id: chairpersonBookings.id,
        userId: chairpersonBookings.userId,
        finalDate: chairpersonBookings.finalDate,
        finalTime: chairpersonBookings.finalTime,
        duration: chairpersonBookings.duration,
        hearingType: chairpersonBookings.hearingType,
        companyName: chairpersonBookings.companyName,
        contactPerson: chairpersonBookings.contactPerson,
        contactEmail: chairpersonBookings.contactEmail,
        contactPhone: chairpersonBookings.contactPhone,
        description: chairpersonBookings.description,
        totalCost: chairpersonBookings.totalCost,
        status: chairpersonBookings.status,
        createdAt: chairpersonBookings.createdAt,
        updatedAt: chairpersonBookings.updatedAt,
        acceptedAt: chairpersonBookings.acceptedAt,
        acceptedBy: chairpersonBookings.acceptedBy,
        consultantId: chairpersonBookings.consultantId,
        userFirstName: users.firstName,
        userLastName: users.lastName,
        userEmail: users.email,
        userCompany: users.companyName,
      })
      .from(chairpersonBookings)
      .leftJoin(users, eq(chairpersonBookings.userId, users.id))
      .where(eq(chairpersonBookings.status, status))
      .orderBy(desc(chairpersonBookings.createdAt));

    return bookings as any[];
  }

  async getChairpersonBookingsByDate(date: string): Promise<ChairpersonBooking[]> {
    const bookings = await db.query.chairpersonBookings.findMany({
      where: eq(chairpersonBookings.finalDate, date),
      with: {
        consultant: {
          with: {
            user: true,
          },
        },
      },
    });
    return bookings;
  }

  async getChairpersonAvailability(date: string): Promise<string[]> {
    // Parse the date and check if it's a weekday (Monday-Friday)
    const selectedDate = new Date(date);
    const dayOfWeek = selectedDate.getDay(); // 0 = Sunday, 1 = Monday, ..., 6 = Saturday
    
    if (dayOfWeek === 0 || dayOfWeek === 6) {
      return []; // No slots available on weekends
    }

    // Generate business hours time slots (09:00 - 15:00, 30-minute intervals)
    const timeSlots = [];
    for (let hour = 9; hour < 15; hour++) {
      timeSlots.push(`${hour.toString().padStart(2, '0')}:00`);
      timeSlots.push(`${hour.toString().padStart(2, '0')}:30`);
    }

    // Get existing bookings for this date
    const existingBookings = await this.getChairpersonBookingsByDate(date);
    const bookedTimes = existingBookings.map(booking => booking.finalTime).filter(Boolean);

    // Filter out already booked time slots
    const availableSlots = timeSlots.filter(time => !bookedTimes.includes(time));

    return availableSlots;
  }

  // Device fingerprint operations (trial abuse prevention)
  async checkDeviceFingerprint(fingerprint: string): Promise<{ hasUsedTrial: boolean; trialCount: number }> {
    const [device] = await db
      .select()
      .from(deviceFingerprints)
      .where(eq(deviceFingerprints.fingerprint, fingerprint));
    
    if (!device) {
      return { hasUsedTrial: false, trialCount: 0 };
    }
    
    return {
      hasUsedTrial: device.hasUsedTrial || false,
      trialCount: device.trialCount || 0
    };
  }
  
  async recordDeviceFingerprint(fingerprint: string, userId: string): Promise<void> {
    try {
      await db
        .insert(deviceFingerprints)
        .values({
          fingerprint,
          firstUserId: userId,
          hasUsedTrial: true,
          trialCount: 1
        });
    } catch (error) {
      // If device already exists, update it
      await db
        .update(deviceFingerprints)
        .set({
          hasUsedTrial: true,
          trialCount: sql`${deviceFingerprints.trialCount} + 1`,
          updatedAt: new Date()
        })
        .where(eq(deviceFingerprints.fingerprint, fingerprint));
    }
  }
  
  async updateDeviceTrialUsage(fingerprint: string): Promise<void> {
    await db
      .update(deviceFingerprints)
      .set({
        hasUsedTrial: true,
        trialCount: sql`${deviceFingerprints.trialCount} + 1`,
        updatedAt: new Date()
      })
      .where(eq(deviceFingerprints.fingerprint, fingerprint));
  }
  
  // Session exclusivity operations
  async getActiveSessionForUser(userId: string): Promise<ChatSession | undefined> {
    const [session] = await db
      .select()
      .from(chatSessions)
      .where(and(
        eq(chatSessions.userId, userId),
        eq(chatSessions.status, 'active')
      ))
      .orderBy(desc(chatSessions.createdAt));
    
    return session;
  }
  
  async isConsultantAvailableForUser(consultantId: string, userId: string): Promise<boolean> {
    // Check if consultant has any active exclusive sessions with other users
    const [activeSession] = await db
      .select()
      .from(chatSessions)
      .where(and(
        eq(chatSessions.consultantId, consultantId),
        eq(chatSessions.status, 'active'),
        eq(chatSessions.isExclusive, true),
        sql`${chatSessions.userId} != ${userId}` // Different user
      ));
    
    // If consultant has active exclusive session with another user, not available
    return !activeSession;
  }

  // WorkPulse HR metadata operations
  async recordHrMetadata(metadata: InsertHrMetadata): Promise<SelectHrMetadata> {
    const [newMetadata] = await db
      .insert(hrMetadata)
      .values(metadata)
      .returning();
    return newMetadata;
  }

  async getWeeklyTrends(week?: string): Promise<SelectWeeklyTrends | undefined> {
    const currentWeek = week || this.getCurrentWeek();
    const [trends] = await db
      .select()
      .from(weeklyTrends)
      .where(eq(weeklyTrends.week, currentWeek));
    return trends;
  }

  async updateWeeklyTrends(trends: InsertWeeklyTrends): Promise<SelectWeeklyTrends> {
    const [updatedTrends] = await db
      .insert(weeklyTrends)
      .values({
        ...trends,
        lastUpdated: new Date(),
      })
      .onConflictDoUpdate({
        target: weeklyTrends.week,
        set: {
          ...trends,
          lastUpdated: new Date(),
        },
      })
      .returning();
    return updatedTrends;
  }

  async generateWeeklyTrends(week: string): Promise<SelectWeeklyTrends> {
    // Get all metadata for the specified week
    const weeklyData = await db
      .select()
      .from(hrMetadata)
      .where(eq(hrMetadata.week, week));

    // Calculate actual trends from data, with fallbacks for empty data
    const categoryCounts = weeklyData.reduce((acc, item) => {
      acc[item.category] = (acc[item.category] || 0) + 1;
      return acc;
    }, {} as Record<string, number>);
    
    const topIssue = Object.entries(categoryCounts)
      .sort(([,a], [,b]) => b - a)[0]?.[0] || "No issues reported yet";

    // Calculate most uploaded document type
    const docTypeCounts = weeklyData
      .filter(item => item.documentType)
      .reduce((acc, item) => {
        acc[item.documentType!] = (acc[item.documentType!] || 0) + 1;
        return acc;
      }, {} as Record<string, number>);
    
    const mostUploadedDoc = Object.entries(docTypeCounts)
      .sort(([,a], [,b]) => b - a)[0]?.[0] || "No documents uploaded yet";

    // Calculate risk by industry from actual user data
    const industryRisks = weeklyData
      .filter(item => item.industry && item.riskScore)
      .reduce((acc, item) => {
        if (!acc[item.industry!]) {
          acc[item.industry!] = { total: 0, count: 0 };
        }
        acc[item.industry!].total += item.riskScore!;
        acc[item.industry!].count += 1;
        return acc;
      }, {} as Record<string, { total: number; count: number }>);

    const riskByIndustry = Object.entries(industryRisks).reduce((acc, [industry, data]) => {
      acc[industry] = Math.round(data.total / data.count);
      return acc;
    }, {} as Record<string, number>);

    const highestRiskIndustry = Object.entries(riskByIndustry)
      .sort(([,a], [,b]) => b - a)[0]?.[0] || "Insufficient data";

    // Get trending keywords from actual data
    const keywords = weeklyData
      .filter(item => item.keyword)
      .map(item => item.keyword!)
      .filter((keyword, index, arr) => arr.indexOf(keyword) === index)
      .slice(0, 5);

    // If no keywords, use fallback
    const trendingKeywords = keywords.length > 0 ? keywords : ["No trending topics yet"];

    // Note: totalChats, totalDocuments, totalRiskAnalyses removed for privacy

    const trends: InsertWeeklyTrends = {
      week,
      topIssue,
      mostUploadedDoc,
      highestRiskIndustry,
      riskByIndustry,
      trendingKeywords,
    };

    return await this.updateWeeklyTrends(trends);
  }

  private getCurrentWeek(): string {
    const now = new Date();
    const year = now.getFullYear();
    const onejan = new Date(year, 0, 1);
    const week = Math.ceil((((now.getTime() - onejan.getTime()) / 86400000) + onejan.getDay() + 1) / 7);
    return `${year}-${week.toString().padStart(2, '0')}`;
  }


  // Calendar operations removed - using 3-option booking approval system
}

export const storage = new DatabaseStorage();
