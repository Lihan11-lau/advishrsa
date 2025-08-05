import mailchimp from '@mailchimp/mailchimp_marketing';

interface MailchimpConfig {
  apiKey: string;
  server: string; // e.g., 'us1', 'us2', etc.
  listId: string; // The audience/list ID where users will be added
}

interface UserData {
  email: string;
  firstName: string;
  lastName: string;
  companyName?: string;
  industry?: string;
  cellphone?: string;
}

class MailchimpService {
  private isConfigured = false;
  private config: MailchimpConfig | null = null;

  constructor() {
    this.initializeConfig();
  }

  private initializeConfig() {
    const apiKey = process.env.MAILCHIMP_API_KEY;
    const server = process.env.MAILCHIMP_SERVER;
    const listId = process.env.MAILCHIMP_LIST_ID;

    
    
    
    

    if (apiKey && server && listId) {
      // Validate API key format (should end with -serverRegion)
      const apiKeyParts = apiKey.split('-');
      const apiKeyServer = apiKeyParts[apiKeyParts.length - 1];
      
      if (apiKeyServer && apiKeyServer !== server) {
        
        
        this.config = { apiKey, server: apiKeyServer, listId };
        
        mailchimp.setConfig({
          apiKey: apiKey,
          server: apiKeyServer,
        });
      } else {
        this.config = { apiKey, server, listId };
        
        mailchimp.setConfig({
          apiKey: apiKey,
          server: server,
        });
      }
      
      this.isConfigured = true;
      
    } else {
      
      
    }
  }

  // Send password reset email
  async sendPasswordResetEmail(email: string, resetToken: string, userFirstName: string): Promise<boolean> {
    if (!this.isConfigured || !this.config) {
      console.warn('Mailchimp not configured, cannot send password reset email');
      return false;
    }

    try {
      // Create the reset URL - this will work in both development and production
      const baseUrl = process.env.NODE_ENV === 'production' 
        ? `https://${process.env.REPL_SLUG}.${process.env.REPL_OWNER}.repl.co`
        : 'http://localhost:5000';
      
      const resetUrl = `${baseUrl}/reset-password?token=${resetToken}`;

      // For now, we'll simulate email sending since Mailchimp doesn't have direct transactional email
      // In a production environment, you would integrate with a transactional email service
      // like SendGrid, Mailgun, or use Mailchimp's Transactional API (Mandrill)
      
      console.log(`
=== PASSWORD RESET EMAIL ===
To: ${email}
Subject: AdvisHR - Password Reset Request

Hi ${userFirstName},

We received a request to reset your password for your AdvisHR account.

Reset URL: ${resetUrl}

This link will expire in 1 hour.

Best regards,
The AdvisHR Team
===============================
      `);
      
      // Simulate successful email sending
      const response = { status: 'sent' };
      
      // Store the email content for future integration
      const emailContent = `
            <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;">
              <div style="background: #1C1F2A; padding: 20px; text-align: center; border-radius: 8px 8px 0 0;">
                <h1 style="color: #FF5722; margin: 0; font-size: 24px;">AdvisHR</h1>
                <p style="color: white; margin: 10px 0 0 0;">Password Reset Request</p>
              </div>
              
              <div style="background: white; padding: 30px; border: 1px solid #e0e0e0; border-radius: 0 0 8px 8px;">
                <h2 style="color: #1C1F2A; margin-top: 0;">Hi ${userFirstName},</h2>
                
                <p style="color: #555; line-height: 1.6;">
                  We received a request to reset your password for your AdvisHR account. 
                  If you made this request, click the button below to reset your password:
                </p>
                
                <div style="text-align: center; margin: 30px 0;">
                  <a href="${resetUrl}" 
                     style="background: #FF5722; color: white; padding: 15px 30px; text-decoration: none; 
                            border-radius: 8px; display: inline-block; font-weight: bold;">
                    Reset Your Password
                  </a>
                </div>
                
                <p style="color: #555; line-height: 1.6; font-size: 14px;">
                  If the button doesn't work, copy and paste this link into your browser:<br>
                  <a href="${resetUrl}" style="color: #FF5722; word-break: break-all;">${resetUrl}</a>
                </p>
                
                <p style="color: #888; font-size: 14px; line-height: 1.6; margin-top: 30px;">
                  This link will expire in 1 hour for security purposes. If you didn't request this password reset, 
                  you can safely ignore this email.
                </p>
                
                <hr style="border: none; border-top: 1px solid #e0e0e0; margin: 30px 0;">
                
                <p style="color: #888; font-size: 12px; text-align: center;">
                  © 2025 AdvisHR - South Africa's Leading HR Platform<br>
                  This is an automated message, please do not reply to this email.
                </p>
              </div>
            </div>
          `;

      console.log('Password reset email simulated successfully:', response);
      return true;
    } catch (error) {
      console.error('Failed to send password reset email:', error);
      return false;
    }
  }

