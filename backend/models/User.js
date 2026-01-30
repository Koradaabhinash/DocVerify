const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');

const userSchema = new mongoose.Schema({
  name: {
    type: String,
    required: true,
    trim: true,
  },
  email: {
    type: String,
    required: true,
    unique: true,
    lowercase: true,
    trim: true,
  },
  password: {
    type: String,
    minlength: 8,
  },
  role: {
    type: String,
    enum: ['user', 'university', 'company', 'verifier', 'admin', 'institution'],
    default: 'user',
  },
  organization: {
    type: String,
    trim: true,
  },
  isVerified: {
    type: Boolean,
    default: false,
  },
  // Google OAuth fields
  googleId: {
    type: String,
    sparse: true,
  },
  // GitHub OAuth fields
  githubId: {
    type: String,
    sparse: true,
  },
  avatar: {
    type: String,
  },
  authProvider: {
    type: String,
    enum: ['local', 'google', 'github'],
    default: 'local',
  },
  phone: {
    type: String,
    trim: true,
  },
  // Two-Factor Authentication
  twoFactorEnabled: {
    type: Boolean,
    default: false,
  },
  twoFactorSecret: {
    type: String,
    select: false,  // Don't return by default
  },
  twoFactorBackupCodes: [{
    code: String,
    used: { type: Boolean, default: false }
  }],
  status: {
    type: String,
    enum: ['active', 'suspended'],
    default: 'active',
  },
  createdAt: {
    type: Date,
    default: Date.now,
  },
  lastLogin: {
    type: Date,
  },
  // Dashboard customization
  dashboardWidgets: [{
    id: String,
    type: String,
    title: String,
    position: {
      x: Number,
      y: Number,
      w: Number,
      h: Number
    },
    visible: { type: Boolean, default: true },
    settings: mongoose.Schema.Types.Mixed
  }],
  // User preferences
  preferences: {
    theme: { type: String, enum: ['light', 'dark', 'system'], default: 'system' },
    colorScheme: { type: String, default: 'default' },
    emailNotifications: { type: Boolean, default: true },
    pushNotifications: { type: Boolean, default: false },
    language: { type: String, default: 'en' }
  },
  // Legal & Compliance (GDPR/DPDP Act)
  consent: {
    termsAccepted: { type: Boolean, default: false },
    termsAcceptedAt: { type: Date },
    privacyPolicyAccepted: { type: Boolean, default: false },
    privacyPolicyAcceptedAt: { type: Date },
    dataProcessingConsent: { type: Boolean, default: false },
    dataProcessingConsentAt: { type: Date },
    marketingConsent: { type: Boolean, default: false },
    marketingConsentAt: { type: Date },
    consentVersion: { type: String, default: '1.0' }
  },
  dataRetention: {
    requestedDeletion: { type: Boolean, default: false },
    deletionRequestedAt: { type: Date },
    dataExportRequested: { type: Boolean, default: false },
    dataExportRequestedAt: { type: Date },
    lastDataExport: { type: Date }
  }
});

// Hash password before saving
userSchema.pre('save', async function(next) {
  if (!this.isModified('password')) return next();
  
  try {
    const salt = await bcrypt.genSalt(10);
    this.password = await bcrypt.hash(this.password, salt);
    next();
  } catch (error) {
    next(error);
  }
});

// Method to compare passwords
userSchema.methods.comparePassword = async function(candidatePassword) {
  return bcrypt.compare(candidatePassword, this.password);
};

// Remove password from JSON output
userSchema.methods.toJSON = function() {
  const obj = this.toObject();
  delete obj.password;
  return obj;
};

module.exports = mongoose.model('User', userSchema);
