// Business hours utility for South African Standard Time (SAST)
// Business hours: Monday-Friday 09:00-17:00 SAST
// Outside hours: Automated response system

export interface BusinessHoursStatus {
  isBusinessHours: boolean;
  currentSATime: Date;
  nextBusinessDay?: Date;
  message?: string;
}

/**
 * Check if current time is within South African business hours
 * Business hours: Monday-Friday 09:00-17:00 SAST (UTC+2)
 */
export function isWithinBusinessHours(): BusinessHoursStatus {
  // Get current time in South Africa (SAST = UTC+2)
  const now = new Date();
  const saTime = new Date(now.getTime() + (2 * 60 * 60 * 1000)); // Add 2 hours for SAST
  
  const currentDay = saTime.getDay(); // 0 = Sunday, 1 = Monday, etc.
  const currentHour = saTime.getHours();
  const currentMinute = saTime.getMinutes();
  const currentTime24 = currentHour * 100 + currentMinute; // Convert to 24hr format (e.g., 0930, 1700)
  
  // Business hours: Monday (1) to Friday (5), 09:00 to 17:00
  const isWeekday = currentDay >= 1 && currentDay <= 5;
  const isWithinHours = currentTime24 >= 900 && currentTime24 < 1700; // 09:00 to 16:59
  
  const isBusinessHours = isWeekday && isWithinHours;
  
  let message: string | undefined;
  let nextBusinessDay: Date | undefined;
  
  if (!isBusinessHours) {
    if (!isWeekday) {
      // Weekend
      message = "Thank you for your message! Our consultants are currently offline as it's the weekend. We'll respond during business hours (Monday-Friday, 09:00-17:00 SAST). For urgent matters, please describe your situation in detail.";
      
      // Calculate next Monday
      const daysUntilMonday = (1 - currentDay + 7) % 7;
      nextBusinessDay = new Date(saTime);
      nextBusinessDay.setDate(saTime.getDate() + (daysUntilMonday === 0 ? 7 : daysUntilMonday));
      nextBusinessDay.setHours(9, 0, 0, 0);
    } else if (currentTime24 < 900) {
      // Before business hours (weekday)
      message = "Good day! Our consultants will be online from 09:00 SAST. Please feel free to leave your message and we'll respond as soon as business hours begin.";
      
      nextBusinessDay = new Date(saTime);
      nextBusinessDay.setHours(9, 0, 0, 0);
    } else {
      // After business hours (weekday)
      message = "Thank you for your message! Our consultants are currently offline as business hours have ended (17:00 SAST). We'll respond first thing tomorrow morning. Please describe your situation in detail.";
      
      nextBusinessDay = new Date(saTime);
      nextBusinessDay.setDate(saTime.getDate() + 1);
      nextBusinessDay.setHours(9, 0, 0, 0);
      
      // If tomorrow is Saturday, set to Monday
      if (nextBusinessDay.getDay() === 6) {
        nextBusinessDay.setDate(nextBusinessDay.getDate() + 2);
      }
    }
  }
  
  return {
    isBusinessHours,
    currentSATime: saTime,
    nextBusinessDay,
    message
  };
}

/**
 * Generate automated response message for outside business hours
 */
export function getOutOfHoursMessage(): string {
  const status = isWithinBusinessHours();
  return status.message || "Our consultants will respond during business hours (Monday-Friday, 09:00-17:00 SAST).";
}

/**
 * Check if a chat session should remain active past business hours
 * Active sessions continue until consultant manually ends them
 */
export function shouldKeepChatActive(sessionStartTime: Date): boolean {
  // If session started during business hours, keep it active regardless of current time
  const sessionSATime = new Date(sessionStartTime.getTime() + (2 * 60 * 60 * 1000));
  const sessionDay = sessionSATime.getDay();
  const sessionHour = sessionSATime.getHours();
  const sessionTime24 = sessionHour * 100 + sessionSATime.getMinutes();
  
  const sessionStartedInBusinessHours = (sessionDay >= 1 && sessionDay <= 5) && 
                                       (sessionTime24 >= 900 && sessionTime24 < 1700);
  
  return sessionStartedInBusinessHours;
}

/**
 * Format South African time for display
 */
export function formatSATime(date?: Date): string {
  const saTime = date ? new Date(date.getTime() + (2 * 60 * 60 * 1000)) : 
                        new Date(Date.now() + (2 * 60 * 60 * 1000));
  
  return saTime.toLocaleString('en-ZA', {
    timeZone: 'Africa/Johannesburg',
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit'
  });
}

/**
 * Get business hours status for consultant display
 */
export function getConsultantStatus(): {
  displayStatus: 'online' | 'offline';
  statusMessage: string;
  isBusinessHours: boolean;
} {
  const status = isWithinBusinessHours();
  
  return {
    displayStatus: status.isBusinessHours ? 'online' : 'offline',
    statusMessage: status.isBusinessHours ? 
      'Available now (Business Hours: Mon-Fri 09:00-17:00 SAST)' : 
      'Offline - Will respond during business hours (Mon-Fri 09:00-17:00 SAST)',
    isBusinessHours: status.isBusinessHours
  };
}