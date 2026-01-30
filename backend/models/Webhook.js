const mongoose = require('mongoose');
const crypto = require('crypto');

const webhookSchema = new mongoose.Schema({
  // Owner
  user: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: true,
    index: true
  },
  
  // Webhook name/description
  name: {
    type: String,
    required: true,
    maxlength: 100
  },
  
  description: {
    type: String,
    maxlength: 500
  },
  
  // Target URL
  url: {
    type: String,
    required: true
  },
  
  // Secret for signature verification
  secret: {
    type: String,
    required: true,
    select: false
  },
  
  // Events to trigger on
  events: [{
    type: String,
    enum: [
      'certificate.created',
      'certificate.updated',
      'certificate.verified',
      'certificate.revoked',
      'certificate.reinstated',
      'certificate.deleted',
      'certificate.downloaded',
      'certificate.shared',
      'user.login',
      'user.updated',
      'blockchain.registered',
      'share.created',
      'share.accessed',
      'share.revoked'
    ]
  }],
  
  // HTTP settings
  httpMethod: {
    type: String,
    enum: ['POST', 'PUT'],
    default: 'POST'
  },
  
  headers: [{
    key: String,
    value: String
  }],
  
  // Content type
  contentType: {
    type: String,
    enum: ['application/json', 'application/x-www-form-urlencoded'],
    default: 'application/json'
  },
  
  // Retry settings
  retryEnabled: {
    type: Boolean,
    default: true
  },
  
  maxRetries: {
    type: Number,
    default: 3,
    min: 0,
    max: 10
  },
  
  retryDelay: {
    type: Number,
    default: 60, // seconds
    min: 10,
    max: 3600
  },
  
  // Status
  status: {
    type: String,
    enum: ['active', 'paused', 'disabled', 'error'],
    default: 'active'
  },
  
  // Delivery stats
  stats: {
    totalDeliveries: { type: Number, default: 0 },
    successfulDeliveries: { type: Number, default: 0 },
    failedDeliveries: { type: Number, default: 0 },
    lastDeliveryAt: Date,
    lastSuccessAt: Date,
    lastFailureAt: Date,
    lastError: String,
    consecutiveFailures: { type: Number, default: 0 }
  },
  
  // Auto-disable on failures
  autoDisableAfterFailures: {
    type: Number,
    default: 10
  }
}, {
  timestamps: true
});

// Generate secret before save
webhookSchema.pre('save', function(next) {
  if (!this.secret) {
    this.secret = crypto.randomBytes(32).toString('hex');
  }
  next();
});

// Static: Generate signature for payload
webhookSchema.statics.generateSignature = function(payload, secret) {
  const hmac = crypto.createHmac('sha256', secret);
  hmac.update(JSON.stringify(payload));
  return hmac.digest('hex');
};

// Static: Verify signature
webhookSchema.statics.verifySignature = function(payload, signature, secret) {
  const expectedSignature = this.generateSignature(payload, secret);
  return crypto.timingSafeEqual(
    Buffer.from(signature),
    Buffer.from(expectedSignature)
  );
};

// Method: Trigger webhook
webhookSchema.methods.trigger = async function(event, data) {
  if (this.status !== 'active') return null;
  if (!this.events.includes(event)) return null;
  
  const WebhookDelivery = mongoose.model('WebhookDelivery');
  const webhook = await this.constructor.findById(this._id).select('+secret');
  
  const payload = {
    event,
    timestamp: new Date().toISOString(),
    data,
    webhookId: this._id
  };
  
  const signature = this.constructor.generateSignature(payload, webhook.secret);
  
  // Create delivery record
  const delivery = new WebhookDelivery({
    webhook: this._id,
    event,
    payload,
    signature
  });
  
  try {
    const headers = {
      'Content-Type': this.contentType,
      'X-Webhook-Signature': signature,
      'X-Webhook-Event': event,
      'X-Webhook-Timestamp': payload.timestamp
    };
    
    // Add custom headers
    this.headers.forEach(h => {
      if (h.key && h.value) {
        headers[h.key] = h.value;
      }
    });
    
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 30000); // 30s timeout
    
    const response = await fetch(this.url, {
      method: this.httpMethod,
      headers,
      body: JSON.stringify(payload),
      signal: controller.signal
    });
    
    clearTimeout(timeout);
    
    delivery.responseStatus = response.status;
    delivery.responseHeaders = Object.fromEntries(response.headers.entries());
    
    try {
      delivery.responseBody = await response.text();
    } catch (e) {
      delivery.responseBody = 'Unable to read response body';
    }
    
    delivery.deliveredAt = new Date();
    delivery.status = response.ok ? 'success' : 'failed';
    
    // Update stats
    this.stats.totalDeliveries += 1;
    this.stats.lastDeliveryAt = new Date();
    
    if (response.ok) {
      this.stats.successfulDeliveries += 1;
      this.stats.lastSuccessAt = new Date();
      this.stats.consecutiveFailures = 0;
    } else {
      this.stats.failedDeliveries += 1;
      this.stats.lastFailureAt = new Date();
      this.stats.lastError = `HTTP ${response.status}`;
      this.stats.consecutiveFailures += 1;
      
      // Auto-disable if too many failures
      if (this.stats.consecutiveFailures >= this.autoDisableAfterFailures) {
        this.status = 'error';
      }
    }
    
  } catch (error) {
    delivery.status = 'failed';
    delivery.error = error.message;
    
    this.stats.totalDeliveries += 1;
    this.stats.failedDeliveries += 1;
    this.stats.lastFailureAt = new Date();
    this.stats.lastError = error.message;
    this.stats.consecutiveFailures += 1;
    
    if (this.stats.consecutiveFailures >= this.autoDisableAfterFailures) {
      this.status = 'error';
    }
  }
  
  await Promise.all([delivery.save(), this.save()]);
  return delivery;
};

// Static: Trigger all webhooks for an event
webhookSchema.statics.triggerEvent = async function(userId, event, data) {
  const webhooks = await this.find({
    user: userId,
    status: 'active',
    events: event
  });
  
  const results = await Promise.allSettled(
    webhooks.map(webhook => webhook.trigger(event, data))
  );
  
  return results;
};

const Webhook = mongoose.model('Webhook', webhookSchema);

// Webhook Delivery Log Schema
const webhookDeliverySchema = new mongoose.Schema({
  webhook: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Webhook',
    required: true,
    index: true
  },
  
  event: {
    type: String,
    required: true
  },
  
  payload: mongoose.Schema.Types.Mixed,
  signature: String,
  
  status: {
    type: String,
    enum: ['pending', 'success', 'failed', 'retrying'],
    default: 'pending'
  },
  
  attempt: {
    type: Number,
    default: 1
  },
  
  responseStatus: Number,
  responseHeaders: mongoose.Schema.Types.Mixed,
  responseBody: String,
  
  error: String,
  
  deliveredAt: Date,
  nextRetryAt: Date
}, {
  timestamps: true
});

webhookDeliverySchema.index({ createdAt: 1 }, { expireAfterSeconds: 604800 }); // 7 days TTL

const WebhookDelivery = mongoose.model('WebhookDelivery', webhookDeliverySchema);

module.exports = { Webhook, WebhookDelivery };