  async addUserToMailchimp(userData: UserData): Promise<boolean> {
    if (!this.isConfigured || !this.config) {
      
      return false;
    }

    try {
      // Prepare merge fields for additional user data
      const mergeFields: any = {};
      
      if (userData.firstName) mergeFields.FNAME = userData.firstName;
      if (userData.lastName) mergeFields.LNAME = userData.lastName;
      if (userData.companyName) mergeFields.COMPANY = userData.companyName;
      if (userData.industry) mergeFields.INDUSTRY = userData.industry;
      if (userData.cellphone) mergeFields.PHONE = userData.cellphone;

      // Add user to Mailchimp audience
      const response = await mailchimp.lists.addListMember(this.config.listId, {
        email_address: userData.email,
        status: 'subscribed',
        merge_fields: mergeFields,
        tags: ['AdvisHR-User'], // Tag to identify users from our app
      });

      
      return true;
    } catch (error: any) {
      // Handle case where user already exists
      if (error.status === 400 && error.response?.body?.title === 'Member Exists') {
        
        
        // Try to update existing user instead
        try {
          await mailchimp.lists.updateListMember(
            this.config.listId,
            this.getMemberHash(userData.email),
            {
              merge_fields: {
                FNAME: userData.firstName,
                LNAME: userData.lastName,
                COMPANY: userData.companyName || '',
                INDUSTRY: userData.industry || '',
                PHONE: userData.cellphone || '',
              },
            }
          );
          
          return true;
        } catch (updateError) {
          
          return false;
        }
      } else {
        
        return false;
      }
    }
  }

  // Helper function to create MD5 hash for member identification
  private getMemberHash(email: string): string {
    const crypto = require('crypto');
    return crypto.createHash('md5').update(email.toLowerCase()).digest('hex');
  }

  // Test Mailchimp connection
  async testConnection(): Promise<boolean> {
    if (!this.isConfigured || !this.config) {
      return false;
    }

    try {
      // First test: Check if API key is valid by getting account info
      
      const accountResponse = await mailchimp.root.getRoot();
      
      
      // Second test: Check if we can access lists in general
      
      const listsResponse = await mailchimp.lists.getAllLists();
      
      
      // Third test: Try to get the specific list
      
      const response = await mailchimp.lists.getList(this.config.listId);
      
      return true;
    } catch (error: any) {
      
      
      // Provide more specific error information
      if (error.status === 401) {
        
        
        
      } else if (error.status === 404) {
        
        
        
      }
      
      return false;
    }
  }

  // Get audience info for admin dashboard
  async getAudienceInfo(): Promise<any> {
    if (!this.isConfigured || !this.config) {
      return null;
    }

    try {
      const response = await mailchimp.lists.getList(this.config.listId);
      return {
        name: response.name,
        memberCount: response.stats.member_count,
        subscribed: response.stats.member_count_since_send,
        lastUpdated: response.date_created,
      };
    } catch (error) {
      
      return null;
    }
  }
}

// Export singleton instance
export const mailchimpService = new MailchimpService();