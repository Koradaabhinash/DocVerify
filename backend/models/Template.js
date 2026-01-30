const mongoose = require('mongoose');

const templateFieldSchema = new mongoose.Schema({
  id: { type: String, required: true },
  label: { type: String, required: true },
  type: {
    type: String,
    enum: ['text', 'textarea', 'date', 'number', 'email', 'select', 'checkbox', 'image'],
    default: 'text'
  },
  required: { type: Boolean, default: false },
  placeholder: { type: String },
  defaultValue: { type: mongoose.Schema.Types.Mixed },
  options: [{ label: String, value: String }], // For select fields
  validation: {
    pattern: String,
    minLength: Number,
    maxLength: Number,
    min: Number,
    max: Number
  },
  position: {
    x: { type: Number, default: 0 },
    y: { type: Number, default: 0 },
    width: { type: Number, default: 200 },
    height: { type: Number, default: 40 }
  },
  style: {
    fontSize: { type: Number, default: 14 },
    fontWeight: { type: String, default: 'normal' },
    color: { type: String, default: '#000000' },
    textAlign: { type: String, default: 'left' }
  }
}, { _id: false });

const templateSchema = new mongoose.Schema({
  name: {
    type: String,
    required: true,
    trim: true
  },
  description: {
    type: String,
    trim: true
  },
  category: {
    type: String,
    enum: ['academic', 'professional', 'identity', 'financial', 'medical', 'legal', 'other'],
    default: 'other'
  },
  documentType: {
    type: String,
    required: true,
    trim: true
  },
  
  // Template fields
  fields: [templateFieldSchema],
  
  // Visual design
  design: {
    backgroundColor: { type: String, default: '#ffffff' },
    backgroundImage: { type: String },
    borderStyle: { type: String, default: 'none' },
    borderColor: { type: String, default: '#000000' },
    borderWidth: { type: Number, default: 0 },
    padding: { type: Number, default: 40 },
    width: { type: Number, default: 800 },
    height: { type: Number, default: 1100 },
    orientation: { type: String, enum: ['portrait', 'landscape'], default: 'portrait' }
  },
  
  // Header/Footer
  header: {
    enabled: { type: Boolean, default: true },
    logoUrl: { type: String },
    title: { type: String },
    subtitle: { type: String },
    height: { type: Number, default: 100 }
  },
  footer: {
    enabled: { type: Boolean, default: true },
    text: { type: String },
    showSignature: { type: Boolean, default: true },
    showDate: { type: Boolean, default: true },
    showQRCode: { type: Boolean, default: true },
    height: { type: Number, default: 80 }
  },
  
  // Canvas data for WYSIWYG editor
  canvasData: {
    type: mongoose.Schema.Types.Mixed
  },
  
  // Preview image
  previewUrl: {
    type: String
  },
  
  // Ownership and visibility
  createdBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },
  organization: {
    type: String,
    trim: true
  },
  isPublic: {
    type: Boolean,
    default: false
  },
  isSystem: {
    type: Boolean,
    default: false  // System templates cannot be deleted by users
  },
  
  // Usage stats
  usageCount: {
    type: Number,
    default: 0
  },
  lastUsedAt: {
    type: Date
  },
  
  // Status
  status: {
    type: String,
    enum: ['draft', 'active', 'archived'],
    default: 'active'
  }
}, {
  timestamps: true
});

// Indexes
templateSchema.index({ name: 'text', description: 'text' });
templateSchema.index({ createdBy: 1, status: 1 });
templateSchema.index({ category: 1, isPublic: 1 });
templateSchema.index({ documentType: 1 });

// Static method to get templates for a user
templateSchema.statics.getTemplatesForUser = async function(userId, options = {}) {
  const {
    category,
    search,
    includePublic = true,
    status = 'active',
    page = 1,
    limit = 20
  } = options;
  
  const query = {
    status,
    $or: [
      { createdBy: userId },
      ...(includePublic ? [{ isPublic: true }] : []),
      { isSystem: true }
    ]
  };
  
  if (category) query.category = category;
  if (search) {
    query.$text = { $search: search };
  }
  
  const skip = (page - 1) * limit;
  
  const [templates, total] = await Promise.all([
    this.find(query)
      .sort({ usageCount: -1, updatedAt: -1 })
      .skip(skip)
      .limit(limit)
      .populate('createdBy', 'name email organization')
      .lean(),
    this.countDocuments(query)
  ]);
  
  return {
    templates,
    total,
    page,
    totalPages: Math.ceil(total / limit)
  };
};

// Instance method to increment usage
templateSchema.methods.recordUsage = async function() {
  this.usageCount += 1;
  this.lastUsedAt = new Date();
  return this.save();
};

module.exports = mongoose.model('Template', templateSchema);
