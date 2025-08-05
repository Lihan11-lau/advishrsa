import { storage } from "./storage";
import bcrypt from "bcryptjs";

export async function initializeAdmin() {
  try {
    // Check if admin user already exists
    const existingAdmin = await storage.getUserByEmail('lihannelaubscher@gmail.com');
    
    if (!existingAdmin) {
      
      
      // Hash the password
      const hashedPassword = await bcrypt.hash('L@ub$h3r1994', 10);
      
      // Create admin user
      const adminUser = await storage.upsertUser({
        id: 'admin-lihanne-001',
        email: 'lihannelaubscher@gmail.com',
        password: hashedPassword,
        firstName: 'Lihanne',
        lastName: 'Laubscher',
        role: 'admin'
      });
      
      
    } else {
      
    }
    
    // Admin initialized successfully - no demo data created
  } catch (error) {
    
  }
}