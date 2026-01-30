const mongoose = require('mongoose');
const crypto = require('crypto');

const shareSchema = new mongoose.Schema({
  // Certificate being shared
  certificate: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Certificate',
    required: true,
    index: true
  },
  
  // Who created the share
  sharedBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },
  
  // Share type
  shareType: {
    type: String,
    enum: ['link', 'email', 'qr'],
    default: 'link'
  },
  
  // Unique share token
  token: {
    type: String,
    required: true,
    unique: true,
    index: true
  },
  
  // Short code for easy sharing
  shortCode: {
    type: String,
    unique: true,
    sparse: true,
    index: true
  },
  
  // Access level
  accessLevel: {
    type: String,
    enum: ['view', 'verify', 'download', 'full'],
    default: 'view'
  },
  
  // Permissions
  permissions: {
    canView: { type: Boolean, default: true },
    canDownload: { type: Boolean, default: false },
    canVerify: { type: Boolean, default: true },
    canShare: { type: Boolean, default: false }
  },
  
  // Policy-Based Field Visibility Control for this share
  fieldVisibility: {
    // List of fields visible in this share (empty = use certificate defaults)
    visibleFields: { type: [String], default: [] },
    // Hide these fields for this share
    hiddenFields: { type: [String], default: [] },
    // Allow access to protected fields
    allowProtectedFields: { type: Boolean, default: false },
    // Custom message shown instead of hidden fields
    hiddenFieldMessage: { type: String, default: 'This field is not visible in this view' }
  },
  
  // Recipient info (for email shares)
  recipientEmail: String,
  recipientName: String,
  
  // Security settings
  requirePassword: { type: Boolean, default: false },
  password: { type: String, select: false }, // Hashed password
  
  // Expiration
  expiresAt: Date,
  
  maxViews: {
    type: Number,
    default: null // null = unlimited
  },
  
  // Usage tracking
  viewCount: { type: Number, default: 0 },
  lastViewedAt: Date,
  lastViewedBy: String, // IP or identifier
  
  viewHistory: [{
    timestamp: { type: Date, default: Date.now },
    ipAddress: String,
    userAgent: String,
    location: String
  }],
  
  // Status
  status: {
    type: String,
    enum: ['active', 'expired', 'revoked', 'maxed'],
    default: 'active'
  },
  
  revokedAt: Date,
  revokedReason: String,
  
  // Metadata
  title: String,
  description: String,
  
  // Notification settings
  notifyOnView: { type: Boolean, default: false },
  notifyOnDownload: { type: Boolean, default: true }
}, {
  timestamps: true
});

// Generate unique token before save
shareSchema.pre('save', function(next) {
  if (!this.token) {
    this.token = crypto.randomBytes(32).toString('hex');
  }
  if (!this.shortCode) {
    this.shortCode = crypto.randomBytes(4).toString('hex').toUpperCase();
  }
  next();
});

// Check if share is valid
shareSchema.methods.isValid = function() {
  if (this.status !== 'active') return false;
  if (this.expiresAt && new Date() > this.expiresAt) return false;
  if (this.maxViews && this.viewCount >= this.maxViews) return false;
  return true;
};

// Record a view
shareSchema.methods.recordView = async function(viewerInfo = {}) {
  this.viewCount += 1;
  this.lastViewedAt = new Date();
  this.lastViewedBy = viewerInfo.ipAddress || 'unknown';
  
  this.viewHistory.push({
    timestamp: new Date(),
    ipAddress: viewerInfo.ipAddress,
    userAgent: viewerInfo.userAgent,
    location: viewerInfo.location
  });
  
  // Keep only last 100 views in history
  if (this.viewHistory.length > 100) {
    this.viewHistory = this.viewHistory.slice(-100);
  }
  
  // Check if max views reached
  if (this.maxViews && this.viewCount >= this.maxViews) {
    this.status = 'maxed';
  }
  
  await this.save();
  return this;
};

// Verify password
shareSchema.methods.verifyPassword = async function(password) {
  if (!this.requirePassword) return true;
  
  const bcrypt = require('bcryptjs');
  const share = await this.constructor.findById(this._id).select('+password');
  return bcrypt.compare(password, share.password);
};

// Set password
shareSchema.methods.setPassword = async function(password) {
  const bcrypt = require('bcryptjs');
  const salt = await bcrypt.genSalt(10);
  this.password = await bcrypt.hash(password, salt);
  this.requirePassword = true;
};

// Static: Create share link
shareSchema.statics.createShareLink = async function(certificateId, userId, options = {}) {
  const share = new this({
    certificate: certificateId,
    sharedBy: userId,
    shareType: options.shareType || 'link',
    accessLevel: options.accessLevel || 'view',
    permissions: {
      canView: options.canView !== false,
      canDownload: options.canDownload || false,
      canVerify: options.canVerify !== false,
      canShare: options.canShare || false
    },
    // Field visibility control
    fieldVisibility: {
      visibleFields: options.fieldVisibility?.visibleFields || [],
      hiddenFields: options.fieldVisibility?.hiddenFields || [],
      allowProtectedFields: options.fieldVisibility?.allowProtectedFields || false,
      hiddenFieldMessage: options.fieldVisibility?.hiddenFieldMessage || 'This field is not visible in this view'
    },
    recipientEmail: options.recipientEmail,
    recipientName: options.recipientName,
    expiresAt: options.expiresAt,
    maxViews: options.maxViews,
    title: options.title,
    description: options.description,
    notifyOnView: options.notifyOnView || false,
    notifyOnDownload: options.notifyOnDownload !== false
  });
  
  if (options.password) {
    await share.setPassword(options.password);
  }
  
  await share.save();
  return share;
};

// Static: Get share by token
shareSchema.statics.getByToken = async function(token) {
  // Try both token and shortCode
  return this.findOne({
    $or: [
      { token },
      { shortCode: token.toUpperCase() }
    ]
  }).populate('certificate').populate('sharedBy', 'name email');
};

// Static: Get shares for certificate
shareSchema.statics.getForCertificate = async function(certificateId) {
  return this.find({ certificate: certificateId })
    .populate('sharedBy', 'name email')
    .sort({ createdAt: -1 });
};

// Static: Get shares created by user
shareSchema.statics.getByUser = async function(userId) {
  return this.find({ sharedBy: userId })
    .populate('certificate', 'title certificateId')
    .sort({ createdAt: -1 });
};

// Static: Clean up expired shares
shareSchema.statics.cleanupExpired = async function() {
  const result = await this.updateMany(
    {
      status: 'active',
      expiresAt: { $lt: new Date() }
    },
    { status: 'expired' }
  );
  return result.modifiedCount;
};

const Share = mongoose.model('Share', shareSchema);

module.exports = Share;
