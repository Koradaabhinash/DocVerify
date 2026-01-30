const mongoose = require('mongoose');

const documentVersionSchema = new mongoose.Schema({
  // Parent certificate reference
  certificate: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Certificate',
    required: true,
    index: true
  },
  
  // Version number
  version: {
    type: Number,
    required: true,
    min: 1
  },
  
  // Document data at this version
  hash: {
    type: String,
    required: true
  },
  
  fileUrl: {
    type: String
  },
  
  filePath: {
    type: String,
    select: false
  },
  
  fileSize: {
    type: Number
  },
  
  // Snapshot of certificate data
  snapshot: {
    title: String,
    fileType: String,
    status: String,
    aiAnalysis: mongoose.Schema.Types.Mixed,
    primaryDetails: mongoose.Schema.Types.Mixed,
    verificationSummary: String
  },
  
  // Version metadata
  changeType: {
    type: String,
    enum: ['initial', 'update', 'correction', 'amendment', 'renewal', 'reissue'],
    default: 'update'
  },
  
  changeDescription: {
    type: String,
    maxlength: 500
  },
  
  changedFields: [{
    field: String,
    oldValue: mongoose.Schema.Types.Mixed,
    newValue: mongoose.Schema.Types.Mixed
  }],
  
  // Who made this version
  createdBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true
  },
  
  // Blockchain verification for this version
  isOnBlockchain: {
    type: Boolean,
    default: false
  },
  
  transactionHash: String,
  blockNumber: Number,
  
  // Status flags
  isCurrent: {
    type: Boolean,
    default: false,
    index: true
  },
  
  isArchived: {
    type: Boolean,
    default: false
  }
}, {
  timestamps: true
});

// Compound index for efficient lookups
documentVersionSchema.index({ certificate: 1, version: -1 });
documentVersionSchema.index({ certificate: 1, isCurrent: 1 });

// Pre-save: ensure only one current version per certificate
documentVersionSchema.pre('save', async function(next) {
  if (this.isCurrent && this.isModified('isCurrent')) {
    await this.constructor.updateMany(
      { certificate: this.certificate, _id: { $ne: this._id } },
      { isCurrent: false }
    );
  }
  next();
});

// Static: Create new version
documentVersionSchema.statics.createVersion = async function(certificateId, data, userId) {
  const Certificate = mongoose.model('Certificate');
  const certificate = await Certificate.findById(certificateId);
  
  if (!certificate) {
    throw new Error('Certificate not found');
  }
  
  // Get next version number
  const lastVersion = await this.findOne({ certificate: certificateId })
    .sort({ version: -1 })
    .select('version');
  
  const nextVersion = lastVersion ? lastVersion.version + 1 : 1;
  
  // Create snapshot of current state
  const snapshot = {
    title: certificate.title,
    fileType: certificate.fileType,
    status: certificate.status,
    aiAnalysis: certificate.aiAnalysis,
    primaryDetails: certificate.primaryDetails,
    verificationSummary: certificate.verificationSummary
  };
  
  // Create version record
  const version = new this({
    certificate: certificateId,
    version: nextVersion,
    hash: data.hash || certificate.hash,
    fileUrl: data.fileUrl || certificate.fileUrl,
    filePath: data.filePath || certificate.filePath,
    fileSize: data.fileSize || certificate.fileSize,
    snapshot,
    changeType: data.changeType || 'update',
    changeDescription: data.changeDescription,
    changedFields: data.changedFields || [],
    createdBy: userId,
    isCurrent: true,
    isOnBlockchain: certificate.isOnBlockchain,
    transactionHash: certificate.transactionHash,
    blockNumber: certificate.blockNumber
  });
  
  await version.save();
  
  // Update certificate version count
  await Certificate.findByIdAndUpdate(certificateId, {
    $inc: { versionCount: 1 },
    currentVersion: nextVersion
  });
  
  return version;
};

// Static: Get version history
documentVersionSchema.statics.getHistory = async function(certificateId, options = {}) {
  const { limit = 50, includeArchived = false } = options;
  
  const query = { certificate: certificateId };
  if (!includeArchived) {
    query.isArchived = { $ne: true };
  }
  
  return this.find(query)
    .populate('createdBy', 'name email')
    .sort({ version: -1 })
    .limit(limit);
};

// Static: Compare two versions
documentVersionSchema.statics.compareVersions = async function(versionId1, versionId2) {
  const [v1, v2] = await Promise.all([
    this.findById(versionId1),
    this.findById(versionId2)
  ]);
  
  if (!v1 || !v2) {
    throw new Error('One or both versions not found');
  }
  
  const differences = [];
  const fields = ['title', 'fileType', 'status', 'hash'];
  
  fields.forEach(field => {
    const val1 = v1.snapshot?.[field] || v1[field];
    const val2 = v2.snapshot?.[field] || v2[field];
    
    if (JSON.stringify(val1) !== JSON.stringify(val2)) {
      differences.push({
        field,
        version1: { version: v1.version, value: val1 },
        version2: { version: v2.version, value: val2 }
      });
    }
  });
  
  return {
    version1: { id: v1._id, version: v1.version, createdAt: v1.createdAt },
    version2: { id: v2._id, version: v2.version, createdAt: v2.createdAt },
    differences,
    hasDifferences: differences.length > 0
  };
};

// Static: Rollback to version
documentVersionSchema.statics.rollbackTo = async function(versionId, userId) {
  const Certificate = mongoose.model('Certificate');
  const version = await this.findById(versionId);
  
  if (!version) {
    throw new Error('Version not found');
  }
  
  // Get the certificate
  const certificate = await Certificate.findById(version.certificate);
  if (!certificate) {
    throw new Error('Certificate not found');
  }
  
  // Store current state before rollback
  const rollbackVersion = await this.createVersion(certificate._id, {
    changeType: 'rollback',
    changeDescription: `Rolled back to version ${version.version}`,
    changedFields: [{
      field: 'rollback',
      oldValue: certificate.currentVersion,
      newValue: version.version
    }]
  }, userId);
  
  // Apply the old version data
  certificate.title = version.snapshot.title || certificate.title;
  certificate.hash = version.hash;
  certificate.fileUrl = version.fileUrl;
  certificate.aiAnalysis = version.snapshot.aiAnalysis;
  certificate.primaryDetails = version.snapshot.primaryDetails;
  certificate.verificationSummary = version.snapshot.verificationSummary;
  
  await certificate.save();
  
  return { certificate, rollbackVersion };
};

const DocumentVersion = mongoose.model('DocumentVersion', documentVersionSchema);

module.exports = DocumentVersion;
