import { storage } from "./storage";
import type { User } from "@shared/schema";

export interface TrialLimits {
  chatSessions: number;
  riskRadarUploads: number;
  chairpersonBooking: boolean;
  daysRemaining: number;
  isExpired: boolean;
}

export class TrialService {
  // Get trial status and remaining limits
  static async getTrialStatus(user: User): Promise<TrialLimits> {
    const now = new Date();
    const trialExpired = user.trialExpiresAt ? now > user.trialExpiresAt : false;
    
    // Calculate days remaining
    let daysRemaining = 0;
    if (user.trialExpiresAt && !trialExpired) {
      const timeRemaining = user.trialExpiresAt.getTime() - now.getTime();
      daysRemaining = Math.ceil(timeRemaining / (1000 * 60 * 60 * 24));
    }

    return {
      chatSessions: Math.max(0, 2 - (user.sessionsUsed || 0)), // 2 sessions total
      riskRadarUploads: Math.max(0, 1 - (user.riskRadarUploadsUsed || 0)), // 1 upload total
      chairpersonBooking: false, // No chairperson booking for trial users
      daysRemaining: Math.max(0, daysRemaining),
      isExpired: trialExpired || user.subscriptionPlan !== 'trial'
    };
  }

  // Check if user can start a chat session
  static async canStartChatSession(user: User): Promise<{ allowed: boolean; reason?: string }> {
    if (user.subscriptionPlan !== 'trial') {
      return { allowed: true }; // Paid users have no restrictions
    }

    const trialStatus = await this.getTrialStatus(user);
    
    if (trialStatus.isExpired) {
      return { 
        allowed: false, 
        reason: "Your 3-day trial has expired. Please upgrade to continue using chat sessions." 
      };
    }

    if (trialStatus.chatSessions <= 0) {
      return { 
        allowed: false, 
        reason: `You've used all ${2} trial chat sessions. Upgrade to continue chatting with consultants.` 
      };
    }

    return { allowed: true };
  }

  // Check if user can download documents
  static async canDownloadDocuments(user: User): Promise<{ allowed: boolean; reason?: string }> {
    if (user.subscriptionPlan === 'trial') {
      return { 
        allowed: false, 
        reason: "Document downloads are not available during the trial period. You can view documents but cannot download them. Please upgrade to access document downloads." 
      };
    }
    
    return { allowed: true }; // All paid users can download documents
  }

  // Check if user can upload to Risk Radar
  static async canUploadToRiskRadar(user: User): Promise<{ allowed: boolean; reason?: string }> {
    if (user.subscriptionPlan !== 'trial') {
      return { allowed: true }; // Paid users have no restrictions
    }

    const trialStatus = await this.getTrialStatus(user);
    
    if (trialStatus.isExpired) {
      return { 
        allowed: false, 
        reason: "Your 3-day trial has expired. Please upgrade to continue using Risk Radar." 
      };
    }

    if (trialStatus.riskRadarUploads <= 0) {
      return { 
        allowed: false, 
        reason: "You've used your 1 trial Risk Radar upload. Upgrade to analyze more documents." 
      };
    }

    return { allowed: true };
  }

  // Check if user can book chairperson
  static async canBookChairperson(user: User): Promise<{ allowed: boolean; reason?: string }> {
    if (user.subscriptionPlan === 'trial') {
      return { 
        allowed: false, 
        reason: "Chairperson booking is not available during the trial period. Please upgrade to Premium or Initiator plan." 
      };
    }

    // Only Premium and Initiator plans can book chairperson
    if (user.subscriptionPlan !== 'premium' && user.subscriptionPlan !== 'initiator') {
      return { 
        allowed: false, 
        reason: "Chairperson booking requires Premium or Initiator subscription." 
      };
    }

    return { allowed: true };
  }

  // Initialize trial period for new user
  static async initializeTrialPeriod(userId: string): Promise<void> {
    const user = await storage.getUser(userId);
    if (!user) return;

    const now = new Date();
    const trialEndDate = new Date(now.getTime() + (3 * 24 * 60 * 60 * 1000)); // 3 days from now

    await storage.updateUserProfile(userId, {
      subscriptionPlan: 'trial',
      subscriptionStatus: 'trial',
      trialExpiresAt: trialEndDate,
      isTrialActive: true,
      sessionsRemaining: 2,
      riskRadarUploadsUsed: 0,
      trialDaysRemaining: 3
    });
  }

  // Consume a trial chat session
  static async consumeChatSession(userId: string): Promise<void> {
    const user = await storage.getUser(userId);
    if (!user || user.subscriptionPlan !== 'trial') return;

    await storage.updateUserProfile(userId, {
      sessionsUsed: (user.sessionsUsed || 0) + 1,
      sessionsRemaining: Math.max(0, 2 - ((user.sessionsUsed || 0) + 1))
    });
  }

  // Consume a trial Risk Radar upload
  static async consumeRiskRadarUpload(userId: string): Promise<void> {
    const user = await storage.getUser(userId);
    if (!user || user.subscriptionPlan !== 'trial') return;

    await storage.updateUserProfile(userId, {
      riskRadarUploadsUsed: (user.riskRadarUploadsUsed || 0) + 1
    });
  }

  // Check if trial has expired and update user status
  static async checkAndUpdateTrialExpiry(userId: string): Promise<boolean> {
    const user = await storage.getUser(userId);
    if (!user || user.subscriptionPlan !== 'trial') return false;

    const now = new Date();
    const trialExpired = user.trialExpiresAt ? now > user.trialExpiresAt : false;

    if (trialExpired && user.isTrialActive) {
      await storage.updateUserProfile(userId, {
        subscriptionStatus: 'expired',
        isTrialActive: false,
        trialDaysRemaining: 0
      });
      return true;
    }

    // Update days remaining
    if (user.trialExpiresAt && !trialExpired) {
      const timeRemaining = user.trialExpiresAt.getTime() - now.getTime();
      const daysRemaining = Math.ceil(timeRemaining / (1000 * 60 * 60 * 24));
      
      if (daysRemaining !== user.trialDaysRemaining) {
        await storage.updateUserProfile(userId, {
          trialDaysRemaining: Math.max(0, daysRemaining)
        });
      }
    }

    return false;
  }

  // Get trial upgrade message based on what user is trying to access
  static getUpgradeMessage(feature: 'chat' | 'riskradar' | 'chairperson'): string {
    switch (feature) {
      case 'chat':
        return "You've reached your trial limit of 2 chat sessions. Upgrade to Basic ($49.99/month) for unlimited chat sessions with HR consultants.";
      case 'riskradar':
        return "You've used your 1 trial Risk Radar upload. Upgrade to Standard ($79.99/month) for unlimited document analysis.";
      case 'chairperson':
        return "Chairperson booking requires Premium ($129.99/month) or Initiator ($179.99/month) subscription.";
      default:
        return "Upgrade your subscription to continue using AdvisHR features.";
    }
  }
}