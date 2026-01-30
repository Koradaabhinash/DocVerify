const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '.env') });
const express = require('express');
const cors = require('cors');
const mongoose = require('mongoose');
const multer = require('multer');
const crypto = require('crypto');
const fs = require('fs');
const { v4: uuidv4 } = require('uuid');
const QRCode = require('qrcode');
const jwt = require('jsonwebtoken');

// Rate limiting for security
const rateLimit = (maxRequests = 100, windowMs = 60 * 1000) => {
  const requests = new Map();
  
  return (req, res, next) => {
    const ip = req.ip || req.connection.remoteAddress;
    const now = Date.now();
    
    if (!requests.has(ip)) {
      requests.set(ip, { count: 1, startTime: now });
    } else {
      const ipData = requests.get(ip);
      if (now - ipData.startTime > windowMs) {
        requests.set(ip, { count: 1, startTime: now });
      } else if (ipData.count >= maxRequests) {
        return res.status(429).json({
          success: false,
          message: 'Too many requests. Please try again later.',
        });
      } else {
        ipData.count++;
      }
    }
    
    // Cleanup old entries periodically
    if (Math.random() < 0.01) {
      for (const [key, value] of requests.entries()) {
        if (now - value.startTime > windowMs * 2) {
          requests.delete(key);
        }
      }
    }
    
    next();
  };
};

const Certificate = require('./models/Certificate');
const User = require('./models/User');
const OTP = require('./models/OTP');
const SystemSettings = require('./models/SystemSettings');
const Notification = require('./models/Notification');
const AuditLog = require('./models/AuditLog');
const Template = require('./models/Template');
const { extractDocumentData, validateIntegrity } = require('./services/documentExtractor');
const { generateOTP, sendOTPEmail, sendAccessRequestEmail, sendRequestConfirmationEmail, sendRequestApprovalEmail } = require('./services/emailService');
const { uploadBase64ToCloudinary, uploadFileToCloudinary, isCloudinaryConfigured, deleteFromCloudinary } = require('./services/cloudinaryService');
const blockchainService = require('./services/blockchainService');
const cacheService = require('./services/cacheService');
const aiService = require('./services/aiService');

const app = express();

// JWT Secret (use environment variable in production)
const JWT_SECRET = process.env.JWT_SECRET || 'docverify-secret-key-change-in-production';

// Connect to MongoDB
mongoose.connect(process.env.MONGODB_URI)
  .then(() => console.log('MongoDB Connected'))
  .catch(err => console.error('MongoDB Error:', err));

// Initialize Redis cache service
cacheService.initialize().then(() => {
  console.log('Cache service initialized');
}).catch(err => {
  console.log('Cache service running in memory-only mode');
});


// Create uploads directory
const uploadsDir = path.join(__dirname, 'uploads');
if (!fs.existsSync(uploadsDir)) {
  fs.mkdirSync(uploadsDir, { recursive: true });
}

// Multer config
const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, uploadsDir),
  filename: (req, file, cb) => cb(null, `${uuidv4()}${path.extname(file.originalname)}`),
});

const upload = multer({
  storage,
  limits: { fileSize: 10 * 1024 * 1024 }, // 10MB
  fileFilter: (req, file, cb) => {
    const allowed = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'text/plain'];
    cb(null, allowed.includes(file.mimetype));
  },
});

// Middleware
// CORS configuration - restrict origins in production
const corsOptions = {
  origin: process.env.NODE_ENV === 'production' 
    ? process.env.ALLOWED_ORIGINS?.split(',') || ['https://yourdomain.com']
    : true, // Allow all origins in development
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization'],
};
app.use(cors(corsOptions));
app.use(express.json({ limit: '10mb' }));
app.use('/uploads', express.static(uploadsDir));

// Helper: Generate JWT token
const generateToken = (user) => {
  return jwt.sign(
    { id: user._id, email: user.email, role: user.role },
    JWT_SECRET,
    { expiresIn: '7d' }
  );
};

// Helper: Verify JWT token middleware
const authenticateToken = async (req, res, next) => {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];
  
  if (!token) {
    return res.status(401).json({ success: false, message: 'Access token required' });
  }
  
  jwt.verify(token, JWT_SECRET, async (err, user) => {
    if (err) {
      return res.status(403).json({ success: false, message: 'Invalid or expired token' });
    }
    
    req.user = user;
    
    // Check maintenance mode (skip for admins)
    if (user.role !== 'admin') {
      try {
        const settings = await SystemSettings.getSettings();
        if (settings.maintenanceMode) {
          return res.status(503).json({ 
            success: false, 
            message: 'System is under maintenance. Please try again later.' 
          });
        }
      } catch (e) {
        // If settings check fails, continue (don't block)
        console.error('Maintenance mode check failed:', e.message);
      }
    }
    
    next();
  });
};

// Role-based authorization middleware
// Usage: requireRole('admin') or requireRole(['admin', 'institution'])
const requireRole = (...roles) => {
  // Flatten in case array is passed
  const allowedRoles = roles.flat();
  
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ success: false, message: 'Authentication required' });
    }
    
    if (!allowedRoles.includes(req.user.role)) {
      return res.status(403).json({ 
        success: false, 
        message: `Access denied. Required role: ${allowedRoles.join(' or ')}` 
      });
    }
    
    next();
  };
};

// Permission definitions by role
const permissions = {
  admin: [
    'manage_users',
    'manage_certificates',
    'manage_settings',
    'view_analytics',
    'revoke_certificates',
    'reinstate_certificates',
    'reissue_certificates',
    'delete_any_certificate',
    'issue_certificates',
    'verify_certificates',
    'bulk_operations'
  ],
  institution: [
    'issue_certificates',
    'manage_own_certificates',
    'view_own_analytics',
    'verify_certificates',
    'bulk_operations'
  ],
  verifier: [
    'verify_certificates',
    'view_verification_history'
  ],
  user: [
    'upload_documents',
    'manage_own_documents',
    'verify_certificates'
  ]
};

// Check if user has specific permission
const hasPermission = (role, permission) => {
  return permissions[role]?.includes(permission) || false;
};

// Permission-based authorization middleware
const requirePermission = (permission) => {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ success: false, message: 'Authentication required' });
    }
    
    if (!hasPermission(req.user.role, permission)) {
      return res.status(403).json({ 
        success: false, 
        message: `Permission denied: ${permission}` 
      });
    }
    
    next();
  };
};

// Helper: Generate certificate ID
const generateCertificateId = () => `DOC-${uuidv4().split('-')[0].toUpperCase()}`;

// Helper: Generate access key
const generateAccessKey = () => crypto.randomBytes(8).toString('hex').toUpperCase();

// Helper: Generate document hash
const generateHash = (filePath) => {
  const fileBuffer = fs.readFileSync(filePath);
  return crypto.createHash('sha256').update(fileBuffer).digest('hex');
};

// ==================== OTP ROUTES ====================

// Rate limiter for OTP routes (stricter limits)
const otpRateLimit = rateLimit(5, 60 * 1000); // 5 requests per minute

// POST /api/otp/send - Send OTP to email
app.post('/api/otp/send', otpRateLimit, async (req, res) => {
  try {
    const { email, purpose = 'registration' } = req.body;

    if (!email) {
      return res.status(400).json({ 
        success: false, 
        message: 'Email is required' 
      });
    }

    // Check rate limiting - max 3 OTPs per email per 10 minutes
    const recentOTPs = await OTP.countDocuments({
      email: email.toLowerCase(),
      createdAt: { $gte: new Date(Date.now() - 10 * 60 * 1000) }
    });

    if (recentOTPs >= 3) {
      return res.status(429).json({
        success: false,
        message: 'Too many OTP requests. Please wait 10 minutes.'
      });
    }

    // For registration, check if email is already registered
    if (purpose === 'registration') {
      const existingUser = await User.findOne({ email: email.toLowerCase() });
      if (existingUser) {
        return res.status(400).json({
          success: false,
          message: 'This email is already registered'
        });
      }
    }

    // For login/password-reset, check if user exists
    if (purpose === 'login' || purpose === 'password-reset') {
      const user = await User.findOne({ email: email.toLowerCase() });
      if (!user) {
        return res.status(404).json({
          success: false,
          message: 'No account found with this email'
        });
      }
    }

    // Generate OTP
    const otp = generateOTP();
    
    // Delete any existing OTPs for this email and purpose
    await OTP.deleteMany({ email: email.toLowerCase(), purpose });

    // Save new OTP
    await OTP.create({
      email: email.toLowerCase(),
      otp,
      purpose,
      expiresAt: new Date(Date.now() + 5 * 60 * 1000), // 5 minutes
    });

    // Send OTP email
    await sendOTPEmail(email, otp, purpose);

    res.json({
      success: true,
      message: 'OTP sent successfully to your email',
    });
  } catch (error) {
    console.error('Send OTP error:', error);
    res.status(500).json({ 
      success: false, 
      message: 'Failed to send OTP. Please check your email configuration.' 
    });
  }
});

// POST /api/otp/verify - Verify OTP
app.post('/api/otp/verify', async (req, res) => {
  try {
    const { email, otp, purpose = 'registration' } = req.body;

    if (!email || !otp) {
      return res.status(400).json({
        success: false,
        message: 'Email and OTP are required'
      });
    }

    // Find the OTP record
    const otpRecord = await OTP.findOne({
      email: email.toLowerCase(),
      purpose,
      expiresAt: { $gt: new Date() }
    });

    if (!otpRecord) {
      return res.status(400).json({
        success: false,
        message: 'OTP expired or not found. Please request a new one.'
      });
    }

    // Check attempts
    if (otpRecord.attempts >= 5) {
      await OTP.deleteOne({ _id: otpRecord._id });
      return res.status(400).json({
        success: false,
        message: 'Too many failed attempts. Please request a new OTP.'
      });
    }

    // Verify OTP
    if (otpRecord.otp !== otp) {
      otpRecord.attempts += 1;
      await otpRecord.save();
      return res.status(400).json({
        success: false,
        message: `Invalid OTP. ${5 - otpRecord.attempts} attempts remaining.`
      });
    }

    // Mark as verified
    otpRecord.verified = true;
    await otpRecord.save();

    res.json({
      success: true,
      message: 'OTP verified successfully',
      verified: true
    });
  } catch (error) {
    console.error('Verify OTP error:', error);
    res.status(500).json({ success: false, message: error.message });
  }
});

// ==================== AUTH ROUTES ====================

// Rate limiter for auth routes (login/register)
const authRateLimit = rateLimit(10, 60 * 1000); // 10 requests per minute

// POST /api/auth/register - Register new user (with OTP verification)
app.post('/api/auth/register', authRateLimit, async (req, res) => {
  try {
    const { name, email, password, role, organization, otp } = req.body;

    // Check if public registration is enabled
    const systemSettings = await SystemSettings.getSettings();
    if (!systemSettings.publicRegistration) {
      return res.status(403).json({
        success: false,
        message: 'Public registration is currently disabled. Please contact an administrator.'
      });
    }

    // Validate required fields
    if (!name || !email || !password) {
      return res.status(400).json({ 
        success: false, 
        message: 'Name, email, and password are required' 
      });
    }

    // Check if email verification is required
    if (systemSettings.emailVerificationRequired && !otp) {
      return res.status(400).json({
        success: false,
        message: 'Email verification is required. Please verify your email with OTP first.'
      });
    }

    // Verify OTP if provided
    if (otp) {
      const otpRecord = await OTP.findOne({
        email: email.toLowerCase(),
        purpose: 'registration',
        verified: true,
        expiresAt: { $gt: new Date() }
      });

      if (!otpRecord) {
        return res.status(400).json({
          success: false,
          message: 'Please verify your email with OTP first'
        });
      }

      // Delete the used OTP
      await OTP.deleteOne({ _id: otpRecord._id });
    }

    // Check if user already exists
    const existingUser = await User.findOne({ email: email.toLowerCase() });
    if (existingUser) {
      return res.status(400).json({ 
        success: false, 
        message: 'User with this email already exists' 
      });
    }

    // Validate password strength
    if (password.length < 8) {
      return res.status(400).json({ 
        success: false, 
        message: 'Password must be at least 8 characters long' 
      });
    }

    // Create new user
    const user = await User.create({
      name,
      email: email.toLowerCase(),
      password,
      role: role || 'user',
      organization: organization || '',
      isVerified: !!otp, // Mark as verified if OTP was provided
    });

    // Generate token
    const token = generateToken(user);

    res.status(201).json({
      success: true,
      message: 'Registration successful',
      data: {
        user: user.toJSON(),
        token,
      },
    });
  } catch (error) {
    console.error('Registration error:', error);
    res.status(500).json({ success: false, message: error.message });
  }
});

// POST /api/auth/login - Login user
app.post('/api/auth/login', authRateLimit, async (req, res) => {
  try {
    const { email, password } = req.body;

    // Validate required fields
    if (!email || !password) {
      return res.status(400).json({ 
        success: false, 
        message: 'Email and password are required' 
      });
    }

    // Find user by email
    const user = await User.findOne({ email: email.toLowerCase() });
    if (!user) {
      return res.status(401).json({ 
        success: false, 
        message: 'Invalid email or password' 
      });
    }

    // Check password
    const isMatch = await user.comparePassword(password);
    if (!isMatch) {
      return res.status(401).json({ 
        success: false, 
        message: 'Invalid email or password' 
      });
    }

    // Block suspended users
    if (user.status === 'suspended') {
      return res.status(403).json({
        success: false,
        message: 'Your account has been suspended. Please contact support.'
      });
    }

    // Check if 2FA is enabled
    if (user.twoFactorEnabled) {
      // Return indication that 2FA is required (don't log in yet)
      return res.json({
        success: true,
        requires2FA: true,
        message: 'Please enter your 2FA verification code',
        data: {
          email: user.email
        }
      });
    }

    // Update last login
    user.lastLogin = new Date();
    await user.save();

    // Generate token
    const token = generateToken(user);

    // Log successful login
    await AuditLog.log({
      action: 'user_login',
      user: user._id,
      userEmail: user.email,
      userRole: user.role,
      ipAddress: req.ip || req.connection?.remoteAddress,
      userAgent: req.get('User-Agent'),
      requestMethod: req.method,
      requestPath: req.path,
      status: 'success'
    });

    res.json({
      success: true,
      message: 'Login successful',
      data: {
        user: user.toJSON(),
        token,
      },
    });
  } catch (error) {
    console.error('Login error:', error);
    res.status(500).json({ success: false, message: error.message });
  }
});

// POST /api/auth/reset-password - Reset password with OTP
app.post('/api/auth/reset-password', async (req, res) => {
  try {
    const { email, otp, newPassword } = req.body;

    // Validate required fields
    if (!email || !otp || !newPassword) {
      return res.status(400).json({
        success: false,
        message: 'Email, OTP, and new password are required'
      });
    }

    // Validate password strength
    if (newPassword.length < 8) {
      return res.status(400).json({
        success: false,
        message: 'Password must be at least 8 characters long'
      });
    }

    // Find and verify the OTP
    const otpRecord = await OTP.findOne({
      email: email.toLowerCase(),
      purpose: 'password-reset',
      verified: true,
      expiresAt: { $gt: new Date() }
    });

    if (!otpRecord) {
      return res.status(400).json({
        success: false,
        message: 'Please verify your OTP first'
      });
    }

    // Find the user
    const user = await User.findOne({ email: email.toLowerCase() });
    if (!user) {
      return res.status(404).json({
        success: false,
        message: 'User not found'
      });
    }

    // Update password (will be hashed by pre-save hook)
    user.password = newPassword;
    await user.save();

    // Delete the used OTP
    await OTP.deleteOne({ _id: otpRecord._id });

    res.json({
      success: true,
      message: 'Password reset successful. You can now login with your new password.'
    });
  } catch (error) {
    console.error('Reset password error:', error);
    res.status(500).json({ success: false, message: error.message });
  }
});

// GET /api/auth/me - Get current user
app.get('/api/auth/me', authenticateToken, async (req, res) => {
  try {
    const user = await User.findById(req.user.id);
    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }
    
    // Block suspended users - force logout
    if (user.status === 'suspended') {
      return res.status(403).json({
        success: false,
        message: 'Your account has been suspended. Please contact support.',
        suspended: true
      });
    }
    
    // Include permissions in response
    const userPermissions = permissions[user.role] || [];
    
    res.json({ 
      success: true, 
      data: {
        ...user.toJSON(),
        permissions: userPermissions
      }
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// GET /api/auth/permissions - Get all available permissions by role
app.get('/api/auth/permissions', authenticateToken, (req, res) => {
  res.json({ 
    success: true, 
    permissions,
    userRole: req.user.role,
    userPermissions: permissions[req.user.role] || []
  });
});

// ==================== GOOGLE OAUTH ROUTES ====================

// GET /api/auth/google - Redirect to Google OAuth
app.get('/api/auth/google', (req, res) => {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const redirectUri = process.env.GOOGLE_CALLBACK_URL || 'http://localhost:5000/api/auth/google/callback';
  
  const googleAuthUrl = `https://accounts.google.com/o/oauth2/v2/auth?` +
    `client_id=${clientId}` +
    `&redirect_uri=${encodeURIComponent(redirectUri)}` +
    `&response_type=code` +
    `&scope=${encodeURIComponent('openid email profile')}` +
    `&access_type=offline` +
    `&prompt=consent`;
  
  res.redirect(googleAuthUrl);
});

// GET /api/auth/google/callback - Handle Google OAuth callback
app.get('/api/auth/google/callback', async (req, res) => {
  try {
    const { code, error } = req.query;
    
    if (error) {
      return res.redirect(`http://localhost:5173/login?error=${encodeURIComponent(error)}`);
    }
    
    if (!code) {
      return res.redirect('http://localhost:5173/login?error=No authorization code received');
    }
    
    // Exchange code for tokens
    const tokenResponse = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: process.env.GOOGLE_CLIENT_ID,
        client_secret: process.env.GOOGLE_CLIENT_SECRET,
        redirect_uri: process.env.GOOGLE_CALLBACK_URL || 'http://localhost:5000/api/auth/google/callback',
        grant_type: 'authorization_code',
      }),
    });
    
    const tokens = await tokenResponse.json();
    
    if (tokens.error) {
      console.error('Token error:', tokens);
      return res.redirect(`http://localhost:5173/login?error=${encodeURIComponent(tokens.error_description || tokens.error)}`);
    }
    
    // Get user info from Google
    const userInfoResponse = await fetch('https://www.googleapis.com/oauth2/v2/userinfo', {
      headers: { Authorization: `Bearer ${tokens.access_token}` },
    });
    
    const googleUser = await userInfoResponse.json();
    
    if (!googleUser.email) {
      return res.redirect('http://localhost:5173/login?error=Could not get email from Google');
    }
    
    // Find or create user
    let user = await User.findOne({ 
      $or: [
        { googleId: googleUser.id },
        { email: googleUser.email.toLowerCase() }
      ]
    });
    
    if (user) {
      // Update existing user with Google info if not already set
      if (!user.googleId) {
        user.googleId = googleUser.id;
        user.authProvider = 'google';
      }
      if (!user.avatar && googleUser.picture) {
        user.avatar = googleUser.picture;
      }
      user.isVerified = true;
      user.lastLogin = new Date();
      await user.save();
    } else {
      // Create new user
      user = await User.create({
        name: googleUser.name,
        email: googleUser.email.toLowerCase(),
        googleId: googleUser.id,
        avatar: googleUser.picture,
        authProvider: 'google',
        isVerified: true,
        role: 'user',
      });
    }
    
    // Generate JWT token
    const token = generateToken(user);
    
    // Redirect to frontend with token
    const frontendUrl = `http://localhost:5173/auth/callback?token=${token}&user=${encodeURIComponent(JSON.stringify(user.toJSON()))}`;
    res.redirect(frontendUrl);
    
  } catch (error) {
    console.error('Google OAuth error:', error);
    res.redirect(`http://localhost:5173/login?error=${encodeURIComponent('Authentication failed')}`);
  }
});

// POST /api/auth/google/token - Exchange Google ID token for JWT (for frontend SDK)
app.post('/api/auth/google/token', async (req, res) => {
  try {
    const { credential } = req.body;
    
    if (!credential) {
      return res.status(400).json({ success: false, message: 'Google credential is required' });
    }
    
    // Verify the Google ID token
    const response = await fetch(`https://oauth2.googleapis.com/tokeninfo?id_token=${credential}`);
    const payload = await response.json();
    
    if (payload.error) {
      return res.status(401).json({ success: false, message: 'Invalid Google token' });
    }
    
    // Verify the token is for our app
    if (payload.aud !== process.env.GOOGLE_CLIENT_ID) {
      return res.status(401).json({ success: false, message: 'Token not intended for this app' });
    }
    
    const { sub: googleId, email, name, picture } = payload;
    
    // Find or create user
    let user = await User.findOne({ 
      $or: [
        { googleId },
        { email: email.toLowerCase() }
      ]
    });
    
    if (user) {
      if (!user.googleId) {
        user.googleId = googleId;
        user.authProvider = 'google';
      }
      if (!user.avatar && picture) {
        user.avatar = picture;
      }
      user.isVerified = true;
      user.lastLogin = new Date();
      await user.save();
    } else {
      user = await User.create({
        name,
        email: email.toLowerCase(),
        googleId,
        avatar: picture,
        authProvider: 'google',
        isVerified: true,
        role: 'user',
      });
    }
    
    const token = generateToken(user);
    
    res.json({
      success: true,
      message: 'Google login successful',
      data: {
        user: user.toJSON(),
        token,
      },
    });
  } catch (error) {
    console.error('Google token verification error:', error);
    res.status(500).json({ success: false, message: 'Authentication failed' });
  }
});

// ==================== GITHUB OAUTH ROUTES ====================

// GET /api/auth/github - Redirect to GitHub OAuth
app.get('/api/auth/github', (req, res) => {
  const clientId = process.env.GITHUB_CLIENT_ID;
  const redirectUri = process.env.GITHUB_CALLBACK_URL || 'http://localhost:5000/api/auth/github/callback';
  
  const githubAuthUrl = `https://github.com/login/oauth/authorize?` +
    `client_id=${clientId}` +
    `&redirect_uri=${encodeURIComponent(redirectUri)}` +
    `&scope=${encodeURIComponent('user:email read:user')}`;
  
  res.redirect(githubAuthUrl);
});

