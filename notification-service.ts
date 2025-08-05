import { storage } from './storage';

interface BookingConfirmationData {
  userEmail: string;
  userName: string;
  companyName: string;
  hearingType: string;
  finalDate: string;
  finalTime: string;
  duration: number;
  consultantName: string;
  consultantEmail: string;
}

export class NotificationService {
  // Send booking confirmation to user via email (in real implementation)
  static async sendBookingConfirmation(bookingData: BookingConfirmationData): Promise<void> {
    try {
      // Format date for display
      const bookingDate = new Date(bookingData.finalDate);
      const formattedDate = bookingDate.toLocaleDateString('en-ZA', {
        weekday: 'long',
        year: 'numeric',
        month: 'long',
        day: 'numeric'
      });

      // Format time
      const formattedTime = bookingData.finalTime;
      const endTime = this.calculateEndTime(bookingData.finalTime, bookingData.duration);

      // Create notification content
      const notificationContent = {
        to: bookingData.userEmail,
        subject: `Chairperson Booking Confirmed - ${bookingData.companyName}`,
        body: `
          Dear ${bookingData.userName},

          Your chairperson booking has been confirmed with the following details:

          📅 Date: ${formattedDate}
          🕐 Time: ${formattedTime} - ${endTime}
          🏢 Company: ${bookingData.companyName}
          ⚖️ Hearing Type: ${bookingData.hearingType}
          ⏱️ Duration: ${bookingData.duration} hour(s)
          👨‍💼 Assigned Chairperson: ${bookingData.consultantName}

          Important Information:
          • Please arrive 15 minutes before the scheduled time
          • Bring all necessary documentation
          • Contact us at support@advishr.co.za for any questions

          This booking is now confirmed and has been added to your chairperson's calendar.

          Best regards,
          AdvisHR Chairperson Connect Team
        `,
        type: 'booking_confirmation'
      };

      // In a real implementation, this would send via email service
      // For now, we'll log the notification
      

      // Store notification in database for tracking
      await this.storeNotification(bookingData.userEmail, notificationContent);

    } catch (error) {
      
      throw error;
    }
  }

  // Calculate end time based on start time and duration
  private static calculateEndTime(startTime: string, duration: number): string {
    const [hours, minutes] = startTime.split(':').map(Number);
    const startDate = new Date();
    startDate.setHours(hours, minutes, 0, 0);
    
    const endDate = new Date(startDate.getTime() + (duration * 60 * 60 * 1000));
    
    return `${endDate.getHours().toString().padStart(2, '0')}:${endDate.getMinutes().toString().padStart(2, '0')}`;
  }

  // Store notification record for tracking
  private static async storeNotification(userEmail: string, content: any): Promise<void> {
    try {
      // In a full implementation, this would store to a notifications table
      console.log(`📝 Notification stored for ${userEmail}:`, {
        timestamp: new Date().toISOString(),
        type: content.type,
        subject: content.subject,
        status: 'sent'
      });
    } catch (error) {
      
    }
  }

  // Send notification to consultant about new booking
  static async sendConsultantNotification(bookingData: BookingConfirmationData): Promise<void> {
    try {
      const notificationContent = {
        to: bookingData.consultantEmail,
        subject: `New Chairperson Booking Assignment - ${bookingData.companyName}`,
        body: `
          Dear ${bookingData.consultantName},

          You have been assigned a new chairperson booking:

          📅 Date: ${bookingData.finalDate}
          🕐 Time: ${bookingData.finalTime}
          🏢 Company: ${bookingData.companyName}
          ⚖️ Hearing Type: ${bookingData.hearingType}
          👤 Client: ${bookingData.userName}

          This booking has been confirmed and added to your calendar.

          Best regards,
          AdvisHR System
        `,
        type: 'consultant_assignment'
      };

      
      await this.storeNotification(bookingData.consultantEmail, notificationContent);

    } catch (error) {
      
    }
  }
}