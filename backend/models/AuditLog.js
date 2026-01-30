const mongoose = require('mongoose');

const auditLogSchema = new mongoose.Schema({
  // Action details
  action: {
    type: String,
    required: true,
    enum: [
      // Auth actions
      'user_login',
      'user_logout',
      'user_register',
      'password_reset',
      'password_change',
      'oauth_login',
      
      // Certificate actions
      'certificate_upload',
      'certificate_create',
      'certificate_view',
      'certificate_delete',
      'certificate_revoke',
      'certificate_reinstate',
      'certificate_reissue',
      'certificate_verify',
      'certificate_download',
      
      // Access request actions
      'access_requested',
      'download_requested',
      
      // Admin actions
      'admin_user_create',
      'admin_user_update',
      'admin_user_delete',
      'admin_user_suspend',
      'admin_user_activate',
      'admin_role_change',
      'admin_settings_update',
      
      // System actions
      'system_maintenance_on',
      'system_maintenance_off',
      'bulk_operation',
      'api_key_create',
      'api_key_revoke'
    ],
    index: true
  },
  
  // Who performed the action
  user: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    index: true
  },
  userEmail: {
    type: String  // Store email for audit even if user is deleted
  },
  userRole: {
    type: String
  },
  
  // What was affected
  targetType: {
    type: String,
    enum: ['user', 'certificate', 'setting', 'system', 'template'],
    index: true
  },
  targetId: {
    type: String,  // Can be ObjectId or certificateId
    index: true
  },
  targetDetails: {
    type: mongoose.Schema.Types.Mixed  // Additional target info
  },
  
  // Request context
  ipAddress: {
    type: String
  },
  userAgent: {
    type: String
  },
  requestMethod: {
    type: String
  },
  requestPath: {
    type: String
  },
  
  // Result
  status: {
    type: String,
    enum: ['success', 'failure', 'pending'],
    default: 'success'
  },
  errorMessage: {
    type: String
  },
  
  // Additional metadata
  metadata: {
    type: mongoose.Schema.Types.Mixed
  },
  
  // Changes made (for updates)
  changes: {
    before: mongoose.Schema.Types.Mixed,
    after: mongoose.Schema.Types.Mixed
  }
}, {
  timestamps: true
});

// Compound indexes for efficient queries
auditLogSchema.index({ createdAt: -1 });
auditLogSchema.index({ action: 1, createdAt: -1 });
auditLogSchema.index({ user: 1, createdAt: -1 });
auditLogSchema.index({ targetType: 1, targetId: 1, createdAt: -1 });

// Static method to log an action
auditLogSchema.statics.log = async function(data) {
  try {
    return await this.create(data);
  } catch (error) {
    console.error('Audit log error:', error);
    // Don't throw - audit logging should not break main flow
  }
};

// Static method to get logs with pagination
auditLogSchema.statics.getLogs = async function(options = {}) {
  const {
    action,
    user,
    targetType,
    targetId,
    status,
    startDate,
    endDate,
    page = 1,
    limit = 50,
    sortBy = 'createdAt',
    sortOrder = -1
  } = options;
  
  const query = {};
  
  if (action) query.action = action;
  if (user) query.user = user;
  if (targetType) query.targetType = targetType;
  if (targetId) query.targetId = targetId;
  if (status) query.status = status;
  
  if (startDate || endDate) {
    query.createdAt = {};
    if (startDate) query.createdAt.$gte = new Date(startDate);
    if (endDate) query.createdAt.$lte = new Date(endDate);
  }
  
  const skip = (page - 1) * limit;
  
  const [logs, total] = await Promise.all([
    this.find(query)
      .sort({ [sortBy]: sortOrder })
      .skip(skip)
      .limit(limit)
      .populate('user', 'name email role')
      .lean(),
    this.countDocuments(query)
  ]);
  
  return {
    logs,
    total,
    page,
    totalPages: Math.ceil(total / limit),
    hasMore: skip + logs.length < total
  };
};

// Static method to get activity summary
auditLogSchema.statics.getActivitySummary = async function(userId, days = 30) {
  const startDate = new Date();
  startDate.setDate(startDate.getDate() - days);
  
  const summary = await this.aggregate([
    {
      $match: {
        user: new mongoose.Types.ObjectId(userId),
        createdAt: { $gte: startDate }
      }
    },
    {
      $group: {
        _id: '$action',
        count: { $sum: 1 },
        lastOccurrence: { $max: '$createdAt' }
      }
    },
    {
      $sort: { count: -1 }
    }
  ]);
  
  return summary;
};

// Static method to get system activity stats
auditLogSchema.statics.getSystemStats = async function(days = 7) {
  const startDate = new Date();
  startDate.setDate(startDate.getDate() - days);
  
  const stats = await this.aggregate([
    {
      $match: {
        createdAt: { $gte: startDate }
      }
    },
    {
      $group: {
        _id: {
          date: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } },
          action: '$action'
        },
        count: { $sum: 1 }
      }
    },
    {
      $group: {
        _id: '$_id.date',
        actions: {
          $push: {
            action: '$_id.action',
            count: '$count'
          }
        },
        totalActions: { $sum: '$count' }
      }
    },
    {
      $sort: { _id: 1 }
    }
  ]);
  
  return stats;
};

module.exports = mongoose.model('AuditLog', auditLogSchema);