// GET /api/auth/github/callback - Handle GitHub OAuth callback
app.get('/api/auth/github/callback', async (req, res) => {
  try {
    const { code, error } = req.query;
    
    if (error) {
      return res.redirect(`http://localhost:5173/login?error=${encodeURIComponent(error)}`);
    }
    
    if (!code) {
      return res.redirect('http://localhost:5173/login?error=No authorization code received');
    }
    
    // Exchange code for access token
    const tokenResponse = await fetch('https://github.com/login/oauth/access_token', {
      method: 'POST',
      headers: { 
        'Content-Type': 'application/json',
        'Accept': 'application/json'
      },
      body: JSON.stringify({
        code,
        client_id: process.env.GITHUB_CLIENT_ID,
        client_secret: process.env.GITHUB_CLIENT_SECRET,
        redirect_uri: process.env.GITHUB_CALLBACK_URL || 'http://localhost:5000/api/auth/github/callback',
      }),
    });
    
    const tokens = await tokenResponse.json();
    
    if (tokens.error) {
      console.error('GitHub token error:', tokens);
      return res.redirect(`http://localhost:5173/login?error=${encodeURIComponent(tokens.error_description || tokens.error)}`);
    }
    
    // Get user info from GitHub
    const userResponse = await fetch('https://api.github.com/user', {
      headers: { 
        Authorization: `Bearer ${tokens.access_token}`,
        'Accept': 'application/vnd.github.v3+json',
        'User-Agent': 'DocVerify-App'
      },
    });
    
    const githubUser = await userResponse.json();
    
    // Get user's primary email if not public
    let email = githubUser.email;
    if (!email) {
      const emailsResponse = await fetch('https://api.github.com/user/emails', {
        headers: { 
          Authorization: `Bearer ${tokens.access_token}`,
          'Accept': 'application/vnd.github.v3+json',
          'User-Agent': 'DocVerify-App'
        },
      });
      const emails = await emailsResponse.json();
      const primaryEmail = emails.find(e => e.primary && e.verified);
      email = primaryEmail ? primaryEmail.email : (emails[0] ? emails[0].email : null);
    }
    
    if (!email) {
      return res.redirect('http://localhost:5173/login?error=Could not get email from GitHub');
    }
    
    // Find or create user
    let user = await User.findOne({ 
      $or: [
        { githubId: githubUser.id.toString() },
        { email: email.toLowerCase() }
      ]
    });
    
    if (user) {
      // Update existing user with GitHub info if not already set
      if (!user.githubId) {
        user.githubId = githubUser.id.toString();
        if (!user.authProvider) user.authProvider = 'github';
      }
      if (!user.avatar && githubUser.avatar_url) {
        user.avatar = githubUser.avatar_url;
      }
      user.isVerified = true;
      user.lastLogin = new Date();
      await user.save();
    } else {
      // Create new user
      user = await User.create({
        name: githubUser.name || githubUser.login,
        email: email.toLowerCase(),
        githubId: githubUser.id.toString(),
        avatar: githubUser.avatar_url,
        authProvider: 'github',
        isVerified: true,
        role: 'user',
      });
    }
    
    // Generate JWT token
    const token = generateToken(user);
    
    // Redirect to frontend with token
    const frontendUrl = `http://localhost:5173/auth/callback?token=${token}&user=${encodeURIComponent(JSON.stringify(user.toJSON()))}`;
    res.redirect(frontendUrl);
    
  } catch (error) {
    console.error('GitHub OAuth error:', error);
    res.redirect(`http://localhost:5173/login?error=${encodeURIComponent('Authentication failed')}`);
  }
});

// ==================== DOCUMENT ROUTES ====================

// POST /api/upload - Upload document and generate certificate with AI extraction
app.post('/api/upload', authenticateToken, upload.single('document'), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ success: false, message: 'No file uploaded' });
    }

    const filePath = path.join(uploadsDir, req.file.filename);
    const { title } = req.body;

    // Generate certificate data
    const certificateId = generateCertificateId();
    const accessKey = generateAccessKey();
    const documentHash = generateHash(filePath);

    // Generate QR code with certificate ID and access key
    const qrData = JSON.stringify({ certificateId, accessKey });
    const qrCode = await QRCode.toDataURL(qrData, { width: 300, margin: 2 });

    // Extract document data using AI/ML
    let extractedData = null;
    let extractionStatus = 'pending';
    let extractionError = null;

    try {
      extractedData = await extractDocumentData(filePath, req.file.mimetype);
      extractionStatus = 'completed';
      console.log(`Document extraction completed for ${certificateId} with confidence: ${extractedData.verificationSummary.confidenceScore}%`);
    } catch (extractError) {
      console.error('Extraction error:', extractError.message);
      extractionStatus = 'failed';
      extractionError = extractError.message;
      // Create minimal extracted data structure
      extractedData = {
        primaryDetails: {
          documentType: 'unknown',
          fields: {},
          hash: crypto.createHash('sha256').update('{}').digest('hex'),
          extractedAt: new Date().toISOString(),
          confidenceScore: 0,
        },
        fullDetails: {
          rawText: '',
          structuredData: {},
          dates: [],
          signatures: [],
          lineCount: 0,
          wordCount: 0,
          pdfMetadata: {},
          hash: crypto.createHash('sha256').update('{}').digest('hex'),
          extractionMetadata: { textLength: 0, pages: 0, ocrConfidence: 0 },
        },
        verificationSummary: {
          documentType: 'unknown',
          holderName: 'Extraction failed',
          documentNumber: 'N/A',
          issueDate: 'N/A',
          issuingAuthority: 'N/A',
          confidenceScore: 0,
          integrityHash: documentHash,
        },
      };
    }

    // Save to database with extracted data
    const certificate = await Certificate.create({
      certificateId,
      title: title || extractedData.verificationSummary.qualification || 'Untitled Certificate',
      documentHash,
      accessKey,
      qrCode,
      originalFilename: req.file.originalname,
      fileType: req.file.mimetype,
      fileSize: req.file.size,
      filePath: req.file.filename,
      issuedBy: req.user.id, // Track document owner
      // Extracted data (two-tier storage)
      primaryDetails: extractedData.primaryDetails,
      fullDetails: extractedData.fullDetails,
      verificationSummary: extractedData.verificationSummary,
      extractionStatus,
      extractionError,
    });

    // Create notification for document upload
    await createNotification(
      req.user.id,
      'certificate_created',
      'Document Uploaded',
      `Your document "${certificate.title}" has been uploaded and processed successfully.`,
      {
        certificateId: certificate.certificateId,
        certificateTitle: certificate.title,
        actionUrl: `/dashboard/certificates/${certificate.certificateId}`
      }
    );

    // Log audit for upload
    await logAudit(req, 'certificate_upload', {
      targetType: 'certificate',
      targetId: certificate.certificateId,
      targetDetails: {
        title: certificate.title,
        documentType: extractedData.primaryDetails?.documentType
      },
      metadata: {
        fileType: req.file.mimetype,
        fileSize: req.file.size,
        extractionStatus
      }
    });

    res.status(201).json({
      success: true,
      data: {
        certificateId: certificate.certificateId,
        title: certificate.title,
        documentHash: certificate.documentHash,
        accessKey: certificate.accessKey,
        qrCode: certificate.qrCode,
        createdAt: certificate.createdAt,
        // Include extraction info
        extraction: {
          status: extractionStatus,
          confidenceScore: extractedData.verificationSummary.confidenceScore,
          documentType: extractedData.primaryDetails.documentType,
          detectedFields: Object.keys(extractedData.primaryDetails.fields).length,
        },
      },
    });
  } catch (error) {
    console.error('Upload error:', error);
    res.status(500).json({ success: false, message: error.message });
  }
});

