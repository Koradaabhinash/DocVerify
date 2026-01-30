const mongoose = require('mongoose');

const systemSettingsSchema = new mongoose.Schema({
  // Singleton pattern - only one document
  _id: { type: String, default: 'system_settings' },
  
  // System behavior settings
  maintenanceMode: { type: Boolean, default: false },
  publicRegistration: { type: Boolean, default: true },
  emailVerificationRequired: { type: Boolean, default: true },
  
  // Rate limiting
  maxUploadsPerDay: { type: Number, default: 100 },
  maxVerificationsPerDay: { type: Number, default: 1000 },
  
  // Feature flags
  blockchainEnabled: { type: Boolean, default: true },
  aiExtractionEnabled: { type: Boolean, default: true },
  bulkIssuanceEnabled: { type: Boolean, default: false },
  
  // Metadata
  updatedAt: { type: Date, default: Date.now },
  updatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
}, {
  timestamps: true,
});

// Static method to get settings (creates default if not exists)
systemSettingsSchema.statics.getSettings = async function() {
  let settings = await this.findById('system_settings');
  if (!settings) {
    settings = await this.create({ _id: 'system_settings' });
  }
  return settings;
};

// Static method to update settings
systemSettingsSchema.statics.updateSettings = async function(updates, userId) {
  const settings = await this.findByIdAndUpdate(
    'system_settings',
    { ...updates, updatedAt: new Date(), updatedBy: userId },
    { new: true, upsert: true, setDefaultsOnInsert: true }
  );
  return settings;
};

module.exports = mongoose.model('SystemSettings', systemSettingsSchema);