// GET /api/certificates - Get certificates (user gets own docs, admin gets all)
// Optional auth - if authenticated, filter by user; otherwise return all for public verification
app.get('/api/certificates', async (req, res) => {
  try {
    // Check for optional authentication
    const authHeader = req.headers['authorization'];
    const token = authHeader && authHeader.split(' ')[1];
    
    let query = {};
    let isAdmin = false;
    
    if (token) {
      try {
        const decoded = jwt.verify(token, JWT_SECRET);
        const user = await User.findById(decoded.id);
        
        if (user) {
          isAdmin = user.role === 'admin' || user.role === 'institution';
          
          // Regular users only see their own documents
          if (!isAdmin) {
            query.issuedBy = user._id;
          }
          // Admins see all documents (no filter)
        }
      } catch (err) {
        // Invalid token - treat as unauthenticated (public access)
      }
    }
    
    const certificates = await Certificate.find(query)
      .select('-filePath') // Keep qrCode and previewUrl for display
      .sort({ createdAt: -1 });
    res.json({ success: true, data: certificates });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// GET /api/certificates/search - Advanced search with filters
app.get('/api/certificates/search', authenticateToken, async (req, res) => {
  try {
    const {
      q,                    // Text search query
      status,               // active, revoked, pending
      fileType,             // pdf, docx, txt, etc.
      isOnBlockchain,       // true/false
      startDate,            // Created after
      endDate,              // Created before
      minSize,              // Minimum file size in bytes
      maxSize,              // Maximum file size in bytes
      sortBy = 'createdAt', // Field to sort by
      sortOrder = 'desc',   // asc or desc
      page = 1,             // Page number
      limit = 20,           // Items per page
      ownerId               // Filter by owner (admin only)
    } = req.query;
    
    // Build query
    const query = {};
    
    // Ownership filter
    if (req.user.role === 'admin') {
      if (ownerId) {
        query.owner = ownerId;
      }
      // Admin can see all
    } else {
      // Regular users see only their own
      query.owner = req.user.id;
    }
    
    // Text search (title, hash, or certificateId)
    if (q) {
      const searchRegex = new RegExp(q, 'i');
      query.$or = [
        { title: searchRegex },
        { certificateId: searchRegex },
        { hash: searchRegex },
        { 'aiAnalysis.documentType': searchRegex },
        { 'aiAnalysis.summary': searchRegex }
      ];
    }
    
    // Status filter
    if (status) {
      query.status = status;
    }
    
    // File type filter
    if (fileType) {
      query.fileType = new RegExp(fileType, 'i');
    }
    
    // Blockchain verification filter
    if (isOnBlockchain !== undefined) {
      query.isOnBlockchain = isOnBlockchain === 'true';
    }
    
    // Date range filter
    if (startDate || endDate) {
      query.createdAt = {};
      if (startDate) query.createdAt.$gte = new Date(startDate);
      if (endDate) query.createdAt.$lte = new Date(endDate);
    }
    
    // File size filter
    if (minSize || maxSize) {
      query.fileSize = {};
      if (minSize) query.fileSize.$gte = parseInt(minSize);
      if (maxSize) query.fileSize.$lte = parseInt(maxSize);
    }
    
    // Build sort object
    const sortOptions = {};
    const allowedSortFields = ['createdAt', 'title', 'fileSize', 'status', 'verificationCount'];
    const sortField = allowedSortFields.includes(sortBy) ? sortBy : 'createdAt';
    sortOptions[sortField] = sortOrder === 'asc' ? 1 : -1;
    
    // Pagination
    const pageNum = Math.max(1, parseInt(page));
    const limitNum = Math.min(100, Math.max(1, parseInt(limit)));
    const skip = (pageNum - 1) * limitNum;
    
    // Execute query with pagination
    const [certificates, totalCount] = await Promise.all([
      Certificate.find(query)
        .select('-filePath')
        .populate('owner', 'name email')
        .sort(sortOptions)
        .skip(skip)
        .limit(limitNum),
      Certificate.countDocuments(query)
    ]);
    
    // Calculate pagination info
    const totalPages = Math.ceil(totalCount / limitNum);
    
    res.json({
      success: true,
      data: certificates,
      pagination: {
        currentPage: pageNum,
        totalPages,
        totalCount,
        limit: limitNum,
        hasNextPage: pageNum < totalPages,
        hasPrevPage: pageNum > 1
      },
      filters: {
        q,
        status,
        fileType,
        isOnBlockchain,
        startDate,
        endDate,
        minSize,
        maxSize,
        sortBy: sortField,
        sortOrder
      }
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// GET /api/certificates/stats - Get certificate statistics
app.get('/api/certificates/stats', authenticateToken, async (req, res) => {
  try {
    const ownerFilter = req.user.role === 'admin' ? {} : { owner: req.user.id };
    
    const [
      totalCount,
      activeCount,
      revokedCount,
      blockchainCount,
      fileTypeStats,
      monthlyStats,
      recentActivity
    ] = await Promise.all([
      Certificate.countDocuments(ownerFilter),
      Certificate.countDocuments({ ...ownerFilter, status: 'active' }),
      Certificate.countDocuments({ ...ownerFilter, status: 'revoked' }),
      Certificate.countDocuments({ ...ownerFilter, isOnBlockchain: true }),
      Certificate.aggregate([
        { $match: ownerFilter },
        { $group: { _id: '$fileType', count: { $sum: 1 } } },
        { $sort: { count: -1 } },
        { $limit: 10 }
      ]),
      Certificate.aggregate([
        { $match: ownerFilter },
        {
          $group: {
            _id: {
              year: { $year: '$createdAt' },
              month: { $month: '$createdAt' }
            },
            count: { $sum: 1 }
          }
        },
        { $sort: { '_id.year': -1, '_id.month': -1 } },
        { $limit: 12 }
      ]),
      Certificate.find(ownerFilter)
        .select('title status createdAt')
        .sort({ createdAt: -1 })
        .limit(5)
    ]);
    
    res.json({
      success: true,
      data: {
        totals: {
          all: totalCount,
          active: activeCount,
          revoked: revokedCount,
          blockchain: blockchainCount
        },
        fileTypes: fileTypeStats.map(ft => ({ type: ft._id || 'unknown', count: ft.count })),
        monthlyActivity: monthlyStats.map(ms => ({
          year: ms._id.year,
          month: ms._id.month,
          count: ms.count
        })),
        recentActivity
      }
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// GET /api/certificates/suggestions - Get search suggestions (autocomplete)
app.get('/api/certificates/suggestions', authenticateToken, async (req, res) => {
  try {
    const { q } = req.query;
    
    if (!q || q.length < 2) {
      return res.json({ success: true, data: [] });
    }
    
    const ownerFilter = req.user.role === 'admin' ? {} : { owner: req.user.id };
    const searchRegex = new RegExp(q, 'i');
    
    // Get matching titles
    const suggestions = await Certificate.find({
      ...ownerFilter,
      $or: [
        { title: searchRegex },
        { certificateId: searchRegex }
      ]
    })
      .select('title certificateId')
      .limit(10);
    
    res.json({
      success: true,
      data: suggestions.map(s => ({
        title: s.title,
        certificateId: s.certificateId
      }))
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// GET /api/certificates/:id - Get single certificate
app.get('/api/certificates/:id', async (req, res) => {
  try {
    const certificate = await Certificate.findOne({ certificateId: req.params.id });
    if (!certificate) {
      return res.status(404).json({ success: false, message: 'Certificate not found' });
    }
    res.json({ success: true, data: certificate });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// POST /api/verify - Verify certificate with tiered access (with caching)
app.post('/api/verify', cacheService.rateLimitMiddleware('verify', 100, 60), async (req, res) => {
  try {
    const { certificateId, accessKey } = req.body;

    if (!certificateId) {
      return res.status(400).json({ success: false, message: 'Certificate ID required' });
    }

    // Check cache for partial verification (no access key)
    if (!accessKey) {
      const cached = await cacheService.getCachedVerification(certificateId);
      if (cached) {
        return res.json({ ...cached, cached: true });
      }
    }

    const certificate = await Certificate.findOne({ certificateId });

    if (!certificate) {
      return res.status(404).json({ success: false, status: 'invalid', message: 'Certificate not found' });
    }

    // Update verification count
    certificate.verificationCount += 1;
    certificate.lastVerifiedAt = new Date();

    // Helper to filter out internal Mongoose/MongoDB properties
    // But keep fields with null values (they indicate the field exists but wasn't detected)
    // Note: typeof null === 'object' in JavaScript!
    const filterInternalFields = (obj) => {
      if (!obj || typeof obj !== 'object') return obj;
      const filtered = {};
      const internalKeys = ['$__', '$isNew', '$parent', '$', 'doc', '_doc', '__v', '_id', '$__parent', '$op', '$locals', 'ownerDocument', 'isNew', '$init', 'activePaths', 'op', 'validating', 'cachedRequired', 'backup', 'confidenceScore', 'integrityHash'];
      for (const [key, value] of Object.entries(obj)) {
        // Skip internal fields (start with $ or _) and known internal keys
        if (key.startsWith('$') || key.startsWith('_') || internalKeys.includes(key)) continue;
        // Skip if value is a function
        if (typeof value === 'function') continue;
        // Skip if value is a non-null object with internal mongoose properties
        if (value !== null && typeof value === 'object' && (value.$__ || value._doc)) continue;
        // Keep the field even if value is null (indicates field exists but wasn't detected)
        filtered[key] = value;
      }
      return filtered;
    };

    // PARTIAL ACCESS - Basic verification (no access key required)
    // Returns primary details suitable for quick verification / blockchain lookup
    // Apply field visibility - only show public fields
    const publicFields = certificate.fieldVisibility?.publicFields || ['documentType', 'holderName', 'issuingAuthority', 'issueDate', 'status', 'name', 'documentNumber'];
    
    // Convert the entire certificate to a plain JS object first for reliable field access
    const certObj = certificate.toObject();
    
    // Get fields from both sources
    const rawPrimaryFields = certObj.primaryDetails?.fields || {};
    const rawSummaryFields = certObj.verificationSummary || {};
    
    // Filter internal fields from both
    const primaryFieldsClean = filterInternalFields(rawPrimaryFields);
    const summaryFieldsClean = filterInternalFields(rawSummaryFields);
    
    // Merge both sources - primaryDetails.fields takes precedence over verificationSummary
    const allFields = { ...summaryFieldsClean, ...primaryFieldsClean };
    
    // Filter to only public fields for partial access
    const filteredFields = {};
    publicFields.forEach(field => {
      if (allFields[field] !== undefined) {
        filteredFields[field] = allFields[field];
      }
    });
    
    // Get holder name from multiple sources
    const holderName = allFields.name || allFields.holderName || summaryFieldsClean?.holderName;
    
    // Get issuing authority from multiple sources  
    const issuingAuthority = allFields.issuingAuthority || summaryFieldsClean?.issuingAuthority;
    
    const response = {
      success: true,
      status: 'valid',
      accessLevel: 'partial',
      data: {
        certificateId: certificate.certificateId,
        title: certificate.title,
        documentHash: certificate.documentHash,
        createdAt: certificate.createdAt,
        status: certificate.status,
        // Primary details for quick read
        verificationSummary: {
          holderName,
          issuingAuthority,
          documentType: certificate.primaryDetails?.documentType || summaryFieldsClean?.documentType,
          ...summaryFieldsClean
        },
        primaryDetails: {
          documentType: certificate.primaryDetails?.documentType,
          confidenceScore: certificate.primaryDetails?.confidenceScore,
          integrityHash: certificate.primaryDetails?.hash,
          // Limited fields for partial access based on field visibility
          fields: Object.keys(filteredFields).length > 0 ? filteredFields : {
            holderName,
            documentNumber: allFields.documentNumber || summaryFieldsClean?.documentNumber,
            issuingAuthority,
          },
        },
        // Also include fields at top level for frontend compatibility
        fields: Object.keys(filteredFields).length > 0 ? filteredFields : {
          holderName,
          documentNumber: allFields.documentNumber || summaryFieldsClean?.documentNumber,
          issuingAuthority,
        },
        extractionStatus: certificate.extractionStatus,
        verificationCount: certificate.verificationCount,
        hasMoreFields: Object.keys(allFields).length > Object.keys(filteredFields).length,
      },
    };

    // FULL ACCESS - Complete details (requires access key)
    if (accessKey && accessKey === certificate.accessKey) {
      certificate.fullAccessCount += 1;
      certificate.lastFullAccessAt = new Date();
      
      response.accessLevel = 'full';
      response.data.qrCode = certificate.qrCode;
      response.data.fullAccess = true;
      response.data.hasMoreFields = false; // Full access means no more hidden fields
      
      // Include complete primary details with clean fields (allFields already filtered)
      response.data.primaryDetails = {
        documentType: certificate.primaryDetails?.documentType,
        confidenceScore: certificate.primaryDetails?.confidenceScore,
        integrityHash: certificate.primaryDetails?.hash,
        fields: allFields
      };
      
      // Include ALL fields at top level for full access (already filtered)
      response.data.fields = allFields;
      
      // Include complete verification summary (already filtered as summaryFieldsClean)
      response.data.verificationSummary = summaryFieldsClean;
      
      // Include full details from database
      response.data.fullDetails = {
        structuredData: certificate.fullDetails?.structuredData,
        dates: certificate.fullDetails?.dates,
        signatures: certificate.fullDetails?.signatures,
        wordCount: certificate.fullDetails?.wordCount,
        lineCount: certificate.fullDetails?.lineCount,
        extractionMetadata: certificate.fullDetails?.extractionMetadata,
        integrityHash: certificate.fullDetails?.hash,
      };
      
      // Include file info for download
      response.data.fileInfo = {
        originalFilename: certificate.originalFilename,
        fileType: certificate.fileType,
        fileSize: certificate.fileSize,
        downloadAvailable: !!certificate.filePath && fs.existsSync(path.join(uploadsDir, certificate.filePath)),
      };
      
      // Access statistics
      response.data.accessStats = {
        verificationCount: certificate.verificationCount,
        fullAccessCount: certificate.fullAccessCount,
        downloadCount: certificate.downloadCount,
        lastVerifiedAt: certificate.lastVerifiedAt,
        lastFullAccessAt: certificate.lastFullAccessAt,
      };
    }

    await certificate.save();
    
    // Cache partial verification result (not full access)
    if (!accessKey) {
      await cacheService.cacheVerification(certificateId, response, 300);
    }
    
    res.json(response);
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// GET /api/preview/:id - Preview document (inline viewing for images/PDFs)
app.get('/api/preview/:id', async (req, res) => {
  try {
    const certificate = await Certificate.findOne({ certificateId: req.params.id });

    if (!certificate) {
      return res.status(404).json({ success: false, message: 'Certificate not found' });
    }

    // If there's a previewUrl (WYSIWYG document), redirect to it
    if (certificate.previewUrl) {
      return res.redirect(certificate.previewUrl);
    }

    // For uploaded files, serve the file inline if it's an image or PDF
    if (!certificate.filePath) {
      return res.status(404).json({ success: false, message: 'No preview available' });
    }

    const filePath = path.join(uploadsDir, certificate.filePath);
    
    if (!fs.existsSync(filePath)) {
      return res.status(404).json({ success: false, message: 'Document file not found' });
    }

    // Only allow preview for safe file types
    const allowedPreviewTypes = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/gif', 'text/plain'];
    if (!allowedPreviewTypes.includes(certificate.fileType)) {
      return res.status(400).json({ success: false, message: 'Preview not available for this file type' });
    }

    // Set headers for inline display
    res.setHeader('Content-Disposition', 'inline');
    res.setHeader('Content-Type', certificate.fileType);
    
    // Stream the file
    const fileStream = fs.createReadStream(filePath);
    fileStream.pipe(res);
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// GET /api/download/:id - Download original document (requires access key)
app.get('/api/download/:id', async (req, res) => {
  try {
    const { accessKey } = req.query;
    const certificate = await Certificate.findOne({ certificateId: req.params.id });

    if (!certificate) {
      return res.status(404).json({ success: false, message: 'Certificate not found' });
    }

    if (!accessKey || accessKey !== certificate.accessKey) {
      return res.status(403).json({ success: false, message: 'Valid access key required for download' });
    }

    const filePath = path.join(uploadsDir, certificate.filePath);
    
    if (!fs.existsSync(filePath)) {
      return res.status(404).json({ success: false, message: 'Document file not found' });
    }

    // Update download count
    certificate.downloadCount += 1;
    await certificate.save();

    // Set headers for download
    res.setHeader('Content-Disposition', `attachment; filename="${certificate.originalFilename}"`);
    res.setHeader('Content-Type', certificate.fileType);
    
    // Stream the file
    const fileStream = fs.createReadStream(filePath);
    fileStream.pipe(res);
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// GET /api/verify/quick/:id - Quick verification (primary details only, no access key)
app.get('/api/verify/quick/:id', async (req, res) => {
  try {
    const certificate = await Certificate.findOne(
      { certificateId: req.params.id },
      'certificateId title documentHash verificationSummary primaryDetails.documentType primaryDetails.confidenceScore primaryDetails.hash primaryDetails.fields extractionStatus createdAt status fieldVisibility'
    );

    if (!certificate) {
      return res.status(404).json({ success: false, status: 'invalid', message: 'Certificate not found' });
    }

    // Increment verification count
    await Certificate.updateOne(
      { certificateId: req.params.id },
      { $inc: { verificationCount: 1 }, lastVerifiedAt: new Date() }
    );
    
    // Apply field visibility - only show public fields
    const publicFields = certificate.fieldVisibility?.publicFields || ['documentType', 'holderName', 'issuingAuthority', 'issueDate', 'status'];
    const filteredSummary = {};
    const filteredFields = {};
    
    // Filter verification summary based on visibility
    if (certificate.verificationSummary) {
      publicFields.forEach(field => {
        if (certificate.verificationSummary[field] !== undefined) {
          filteredSummary[field] = certificate.verificationSummary[field];
        }
      });
    }
    
    // Filter primary details fields based on visibility
    if (certificate.primaryDetails?.fields) {
      publicFields.forEach(field => {
        if (certificate.primaryDetails.fields[field] !== undefined) {
          filteredFields[field] = certificate.primaryDetails.fields[field];
        }
      });
    }

    res.json({
      success: true,
      status: certificate.status === 'active' ? 'valid' : certificate.status,
      accessLevel: 'quick',
      data: {
        certificateId: certificate.certificateId,
        title: certificate.title,
        documentHash: certificate.documentHash,
        verificationSummary: filteredSummary,
        fields: filteredFields,
        documentType: certificate.primaryDetails?.documentType,
        confidenceScore: certificate.primaryDetails?.confidenceScore,
        integrityHash: certificate.primaryDetails?.hash,
        extractionStatus: certificate.extractionStatus,
        createdAt: certificate.createdAt,
        status: certificate.status,
        visibleFields: publicFields,
        hasMoreFields: Object.keys(certificate.primaryDetails?.fields || {}).length > publicFields.length
      },
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// POST /api/verify/request-access/:id - Request full access from document owner
app.post('/api/verify/request-access/:id', cacheService.rateLimitMiddleware('request-access', 10, 60), async (req, res) => {
  try {
    const { id } = req.params;
    const { requesterName, requesterEmail, requesterOrganization, message, requestType } = req.body;

    if (!requesterEmail || !requesterName) {
      return res.status(400).json({ 
        success: false, 
        message: 'Requester name and email are required' 
      });
    }

    // Find the certificate
    const certificate = await Certificate.findOne({ certificateId: id });
    if (!certificate) {
      return res.status(404).json({ success: false, message: 'Certificate not found' });
    }

    // Get the document owner
    const owner = await User.findById(certificate.issuedBy);
    if (!owner) {
      return res.status(404).json({ success: false, message: 'Document owner not found' });
    }

    // Determine request type label
    const isDownloadRequest = requestType === 'document_download';
    const requestTypeLabel = isDownloadRequest ? 'Document Download' : 'Full Access';
    const notificationType = isDownloadRequest ? 'download_request' : 'access_request';

    // Create notification for the owner
    await createNotification(
      owner._id,
      notificationType,
      `${requestTypeLabel} Request for Your Document`,
      `${requesterName} (${requesterEmail})${requesterOrganization ? ' from ' + requesterOrganization : ''} is requesting ${isDownloadRequest ? 'to download' : 'full access to'} your document "${certificate.title}". ${message ? 'Message: ' + message : ''}`,
      {
        certificateId: certificate.certificateId,
        certificateTitle: certificate.title,
        requesterName,
        requesterEmail,
        requesterOrganization,
        message,
        requestType: requestType || 'protected_fields'
      }
    );

    // Send email to owner
    if (owner.email) {
      try {
        await sendAccessRequestEmail(owner.email, {
          ownerName: owner.name,
          documentTitle: certificate.title,
          requesterName,
          requesterEmail,
          requesterOrganization,
          message,
          certificateId: certificate.certificateId,
          requestType: requestType || 'protected_fields'
        });
      } catch (emailError) {
        console.error('Failed to send access request email:', emailError.message);
        // Don't fail the request if email fails
      }
    }

    // Send confirmation email to requester
    try {
      await sendRequestConfirmationEmail(requesterEmail, {
        requesterName,
        documentTitle: certificate.title,
        certificateId: certificate.certificateId,
        requestType: requestType || 'protected_fields'
      });
    } catch (emailError) {
      console.error('Failed to send request confirmation email:', emailError.message);
      // Don't fail the request if email fails
    }

    // Log the access request
    await AuditLog.create({
      user: null,
      action: isDownloadRequest ? 'download_requested' : 'access_requested',
      resourceType: 'certificate',
      resourceId: certificate._id,
      details: {
        certificateId: certificate.certificateId,
        requesterName,
        requesterEmail,
        requesterOrganization,
        message,
        requestType: requestType || 'protected_fields'
      },
      ipAddress: req.ip,
      userAgent: req.get('user-agent')
    });

    res.json({ 
      success: true, 
      message: `${requestTypeLabel} request sent to the document owner. They will contact you at ${requesterEmail} if approved.` 
    });
  } catch (error) {
    console.error('Request access error:', error);
    res.status(500).json({ success: false, message: error.message });
  }
});

// POST /api/certificates/:id/approve-request - Owner approves access request and sends download/access to requester
app.post('/api/certificates/:id/approve-request', authenticateToken, async (req, res) => {
  try {
    const { id } = req.params;
    const { requesterEmail, requesterName, requestType, message, includeAccessKey, includeDownloadLink } = req.body;

    if (!requesterEmail) {
      return res.status(400).json({ success: false, message: 'Requester email is required' });
    }

    // Find the certificate
    const certificate = await Certificate.findOne({ 
      $or: [{ certificateId: id }, { _id: id }]
    });
    
    if (!certificate) {
      return res.status(404).json({ success: false, message: 'Certificate not found' });
    }

    // Verify the user is the owner or admin
    if (certificate.issuedBy.toString() !== req.user.userId && req.user.role !== 'admin') {
      return res.status(403).json({ success: false, message: 'You are not authorized to approve requests for this document' });
    }

    // Prepare approval data
    const approvalData = {
      requesterName: requesterName || 'User',
      documentTitle: certificate.title,
      certificateId: certificate.certificateId,
      requestType: requestType || 'protected_fields',
      ownerName: req.user.name,
      message
    };

    // Include access key if requested
    if (includeAccessKey && certificate.accessKey) {
      approvalData.accessKey = certificate.accessKey;
    }

    // Include download link if requested
    if (includeDownloadLink) {
      const baseUrl = process.env.FRONTEND_URL || 'http://localhost:5173';
      approvalData.downloadUrl = `${baseUrl}/verify/${certificate.certificateId}?key=${certificate.accessKey}`;
    }

    // Send approval email to requester
    await sendRequestApprovalEmail(requesterEmail, approvalData);

    // Create notification for audit
    await AuditLog.create({
      user: req.user.userId,
      action: 'access_requested', // Using existing enum, could add 'access_approved' later
      resourceType: 'certificate',
      resourceId: certificate._id,
      details: {
        certificateId: certificate.certificateId,
        action: 'approved',
        requesterEmail,
        requestType,
        includeAccessKey,
        includeDownloadLink
      },
      ipAddress: req.ip,
      userAgent: req.get('user-agent')
    });

    res.json({ 
      success: true, 
      message: `Approval email sent to ${requesterEmail}` 
    });
  } catch (error) {
    console.error('Approve request error:', error);
    res.status(500).json({ success: false, message: error.message });
  }
});

// Health check
app.get('/api/health', async (req, res) => {
  const cacheStats = await cacheService.getStats();
  res.json({ 
    success: true, 
    message: 'DocVerify API running',
    services: {
      cache: cacheStats.isRedisConnected ? 'redis' : 'memory',
      ai: aiService.checkAvailability() ? 'openai' : 'fallback',
      blockchain: blockchainService.isAvailable() ? 'connected' : 'disconnected',
    }
  });
});

// ==================== AI EXTRACTION ROUTES ====================

// POST /api/ai/extract - Extract fields from document text using AI
app.post('/api/ai/extract', authenticateToken, cacheService.rateLimitMiddleware('ai-extract', 20, 60), async (req, res) => {
  try {
    const { text, documentType, filePath: docFilePath } = req.body;

    if (!text && !docFilePath) {
      return res.status(400).json({ success: false, message: 'Text or file path required' });
    }

    let textToProcess = text;
    
    // If file path provided, read and extract text
    if (docFilePath && !text) {
      const fullPath = path.join(uploadsDir, docFilePath);
      if (fs.existsSync(fullPath)) {
        const extractedData = await extractDocumentData(fullPath, 'application/pdf');
        textToProcess = extractedData.fullDetails?.rawText || '';
      }
    }

    const result = await aiService.extractFields(textToProcess, documentType);
    
    res.json({
      success: true,
      data: result,
    });
  } catch (error) {
    console.error('AI extraction error:', error);
    res.status(500).json({ success: false, message: error.message });
  }
});

// POST /api/ai/suggest - Get field suggestions based on partial input
app.post('/api/ai/suggest', authenticateToken, cacheService.rateLimitMiddleware('ai-suggest', 50, 60), async (req, res) => {
  try {
    const { fieldName, partialValue, context } = req.body;

    if (!fieldName || !partialValue) {
      return res.status(400).json({ success: false, message: 'Field name and partial value required' });
    }

    const suggestions = await aiService.getFieldSuggestions(fieldName, partialValue, context);
    
    res.json({
      success: true,
      data: { suggestions },
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// POST /api/ai/validate - Validate and enhance extracted data
app.post('/api/ai/validate', authenticateToken, async (req, res) => {
  try {
    const { fields, documentType } = req.body;

    if (!fields) {
      return res.status(400).json({ success: false, message: 'Fields data required' });
    }

    const result = await aiService.validateAndEnhance(fields, documentType);
    
    res.json({
      success: true,
      data: result,
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// GET /api/ai/document-types - Get supported document types and their fields
app.get('/api/ai/document-types', (req, res) => {
  const types = aiService.getSupportedDocumentTypes();
  res.json({
    success: true,
    data: types,
  });
});

// GET /api/ai/fields/:type - Get recommended fields for a document type
app.get('/api/ai/fields/:type', (req, res) => {
  const fields = aiService.getRecommendedFields(req.params.type);
  res.json({
    success: true,
    data: fields,
  });
});

// POST /api/ai/summary - Generate document summary
app.post('/api/ai/summary', authenticateToken, cacheService.rateLimitMiddleware('ai-summary', 10, 60), async (req, res) => {
  try {
    const { text, documentType } = req.body;

    if (!text) {
      return res.status(400).json({ success: false, message: 'Text required' });
    }

    const summary = await aiService.generateSummary(text, documentType);
    
    res.json({
      success: true,
      data: { summary },
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// GET /api/ai/status - Get AI service status
app.get('/api/ai/status', (req, res) => {
  res.json({
    success: true,
    data: {
      available: aiService.checkAvailability(),
      provider: aiService.checkAvailability() ? 'OpenAI' : 'Fallback (Regex)',
      model: aiService.checkAvailability() ? process.env.OPENAI_MODEL || 'gpt-3.5-turbo' : 'N/A',
    },
  });
});

// ==================== CACHE ROUTES ====================

// GET /api/cache/stats - Get cache statistics (admin only)
app.get('/api/cache/stats', authenticateToken, async (req, res) => {
  try {
    const user = await User.findById(req.user.id);
    if (user?.role !== 'admin') {
      return res.status(403).json({ success: false, message: 'Admin access required' });
    }

    const stats = await cacheService.getStats();
    res.json({
      success: true,
      data: stats,
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// DELETE /api/cache/invalidate/:type/:id - Invalidate specific cache (admin only)
app.delete('/api/cache/invalidate/:type/:id', authenticateToken, async (req, res) => {
  try {
    const user = await User.findById(req.user.id);
    if (user?.role !== 'admin') {
      return res.status(403).json({ success: false, message: 'Admin access required' });
    }

    const { type, id } = req.params;
    
    switch (type) {
      case 'verification':
        await cacheService.invalidateVerification(id);
        break;
      case 'document':
        await cacheService.invalidateDocument(id);
        break;
      default:
        return res.status(400).json({ success: false, message: 'Invalid cache type' });
    }

    res.json({
      success: true,
      message: `Cache invalidated for ${type}:${id}`,
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// ==================== GAS ESTIMATION ROUTES ====================

// GET /api/blockchain/gas/prices - Get current gas prices
app.get('/api/blockchain/gas/prices', async (req, res) => {
  try {
    const prices = await blockchainService.getGasPrices();
    res.json({
      success: true,
      data: prices,
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// POST /api/blockchain/gas/estimate - Estimate gas for an operation
app.post('/api/blockchain/gas/estimate', authenticateToken, async (req, res) => {
  try {
    const { operation, documentHash, documentId, documentHashes, batchId } = req.body;

    if (!operation) {
      return res.status(400).json({ success: false, message: 'Operation type required' });
    }

    const report = await blockchainService.getGasEstimationReport(operation, {
      documentHash,
      documentId,
      documentHashes,
      batchId,
    });

    res.json({
      success: true,
      data: report,
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// GET /api/blockchain/wallet - Get wallet balance
app.get('/api/blockchain/wallet', authenticateToken, async (req, res) => {
  try {
    const balance = await blockchainService.getWalletBalance();
    res.json({
      success: true,
      data: balance,
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// ==================== ENHANCED ANALYTICS ROUTES ====================

// GET /api/analytics/detailed - Get detailed analytics (admin only)
app.get('/api/analytics/detailed', authenticateToken, async (req, res) => {
  try {
    const user = await User.findById(req.user.id);
    if (user?.role !== 'admin') {
      return res.status(403).json({ success: false, message: 'Admin access required' });
    }

    // Check cache first
    const cached = await cacheService.getCachedAnalytics('detailed');
    if (cached) {
      return res.json({ success: true, data: cached, cached: true });
    }

    // Get basic counts
    const [totalCertificates, totalUsers] = await Promise.all([
      Certificate.countDocuments(),
      User.countDocuments(),
    ]);

    // Get verification stats
    const verificationStats = await Certificate.aggregate([
      {
        $group: {
          _id: null,
          totalVerifications: { $sum: '$verificationCount' },
          totalFullAccess: { $sum: '$fullAccessCount' },
          totalDownloads: { $sum: '$downloadCount' },
          avgConfidence: { $avg: '$primaryDetails.confidenceScore' },
        }
      }
    ]);

    // Get certificates by extraction status
    const statusCounts = await Certificate.aggregate([
      { $group: { _id: '$extractionStatus', count: { $sum: 1 } } }
    ]);

    // Get certificates by document type
    const typeDistribution = await Certificate.aggregate([
      { $group: { _id: '$primaryDetails.documentType', count: { $sum: 1 } } }
    ]);

    // Get user role distribution
    const roleDistribution = await User.aggregate([
      { $group: { _id: '$role', count: { $sum: 1 } } }
    ]);

    // Get hourly activity (last 24 hours)
    const last24Hours = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const hourlyActivity = await Certificate.aggregate([
      { $match: { createdAt: { $gte: last24Hours } } },
      {
        $group: {
          _id: { $hour: '$createdAt' },
          documents: { $sum: 1 },
          verifications: { $sum: '$verificationCount' },
        }
      },
      { $sort: { '_id': 1 } }
    ]);

    // Get daily activity (last 30 days)
    const last30Days = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    const dailyActivity = await Certificate.aggregate([
      { $match: { createdAt: { $gte: last30Days } } },
      {
        $group: {
          _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } },
          documents: { $sum: 1 },
          verifications: { $sum: '$verificationCount' },
        }
      },
      { $sort: { '_id': 1 } }
    ]);

    // Get monthly trends (last 12 months)
    const last12Months = new Date();
    last12Months.setMonth(last12Months.getMonth() - 12);
    const monthlyTrends = await Certificate.aggregate([
      { $match: { createdAt: { $gte: last12Months } } },
      {
        $group: {
          _id: { year: { $year: '$createdAt' }, month: { $month: '$createdAt' } },
          documents: { $sum: 1 },
          verifications: { $sum: '$verificationCount' },
          downloads: { $sum: '$downloadCount' },
        }
      },
      { $sort: { '_id.year': 1, '_id.month': 1 } }
    ]);

    // Get top verified documents
    const topVerified = await Certificate.find()
      .sort({ verificationCount: -1 })
      .limit(10)
      .select('certificateId title verificationCount createdAt primaryDetails.documentType');

    // Get recent activity
    const recentDocuments = await Certificate.find()
      .sort({ createdAt: -1 })
      .limit(10)
      .select('certificateId title createdAt primaryDetails.documentType extractionStatus');

    // Get average processing metrics
    const processingMetrics = await Certificate.aggregate([
      {
        $group: {
          _id: null,
          avgWordCount: { $avg: '$fullDetails.wordCount' },
          avgLineCount: { $avg: '$fullDetails.lineCount' },
          totalWithOCR: {
            $sum: { $cond: [{ $gt: ['$fullDetails.extractionMetadata.ocrConfidence', 0] }, 1, 0] }
          },
        }
      }
    ]);

    // Get blockchain stats
    const blockchainStats = await blockchainService.getStats();

    // Compile analytics data
    const analyticsData = {
      overview: {
        totalCertificates,
        totalUsers,
        totalVerifications: verificationStats[0]?.totalVerifications || 0,
        totalFullAccess: verificationStats[0]?.totalFullAccess || 0,
        totalDownloads: verificationStats[0]?.totalDownloads || 0,
        avgConfidenceScore: Math.round(verificationStats[0]?.avgConfidence || 0),
      },
      distributions: {
        byStatus: statusCounts.reduce((acc, s) => ({ ...acc, [s._id || 'unknown']: s.count }), {}),
        byType: typeDistribution.map(t => ({ type: t._id || 'unknown', count: t.count })),
        byUserRole: roleDistribution.reduce((acc, r) => ({ ...acc, [r._id || 'user']: r.count }), {}),
      },
      activity: {
        hourly: hourlyActivity.map(h => ({ hour: h._id, ...h })),
        daily: dailyActivity,
        monthly: monthlyTrends.map(m => ({
          month: `${m._id.year}-${String(m._id.month).padStart(2, '0')}`,
          documents: m.documents,
          verifications: m.verifications,
          downloads: m.downloads,
        })),
      },
      topPerformers: {
        mostVerified: topVerified,
        recentDocuments,
      },
      processing: {
        avgWordCount: Math.round(processingMetrics[0]?.avgWordCount || 0),
        avgLineCount: Math.round(processingMetrics[0]?.avgLineCount || 0),
        ocrProcessedCount: processingMetrics[0]?.totalWithOCR || 0,
      },
      blockchain: blockchainStats,
      services: {
        ai: aiService.checkAvailability() ? 'active' : 'fallback',
        cache: cacheService.isAvailable() ? 'redis' : 'memory',
        blockchain: blockchainService.isAvailable() ? 'connected' : 'disconnected',
      },
      generatedAt: new Date().toISOString(),
    };

    // Cache for 5 minutes
    await cacheService.cacheAnalytics('detailed', analyticsData, 300);

    res.json({
      success: true,
      data: analyticsData,
      cached: false,
    });
  } catch (error) {
    console.error('Analytics error:', error);
    res.status(500).json({ success: false, message: error.message });
  }
});

// GET /api/analytics/realtime - Get real-time metrics
app.get('/api/analytics/realtime', authenticateToken, async (req, res) => {
  try {
    const user = await User.findById(req.user.id);
    if (user?.role !== 'admin') {
      return res.status(403).json({ success: false, message: 'Admin access required' });
    }

    // Get last hour stats
    const lastHour = new Date(Date.now() - 60 * 60 * 1000);
    const last5Minutes = new Date(Date.now() - 5 * 60 * 1000);

    const [recentDocs, veryRecentDocs] = await Promise.all([
      Certificate.countDocuments({ createdAt: { $gte: lastHour } }),
      Certificate.countDocuments({ createdAt: { $gte: last5Minutes } }),
    ]);

    const recentVerifications = await Certificate.aggregate([
      { $match: { lastVerifiedAt: { $gte: lastHour } } },
      { $group: { _id: null, count: { $sum: 1 } } }
    ]);

    res.json({
      success: true,
      data: {
        lastHour: {
          newDocuments: recentDocs,
          verifications: recentVerifications[0]?.count || 0,
        },
        last5Minutes: {
          newDocuments: veryRecentDocs,
        },
        timestamp: new Date().toISOString(),
      },
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// ==================== USER DASHBOARD ROUTES ====================

// GET /api/dashboard/user - Get user's dashboard data
app.get('/api/dashboard/user', authenticateToken, async (req, res) => {
  try {
    const userId = req.user.id;
    
    // Get user's certificates stats
    const [
      totalCertificates,
      activeCertificates,
      revokedCertificates,
      recentCertificates,
      totalVerifications,
      recentActivity,
      monthlyUploads,
      shareStats
    ] = await Promise.all([
      Certificate.countDocuments({ issuedBy: userId }),
      Certificate.countDocuments({ issuedBy: userId, status: 'active' }),
      Certificate.countDocuments({ issuedBy: userId, status: 'revoked' }),
      Certificate.find({ issuedBy: userId })
        .select('title status createdAt verificationCount')
        .sort({ createdAt: -1 })
        .limit(5),
      Certificate.aggregate([
        { $match: { issuedBy: new mongoose.Types.ObjectId(userId) } },
        { $group: { _id: null, total: { $sum: '$verificationCount' } } }
      ]),
      AuditLog.find({ user: userId })
        .select('action status createdAt metadata')
        .sort({ createdAt: -1 })
        .limit(10),
      Certificate.aggregate([
        { $match: { issuedBy: new mongoose.Types.ObjectId(userId) } },
        {
          $group: {
            _id: {
              year: { $year: '$createdAt' },
              month: { $month: '$createdAt' }
            },
            count: { $sum: 1 }
          }
        },
        { $sort: { '_id.year': -1, '_id.month': -1 } },
        { $limit: 6 }
      ]),
      Share.aggregate([
        { $match: { sharedBy: new mongoose.Types.ObjectId(userId) } },
        {
          $group: {
            _id: '$status',
            count: { $sum: 1 },
            totalViews: { $sum: '$viewCount' }
          }
        }
      ])
    ]);
    
    res.json({
      success: true,
      data: {
        stats: {
          totalCertificates,
          activeCertificates,
          revokedCertificates,
          totalVerifications: totalVerifications[0]?.total || 0
        },
        recentCertificates,
        recentActivity,
        monthlyUploads: monthlyUploads.reverse().map(m => ({
          month: `${m._id.year}-${String(m._id.month).padStart(2, '0')}`,
          count: m.count
        })),
        shareStats: shareStats.reduce((acc, s) => ({
          ...acc,
          [s._id]: { count: s.count, views: s.totalViews }
        }), {})
      }
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// GET /api/dashboard/widgets - Get user's widget configuration
app.get('/api/dashboard/widgets', authenticateToken, async (req, res) => {
  try {
    const user = await User.findById(req.user.id).select('dashboardWidgets');
    
    // Default widget configuration
    const defaultWidgets = [
      { id: 'stats', type: 'stats', title: 'Quick Stats', position: { x: 0, y: 0, w: 4, h: 2 }, visible: true },
      { id: 'recent', type: 'recent-certificates', title: 'Recent Certificates', position: { x: 0, y: 2, w: 2, h: 3 }, visible: true },
      { id: 'activity', type: 'activity-feed', title: 'Activity Feed', position: { x: 2, y: 2, w: 2, h: 3 }, visible: true },
      { id: 'chart', type: 'upload-chart', title: 'Upload Trend', position: { x: 0, y: 5, w: 3, h: 2 }, visible: true },
      { id: 'shares', type: 'share-stats', title: 'Share Analytics', position: { x: 3, y: 5, w: 1, h: 2 }, visible: true }
    ];
    
    const widgets = user?.dashboardWidgets?.length ? user.dashboardWidgets : defaultWidgets;
    
    res.json({ success: true, data: widgets });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// PUT /api/dashboard/widgets - Save user's widget configuration
app.put('/api/dashboard/widgets', authenticateToken, async (req, res) => {
  try {
    const { widgets } = req.body;
    
    if (!Array.isArray(widgets)) {
      return res.status(400).json({ success: false, message: 'Widgets must be an array' });
    }
    
    await User.findByIdAndUpdate(req.user.id, {
      dashboardWidgets: widgets
    });
    
    res.json({ success: true, message: 'Widget configuration saved' });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// GET /api/dashboard/activity-feed - Get paginated activity feed
app.get('/api/dashboard/activity-feed', authenticateToken, async (req, res) => {
  try {
    const { page = 1, limit = 20 } = req.query;
    const skip = (parseInt(page) - 1) * parseInt(limit);
    
    const [activities, totalCount] = await Promise.all([
      AuditLog.find({ user: req.user.id })
        .select('action status createdAt metadata targetType')
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(parseInt(limit)),
      AuditLog.countDocuments({ user: req.user.id })
    ]);
    
    res.json({
      success: true,
      data: activities,
      pagination: {
        currentPage: parseInt(page),
        totalPages: Math.ceil(totalCount / parseInt(limit)),
        totalCount
      }
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// GET /api/dashboard/quick-actions - Get quick action suggestions
app.get('/api/dashboard/quick-actions', authenticateToken, async (req, res) => {
  try {
    const userId = req.user.id;
    
    // Get counts for suggestions
    const [pendingCerts, drafts, expiringShares] = await Promise.all([
      Certificate.countDocuments({ 
        issuedBy: userId, 
        extractionStatus: 'pending' 
      }),
      Certificate.countDocuments({ 
        issuedBy: userId, 
        status: 'draft' 
      }),
      Share.countDocuments({
        sharedBy: userId,
        status: 'active',
        expiresAt: { 
          $gte: new Date(), 
          $lte: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000) // Next 7 days
        }
      })
    ]);
    
    const actions = [];
    
    if (pendingCerts > 0) {
      actions.push({
        type: 'warning',
        title: `${pendingCerts} certificate(s) pending processing`,
        action: 'view-pending',
        link: '/dashboard/certificates?status=pending'
      });
    }
    
    if (drafts > 0) {
      actions.push({
        type: 'info',
        title: `${drafts} draft(s) to complete`,
        action: 'view-drafts',
        link: '/dashboard/certificates?status=draft'
      });
    }
    
    if (expiringShares > 0) {
      actions.push({
        type: 'warning',
        title: `${expiringShares} share link(s) expiring soon`,
        action: 'view-shares',
        link: '/dashboard/shares'
      });
    }
    
    // Always available actions
    actions.push(
      { type: 'primary', title: 'Upload New Document', action: 'upload', link: '/dashboard/upload' },
      { type: 'secondary', title: 'Verify Certificate', action: 'verify', link: '/verify' }
    );
    
    res.json({ success: true, data: actions });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// GET /api/stats - Get dashboard statistics
app.get('/api/stats', async (req, res) => {
  try {
    const totalCertificates = await Certificate.countDocuments();
    const totalUsers = await User.countDocuments();
    
    // Get verification stats
    const verificationStats = await Certificate.aggregate([
      {
        $group: {
          _id: null,
          totalVerifications: { $sum: '$verificationCount' },
          totalFullAccess: { $sum: '$fullAccessCount' },
          totalDownloads: { $sum: '$downloadCount' },
        }
      }
    ]);
    
    // Get certificates by extraction status
    const statusCounts = await Certificate.aggregate([
      {
        $group: {
          _id: '$extractionStatus',
          count: { $sum: 1 }
        }
      }
    ]);
    
    // Get certificates created in last 7 days
    const last7Days = new Date();
    last7Days.setDate(last7Days.getDate() - 7);
    const recentCertificates = await Certificate.countDocuments({
      createdAt: { $gte: last7Days }
    });
    
    // Get monthly data for charts (last 6 months)
    const sixMonthsAgo = new Date();
    sixMonthsAgo.setMonth(sixMonthsAgo.getMonth() - 6);
    
    const monthlyData = await Certificate.aggregate([
      {
        $match: { createdAt: { $gte: sixMonthsAgo } }
      },
      {
        $group: {
          _id: {
            year: { $year: '$createdAt' },
            month: { $month: '$createdAt' }
          },
          certificates: { $sum: 1 },
          verifications: { $sum: '$verificationCount' }
        }
      },
      { $sort: { '_id.year': 1, '_id.month': 1 } }
    ]);
    
    // Get document type distribution
    const typeDistribution = await Certificate.aggregate([
      {
        $group: {
          _id: '$primaryDetails.documentType',
          count: { $sum: 1 }
        }
      }
    ]);
    
    res.json({
      success: true,
      data: {
        totalCertificates,
        totalUsers,
        totalVerifications: verificationStats[0]?.totalVerifications || 0,
        totalFullAccess: verificationStats[0]?.totalFullAccess || 0,
        totalDownloads: verificationStats[0]?.totalDownloads || 0,
        recentCertificates,
        statusCounts: statusCounts.reduce((acc, s) => ({ ...acc, [s._id || 'unknown']: s.count }), {}),
        monthlyData: monthlyData.map(m => ({
          month: `${m._id.year}-${String(m._id.month).padStart(2, '0')}`,
          certificates: m.certificates,
          verifications: m.verifications
        })),
        typeDistribution: typeDistribution.map(t => ({
          type: t._id || 'unknown',
          count: t.count
        }))
      }
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// POST /api/certificates/issue - Issue a new certificate (admin)
app.post('/api/certificates/issue', authenticateToken, async (req, res) => {
  try {
    const { recipientName, recipientEmail, documentType, documentTitle, issueDate, expiryDate, description, grade } = req.body;
    
    // Validate required fields
    if (!recipientName || !documentTitle) {
      return res.status(400).json({ success: false, message: 'Recipient name and document title are required' });
    }
    
    // Generate certificate data
    const certificateId = generateCertificateId();
    const accessKey = generateAccessKey();
    const documentHash = crypto.createHash('sha256')
      .update(JSON.stringify({ recipientName, documentTitle, issueDate, description }))
      .digest('hex');
    
    // Generate QR code
    const qrData = JSON.stringify({ certificateId, accessKey });
    const qrCode = await QRCode.toDataURL(qrData, { width: 300, margin: 2 });
    
    // Create certificate
    const certificate = await Certificate.create({
      certificateId,
      title: documentTitle,
      documentHash,
      accessKey,
      qrCode,
      originalFilename: `${documentTitle}.pdf`,
      fileType: 'application/pdf',
      extractionStatus: 'completed',
      primaryDetails: {
        documentType: documentType || 'certificate',
        fields: {
          name: recipientName,
          documentNumber: certificateId,
          issueDate: issueDate || new Date().toISOString().split('T')[0],
          expiryDate: expiryDate || null,
          issuingAuthority: req.user?.email || 'DocVerify Admin',
          qualification: documentTitle,
          grade: grade || null,
        },
        hash: documentHash,
        extractedAt: new Date(),
        confidenceScore: 100,
      },
      fullDetails: {
        rawText: description || '',
        structuredData: new Map([
          ['recipientName', recipientName],
          ['recipientEmail', recipientEmail || ''],
          ['documentType', documentType || 'certificate'],
          ['grade', grade || ''],
        ]),
        dates: [issueDate, expiryDate].filter(Boolean),
        signatures: [],
        lineCount: 1,
        wordCount: description?.split(' ').length || 0,
        hash: documentHash,
        extractionMetadata: { textLength: description?.length || 0, pages: 1, ocrConfidence: 100 },
      },
      verificationSummary: {
        documentType: documentType || 'certificate',
        holderName: recipientName,
        documentNumber: certificateId,
        issueDate: issueDate || new Date().toISOString().split('T')[0],
        issuingAuthority: req.user?.email || 'DocVerify Admin',
        qualification: documentTitle,
        grade: grade || null,
        validUntil: expiryDate || 'Not specified',
        confidenceScore: 100,
        integrityHash: documentHash,
      },
    });
    
    res.status(201).json({
      success: true,
      data: {
        certificateId: certificate.certificateId,
        accessKey: certificate.accessKey,
        documentHash: certificate.documentHash,
        qrCode: certificate.qrCode,
        title: certificate.title,
        recipientName,
        recipientEmail,
        createdAt: certificate.createdAt,
      }
    });
  } catch (error) {
    console.error('Issue certificate error:', error);
    res.status(500).json({ success: false, message: error.message });
  }
});

// DELETE /api/certificates/:id - Delete a certificate (owner or admin only)
app.delete('/api/certificates/:id', authenticateToken, async (req, res) => {
  try {
    // Find the certificate first to check ownership
    const certificate = await Certificate.findOne({ certificateId: req.params.id });
    
    if (!certificate) {
      return res.status(404).json({ success: false, message: 'Certificate not found' });
    }
    
    // Check ownership: user must be the issuer OR an admin
    const isOwner = certificate.issuedBy && certificate.issuedBy.toString() === req.user.id;
    const isAdmin = req.user.role === 'admin';
    
    if (!isOwner && !isAdmin) {
      return res.status(403).json({ 
        success: false, 
        message: 'You do not have permission to delete this document' 
      });
    }
    
    // Delete the certificate
    await Certificate.findByIdAndDelete(certificate._id);
    
    // Delete the file if exists
    if (certificate.filePath) {
      const filePath = path.join(uploadsDir, certificate.filePath);
      if (fs.existsSync(filePath)) {
        fs.unlinkSync(filePath);
      }
    }
    
    // Log audit for deletion
    await logAudit(req, 'certificate_delete', {
      targetType: 'certificate',
      targetId: certificate.certificateId,
      targetDetails: {
        title: certificate.title,
        deletedBy: isAdmin ? 'admin' : 'owner'
      }
    });
    
    res.json({ success: true, message: 'Document deleted successfully' });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// PUT /api/certificates/:id/revoke - Revoke a certificate (admin only)
app.put('/api/certificates/:id/revoke', authenticateToken, requireRole('admin'), async (req, res) => {
  try {
    const { reason } = req.body;
    
    const certificate = await Certificate.findOneAndUpdate(
      { certificateId: req.params.id },
      { 
        status: 'revoked',
        revokedAt: new Date(),
        revokedBy: req.user.id,
        revocationReason: reason || 'Revoked by administrator'
      },
      { new: true }
    );
    
    if (!certificate) {
      return res.status(404).json({ success: false, message: 'Certificate not found' });
    }
    
    // Notify the document owner
    if (certificate.issuedBy) {
      await createNotification(
        certificate.issuedBy,
        'certificate_revoked',
        'Document Revoked',
        `Your document "${certificate.title}" has been revoked. Reason: ${reason || 'Revoked by administrator'}`,
        {
          certificateId: certificate.certificateId,
          certificateTitle: certificate.title,
          actionUrl: `/dashboard/certificates/${certificate.certificateId}`
        }
      );
    }
    
    // Log audit for revoke
    await logAudit(req, 'certificate_revoke', {
      targetType: 'certificate',
      targetId: certificate.certificateId,
      targetDetails: {
        title: certificate.title,
        reason: reason || 'Revoked by administrator'
      }
    });
    
    res.json({ 
      success: true, 
      message: 'Certificate revoked successfully',
      data: {
        certificateId: certificate.certificateId,
        status: certificate.status,
        revokedAt: certificate.revokedAt
      }
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// PUT /api/certificates/:id/field-visibility - Update field visibility settings
app.put('/api/certificates/:id/field-visibility', authenticateToken, async (req, res) => {
  try {
    const { publicFields, protectedFields, privateFields, roleVisibility } = req.body;
    
    const certificate = await Certificate.findById(req.params.id);
    if (!certificate) {
      return res.status(404).json({ success: false, message: 'Certificate not found' });
    }
    
    // Check ownership or admin
    if (certificate.issuedBy?.toString() !== req.user.id && req.user.role !== 'admin') {
      return res.status(403).json({ success: false, message: 'Access denied' });
    }
    
    // Update field visibility settings
    if (publicFields) certificate.fieldVisibility.publicFields = publicFields;
    if (protectedFields) certificate.fieldVisibility.protectedFields = protectedFields;
    if (privateFields) certificate.fieldVisibility.privateFields = privateFields;
    if (roleVisibility) certificate.fieldVisibility.roleVisibility = { ...certificate.fieldVisibility.roleVisibility, ...roleVisibility };
    
    await certificate.save();
    
    // Log the action
    await logAudit({
      userId: req.user.id,
      action: 'certificate.visibility.updated',
      resourceType: 'certificate',
      resourceId: certificate._id,
      details: { 
        certificateId: certificate.certificateId,
        publicFields,
        protectedFields,
        privateFields 
      },
      ipAddress: req.ip,
      userAgent: req.get('user-agent')
    });
    
    res.json({
      success: true,
      message: 'Field visibility settings updated',
      data: certificate.fieldVisibility
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// GET /api/certificates/:id/field-visibility - Get field visibility settings
app.get('/api/certificates/:id/field-visibility', authenticateToken, async (req, res) => {
  try {
    const certificate = await Certificate.findById(req.params.id);
    if (!certificate) {
      return res.status(404).json({ success: false, message: 'Certificate not found' });
    }
    
    // Check ownership or admin
    if (certificate.issuedBy?.toString() !== req.user.id && req.user.role !== 'admin') {
      return res.status(403).json({ success: false, message: 'Access denied' });
    }
    
    // Helper to filter out internal Mongoose/MongoDB properties
    const filterInternalFieldNames = (fields) => {
      const internalKeys = ['$__', '$isNew', '$parent', '$', 'doc', '_doc', '__v', '_id', '$__parent', '$op', '$locals', 'ownerDocument', 'isNew', '$init', 'activePaths', 'op', 'validating', 'cachedRequired', 'backup'];
      return fields.filter(field => {
        // Skip fields starting with $ or _
        if (field.startsWith('$') || field.startsWith('_')) return false;
        // Skip known internal keys
        if (internalKeys.includes(field)) return false;
        return true;
      });
    };
    
    // Get available fields from the certificate (converted to plain object first)
    const primaryFields = certificate.primaryDetails?.fields;
    const summaryFields = certificate.verificationSummary;
    
    const primaryKeys = primaryFields ? Object.keys(primaryFields.toObject ? primaryFields.toObject() : primaryFields) : [];
    const summaryKeys = summaryFields ? Object.keys(summaryFields.toObject ? summaryFields.toObject() : summaryFields) : [];
    
    // Filter out internal fields
    const allFields = filterInternalFieldNames([...new Set([...primaryKeys, ...summaryKeys])]);
    
    res.json({
      success: true,
      data: {
        fieldVisibility: certificate.fieldVisibility,
        availableFields: allFields
      }
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// PUT /api/certificates/:id/update-fields - Update extracted fields (owner or admin)
app.put('/api/certificates/:id/update-fields', authenticateToken, async (req, res) => {
  try {
    const { fields, title, verificationSummary } = req.body;
    
    const certificate = await Certificate.findOne({ certificateId: req.params.id });
    if (!certificate) {
      return res.status(404).json({ success: false, message: 'Certificate not found' });
    }
    
    // Check ownership or admin
    if (certificate.issuedBy?.toString() !== req.user.id && req.user.role !== 'admin') {
      return res.status(403).json({ success: false, message: 'Access denied' });
    }
    
    // Update title if provided
    if (title) {
      certificate.title = title;
    }
    
    // Update primary details fields
    if (fields && typeof fields === 'object') {
      certificate.primaryDetails = certificate.primaryDetails || { fields: {} };
      certificate.primaryDetails.fields = {
        ...certificate.primaryDetails.fields,
        ...fields
      };
    }
    
    // Update verification summary
    if (verificationSummary && typeof verificationSummary === 'object') {
      certificate.verificationSummary = {
        ...certificate.verificationSummary,
        ...verificationSummary
      };
    }
    
    await certificate.save();
    
    // Log the action
    await logAudit(req, 'certificate_fields_updated', {
      targetType: 'certificate',
      targetId: certificate.certificateId,
      targetDetails: {
        title: certificate.title,
        fieldsUpdated: Object.keys(fields || {})
      }
    });
    
    res.json({
      success: true,
      message: 'Certificate fields updated successfully',
      data: {
        certificateId: certificate.certificateId,
        title: certificate.title,
        primaryDetails: certificate.primaryDetails,
        verificationSummary: certificate.verificationSummary
      }
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// PUT /api/certificates/:id/reinstate - Reinstate a revoked certificate (admin only)
app.put('/api/certificates/:id/reinstate', authenticateToken, requireRole('admin'), async (req, res) => {
  try {
    const certificate = await Certificate.findOneAndUpdate(
      { certificateId: req.params.id, status: 'revoked' },
      { 
        status: 'active',
        $unset: { revokedAt: '', revokedBy: '', revocationReason: '' }
      },
      { new: true }
    );
    
    if (!certificate) {
      return res.status(404).json({ success: false, message: 'Revoked certificate not found' });
    }
    
    // Notify the document owner
    if (certificate.issuedBy) {
      await createNotification(
        certificate.issuedBy,
        'certificate_reinstated',
        'Document Reinstated',
        `Your document "${certificate.title}" has been reinstated and is now active again.`,
        {
          certificateId: certificate.certificateId,
          certificateTitle: certificate.title,
          actionUrl: `/dashboard/certificates/${certificate.certificateId}`
        }
      );
    }
    
    res.json({ 
      success: true, 
      message: 'Certificate reinstated successfully',
      data: {
        certificateId: certificate.certificateId,
        status: certificate.status
      }
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// POST /api/certificates/:id/reissue - Reissue a certificate (creates new version, marks old as superseded)
app.post('/api/certificates/:id/reissue', authenticateToken, requireRole('admin'), async (req, res) => {
  try {
    const { updates } = req.body; // Optional field updates
    
    const originalCert = await Certificate.findOne({ certificateId: req.params.id });
    
    if (!originalCert) {
      return res.status(404).json({ success: false, message: 'Certificate not found' });
    }
    
    // Generate new certificate ID
    const newCertId = generateCertificateId();
    const newAccessKey = generateAccessKey();
    
    // Create new certificate based on original
    const newCertData = {
      certificateId: newCertId,
      title: updates?.title || originalCert.title,
      documentHash: crypto.createHash('sha256')
        .update(JSON.stringify({ ...originalCert.primaryDetails?.fields, ...updates, reissuedFrom: originalCert.certificateId }))
        .digest('hex'),
      accessKey: newAccessKey,
      qrCode: await QRCode.toDataURL(JSON.stringify({ 
        certificateId: newCertId, 
        url: `${process.env.FRONTEND_URL || 'http://localhost:5173'}/verify/${newCertId}`
      }), { width: 300, margin: 2 }),
      originalFilename: originalCert.originalFilename,
      fileType: originalCert.fileType,
      filePath: originalCert.filePath,
      previewUrl: originalCert.previewUrl,
      primaryDetails: {
        ...originalCert.primaryDetails?.toObject?.() || originalCert.primaryDetails,
        fields: { ...originalCert.primaryDetails?.fields, ...updates },
      },
      fullDetails: originalCert.fullDetails,
      verificationSummary: {
        ...originalCert.verificationSummary?.toObject?.() || originalCert.verificationSummary,
        ...updates,
      },
      extractionStatus: 'completed',
      status: 'active',
      issuedBy: req.user.id,
    };
    
    const newCert = await Certificate.create(newCertData);
    
    // Mark original as superseded
    await Certificate.findByIdAndUpdate(originalCert._id, {
      status: 'superseded',
      supersededBy: newCertId
    });
    
    // Notify the document owner about the reissue
    if (originalCert.issuedBy) {
      await createNotification(
        originalCert.issuedBy,
        'certificate_reissued',
        'Document Reissued',
        `A new version of your document "${originalCert.title}" has been issued with ID: ${newCertId}`,
        {
          certificateId: newCert.certificateId,
          certificateTitle: newCert.title,
          actionUrl: `/dashboard/certificates/${newCert.certificateId}`
        }
      );
    }
    
    res.status(201).json({
      success: true,
      message: 'Certificate reissued successfully',
      data: {
        originalId: originalCert.certificateId,
        newCertificateId: newCert.certificateId,
        newAccessKey: newCert.accessKey,
        status: newCert.status
      }
    });
  } catch (error) {
    console.error('Reissue error:', error);
    res.status(500).json({ success: false, message: error.message });
  }
});

// ==================== WEBHOOK ROUTES ====================

const { Webhook, WebhookDelivery } = require('./models/Webhook');

// GET /api/webhooks - Get user's webhooks
app.get('/api/webhooks', authenticateToken, async (req, res) => {
  try {
    const webhooks = await Webhook.find({ user: req.user.id })
      .sort({ createdAt: -1 });
    
    res.json({ success: true, data: webhooks });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// GET /api/webhooks/events - Get available webhook events
app.get('/api/webhooks/events', authenticateToken, (req, res) => {
  const events = [
    { value: 'certificate.created', label: 'Certificate Created', category: 'certificate' },
    { value: 'certificate.updated', label: 'Certificate Updated', category: 'certificate' },
    { value: 'certificate.verified', label: 'Certificate Verified', category: 'certificate' },
    { value: 'certificate.revoked', label: 'Certificate Revoked', category: 'certificate' },
    { value: 'certificate.reinstated', label: 'Certificate Reinstated', category: 'certificate' },
    { value: 'certificate.deleted', label: 'Certificate Deleted', category: 'certificate' },
    { value: 'certificate.downloaded', label: 'Certificate Downloaded', category: 'certificate' },
    { value: 'certificate.shared', label: 'Certificate Shared', category: 'certificate' },
    { value: 'blockchain.registered', label: 'Blockchain Registered', category: 'blockchain' },
    { value: 'share.created', label: 'Share Link Created', category: 'sharing' },
    { value: 'share.accessed', label: 'Share Link Accessed', category: 'sharing' },
    { value: 'share.revoked', label: 'Share Link Revoked', category: 'sharing' },
    { value: 'user.login', label: 'User Login', category: 'account' },
    { value: 'user.updated', label: 'User Updated', category: 'account' }
  ];
  
  res.json({ success: true, data: events });
});

// POST /api/webhooks - Create webhook
app.post('/api/webhooks', authenticateToken, async (req, res) => {
  try {
    const { name, description, url, events, httpMethod, headers, contentType, retryEnabled, maxRetries } = req.body;
    
    if (!name || !url || !events?.length) {
      return res.status(400).json({ 
        success: false, 
        message: 'Name, URL, and at least one event are required' 
      });
    }
    
    // Validate URL
    try {
      new URL(url);
    } catch (e) {
      return res.status(400).json({ success: false, message: 'Invalid URL' });
    }
    
    // Limit webhooks per user
    const existingCount = await Webhook.countDocuments({ user: req.user.id });
    if (existingCount >= 10) {
      return res.status(400).json({ 
        success: false, 
        message: 'Maximum 10 webhooks allowed per user' 
      });
    }
    
    const webhook = new Webhook({
      user: req.user.id,
      name,
      description,
      url,
      events,
      httpMethod: httpMethod || 'POST',
      headers: headers || [],
      contentType: contentType || 'application/json',
      retryEnabled: retryEnabled !== false,
      maxRetries: maxRetries || 3
    });
    
    await webhook.save();
    
    // Return webhook with secret (only shown once)
    const savedWebhook = await Webhook.findById(webhook._id).select('+secret');
    
    res.json({ 
      success: true, 
      message: 'Webhook created. Save the secret - it will not be shown again.',
      data: savedWebhook 
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// GET /api/webhooks/:id - Get webhook details
app.get('/api/webhooks/:id', authenticateToken, async (req, res) => {
  try {
    const webhook = await Webhook.findOne({ _id: req.params.id, user: req.user.id });
    
    if (!webhook) {
      return res.status(404).json({ success: false, message: 'Webhook not found' });
    }
    
    res.json({ success: true, data: webhook });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// PUT /api/webhooks/:id - Update webhook
app.put('/api/webhooks/:id', authenticateToken, async (req, res) => {
  try {
    const webhook = await Webhook.findOne({ _id: req.params.id, user: req.user.id });
    
    if (!webhook) {
      return res.status(404).json({ success: false, message: 'Webhook not found' });
    }
    
    const { name, description, url, events, httpMethod, headers, status, retryEnabled, maxRetries } = req.body;
    
    if (name) webhook.name = name;
    if (description !== undefined) webhook.description = description;
    if (url) {
      try {
        new URL(url);
        webhook.url = url;
      } catch (e) {
        return res.status(400).json({ success: false, message: 'Invalid URL' });
      }
    }
    if (events?.length) webhook.events = events;
    if (httpMethod) webhook.httpMethod = httpMethod;
    if (headers) webhook.headers = headers;
    if (status && ['active', 'paused'].includes(status)) {
      webhook.status = status;
      if (status === 'active') {
        webhook.stats.consecutiveFailures = 0;
      }
    }
    if (retryEnabled !== undefined) webhook.retryEnabled = retryEnabled;
    if (maxRetries !== undefined) webhook.maxRetries = maxRetries;
    
    await webhook.save();
    
    res.json({ success: true, message: 'Webhook updated', data: webhook });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// DELETE /api/webhooks/:id - Delete webhook
app.delete('/api/webhooks/:id', authenticateToken, async (req, res) => {
  try {
    const webhook = await Webhook.findOneAndDelete({ _id: req.params.id, user: req.user.id });
    
    if (!webhook) {
      return res.status(404).json({ success: false, message: 'Webhook not found' });
    }
    
    // Clean up delivery logs
    await WebhookDelivery.deleteMany({ webhook: req.params.id });
    
    res.json({ success: true, message: 'Webhook deleted' });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// POST /api/webhooks/:id/test - Test webhook
app.post('/api/webhooks/:id/test', authenticateToken, async (req, res) => {
  try {
    const webhook = await Webhook.findOne({ _id: req.params.id, user: req.user.id });
    
    if (!webhook) {
      return res.status(404).json({ success: false, message: 'Webhook not found' });
    }
    
    // Temporarily set status to active for testing
    const originalStatus = webhook.status;
    webhook.status = 'active';
    
    const testData = {
      test: true,
      message: 'This is a test webhook delivery',
      timestamp: new Date().toISOString()
    };
    
    const delivery = await webhook.trigger('test', testData);
    
    // Restore original status
    webhook.status = originalStatus;
    await webhook.save();
    
    res.json({ 
      success: true, 
      message: delivery?.status === 'success' ? 'Test successful' : 'Test failed',
      data: delivery 
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// POST /api/webhooks/:id/regenerate-secret - Regenerate webhook secret
app.post('/api/webhooks/:id/regenerate-secret', authenticateToken, async (req, res) => {
  try {
    const webhook = await Webhook.findOne({ _id: req.params.id, user: req.user.id }).select('+secret');
    
    if (!webhook) {
      return res.status(404).json({ success: false, message: 'Webhook not found' });
    }
    
    webhook.secret = crypto.randomBytes(32).toString('hex');
    await webhook.save();
    
    res.json({ 
      success: true, 
      message: 'Secret regenerated. Save the new secret - it will not be shown again.',
      data: { secret: webhook.secret }
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// GET /api/webhooks/:id/deliveries - Get webhook delivery history
app.get('/api/webhooks/:id/deliveries', authenticateToken, async (req, res) => {
  try {
    const { limit = 50, status } = req.query;
    
    const webhook = await Webhook.findOne({ _id: req.params.id, user: req.user.id });
    
    if (!webhook) {
      return res.status(404).json({ success: false, message: 'Webhook not found' });
    }
    
    const query = { webhook: req.params.id };
    if (status) query.status = status;
    
    const deliveries = await WebhookDelivery.find(query)
      .sort({ createdAt: -1 })
      .limit(parseInt(limit));
    
    res.json({ success: true, data: deliveries });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// POST /api/webhooks/:id/deliveries/:deliveryId/retry - Retry failed delivery
app.post('/api/webhooks/:id/deliveries/:deliveryId/retry', authenticateToken, async (req, res) => {
  try {
    const webhook = await Webhook.findOne({ _id: req.params.id, user: req.user.id });
    
    if (!webhook) {
      return res.status(404).json({ success: false, message: 'Webhook not found' });
    }
    
    const delivery = await WebhookDelivery.findOne({ 
      _id: req.params.deliveryId, 
      webhook: req.params.id 
    });
    
    if (!delivery) {
      return res.status(404).json({ success: false, message: 'Delivery not found' });
    }
    
    // Re-trigger with original payload
    const newDelivery = await webhook.trigger(delivery.event, delivery.payload.data);
    
    res.json({ success: true, data: newDelivery });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// ==================== SHARING & COLLABORATION ROUTES ====================

const Share = require('./models/Share');

// POST /api/shares - Create share link
app.post('/api/shares', authenticateToken, async (req, res) => {
  try {
    const { 
      certificateId, 
      accessLevel,
      permissions,
      expiresAt,
      maxViews,
      password,
      recipientEmail,
      recipientName,
      title,
      description,
      notifyOnView,
      notifyOnDownload,
      fieldVisibility  // NEW: Policy-based field visibility
    } = req.body;
    
    if (!certificateId) {
      return res.status(400).json({ success: false, message: 'Certificate ID is required' });
    }
    
    const certificate = await Certificate.findById(certificateId);
    if (!certificate) {
      return res.status(404).json({ success: false, message: 'Certificate not found' });
    }
    
    // Check ownership
    if (certificate.issuedBy?.toString() !== req.user.id && req.user.role !== 'admin') {
      return res.status(403).json({ success: false, message: 'Access denied' });
    }
    
    const share = await Share.createShareLink(certificateId, req.user.id, {
      accessLevel,
      ...permissions,
      expiresAt: expiresAt ? new Date(expiresAt) : undefined,
      maxViews,
      password,
      recipientEmail,
      recipientName,
      title,
      description,
      notifyOnView,
      notifyOnDownload,
      fieldVisibility  // NEW: Include field visibility settings
    });
    
    // Generate share URL
    const baseUrl = process.env.FRONTEND_URL || 'http://localhost:5173';
    const shareUrl = `${baseUrl}/share/${share.shortCode}`;
    
    res.json({
      success: true,
      message: 'Share link created',
      data: {
        ...share.toObject(),
        shareUrl
      }
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// GET /api/shares - Get user's shares
app.get('/api/shares', authenticateToken, async (req, res) => {
  try {
    const shares = await Share.getByUser(req.user.id);
    
    const baseUrl = process.env.FRONTEND_URL || 'http://localhost:5173';
    const sharesWithUrls = shares.map(share => ({
      ...share.toObject(),
      shareUrl: `${baseUrl}/share/${share.shortCode}`
    }));
    
    res.json({ success: true, data: sharesWithUrls });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// GET /api/shares/certificate/:id - Get shares for a certificate
app.get('/api/shares/certificate/:id', authenticateToken, async (req, res) => {
  try {
    const certificate = await Certificate.findById(req.params.id);
    if (!certificate) {
      return res.status(404).json({ success: false, message: 'Certificate not found' });
    }
    
    // Check ownership
    if (certificate.issuedBy?.toString() !== req.user.id && req.user.role !== 'admin') {
      return res.status(403).json({ success: false, message: 'Access denied' });
    }
    
    const shares = await Share.getForCertificate(req.params.id);
    
    const baseUrl = process.env.FRONTEND_URL || 'http://localhost:5173';
    const sharesWithUrls = shares.map(share => ({
      ...share.toObject(),
      shareUrl: `${baseUrl}/share/${share.shortCode}`
    }));
    
    res.json({ success: true, data: sharesWithUrls });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// GET /api/shares/:token - Access shared certificate (public)
app.get('/api/shares/:token', async (req, res) => {
  try {
    const share = await Share.getByToken(req.params.token);
    
    if (!share) {
      return res.status(404).json({ success: false, message: 'Share link not found' });
    }
    
    if (!share.isValid()) {
      return res.status(410).json({ 
        success: false, 
        message: share.status === 'maxed' 
          ? 'This share link has reached its maximum views' 
          : 'This share link has expired'
      });
    }
    
    // Check if password required
    if (share.requirePassword) {
      return res.json({
        success: true,
        requiresPassword: true,
        data: {
          title: share.title,
          description: share.description,
          certificateTitle: share.certificate?.title
        }
      });
    }
    
    // Record view
    await share.recordView({
      ipAddress: req.ip || req.connection?.remoteAddress,
      userAgent: req.get('User-Agent')
    });
    
    // Return certificate data based on access level
    const certificateData = {
      id: share.certificate._id,
      certificateId: share.certificate.certificateId,
      title: share.certificate.title,
      status: share.certificate.status,
      createdAt: share.certificate.createdAt
    };
    
    if (share.permissions.canVerify) {
      certificateData.documentHash = share.certificate.documentHash;
      certificateData.verificationSummary = share.certificate.verificationSummary;
    }
    
    if (share.permissions.canDownload) {
      certificateData.canDownload = true;
    }
    
    res.json({
      success: true,
      data: {
        share: {
          title: share.title,
          description: share.description,
          accessLevel: share.accessLevel,
          permissions: share.permissions,
          expiresAt: share.expiresAt,
          sharedBy: share.sharedBy?.name
        },
        certificate: certificateData
      }
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// POST /api/shares/:token/verify - Verify password for protected share
app.post('/api/shares/:token/verify', async (req, res) => {
  try {
    const { password } = req.body;
    
    const share = await Share.getByToken(req.params.token);
    
    if (!share) {
      return res.status(404).json({ success: false, message: 'Share link not found' });
    }
    
    if (!share.isValid()) {
      return res.status(410).json({ success: false, message: 'This share link has expired' });
    }
    
    const isValid = await share.verifyPassword(password);
    
    if (!isValid) {
      return res.status(401).json({ success: false, message: 'Invalid password' });
    }
    
    // Record view
    await share.recordView({
      ipAddress: req.ip || req.connection?.remoteAddress,
      userAgent: req.get('User-Agent')
    });
    
    // Return same data as GET
    const certificateData = {
      id: share.certificate._id,
      certificateId: share.certificate.certificateId,
      title: share.certificate.title,
      status: share.certificate.status,
      createdAt: share.certificate.createdAt
    };
    
    if (share.permissions.canVerify) {
      certificateData.documentHash = share.certificate.documentHash;
      certificateData.verificationSummary = share.certificate.verificationSummary;
    }
    
    res.json({
      success: true,
      data: {
        share: {
          title: share.title,
          description: share.description,
          accessLevel: share.accessLevel,
          permissions: share.permissions
        },
        certificate: certificateData
      }
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// PUT /api/shares/:id - Update share settings
app.put('/api/shares/:id', authenticateToken, async (req, res) => {
  try {
    const share = await Share.findById(req.params.id);
    
    if (!share) {
      return res.status(404).json({ success: false, message: 'Share not found' });
    }
    
    // Check ownership
    if (share.sharedBy.toString() !== req.user.id && req.user.role !== 'admin') {
      return res.status(403).json({ success: false, message: 'Access denied' });
    }
    
    const { accessLevel, permissions, expiresAt, maxViews, title, description } = req.body;
    
    if (accessLevel) share.accessLevel = accessLevel;
    if (permissions) share.permissions = { ...share.permissions, ...permissions };
    if (expiresAt !== undefined) share.expiresAt = expiresAt ? new Date(expiresAt) : null;
    if (maxViews !== undefined) share.maxViews = maxViews;
    if (title !== undefined) share.title = title;
    if (description !== undefined) share.description = description;
    
    await share.save();
    
    res.json({ success: true, message: 'Share updated', data: share });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// DELETE /api/shares/:id - Revoke share
app.delete('/api/shares/:id', authenticateToken, async (req, res) => {
  try {
    const share = await Share.findById(req.params.id);
    
    if (!share) {
      return res.status(404).json({ success: false, message: 'Share not found' });
    }
    
    // Check ownership
    if (share.sharedBy.toString() !== req.user.id && req.user.role !== 'admin') {
      return res.status(403).json({ success: false, message: 'Access denied' });
    }
    
    share.status = 'revoked';
    share.revokedAt = new Date();
    share.revokedReason = req.body.reason || 'Manually revoked';
    await share.save();
    
    res.json({ success: true, message: 'Share revoked' });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// GET /api/shares/:id/analytics - Get share analytics
app.get('/api/shares/:id/analytics', authenticateToken, async (req, res) => {
  try {
    const share = await Share.findById(req.params.id);
    
    if (!share) {
      return res.status(404).json({ success: false, message: 'Share not found' });
    }
    
    // Check ownership
    if (share.sharedBy.toString() !== req.user.id && req.user.role !== 'admin') {
      return res.status(403).json({ success: false, message: 'Access denied' });
    }
    
    res.json({
      success: true,
      data: {
        viewCount: share.viewCount,
        lastViewedAt: share.lastViewedAt,
        viewHistory: share.viewHistory.slice(-50), // Last 50 views
        status: share.status,
        remainingViews: share.maxViews ? share.maxViews - share.viewCount : 'unlimited'
      }
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// ==================== DOCUMENT VERSIONING ROUTES ====================

const DocumentVersion = require('./models/DocumentVersion');

// GET /api/certificates/:id/versions - Get version history
app.get('/api/certificates/:id/versions', authenticateToken, async (req, res) => {
  try {
    const { limit = 50, includeArchived = false } = req.query;
    
    const certificate = await Certificate.findById(req.params.id);
    if (!certificate) {
      return res.status(404).json({ success: false, message: 'Certificate not found' });
    }
    
    // Check ownership (unless admin)
    if (certificate.issuedBy?.toString() !== req.user.id && req.user.role !== 'admin') {
      return res.status(403).json({ success: false, message: 'Access denied' });
    }
    
    const versions = await DocumentVersion.getHistory(req.params.id, {
      limit: parseInt(limit),
      includeArchived: includeArchived === 'true'
    });
    
    res.json({
      success: true,
      data: {
        certificate: {
          id: certificate._id,
          title: certificate.title,
          currentVersion: certificate.currentVersion,
          versionCount: certificate.versionCount
        },
        versions
      }
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// GET /api/certificates/:id/versions/:versionId - Get specific version
app.get('/api/certificates/:id/versions/:versionId', authenticateToken, async (req, res) => {
  try {
    const version = await DocumentVersion.findOne({
      _id: req.params.versionId,
      certificate: req.params.id
    }).populate('createdBy', 'name email');
    
    if (!version) {
      return res.status(404).json({ success: false, message: 'Version not found' });
    }
    
    // Check ownership
    const certificate = await Certificate.findById(req.params.id);
    if (certificate?.issuedBy?.toString() !== req.user.id && req.user.role !== 'admin') {
      return res.status(403).json({ success: false, message: 'Access denied' });
    }
    
    res.json({ success: true, data: version });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// POST /api/certificates/:id/versions - Create new version
app.post('/api/certificates/:id/versions', authenticateToken, async (req, res) => {
  try {
    const { changeType, changeDescription, changedFields } = req.body;
    
    const certificate = await Certificate.findById(req.params.id);
    if (!certificate) {
      return res.status(404).json({ success: false, message: 'Certificate not found' });
    }
    
    // Check ownership (unless admin)
    if (certificate.issuedBy?.toString() !== req.user.id && req.user.role !== 'admin') {
      return res.status(403).json({ success: false, message: 'Access denied' });
    }
    
    const version = await DocumentVersion.createVersion(
      req.params.id,
      {
        changeType: changeType || 'update',
        changeDescription,
        changedFields: changedFields || []
      },
      req.user.id
    );
    
    // Log audit
    await logAudit(req, 'certificate_update', {
      targetType: 'certificate',
      targetId: certificate._id.toString(),
      metadata: { 
        version: version.version,
        changeType 
      }
    });
    
    res.json({ 
      success: true, 
      message: `Version ${version.version} created`,
      data: version 
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// POST /api/certificates/:id/versions/compare - Compare two versions
app.post('/api/certificates/:id/versions/compare', authenticateToken, async (req, res) => {
  try {
    const { version1, version2 } = req.body;
    
    if (!version1 || !version2) {
      return res.status(400).json({ 
        success: false, 
        message: 'Both version1 and version2 IDs are required' 
      });
    }
    
    const comparison = await DocumentVersion.compareVersions(version1, version2);
    
    res.json({ success: true, data: comparison });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// POST /api/certificates/:id/versions/:versionId/rollback - Rollback to version
app.post('/api/certificates/:id/versions/:versionId/rollback', authenticateToken, async (req, res) => {
  try {
    const certificate = await Certificate.findById(req.params.id);
    if (!certificate) {
      return res.status(404).json({ success: false, message: 'Certificate not found' });
    }
    
    // Only owner or admin can rollback
    if (certificate.issuedBy?.toString() !== req.user.id && req.user.role !== 'admin') {
      return res.status(403).json({ success: false, message: 'Access denied' });
    }
    
    const result = await DocumentVersion.rollbackTo(req.params.versionId, req.user.id);
    
    // Log audit
    await logAudit(req, 'certificate_update', {
      targetType: 'certificate',
      targetId: certificate._id.toString(),
      metadata: { 
        action: 'rollback',
        toVersion: result.rollbackVersion.version 
      }
    });
    
    res.json({ 
      success: true, 
      message: `Rolled back successfully`,
      data: result 
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// DELETE /api/certificates/:id/versions/:versionId - Archive a version
app.delete('/api/certificates/:id/versions/:versionId', authenticateToken, requireRole('admin'), async (req, res) => {
  try {
    const version = await DocumentVersion.findOne({
      _id: req.params.versionId,
      certificate: req.params.id
    });
    
    if (!version) {
      return res.status(404).json({ success: false, message: 'Version not found' });
    }
    
    if (version.isCurrent) {
      return res.status(400).json({ 
        success: false, 
        message: 'Cannot archive current version' 
      });
    }
    
    version.isArchived = true;
    await version.save();
    
    res.json({ success: true, message: 'Version archived' });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// ==================== EXPORT ROUTES ====================

// GET /api/export/certificate/:id - Export single certificate details
app.get('/api/export/certificate/:id', authenticateToken, async (req, res) => {
  try {
    const { format = 'json' } = req.query;
    
    const certificate = await Certificate.findById(req.params.id).populate('owner', 'name email');
    
    if (!certificate) {
      return res.status(404).json({ success: false, message: 'Certificate not found' });
    }
    
    // Check ownership (unless admin)
    if (certificate.owner._id.toString() !== req.user.id && req.user.role !== 'admin') {
      return res.status(403).json({ success: false, message: 'Access denied' });
    }
    
    const exportData = {
      certificateId: certificate._id,
      title: certificate.title,
      hash: certificate.hash,
      fileType: certificate.fileType,
      fileSize: certificate.fileSize,
      status: certificate.status,
      owner: {
        name: certificate.owner.name,
        email: certificate.owner.email
      },
      blockchain: {
        verified: certificate.isOnBlockchain,
        transactionHash: certificate.transactionHash,
        blockNumber: certificate.blockNumber,
        timestamp: certificate.blockchainTimestamp
      },
      aiAnalysis: certificate.aiAnalysis || null,
      createdAt: certificate.createdAt,
      revokedAt: certificate.revokedAt,
      revokedReason: certificate.revokedReason,
      exportedAt: new Date().toISOString()
    };
    
    if (format === 'csv') {
      const csvLines = [
        'Field,Value',
        `Certificate ID,${exportData.certificateId}`,
        `Title,"${exportData.title}"`,
        `Hash,${exportData.hash}`,
        `File Type,${exportData.fileType}`,
        `File Size,${exportData.fileSize}`,
        `Status,${exportData.status}`,
        `Owner Name,"${exportData.owner.name}"`,
        `Owner Email,${exportData.owner.email}`,
        `Blockchain Verified,${exportData.blockchain.verified}`,
        `Transaction Hash,${exportData.blockchain.transactionHash || 'N/A'}`,
        `Block Number,${exportData.blockchain.blockNumber || 'N/A'}`,
        `Created At,${exportData.createdAt}`,
        `Exported At,${exportData.exportedAt}`
      ];
      
      res.setHeader('Content-Type', 'text/csv');
      res.setHeader('Content-Disposition', `attachment; filename="certificate-${certificate._id}.csv"`);
      return res.send(csvLines.join('\n'));
    }
    
    if (format === 'html') {
      const html = `
<!DOCTYPE html>
<html>
<head>
  <title>Certificate - ${exportData.title}</title>
  <style>
    body { font-family: Arial, sans-serif; max-width: 800px; margin: 40px auto; padding: 20px; }
    .header { text-align: center; border-bottom: 2px solid #333; padding-bottom: 20px; margin-bottom: 30px; }
    .header h1 { color: #2563eb; margin: 0; }
    .section { margin-bottom: 25px; }
    .section h2 { font-size: 18px; color: #374151; border-bottom: 1px solid #e5e7eb; padding-bottom: 8px; }
    .row { display: flex; margin: 8px 0; }
    .label { font-weight: bold; width: 180px; color: #6b7280; }
    .value { flex: 1; word-break: break-all; }
    .status { display: inline-block; padding: 4px 12px; border-radius: 4px; }
    .status.active { background: #d1fae5; color: #065f46; }
    .status.revoked { background: #fee2e2; color: #991b1b; }
    .blockchain-badge { background: #dbeafe; color: #1e40af; padding: 4px 12px; border-radius: 4px; }
    .footer { margin-top: 40px; text-align: center; color: #9ca3af; font-size: 12px; }
    @media print { body { margin: 0; } }
  </style>
</head>
<body>
  <div class="header">
    <h1>DocVerify Certificate</h1>
    <p>Official Document Verification Record</p>
  </div>
  
  <div class="section">
    <h2>Document Information</h2>
    <div class="row"><span class="label">Certificate ID:</span><span class="value">${exportData.certificateId}</span></div>
    <div class="row"><span class="label">Title:</span><span class="value">${exportData.title}</span></div>
    <div class="row"><span class="label">Document Hash:</span><span class="value" style="font-family: monospace;">${exportData.hash}</span></div>
    <div class="row"><span class="label">File Type:</span><span class="value">${exportData.fileType}</span></div>
    <div class="row"><span class="label">File Size:</span><span class="value">${(exportData.fileSize / 1024).toFixed(2)} KB</span></div>
    <div class="row"><span class="label">Status:</span><span class="value"><span class="status ${exportData.status}">${exportData.status.toUpperCase()}</span></span></div>
  </div>
  
  <div class="section">
    <h2>Owner Information</h2>
    <div class="row"><span class="label">Name:</span><span class="value">${exportData.owner.name}</span></div>
    <div class="row"><span class="label">Email:</span><span class="value">${exportData.owner.email}</span></div>
  </div>
  
  <div class="section">
    <h2>Blockchain Verification</h2>
    <div class="row"><span class="label">Verified on Blockchain:</span><span class="value">${exportData.blockchain.verified ? '<span class="blockchain-badge">✓ Verified</span>' : 'Not Yet'}</span></div>
    ${exportData.blockchain.transactionHash ? `<div class="row"><span class="label">Transaction Hash:</span><span class="value" style="font-family: monospace;">${exportData.blockchain.transactionHash}</span></div>` : ''}
    ${exportData.blockchain.blockNumber ? `<div class="row"><span class="label">Block Number:</span><span class="value">${exportData.blockchain.blockNumber}</span></div>` : ''}
  </div>
  
  <div class="section">
    <h2>Timestamps</h2>
    <div class="row"><span class="label">Created:</span><span class="value">${new Date(exportData.createdAt).toLocaleString()}</span></div>
    ${exportData.revokedAt ? `<div class="row"><span class="label">Revoked:</span><span class="value">${new Date(exportData.revokedAt).toLocaleString()}</span></div>` : ''}
    ${exportData.revokedReason ? `<div class="row"><span class="label">Revocation Reason:</span><span class="value">${exportData.revokedReason}</span></div>` : ''}
  </div>
  
  <div class="footer">
    <p>Generated by DocVerify on ${new Date(exportData.exportedAt).toLocaleString()}</p>
    <p>This document is for informational purposes. Verify authenticity at your DocVerify portal.</p>
  </div>
</body>
</html>`;
      
      res.setHeader('Content-Type', 'text/html');
      res.setHeader('Content-Disposition', `attachment; filename="certificate-${certificate._id}.html"`);
      return res.send(html);
    }
    
    // Default: JSON
    res.json({ success: true, data: exportData });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// GET /api/export/certificates - Export multiple certificates
app.get('/api/export/certificates', authenticateToken, async (req, res) => {
  try {
    const { format = 'json', status, startDate, endDate, limit = 500 } = req.query;
    
    const query = req.user.role === 'admin' ? {} : { owner: req.user.id };
    
    if (status) query.status = status;
    if (startDate || endDate) {
      query.createdAt = {};
      if (startDate) query.createdAt.$gte = new Date(startDate);
      if (endDate) query.createdAt.$lte = new Date(endDate);
    }
    
    const certificates = await Certificate.find(query)
      .populate('owner', 'name email')
      .limit(Math.min(parseInt(limit), 500))
      .sort({ createdAt: -1 });
    
    const exportData = certificates.map(cert => ({
      id: cert._id,
      title: cert.title,
      hash: cert.hash,
      fileType: cert.fileType,
      fileSize: cert.fileSize,
      status: cert.status,
      ownerName: cert.owner?.name || 'N/A',
      ownerEmail: cert.owner?.email || 'N/A',
      isOnBlockchain: cert.isOnBlockchain,
      transactionHash: cert.transactionHash || '',
      createdAt: cert.createdAt,
      revokedAt: cert.revokedAt || ''
    }));
    
    if (format === 'csv') {
      const headers = ['ID', 'Title', 'Hash', 'File Type', 'File Size', 'Status', 'Owner Name', 'Owner Email', 'On Blockchain', 'Transaction Hash', 'Created At', 'Revoked At'];
      const csvLines = [headers.join(',')];
      
      exportData.forEach(cert => {
        csvLines.push([
          cert.id,
          `"${cert.title}"`,
          cert.hash,
          cert.fileType,
          cert.fileSize,
          cert.status,
          `"${cert.ownerName}"`,
          cert.ownerEmail,
          cert.isOnBlockchain,
          cert.transactionHash,
          cert.createdAt,
          cert.revokedAt
        ].join(','));
      });
      
      res.setHeader('Content-Type', 'text/csv');
      res.setHeader('Content-Disposition', `attachment; filename="certificates-export-${Date.now()}.csv"`);
      return res.send(csvLines.join('\n'));
    }
    
    // Default: JSON
    res.json({ 
      success: true, 
      count: exportData.length,
      exportedAt: new Date().toISOString(),
      data: exportData 
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// GET /api/export/audit-logs - Export audit logs (admin only)
app.get('/api/export/audit-logs', authenticateToken, requireRole('admin'), async (req, res) => {
  try {
    const { format = 'json', action, startDate, endDate, limit = 1000 } = req.query;
    
    const query = {};
    if (action) query.action = action;
    if (startDate || endDate) {
      query.createdAt = {};
      if (startDate) query.createdAt.$gte = new Date(startDate);
      if (endDate) query.createdAt.$lte = new Date(endDate);
    }
    
    const logs = await AuditLog.find(query)
      .limit(Math.min(parseInt(limit), 1000))
      .sort({ createdAt: -1 });
    
    const exportData = logs.map(log => ({
      id: log._id,
      action: log.action,
      userEmail: log.userEmail,
      userRole: log.userRole,
      targetType: log.targetType,
      targetId: log.targetId,
      status: log.status,
      ipAddress: log.ipAddress,
      createdAt: log.createdAt
    }));
    
    if (format === 'csv') {
      const headers = ['ID', 'Action', 'User Email', 'User Role', 'Target Type', 'Target ID', 'Status', 'IP Address', 'Created At'];
      const csvLines = [headers.join(',')];
      
      exportData.forEach(log => {
        csvLines.push([
          log.id,
          log.action,
          log.userEmail || '',
          log.userRole || '',
          log.targetType || '',
          log.targetId || '',
          log.status,
          log.ipAddress || '',
          log.createdAt
        ].join(','));
      });
      
      res.setHeader('Content-Type', 'text/csv');
      res.setHeader('Content-Disposition', `attachment; filename="audit-logs-export-${Date.now()}.csv"`);
      return res.send(csvLines.join('\n'));
    }
    
    res.json({ 
      success: true, 
      count: exportData.length,
      exportedAt: new Date().toISOString(),
      data: exportData 
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// GET /api/export/report - Export summary report (admin only)
app.get('/api/export/report', authenticateToken, requireRole('admin'), async (req, res) => {
  try {
    const { format = 'json', startDate, endDate } = req.query;
    
    const dateFilter = {};
    if (startDate || endDate) {
      dateFilter.createdAt = {};
      if (startDate) dateFilter.createdAt.$gte = new Date(startDate);
      if (endDate) dateFilter.createdAt.$lte = new Date(endDate);
    }
    
    // Gather statistics
    const [
      totalUsers,
      totalCertificates,
      activeCertificates,
      revokedCertificates,
      blockchainVerified,
      recentLogins,
      recentUploads,
      usersByRole
    ] = await Promise.all([
      User.countDocuments(dateFilter),
      Certificate.countDocuments(dateFilter),
      Certificate.countDocuments({ ...dateFilter, status: 'active' }),
      Certificate.countDocuments({ ...dateFilter, status: 'revoked' }),
      Certificate.countDocuments({ ...dateFilter, isOnBlockchain: true }),
      AuditLog.countDocuments({ ...dateFilter, action: 'user_login' }),
      AuditLog.countDocuments({ ...dateFilter, action: 'certificate_upload' }),
      User.aggregate([
        { $match: dateFilter },
        { $group: { _id: '$role', count: { $sum: 1 } } }
      ])
    ]);
    
    const report = {
      generatedAt: new Date().toISOString(),
      period: {
        startDate: startDate || 'All Time',
        endDate: endDate || 'Current'
      },
      users: {
        total: totalUsers,
        byRole: usersByRole.reduce((acc, { _id, count }) => {
          acc[_id] = count;
          return acc;
        }, {})
      },
      certificates: {
        total: totalCertificates,
        active: activeCertificates,
        revoked: revokedCertificates,
        blockchainVerified
      },
      activity: {
        logins: recentLogins,
        uploads: recentUploads
      }
    };
    
    if (format === 'csv') {
      const csvLines = [
        'Metric,Value',
        `Report Generated,${report.generatedAt}`,
        `Period Start,${report.period.startDate}`,
        `Period End,${report.period.endDate}`,
        `Total Users,${report.users.total}`,
        `Admin Users,${report.users.byRole.admin || 0}`,
        `Regular Users,${report.users.byRole.user || 0}`,
        `Total Certificates,${report.certificates.total}`,
        `Active Certificates,${report.certificates.active}`,
        `Revoked Certificates,${report.certificates.revoked}`,
        `Blockchain Verified,${report.certificates.blockchainVerified}`,
        `Total Logins,${report.activity.logins}`,
        `Total Uploads,${report.activity.uploads}`
      ];
      
      res.setHeader('Content-Type', 'text/csv');
      res.setHeader('Content-Disposition', `attachment; filename="report-${Date.now()}.csv"`);
      return res.send(csvLines.join('\n'));
    }
    
    if (format === 'html') {
      const html = `
<!DOCTYPE html>
<html>
<head>
  <title>DocVerify Report</title>
  <style>
    body { font-family: Arial, sans-serif; max-width: 900px; margin: 40px auto; padding: 20px; }
    .header { text-align: center; border-bottom: 2px solid #2563eb; padding-bottom: 20px; margin-bottom: 30px; }
    .header h1 { color: #2563eb; margin: 0; }
    .stats-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 20px; margin-bottom: 30px; }
    .stat-card { background: #f3f4f6; padding: 20px; border-radius: 8px; text-align: center; }
    .stat-card .value { font-size: 32px; font-weight: bold; color: #2563eb; }
    .stat-card .label { color: #6b7280; margin-top: 8px; }
    .section { margin-bottom: 30px; }
    .section h2 { color: #374151; border-bottom: 1px solid #e5e7eb; padding-bottom: 10px; }
    table { width: 100%; border-collapse: collapse; }
    th, td { text-align: left; padding: 12px; border-bottom: 1px solid #e5e7eb; }
    th { background: #f9fafb; color: #374151; }
    .footer { margin-top: 40px; text-align: center; color: #9ca3af; font-size: 12px; }
    @media print { body { margin: 0; } .stat-card { break-inside: avoid; } }
  </style>
</head>
<body>
  <div class="header">
    <h1>DocVerify Analytics Report</h1>
    <p>Period: ${report.period.startDate} to ${report.period.endDate}</p>
  </div>
  
  <div class="stats-grid">
    <div class="stat-card">
      <div class="value">${report.users.total}</div>
      <div class="label">Total Users</div>
    </div>
    <div class="stat-card">
      <div class="value">${report.certificates.total}</div>
      <div class="label">Total Certificates</div>
    </div>
    <div class="stat-card">
      <div class="value">${report.certificates.blockchainVerified}</div>
      <div class="label">Blockchain Verified</div>
    </div>
  </div>
  
  <div class="section">
    <h2>User Statistics</h2>
    <table>
      <tr><th>Role</th><th>Count</th></tr>
      <tr><td>Administrators</td><td>${report.users.byRole.admin || 0}</td></tr>
      <tr><td>Regular Users</td><td>${report.users.byRole.user || 0}</td></tr>
    </table>
  </div>
  
  <div class="section">
    <h2>Certificate Statistics</h2>
    <table>
      <tr><th>Status</th><th>Count</th></tr>
      <tr><td>Active</td><td>${report.certificates.active}</td></tr>
      <tr><td>Revoked</td><td>${report.certificates.revoked}</td></tr>
      <tr><td>On Blockchain</td><td>${report.certificates.blockchainVerified}</td></tr>
    </table>
  </div>
  
  <div class="section">
    <h2>Activity Summary</h2>
    <table>
      <tr><th>Activity</th><th>Count</th></tr>
      <tr><td>User Logins</td><td>${report.activity.logins}</td></tr>
      <tr><td>Document Uploads</td><td>${report.activity.uploads}</td></tr>
    </table>
  </div>
  
  <div class="footer">
    <p>Generated by DocVerify on ${new Date(report.generatedAt).toLocaleString()}</p>
  </div>
</body>
</html>`;
      
      res.setHeader('Content-Type', 'text/html');
      res.setHeader('Content-Disposition', `attachment; filename="report-${Date.now()}.html"`);
      return res.send(html);
    }
    
    res.json({ success: true, data: report });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// ==================== BATCH OPERATIONS ====================

// POST /api/batch/delete - Batch delete certificates (admin only)
app.post('/api/batch/delete', authenticateToken, requireRole('admin'), async (req, res) => {
  try {
    const { certificateIds } = req.body;
    
    if (!certificateIds || !Array.isArray(certificateIds) || certificateIds.length === 0) {
      return res.status(400).json({ 
        success: false, 
        message: 'Certificate IDs array is required' 
      });
    }
    
    // Limit to 100 at a time
    if (certificateIds.length > 100) {
      return res.status(400).json({ 
        success: false, 
        message: 'Maximum 100 certificates can be deleted at once' 
      });
    }
    
    const results = { deleted: [], failed: [] };
    
    for (const certId of certificateIds) {
      try {
        const certificate = await Certificate.findOne({ certificateId: certId });
        
        if (certificate) {
          // Delete file if exists
          if (certificate.filePath) {
            const filePath = path.join(uploadsDir, certificate.filePath);
            if (fs.existsSync(filePath)) {
              fs.unlinkSync(filePath);
            }
          }
          
          await Certificate.findByIdAndDelete(certificate._id);
          results.deleted.push(certId);
        } else {
          results.failed.push({ id: certId, reason: 'Not found' });
        }
      } catch (err) {
        results.failed.push({ id: certId, reason: err.message });
      }
    }
    
    // Log audit
    await logAudit(req, 'bulk_operation', {
      targetType: 'certificate',
      metadata: {
        operation: 'batch_delete',
        totalRequested: certificateIds.length,
        deleted: results.deleted.length,
        failed: results.failed.length
      }
    });
    
    res.json({ 
      success: true, 
      message: `Deleted ${results.deleted.length} of ${certificateIds.length} certificates`,
      results 
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// POST /api/batch/revoke - Batch revoke certificates (admin only)
app.post('/api/batch/revoke', authenticateToken, requireRole('admin'), async (req, res) => {
  try {
    const { certificateIds, reason } = req.body;
    
    if (!certificateIds || !Array.isArray(certificateIds) || certificateIds.length === 0) {
      return res.status(400).json({ 
        success: false, 
        message: 'Certificate IDs array is required' 
      });
    }
    
    if (certificateIds.length > 100) {
      return res.status(400).json({ 
        success: false, 
        message: 'Maximum 100 certificates can be revoked at once' 
      });
    }
    
    const results = { revoked: [], failed: [] };
    
    for (const certId of certificateIds) {
      try {
        const certificate = await Certificate.findOneAndUpdate(
          { certificateId: certId, status: { $ne: 'revoked' } },
          { 
            status: 'revoked',
            revokedAt: new Date(),
            revokedBy: req.user.id,
            revocationReason: reason || 'Batch revocation by administrator'
          },
          { new: true }
        );
        
        if (certificate) {
          results.revoked.push(certId);
          
          // Notify owner
          if (certificate.issuedBy) {
            await createNotification(
              certificate.issuedBy,
              'certificate_revoked',
              'Document Revoked',
              `Your document "${certificate.title}" has been revoked.`,
              { certificateId: certId }
            );
          }
        } else {
          results.failed.push({ id: certId, reason: 'Not found or already revoked' });
        }
      } catch (err) {
        results.failed.push({ id: certId, reason: err.message });
      }
    }
    
    // Log audit
    await logAudit(req, 'bulk_operation', {
      targetType: 'certificate',
      metadata: {
        operation: 'batch_revoke',
        reason,
        totalRequested: certificateIds.length,
        revoked: results.revoked.length,
        failed: results.failed.length
      }
    });
    
    res.json({ 
      success: true, 
      message: `Revoked ${results.revoked.length} of ${certificateIds.length} certificates`,
      results 
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// POST /api/batch/verify - Batch verify certificates
app.post('/api/batch/verify', async (req, res) => {
  try {
    const { certificateIds } = req.body;
    
    if (!certificateIds || !Array.isArray(certificateIds) || certificateIds.length === 0) {
      return res.status(400).json({ 
        success: false, 
        message: 'Certificate IDs array is required' 
      });
    }
    
    if (certificateIds.length > 50) {
      return res.status(400).json({ 
        success: false, 
        message: 'Maximum 50 certificates can be verified at once' 
      });
    }
    
    const results = [];
    
    for (const certId of certificateIds) {
      try {
        const certificate = await Certificate.findOne({ certificateId: certId })
          .select('certificateId title status primaryDetails verificationSummary createdAt');
        
        if (certificate) {
          results.push({
            certificateId: certId,
            found: true,
            valid: certificate.status === 'active',
            status: certificate.status,
            title: certificate.title,
            documentType: certificate.primaryDetails?.documentType,
            holderName: certificate.verificationSummary?.holderName,
            issuedAt: certificate.createdAt
          });
        } else {
          results.push({
            certificateId: certId,
            found: false,
            valid: false
          });
        }
      } catch (err) {
        results.push({
          certificateId: certId,
          found: false,
          valid: false,
          error: err.message
        });
      }
    }
    
    const validCount = results.filter(r => r.valid).length;
    const invalidCount = results.filter(r => r.found && !r.valid).length;
    const notFoundCount = results.filter(r => !r.found).length;
    
    res.json({ 
      success: true, 
      summary: {
        total: certificateIds.length,
        valid: validCount,
        invalid: invalidCount,
        notFound: notFoundCount
      },
      results 
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// POST /api/batch/export - Batch export certificate data (admin only)
app.post('/api/batch/export', authenticateToken, requireRole('admin'), async (req, res) => {
  try {
    const { certificateIds, format = 'json' } = req.body;
    
    if (!certificateIds || !Array.isArray(certificateIds) || certificateIds.length === 0) {
      return res.status(400).json({ 
        success: false, 
        message: 'Certificate IDs array is required' 
      });
    }
    
    if (certificateIds.length > 500) {
      return res.status(400).json({ 
        success: false, 
        message: 'Maximum 500 certificates can be exported at once' 
      });
    }
    
    const certificates = await Certificate.find({ 
      certificateId: { $in: certificateIds } 
    }).select('-filePath -qrCode');
    
    if (format === 'csv') {
      // Build CSV
      const headers = ['Certificate ID', 'Title', 'Status', 'Holder Name', 'Document Type', 'Created At', 'Hash'];
      const rows = certificates.map(c => [
        c.certificateId,
        c.title,
        c.status,
        c.verificationSummary?.holderName || '',
        c.primaryDetails?.documentType || '',
        c.createdAt?.toISOString() || '',
        c.documentHash
      ]);
      
      const csv = [headers.join(','), ...rows.map(r => r.map(v => `"${v}"`).join(','))].join('\n');
      
      res.setHeader('Content-Type', 'text/csv');
      res.setHeader('Content-Disposition', 'attachment; filename=certificates-export.csv');
      return res.send(csv);
    }
    
    // Default JSON format
    res.json({ 
      success: true, 
      count: certificates.length,
      certificates 
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// ==================== USER DOCUMENT ISSUANCE ROUTES ====================

// POST /api/documents/issue - Issue a document (any authenticated user)
app.post('/api/documents/issue', authenticateToken, async (req, res) => {
  try {
    const { documentId, accessKey, documentType, templateId, formData, codeType } = req.body;
    
    // Validate required fields
    if (!documentId || !accessKey || !documentType || !templateId || !formData) {
      return res.status(400).json({ 
        success: false, 
        message: 'Document ID, access key, type, template, and form data are required' 
      });
    }
    
    // Generate document hash from form data
    const documentHash = crypto.createHash('sha256')
      .update(JSON.stringify(formData))
      .digest('hex');
    
    // Generate QR code
    const qrData = JSON.stringify({ 
      documentId, 
      type: documentType,
      url: `${process.env.FRONTEND_URL || 'http://localhost:5173'}/verify/${documentId}`
    });
    const qrCode = await QRCode.toDataURL(qrData, { width: 300, margin: 2 });
    
    // Determine document title based on type
    let title = 'Untitled Document';
    if (documentType === 'student_id') {
      title = `Student ID - ${formData.studentName || 'Unknown'}`;
    } else if (documentType === 'bill') {
      title = `Invoice ${formData.billNumber || documentId}`;
    } else if (documentType === 'certificate') {
      title = formData.certificateTitle || 'Certificate';
    }
    
    // Create the certificate/document record
    const certificate = await Certificate.create({
      certificateId: documentId,
      title,
      documentHash,
      accessKey,
      qrCode,
      originalFilename: `${documentId}.pdf`,
      fileType: 'application/pdf',
      extractionStatus: 'completed',
      issuedBy: req.user.id,
      primaryDetails: {
        documentType,
        templateId,
        fields: formData,
        hash: documentHash,
        extractedAt: new Date(),
        confidenceScore: 100,
      },
      fullDetails: {
        rawText: JSON.stringify(formData),
        structuredData: new Map(Object.entries(formData)),
        dates: [],
        signatures: [],
        lineCount: 1,
        wordCount: Object.keys(formData).length,
        hash: documentHash,
        extractionMetadata: { 
          textLength: JSON.stringify(formData).length, 
          pages: 1, 
          ocrConfidence: 100,
          templateId,
          codeType: codeType || 'qr',
        },
      },
      verificationSummary: {
        documentType,
        holderName: formData.studentName || formData.recipientName || formData.customerName || 'Not specified',
        documentNumber: documentId,
        issueDate: new Date().toISOString().split('T')[0],
        issuingAuthority: req.user.email,
        confidenceScore: 100,
        integrityHash: documentHash,
      },
    });
    
    res.status(201).json({
      success: true,
      message: 'Document issued successfully',
      data: {
        documentId: certificate.certificateId,
        accessKey: certificate.accessKey,
        documentHash: certificate.documentHash,
        qrCode: certificate.qrCode,
        title: certificate.title,
        verifyUrl: `${process.env.FRONTEND_URL || 'http://localhost:5173'}/verify/${documentId}`,
        createdAt: certificate.createdAt,
      }
    });
  } catch (error) {
    console.error('Issue document error:', error);
    res.status(500).json({ success: false, message: error.message });
  }
});

// POST /api/documents/bulk-issue - Bulk issue documents (any authenticated user)
app.post('/api/documents/bulk-issue', authenticateToken, async (req, res) => {
  try {
    const { documents } = req.body;
    
    if (!documents || !Array.isArray(documents) || documents.length === 0) {
      return res.status(400).json({ 
        success: false, 
        message: 'Documents array is required' 
      });
    }
    
    // Limit bulk issuance to 100 documents at a time
    if (documents.length > 100) {
      return res.status(400).json({ 
        success: false, 
        message: 'Maximum 100 documents can be issued at once' 
      });
    }
    
    const results = [];
    const errors = [];
    
    for (const doc of documents) {
      try {
        const { documentId, accessKey, documentType, templateId, formData, codeType } = doc;
        
        // Generate document hash
        const documentHash = crypto.createHash('sha256')
          .update(JSON.stringify(formData))
          .digest('hex');
        
        // Generate QR code
        const qrData = JSON.stringify({ 
          documentId, 
          type: documentType,
          url: `${process.env.FRONTEND_URL || 'http://localhost:5173'}/verify/${documentId}`
        });
        const qrCode = await QRCode.toDataURL(qrData, { width: 300, margin: 2 });
        
        // Determine title
        let title = 'Untitled Document';
        if (documentType === 'student_id') {
          title = `Student ID - ${formData.studentName || 'Unknown'}`;
        } else if (documentType === 'bill') {
          title = `Invoice ${formData.billNumber || documentId}`;
        } else if (documentType === 'certificate') {
          title = formData.certificateTitle || 'Certificate';
        }
        
        // Create certificate
        const certificate = await Certificate.create({
          certificateId: documentId,
          title,
          documentHash,
          accessKey,
          qrCode,
          originalFilename: `${documentId}.pdf`,
          fileType: 'application/pdf',
          extractionStatus: 'completed',
          issuedBy: req.user.id,
          primaryDetails: {
            documentType,
            templateId,
            fields: formData,
            hash: documentHash,
            extractedAt: new Date(),
            confidenceScore: 100,
          },
          fullDetails: {
            rawText: JSON.stringify(formData),
            structuredData: new Map(Object.entries(formData)),
            dates: [],
            signatures: [],
            lineCount: 1,
            wordCount: Object.keys(formData).length,
            hash: documentHash,
            extractionMetadata: { 
              textLength: JSON.stringify(formData).length, 
              pages: 1, 
              ocrConfidence: 100,
              templateId,
              codeType: codeType || 'qr',
            },
          },
          verificationSummary: {
            documentType,
            holderName: formData.studentName || formData.recipientName || formData.customerName || 'Not specified',
            documentNumber: documentId,
            issueDate: new Date().toISOString().split('T')[0],
            issuingAuthority: req.user.email,
            confidenceScore: 100,
            integrityHash: documentHash,
          },
        });
        
        results.push({
          documentId: certificate.certificateId,
          accessKey: certificate.accessKey,
          title: certificate.title,
          success: true,
        });
      } catch (err) {
        errors.push({
          documentId: doc.documentId,
          error: err.message,
          success: false,
        });
      }
    }
    
    res.status(201).json({
      success: true,
      message: `Issued ${results.length} documents with ${errors.length} errors`,
      data: {
        issued: results.length,
        failed: errors.length,
        results,
        errors,
      }
    });
  } catch (error) {
    console.error('Bulk issue error:', error);
    res.status(500).json({ success: false, message: error.message });
  }
});

// POST /api/documents/wysiwyg - Save a WYSIWYG document created in the editor
app.post('/api/documents/wysiwyg', authenticateToken, async (req, res) => {
  try {
    const { documentId: providedDocId, canvasData, preview, documentType, templateId, templateName, codeType } = req.body;
    
    // Validate required fields
    if (!canvasData || !preview) {
      return res.status(400).json({ 
        success: false, 
        message: 'Canvas data and preview image are required' 
      });
    }
    
    // Use provided documentId or generate new one
    const documentId = providedDocId || generateCertificateId();
    const accessKey = generateAccessKey();
    
    // Generate document hash from canvas data
    const documentHash = crypto.createHash('sha256')
      .update(JSON.stringify(canvasData))
      .digest('hex');
    
    // Upload preview image to Cloudinary (if configured)
    let previewUrl = preview;
    if (isCloudinaryConfigured()) {
      try {
        const cloudinaryResult = await uploadBase64ToCloudinary(preview);
        previewUrl = cloudinaryResult.secure_url || cloudinaryResult.url;
      } catch (uploadErr) {
        console.log('Cloudinary upload failed, using base64 preview');
      }
    }
    
    // Generate QR code
    const qrData = JSON.stringify({ 
      documentId, 
      type: documentType,
      url: `${process.env.FRONTEND_URL || 'http://localhost:5173'}/verify/${documentId}`
    });
    const qrCode = await QRCode.toDataURL(qrData, { width: 300, margin: 2 });
    
    // Extract text content from canvas objects for search/indexing
    const textContent = [];
    if (canvasData.objects) {
      canvasData.objects.forEach(obj => {
        if (obj.type === 'i-text' || obj.type === 'text') {
          textContent.push(obj.text || '');
        }
      });
    }
    
    // Determine title from template or canvas content
    let title = templateName || 'WYSIWYG Document';
    const recipientText = textContent.find(t => t !== 'CERTIFICATE' && t.length > 3 && !t.includes('certify'));
    if (recipientText) {
      title = `${templateName || 'Document'} - ${recipientText}`;
    }
    
    // Create the document record
    const certificate = await Certificate.create({
      certificateId: documentId,
      title,
      documentHash,
      accessKey,
      qrCode,
      previewUrl,
      originalFilename: `${documentId}.canvas`,
      fileType: 'application/json',
      extractionStatus: 'completed',
      issuedBy: req.user.id,
      primaryDetails: {
        documentType: documentType || 'certificate',
        templateId: templateId || 'custom',
        fields: {
          createdWith: 'WYSIWYG Editor',
          templateName: templateName || 'Custom',
          objectCount: canvasData.objects?.length || 0,
        },
        hash: documentHash,
        extractedAt: new Date(),
        confidenceScore: 100,
      },
      fullDetails: {
        rawText: textContent.join('\n'),
        canvasData: JSON.stringify(canvasData),
        structuredData: new Map([
          ['documentType', documentType || 'certificate'],
          ['templateName', templateName || 'Custom'],
          ['editorVersion', '1.0'],
        ]),
        dates: [],
        signatures: [],
        lineCount: textContent.length,
        wordCount: textContent.join(' ').split(' ').filter(w => w).length,
        hash: documentHash,
        extractionMetadata: { 
          canvasWidth: canvasData.width,
          canvasHeight: canvasData.height,
          objectCount: canvasData.objects?.length || 0,
          createdWith: 'WYSIWYG Editor',
        },
      },
      verificationSummary: {
        documentType: documentType || 'certificate',
        holderName: recipientText || 'Not specified',
        documentNumber: documentId,
        issueDate: new Date().toISOString().split('T')[0],
        issuingAuthority: req.user.email,
        confidenceScore: 100,
        integrityHash: documentHash,
      },
    });
    
    res.status(201).json({
      success: true,
      message: 'Document saved successfully',
      data: {
        documentId: certificate.certificateId,
        accessKey: certificate.accessKey,
        documentHash: certificate.documentHash,
        qrCode: certificate.qrCode,
        previewUrl,
        title: certificate.title,
        verifyUrl: `${process.env.FRONTEND_URL || 'http://localhost:5173'}/verify/${documentId}`,
        createdAt: certificate.createdAt,
      }
    });
  } catch (error) {
    console.error('WYSIWYG save error:', error);
    res.status(500).json({ success: false, message: error.message });
  }
});

// GET /api/documents/issued - Get documents issued by current user
app.get('/api/documents/issued', authenticateToken, async (req, res) => {
  try {
    const certificates = await Certificate.find({ issuedBy: req.user.id })
      .select('-qrCode -filePath -fullDetails')
      .sort({ createdAt: -1 });
    
    res.json({ success: true, data: certificates });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// ==================== ADMIN USER MANAGEMENT ROUTES ====================

// GET /api/admin/users - Get all users (admin only)
app.get('/api/admin/users', authenticateToken, requireRole('admin'), async (req, res) => {
  try {
    const users = await User.find().select('-password').sort({ createdAt: -1 });
    res.json({ success: true, users });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// PUT /api/admin/users/:id/role - Update user role
app.put('/api/admin/users/:id/role', authenticateToken, requireRole('admin'), async (req, res) => {
  try {
    const { role } = req.body;
    if (!['user', 'verifier', 'admin', 'institution'].includes(role)) {
      return res.status(400).json({ success: false, message: 'Invalid role' });
    }
    
    const user = await User.findByIdAndUpdate(
      req.params.id,
      { role },
      { new: true }
    ).select('-password');
    
    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }
    
    res.json({ success: true, user });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// PUT /api/admin/users/:id/status - Update user status
app.put('/api/admin/users/:id/status', authenticateToken, requireRole('admin'), async (req, res) => {
  try {
    const { status } = req.body;
    if (!['active', 'suspended'].includes(status)) {
      return res.status(400).json({ success: false, message: 'Invalid status' });
    }
    
    const user = await User.findByIdAndUpdate(
      req.params.id,
      { status },
      { new: true }
    ).select('-password');
    
    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }
    
    res.json({ success: true, user });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// DELETE /api/admin/users/:id - Delete user
app.delete('/api/admin/users/:id', authenticateToken, requireRole('admin'), async (req, res) => {
  try {
    const user = await User.findByIdAndDelete(req.params.id);
    
    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }
    
    res.json({ success: true, message: 'User deleted' });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// ==================== ADMIN AUDIT LOG ROUTES ====================

// GET /api/admin/audit-logs - Get audit logs (admin only)
app.get('/api/admin/audit-logs', authenticateToken, requireRole('admin'), async (req, res) => {
  try {
    const {
      action,
      userId,
      targetType,
      targetId,
      status,
      startDate,
      endDate,
      page = 1,
      limit = 50
    } = req.query;
    
    const result = await AuditLog.getLogs({
      action,
      user: userId,
      targetType,
      targetId,
      status,
      startDate,
      endDate,
      page: parseInt(page),
      limit: parseInt(limit)
    });
    
    res.json({ success: true, ...result });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// GET /api/admin/audit-logs/stats - Get audit log statistics
app.get('/api/admin/audit-logs/stats', authenticateToken, requireRole('admin'), async (req, res) => {
  try {
    const { days = 7 } = req.query;
    const stats = await AuditLog.getSystemStats(parseInt(days));
    
    res.json({ success: true, stats });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// GET /api/admin/audit-logs/user/:userId - Get audit logs for specific user
app.get('/api/admin/audit-logs/user/:userId', authenticateToken, requireRole('admin'), async (req, res) => {
  try {
    const { days = 30 } = req.query;
    const summary = await AuditLog.getActivitySummary(req.params.userId, parseInt(days));
    
    res.json({ success: true, summary });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// ==================== ADMIN SYSTEM SETTINGS ROUTES ====================

// GET /api/admin/settings - Get system settings (admin only)
app.get('/api/admin/settings', authenticateToken, requireRole('admin'), async (req, res) => {
  try {
    const settings = await SystemSettings.getSettings();
    
    res.json({ 
      success: true, 
      settings: {
        maintenanceMode: settings.maintenanceMode,
        publicRegistration: settings.publicRegistration,
        emailVerificationRequired: settings.emailVerificationRequired,
        maxUploadsPerDay: settings.maxUploadsPerDay,
        maxVerificationsPerDay: settings.maxVerificationsPerDay,
        blockchainEnabled: settings.blockchainEnabled,
        aiExtractionEnabled: settings.aiExtractionEnabled,
        bulkIssuanceEnabled: settings.bulkIssuanceEnabled,
        updatedAt: settings.updatedAt,
      }
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// PUT /api/admin/settings - Update system settings (admin only)
app.put('/api/admin/settings', authenticateToken, requireRole('admin'), async (req, res) => {
  try {
    // Only allow specific fields to be updated
    const allowedFields = [
      'maintenanceMode', 
      'publicRegistration', 
      'emailVerificationRequired',
      'maxUploadsPerDay',
      'maxVerificationsPerDay',
      'blockchainEnabled',
      'aiExtractionEnabled',
      'bulkIssuanceEnabled'
    ];
    
    const updates = {};
    for (const field of allowedFields) {
      if (req.body[field] !== undefined) {
        updates[field] = req.body[field];
      }
    }
    
    if (Object.keys(updates).length === 0) {
      return res.status(400).json({ success: false, message: 'No valid settings to update' });
    }
    
    const settings = await SystemSettings.updateSettings(updates, req.user.id);
    
    res.json({ 
      success: true, 
      message: 'Settings updated successfully',
      settings: {
        maintenanceMode: settings.maintenanceMode,
        publicRegistration: settings.publicRegistration,
        emailVerificationRequired: settings.emailVerificationRequired,
        updatedAt: settings.updatedAt,
      }
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// ==================== NOTIFICATION ROUTES ====================

// GET /api/notifications - Get user's notifications
app.get('/api/notifications', authenticateToken, async (req, res) => {
  try {
    const { limit = 20, offset = 0, unreadOnly = false } = req.query;
    
    const query = { user: req.user.id };
    if (unreadOnly === 'true') {
      query.read = false;
    }
    
    const notifications = await Notification.find(query)
      .sort({ createdAt: -1 })
      .skip(parseInt(offset))
      .limit(parseInt(limit));
    
    const total = await Notification.countDocuments(query);
    const unreadCount = await Notification.getUnreadCount(req.user.id);
    
    res.json({
      success: true,
      notifications,
      total,
      unreadCount
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// GET /api/notifications/unread-count - Get count of unread notifications
app.get('/api/notifications/unread-count', authenticateToken, async (req, res) => {
  try {
    const unreadCount = await Notification.getUnreadCount(req.user.id);
    res.json({ success: true, unreadCount });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// PUT /api/notifications/:id/read - Mark notification as read
app.put('/api/notifications/:id/read', authenticateToken, async (req, res) => {
  try {
    const notification = await Notification.findOneAndUpdate(
      { _id: req.params.id, user: req.user.id },
      { read: true, readAt: new Date() },
      { new: true }
    );
    
    if (!notification) {
      return res.status(404).json({ success: false, message: 'Notification not found' });
    }
    
    res.json({ success: true, notification });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// PUT /api/notifications/mark-all-read - Mark all notifications as read
app.put('/api/notifications/mark-all-read', authenticateToken, async (req, res) => {
  try {
    await Notification.markAllRead(req.user.id);
    res.json({ success: true, message: 'All notifications marked as read' });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// DELETE /api/notifications/:id - Delete a notification
app.delete('/api/notifications/:id', authenticateToken, async (req, res) => {
  try {
    const notification = await Notification.findOneAndDelete({
      _id: req.params.id,
      user: req.user.id
    });
    
    if (!notification) {
      return res.status(404).json({ success: false, message: 'Notification not found' });
    }
    
    res.json({ success: true, message: 'Notification deleted' });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// DELETE /api/notifications - Delete all notifications
app.delete('/api/notifications', authenticateToken, async (req, res) => {
  try {
    await Notification.deleteMany({ user: req.user.id });
    res.json({ success: true, message: 'All notifications deleted' });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// Helper function to create notifications (used by other routes)
async function createNotification(userId, type, title, message, data = {}) {
  try {
    await Notification.createNotification(userId, type, title, message, data);
  } catch (error) {
    console.error('Failed to create notification:', error);
  }
}

// Helper function to log audit events
async function logAudit(req, action, options = {}) {
  try {
    const {
      targetType,
      targetId,
      targetDetails,
      status = 'success',
      errorMessage,
      metadata,
      changes
    } = options;
    
    await AuditLog.log({
      action,
      user: req.user?.id,
      userEmail: req.user?.email,
      userRole: req.user?.role,
      targetType,
      targetId,
      targetDetails,
      ipAddress: req.ip || req.connection?.remoteAddress,
      userAgent: req.get('User-Agent'),
      requestMethod: req.method,
      requestPath: req.path,
      status,
      errorMessage,
      metadata,
      changes
    });
  } catch (error) {
    console.error('Failed to log audit:', error);
  }
}

// ==================== TWO-FACTOR AUTHENTICATION ROUTES ====================

// Helper: Generate TOTP secret
const generateTOTPSecret = () => {
  return crypto.randomBytes(20).toString('base32').substring(0, 16);
};

// Helper: Generate TOTP code
const generateTOTP = (secret, window = 0) => {
  const time = Math.floor(Date.now() / 1000 / 30) + window;
  const timeBuffer = Buffer.alloc(8);
  timeBuffer.writeBigInt64BE(BigInt(time));
  
  const hmac = crypto.createHmac('sha1', Buffer.from(secret, 'base32'));
  hmac.update(timeBuffer);
  const hash = hmac.digest();
  
  const offset = hash[hash.length - 1] & 0xf;
  const code = (hash.readUInt32BE(offset) & 0x7fffffff) % 1000000;
  
  return code.toString().padStart(6, '0');
};

// Helper: Verify TOTP code (with window for clock drift)
const verifyTOTP = (secret, code) => {
  for (let window = -1; window <= 1; window++) {
    if (generateTOTP(secret, window) === code) {
      return true;
    }
  }
  return false;
};

// Helper: Generate backup codes
const generateBackupCodes = () => {
  const codes = [];
  for (let i = 0; i < 10; i++) {
    codes.push({
      code: crypto.randomBytes(4).toString('hex').toUpperCase(),
      used: false
    });
  }
  return codes;
};

// POST /api/auth/2fa/setup - Initialize 2FA setup
app.post('/api/auth/2fa/setup', authenticateToken, async (req, res) => {
  try {
    const user = await User.findById(req.user.id).select('+twoFactorSecret');
    
    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }
    
    if (user.twoFactorEnabled) {
      return res.status(400).json({ success: false, message: '2FA is already enabled' });
    }
    
    // Generate secret
    const secret = generateTOTPSecret();
    
    // Store temporarily (not enabled until verified)
    user.twoFactorSecret = secret;
    await user.save();
    
    // Generate QR code URL (for authenticator apps)
    const appName = 'DocVerify';
    const otpAuthUrl = `otpauth://totp/${appName}:${user.email}?secret=${secret}&issuer=${appName}`;
    const qrCode = await QRCode.toDataURL(otpAuthUrl);
    
    res.json({ 
      success: true, 
      secret,
      qrCode,
      message: 'Scan the QR code with your authenticator app, then verify with a code'
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// POST /api/auth/2fa/verify-setup - Verify and enable 2FA
app.post('/api/auth/2fa/verify-setup', authenticateToken, async (req, res) => {
  try {
    const { code } = req.body;
    
    if (!code) {
      return res.status(400).json({ success: false, message: 'Verification code is required' });
    }
    
    const user = await User.findById(req.user.id).select('+twoFactorSecret');
    
    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }
    
    if (user.twoFactorEnabled) {
      return res.status(400).json({ success: false, message: '2FA is already enabled' });
    }
    
    if (!user.twoFactorSecret) {
      return res.status(400).json({ success: false, message: 'Please setup 2FA first' });
    }
    
    // Verify the code
    if (!verifyTOTP(user.twoFactorSecret, code)) {
      return res.status(400).json({ success: false, message: 'Invalid verification code' });
    }
    
    // Generate backup codes
    const backupCodes = generateBackupCodes();
    
    // Enable 2FA
    user.twoFactorEnabled = true;
    user.twoFactorBackupCodes = backupCodes;
    await user.save();
    
    // Log audit
    await logAudit({ user: { id: user._id, email: user.email, role: user.role } }, 'password_change', {
      targetType: 'user',
      targetId: user._id.toString(),
      metadata: { action: '2fa_enabled' }
    });
    
    res.json({ 
      success: true, 
      message: '2FA has been enabled',
      backupCodes: backupCodes.map(bc => bc.code)
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// POST /api/auth/2fa/disable - Disable 2FA
app.post('/api/auth/2fa/disable', authenticateToken, async (req, res) => {
  try {
    const { code, password } = req.body;
    
    if (!code || !password) {
      return res.status(400).json({ 
        success: false, 
        message: 'Verification code and password are required' 
      });
    }
    
    const user = await User.findById(req.user.id).select('+twoFactorSecret');
    
    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }
    
    if (!user.twoFactorEnabled) {
      return res.status(400).json({ success: false, message: '2FA is not enabled' });
    }
    
    // Verify password
    const isPasswordValid = await user.comparePassword(password);
    if (!isPasswordValid) {
      return res.status(400).json({ success: false, message: 'Invalid password' });
    }
    
    // Verify 2FA code
    if (!verifyTOTP(user.twoFactorSecret, code)) {
      return res.status(400).json({ success: false, message: 'Invalid verification code' });
    }
    
    // Disable 2FA
    user.twoFactorEnabled = false;
    user.twoFactorSecret = undefined;
    user.twoFactorBackupCodes = [];
    await user.save();
    
    res.json({ success: true, message: '2FA has been disabled' });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// POST /api/auth/2fa/verify - Verify 2FA code during login
app.post('/api/auth/2fa/verify', async (req, res) => {
  try {
    const { email, code, isBackupCode } = req.body;
    
    if (!email || !code) {
      return res.status(400).json({ success: false, message: 'Email and code are required' });
    }
    
    const user = await User.findOne({ email: email.toLowerCase() }).select('+twoFactorSecret');
    
    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }
    
    if (!user.twoFactorEnabled) {
      return res.status(400).json({ success: false, message: '2FA is not enabled for this account' });
    }
    
    let isValid = false;
    
    if (isBackupCode) {
      // Check backup codes
      const backupCode = user.twoFactorBackupCodes.find(bc => bc.code === code && !bc.used);
      if (backupCode) {
        backupCode.used = true;
        await user.save();
        isValid = true;
      }
    } else {
      // Verify TOTP
      isValid = verifyTOTP(user.twoFactorSecret, code);
    }
    
    if (!isValid) {
      return res.status(400).json({ success: false, message: 'Invalid verification code' });
    }
    
    // Update last login
    user.lastLogin = new Date();
    await user.save();
    
    // Generate token
    const token = generateToken(user);
    
    // Log audit
    await AuditLog.log({
      action: 'user_login',
      user: user._id,
      userEmail: user.email,
      userRole: user.role,
      status: 'success',
      metadata: { method: '2fa' }
    });
    
    res.json({
      success: true,
      message: '2FA verification successful',
      data: {
        user: user.toJSON(),
        token,
      },
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// GET /api/auth/2fa/status - Get 2FA status
app.get('/api/auth/2fa/status', authenticateToken, async (req, res) => {
  try {
    const user = await User.findById(req.user.id);
    
    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }
    
    const backupCodesRemaining = user.twoFactorBackupCodes?.filter(bc => !bc.used).length || 0;
    
    res.json({ 
      success: true, 
      enabled: user.twoFactorEnabled,
      backupCodesRemaining
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// POST /api/auth/2fa/regenerate-backup - Regenerate backup codes
app.post('/api/auth/2fa/regenerate-backup', authenticateToken, async (req, res) => {
  try {
    const { code } = req.body;
    
    if (!code) {
      return res.status(400).json({ success: false, message: 'Verification code is required' });
    }
    
    const user = await User.findById(req.user.id).select('+twoFactorSecret');
    
    if (!user || !user.twoFactorEnabled) {
      return res.status(400).json({ success: false, message: '2FA is not enabled' });
    }
    
    // Verify code
    if (!verifyTOTP(user.twoFactorSecret, code)) {
      return res.status(400).json({ success: false, message: 'Invalid verification code' });
    }
    
    // Generate new backup codes
    const backupCodes = generateBackupCodes();
    user.twoFactorBackupCodes = backupCodes;
    await user.save();
    
    res.json({ 
      success: true, 
      message: 'Backup codes regenerated',
      backupCodes: backupCodes.map(bc => bc.code)
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// ==================== PROFILE ROUTES ====================

// PUT /api/auth/profile - Update user profile
app.put('/api/auth/profile', authenticateToken, async (req, res) => {
  try {
    const { name, phone, organization, avatar } = req.body;
    
    const updateData = {};
    if (name) updateData.name = name;
    if (phone) updateData.phone = phone;
    if (organization) updateData.organization = organization;
    if (avatar) updateData.avatar = avatar;
    
    const user = await User.findByIdAndUpdate(
      req.user.id,
      updateData,
      { new: true }
    ).select('-password');
    
    res.json({ success: true, user });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// POST /api/auth/change-password - Change password
app.post('/api/auth/change-password', authenticateToken, async (req, res) => {
  try {
    const { currentPassword, newPassword } = req.body;
    
    const user = await User.findById(req.user.id);
    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }
    
    // Check if user has a password (OAuth users might not)
    if (user.password) {
      const isMatch = await user.comparePassword(currentPassword);
      if (!isMatch) {
        return res.status(400).json({ success: false, message: 'Current password is incorrect' });
      }
    }
    
    user.password = newPassword;
    await user.save();
    
    res.json({ success: true, message: 'Password changed successfully' });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// POST /api/auth/disconnect/:provider - Disconnect OAuth provider
app.post('/api/auth/disconnect/:provider', authenticateToken, async (req, res) => {
  try {
    const { provider } = req.params;
    const user = await User.findById(req.user.id);
    
    if (!user) {
      return res.status(404).json({ success: false, message: 'User not found' });
    }
    
    // Ensure user has a password or another auth method before disconnecting
    if (!user.password && !user.googleId && !user.githubId) {
      return res.status(400).json({ 
        success: false, 
        message: 'Cannot disconnect the only authentication method. Set a password first.' 
      });
    }
    
    if (provider === 'google') {
      user.googleId = undefined;
      if (user.authProvider === 'google') user.authProvider = 'local';
    } else if (provider === 'github') {
      user.githubId = undefined;
      if (user.authProvider === 'github') user.authProvider = 'local';
    }
    
    await user.save();
    res.json({ success: true, message: `${provider} disconnected` });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// Root route
app.get('/', (req, res) => {
  res.json({
    success: true,
    message: 'DocVerify API - Document Verification with AI Extraction & Blockchain',
    version: '3.0.0',
    endpoints: {
      upload: 'POST /api/upload - Upload & extract document data',
      certificates: 'GET /api/certificates - List all certificates',
      certificate: 'GET /api/certificates/:id - Get single certificate',
      verify: 'POST /api/verify - Verify with tiered access (partial/full)',
      quickVerify: 'GET /api/verify/quick/:id - Quick verification (primary details)',
      download: 'GET /api/download/:id?accessKey=KEY - Download document (full access)',
      wysiwyg: 'POST /api/documents/wysiwyg - Create document from WYSIWYG editor',
      blockchain: 'GET /api/blockchain/status - Blockchain service status',
      health: 'GET /api/health',
    },
    accessLevels: {
      quick: 'Primary details only - fast verification',
      partial: 'Verification summary without access key',
      full: 'Complete details + download with access key',
    },
    blockchain: {
      enabled: blockchainService.isAvailable(),
      network: 'Hardhat Local / Polygon Amoy',
    },
  });
});

// ==================== TEMPLATE ROUTES ====================

// GET /api/templates - Get templates for current user
app.get('/api/templates', authenticateToken, async (req, res) => {
  try {
    const { category, search, page = 1, limit = 20, includePublic = true } = req.query;
    
    const result = await Template.getTemplatesForUser(req.user.id, {
      category,
      search,
      includePublic: includePublic !== 'false',
      page: parseInt(page),
      limit: parseInt(limit)
    });
    
    res.json({ success: true, ...result });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// GET /api/templates/:id - Get single template
app.get('/api/templates/:id', authenticateToken, async (req, res) => {
  try {
    const template = await Template.findById(req.params.id)
      .populate('createdBy', 'name email organization');
    
    if (!template) {
      return res.status(404).json({ success: false, message: 'Template not found' });
    }
    
    // Check access: owner, public, or system template
    const isOwner = template.createdBy._id.toString() === req.user.id;
    if (!isOwner && !template.isPublic && !template.isSystem) {
      return res.status(403).json({ success: false, message: 'Access denied' });
    }
    
    res.json({ success: true, template });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// POST /api/templates - Create new template
app.post('/api/templates', authenticateToken, async (req, res) => {
  try {
    const {
      name,
      description,
      category,
      documentType,
      fields,
      design,
      header,
      footer,
      canvasData,
      previewUrl,
      isPublic
    } = req.body;
    
    if (!name || !documentType) {
      return res.status(400).json({ 
        success: false, 
        message: 'Name and document type are required' 
      });
    }
    
    const template = await Template.create({
      name,
      description,
      category: category || 'other',
      documentType,
      fields: fields || [],
      design,
      header,
      footer,
      canvasData,
      previewUrl,
      isPublic: isPublic || false,
      createdBy: req.user.id,
      organization: req.user.organization
    });
    
    // Log audit
    await logAudit(req, 'certificate_create', {
      targetType: 'template',
      targetId: template._id.toString(),
      targetDetails: { name: template.name, documentType: template.documentType }
    });
    
    res.status(201).json({ success: true, template });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// PUT /api/templates/:id - Update template
app.put('/api/templates/:id', authenticateToken, async (req, res) => {
  try {
    const template = await Template.findById(req.params.id);
    
    if (!template) {
      return res.status(404).json({ success: false, message: 'Template not found' });
    }
    
    // Only owner or admin can update
    const isOwner = template.createdBy.toString() === req.user.id;
    const isAdmin = req.user.role === 'admin';
    
    if (!isOwner && !isAdmin) {
      return res.status(403).json({ success: false, message: 'Access denied' });
    }
    
    // System templates can only be updated by admins
    if (template.isSystem && !isAdmin) {
      return res.status(403).json({ success: false, message: 'Cannot modify system template' });
    }
    
    const allowedUpdates = [
      'name', 'description', 'category', 'documentType', 
      'fields', 'design', 'header', 'footer', 
      'canvasData', 'previewUrl', 'isPublic', 'status'
    ];
    
    const updates = {};
    for (const field of allowedUpdates) {
      if (req.body[field] !== undefined) {
        updates[field] = req.body[field];
      }
    }
    
    const updatedTemplate = await Template.findByIdAndUpdate(
      req.params.id,
      updates,
      { new: true }
    );
    
    res.json({ success: true, template: updatedTemplate });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// DELETE /api/templates/:id - Delete template
app.delete('/api/templates/:id', authenticateToken, async (req, res) => {
  try {
    const template = await Template.findById(req.params.id);
    
    if (!template) {
      return res.status(404).json({ success: false, message: 'Template not found' });
    }
    
    // Only owner or admin can delete
    const isOwner = template.createdBy.toString() === req.user.id;
    const isAdmin = req.user.role === 'admin';
    
    if (!isOwner && !isAdmin) {
      return res.status(403).json({ success: false, message: 'Access denied' });
    }
    
    // System templates cannot be deleted
    if (template.isSystem) {
      return res.status(403).json({ success: false, message: 'Cannot delete system template' });
    }
    
    await Template.findByIdAndDelete(req.params.id);
    
    res.json({ success: true, message: 'Template deleted successfully' });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// POST /api/templates/:id/duplicate - Duplicate a template
app.post('/api/templates/:id/duplicate', authenticateToken, async (req, res) => {
  try {
    const template = await Template.findById(req.params.id);
    
    if (!template) {
      return res.status(404).json({ success: false, message: 'Template not found' });
    }
    
    // Create duplicate
    const duplicate = await Template.create({
      name: `${template.name} (Copy)`,
      description: template.description,
      category: template.category,
      documentType: template.documentType,
      fields: template.fields,
      design: template.design,
      header: template.header,
      footer: template.footer,
      canvasData: template.canvasData,
      previewUrl: template.previewUrl,
      isPublic: false,
      isSystem: false,
      createdBy: req.user.id,
      organization: req.user.organization
    });
    
    res.status(201).json({ success: true, template: duplicate });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// POST /api/templates/:id/use - Record template usage
app.post('/api/templates/:id/use', authenticateToken, async (req, res) => {
  try {
    const template = await Template.findById(req.params.id);
    
    if (!template) {
      return res.status(404).json({ success: false, message: 'Template not found' });
    }
    
    await template.recordUsage();
    
    res.json({ success: true, message: 'Usage recorded' });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// GET /api/templates/categories/list - Get template categories
app.get('/api/templates/categories/list', authenticateToken, async (req, res) => {
  try {
    const categories = await Template.aggregate([
      { $match: { status: 'active' } },
      { $group: { _id: '$category', count: { $sum: 1 } } },
      { $sort: { count: -1 } }
    ]);
    
    res.json({ success: true, categories });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// ==================== WYSIWYG DOCUMENT ROUTES (GET/PUT) ====================

// GET /api/documents/wysiwyg/:id - Get WYSIWYG document for editing
app.get('/api/documents/wysiwyg/:id', authenticateToken, async (req, res) => {
  try {
    const certificate = await Certificate.findOne({ 
      certificateId: req.params.id,
      issuedBy: req.user.id 
    });
    
    if (!certificate) {
      return res.status(404).json({ success: false, message: 'Document not found' });
    }
    
    res.json({
      success: true,
      data: {
        documentId: certificate.certificateId,
        documentType: certificate.primaryDetails?.documentType,
        canvasData: certificate.fullDetails?.canvasData,
        fields: certificate.primaryDetails?.fields,
        title: certificate.title,
        createdAt: certificate.createdAt,
        updatedAt: certificate.updatedAt,
      }
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// PUT /api/documents/wysiwyg/:id - Update WYSIWYG document
app.put('/api/documents/wysiwyg/:id', authenticateToken, async (req, res) => {
  try {
    const { canvasData, fields } = req.body;
    
    const certificate = await Certificate.findOne({ 
      certificateId: req.params.id,
      issuedBy: req.user.id 
    });
    
    if (!certificate) {
      return res.status(404).json({ success: false, message: 'Document not found' });
    }
    
    // Update document hash
    const newDocumentHash = crypto.createHash('sha256')
      .update(JSON.stringify(canvasData))
      .digest('hex');
    
    // Update certificate
    certificate.documentHash = newDocumentHash;
    certificate.fullDetails.canvasData = canvasData;
    certificate.primaryDetails.fields = Object.fromEntries(
      Object.entries(fields || {}).map(([k, v]) => [k, v.value || ''])
    );
    certificate.primaryDetails.hash = newDocumentHash;
    certificate.fullDetails.hash = newDocumentHash;
    certificate.verificationSummary.integrityHash = newDocumentHash;
    certificate.updatedAt = new Date();
    
    await certificate.save();
    
    res.json({
      success: true,
      message: 'Document updated successfully',
      data: {
        documentId: certificate.certificateId,
        documentHash: certificate.documentHash,
        updatedAt: certificate.updatedAt,
      }
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// ==================== BLOCKCHAIN ROUTES ====================

// GET /api/blockchain/status - Get blockchain service status
app.get('/api/blockchain/status', async (req, res) => {
  try {
    const stats = await blockchainService.getStats();
    res.json({
      success: true,
      data: stats,
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// GET /api/blockchain/verify/:id - Verify document on blockchain
app.get('/api/blockchain/verify/:id', async (req, res) => {
  try {
    const result = await blockchainService.verifyByDocumentId(req.params.id);
    res.json({
      success: true,
      data: result,
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// GET /api/blockchain/transaction/:id - Get blockchain transaction for document
app.get('/api/blockchain/transaction/:id', async (req, res) => {
  try {
    // Get certificate to find document hash
    const certificate = await Certificate.findOne({ certificateId: req.params.id });
    
    if (!certificate) {
      return res.status(404).json({ success: false, message: 'Document not found' });
    }
    
    const result = await blockchainService.verifyDocument('0x' + certificate.documentHash);
    res.json({
      success: true,
      data: {
        documentId: certificate.certificateId,
        documentHash: certificate.documentHash,
        blockchain: result,
      },
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// ==================== LEGAL & COMPLIANCE ROUTES (GDPR/DPDP) ====================

// POST /api/consent - Record user consent
app.post('/api/consent', authenticateToken, async (req, res) => {
  try {
    const { termsAccepted, privacyPolicyAccepted, dataProcessingConsent, marketingConsent } = req.body;
    
    const updates = { consent: {} };
    const now = new Date();
    
    if (termsAccepted !== undefined) {
      updates.consent.termsAccepted = termsAccepted;
      updates.consent.termsAcceptedAt = termsAccepted ? now : null;
    }
    if (privacyPolicyAccepted !== undefined) {
      updates.consent.privacyPolicyAccepted = privacyPolicyAccepted;
      updates.consent.privacyPolicyAcceptedAt = privacyPolicyAccepted ? now : null;
    }
    if (dataProcessingConsent !== undefined) {
      updates.consent.dataProcessingConsent = dataProcessingConsent;
      updates.consent.dataProcessingConsentAt = dataProcessingConsent ? now : null;
    }
    if (marketingConsent !== undefined) {
      updates.consent.marketingConsent = marketingConsent;
      updates.consent.marketingConsentAt = marketingConsent ? now : null;
    }
    
    updates.consent.consentVersion = '1.0';
    
    const user = await User.findByIdAndUpdate(
      req.user.id,
      { $set: updates },
      { new: true }
    ).select('consent');
    
    // Log consent update
    await AuditLog.logAction({
      userId: req.user.id,
      action: 'consent_updated',
      targetType: 'user',
      targetId: req.user.id,
      details: updates.consent,
      ipAddress: req.ip,
      userAgent: req.get('User-Agent'),
    });
    
    res.json({ success: true, consent: user.consent });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// GET /api/consent - Get user consent status
app.get('/api/consent', authenticateToken, async (req, res) => {
  try {
    const user = await User.findById(req.user.id).select('consent');
    res.json({ success: true, consent: user.consent || {} });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// POST /api/data-request/export - Request data export (GDPR Right to Data Portability)
app.post('/api/data-request/export', authenticateToken, async (req, res) => {
  try {
    // Mark that user requested data export
    await User.findByIdAndUpdate(req.user.id, {
      'dataRetention.dataExportRequested': true,
      'dataRetention.dataExportRequestedAt': new Date()
    });
    
    // Gather all user data
    const [user, certificates, auditLogs] = await Promise.all([
      User.findById(req.user.id).select('-password -twoFactorSecret'),
      Certificate.find({ issuedBy: req.user.id }).select('-qrCode'),
      AuditLog.find({ userId: req.user.id }).limit(1000)
    ]);
    
    const exportData = {
      exportedAt: new Date().toISOString(),
      format: 'JSON',
      compliance: ['GDPR Article 20', 'DPDP Act Section 11'],
      userData: {
        profile: {
          name: user.name,
          email: user.email,
          role: user.role,
          organization: user.organization,
          createdAt: user.createdAt,
          lastLogin: user.lastLogin,
          preferences: user.preferences,
          consent: user.consent
        },
        documents: certificates.map(c => ({
          id: c.certificateId,
          title: c.title,
          type: c.primaryDetails?.documentType,
          status: c.status,
          createdAt: c.createdAt,
          hash: c.documentHash
        })),
        activityLog: auditLogs.map(l => ({
          action: l.action,
          timestamp: l.createdAt,
          ipAddress: l.ipAddress
        }))
      }
    };
    
    // Update last export date
    await User.findByIdAndUpdate(req.user.id, {
      'dataRetention.lastDataExport': new Date()
    });
    
    // Log the export
    await AuditLog.logAction({
      userId: req.user.id,
      action: 'data_export_requested',
      targetType: 'user',
      targetId: req.user.id,
      details: { recordCount: certificates.length + auditLogs.length + 1 },
      ipAddress: req.ip,
      userAgent: req.get('User-Agent'),
    });
    
    res.json({ success: true, data: exportData });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// POST /api/data-request/deletion - Request account deletion (GDPR Right to Erasure)
app.post('/api/data-request/deletion', authenticateToken, async (req, res) => {
  try {
    const { confirmEmail, reason } = req.body;
    
    // Verify email matches
    const user = await User.findById(req.user.id);
    if (confirmEmail !== user.email) {
      return res.status(400).json({ 
        success: false, 
        message: 'Email confirmation does not match' 
      });
    }
    
    // Mark deletion request (actual deletion after review period)
    await User.findByIdAndUpdate(req.user.id, {
      'dataRetention.requestedDeletion': true,
      'dataRetention.deletionRequestedAt': new Date()
    });
    
    // Log the request
    await AuditLog.logAction({
      userId: req.user.id,
      action: 'deletion_requested',
      targetType: 'user',
      targetId: req.user.id,
      details: { reason: reason || 'Not specified' },
      ipAddress: req.ip,
      userAgent: req.get('User-Agent'),
    });
    
    res.json({ 
      success: true, 
      message: 'Deletion request received. Your account and data will be deleted within 30 days as per compliance requirements.',
      deletionScheduledFor: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString()
    });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// POST /api/data-request/cancel-deletion - Cancel deletion request
app.post('/api/data-request/cancel-deletion', authenticateToken, async (req, res) => {
  try {
    await User.findByIdAndUpdate(req.user.id, {
      'dataRetention.requestedDeletion': false,
      'dataRetention.deletionRequestedAt': null
    });
    
    await AuditLog.logAction({
      userId: req.user.id,
      action: 'deletion_cancelled',
      targetType: 'user',
      targetId: req.user.id,
      ipAddress: req.ip,
      userAgent: req.get('User-Agent'),
    });
    
    res.json({ success: true, message: 'Deletion request cancelled' });
  } catch (error) {
    res.status(500).json({ success: false, message: error.message });
  }
});

// GET /api/privacy-policy - Get current privacy policy version
app.get('/api/privacy-policy', async (req, res) => {
  res.json({
    success: true,
    policy: {
      version: '1.0',
      effectiveDate: '2025-01-01',
      lastUpdated: '2025-01-30',
      dataController: 'DocVerify',
      dataProtectionOfficer: 'dpo@docverify.com',
      rights: [
        { name: 'Right to Access', description: 'You can request a copy of your personal data' },
        { name: 'Right to Rectification', description: 'You can request correction of inaccurate data' },
        { name: 'Right to Erasure', description: 'You can request deletion of your data' },
        { name: 'Right to Portability', description: 'You can export your data in machine-readable format' },
        { name: 'Right to Object', description: 'You can object to processing of your data' },
        { name: 'Right to Withdraw Consent', description: 'You can withdraw consent at any time' }
      ],
      dataProcessingPurposes: [
        'Document verification and authentication',
        'User account management',
        'Blockchain integrity verification',
        'Audit logging for security',
        'Service improvement and analytics'
      ],
      dataRetention: {
        userAccounts: '3 years from last activity or until deletion request',
        documents: 'As long as required by user or legal retention period',
        auditLogs: '7 years for compliance purposes',
        verificationRecords: '5 years'
      },
      compliance: ['GDPR (EU)', 'DPDP Act 2023 (India)']
    }
  });
});

const PORT = process.env.PORT || 5000;
const server = app.listen(PORT, '0.0.0.0', () => {
  console.log(`Server running on port ${PORT}`);
});

// Keep the server alive and handle errors
server.on('error', (err) => {
  console.error('Server error:', err);
});

process.on('uncaughtException', (err) => {
  console.error('Uncaught exception:', err);
});

process.on('unhandledRejection', (err) => {
  console.error('Unhandled rejection:', err);
});

