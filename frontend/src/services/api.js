// Use environment variable for API URL with fallback to localhost for development
const API_URL = import.meta.env.VITE_API_URL || 'http://localhost:5000/api';

// Session timeout in milliseconds (30 minutes)
const SESSION_TIMEOUT = 30 * 60 * 1000;

// Account management
const MAX_ACCOUNTS = 5;
const ACTIVE_ACCOUNT_KEY = 'activeAccountId';

// Get all stored accounts
const getStoredAccounts = () => {
  const accounts = [];
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (key && key.startsWith('account_')) {
      const accountId = key.replace('account_', '');
      try {
        const accountData = JSON.parse(localStorage.getItem(key));
        accounts.push({ id: accountId, ...accountData });
      } catch (e) {
        // Invalid data, skip
      }
    }
  }
  return accounts;
};

// Get active account
const getActiveAccount = () => {
  const activeId = localStorage.getItem(ACTIVE_ACCOUNT_KEY);
  if (!activeId) return null;
  
  const accountKey = `account_${activeId}`;
  const accountData = localStorage.getItem(accountKey);
  return accountData ? JSON.parse(accountData) : null;
};

// Set active account
const setActiveAccount = (accountId) => {
  localStorage.setItem(ACTIVE_ACCOUNT_KEY, accountId);
};

// Update last activity for specific account
const updateLastActivity = (accountId) => {
  const accountKey = `account_${accountId}`;
  const accountData = localStorage.getItem(accountKey);
  if (accountData) {
    const account = JSON.parse(accountData);
    account.lastActivity = Date.now();
    localStorage.setItem(accountKey, JSON.stringify(account));
  }
};

// Check if account session has expired
const isAccountSessionExpired = (account) => {
  if (!account || !account.lastActivity) return true;
  const timeSinceLastActivity = Date.now() - account.lastActivity;
  return timeSinceLastActivity > SESSION_TIMEOUT;
};

// Clear specific account session
const clearAccountSession = (accountId) => {
  localStorage.removeItem(`account_${accountId}`);
  const activeId = localStorage.getItem(ACTIVE_ACCOUNT_KEY);
  if (activeId === accountId) {
    localStorage.removeItem(ACTIVE_ACCOUNT_KEY);
  }
};

// Clear all sessions
const clearAllSessions = () => {
  const accounts = getStoredAccounts();
  accounts.forEach(account => {
    localStorage.removeItem(`account_${account.id}`);
  });
  localStorage.removeItem(ACTIVE_ACCOUNT_KEY);
};

// Helper to get auth headers
const getAuthHeaders = () => {
  const activeAccount = getActiveAccount();
  if (!activeAccount || isAccountSessionExpired(activeAccount)) {
    if (activeAccount) {
      clearAccountSession(activeAccount.id);
    }
    return {};
  }
  
  if (activeAccount.token) {
    updateLastActivity(activeAccount.id); // Update activity on each authenticated request
  }
  return activeAccount.token ? { 'Authorization': `Bearer ${activeAccount.token}` } : {};
};

// Helper for handling API responses with better error handling
const handleResponse = async (response) => {
  if (!response.ok) {
    // Handle specific HTTP errors
    if (response.status === 401) {
      clearSession();
      // Could trigger a redirect to login here if needed
    }
    // Try to get error message from response
    const errorData = await response.json().catch(() => ({}));
    return {
      success: false,
      error: errorData.error || `HTTP Error: ${response.status}`,
      status: response.status,
    };
  }
  return response.json();
};

// Helper for wrapping fetch with network error handling
const safeFetch = async (url, options = {}) => {
  try {
    const response = await fetch(url, options);
    return handleResponse(response);
  } catch (error) {
    // Network errors (offline, CORS, etc.)
    console.error('Network error:', error);
    return {
      success: false,
      error: 'Network error. Please check your connection.',
      isNetworkError: true,
    };
  }
};

export const api = {
  // ==================== SESSION MANAGEMENT ====================
  
  // Check and handle session timeout
  checkSession: () => {
    const activeAccount = getActiveAccount();
    if (!activeAccount || isAccountSessionExpired(activeAccount)) {
      if (activeAccount) {
        clearAccountSession(activeAccount.id);
      }
      return false;
    }
    updateLastActivity(activeAccount.id);
    return true;
  },
  
  // Get time remaining in session (in seconds)
  getSessionTimeRemaining: () => {
    const activeAccount = getActiveAccount();
    if (!activeAccount || !activeAccount.lastActivity) return SESSION_TIMEOUT / 1000;
    
    const timeSinceLastActivity = Date.now() - activeAccount.lastActivity;
    const remaining = Math.max(0, SESSION_TIMEOUT - timeSinceLastActivity);
    return Math.floor(remaining / 1000);
  },
  
  // ==================== OTP ====================

  // Send OTP to email
  sendOTP: async (email, purpose = 'registration') => {
    const response = await fetch(`${API_URL}/otp/send`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, purpose }),
    });
    return response.json();
  },

  // Verify OTP
  verifyOTP: async (email, otp, purpose = 'registration') => {
    const response = await fetch(`${API_URL}/otp/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, otp, purpose }),
    });
    return response.json();
  },

  // Reset password with verified OTP
  resetPassword: async (email, otp, newPassword) => {
    const response = await fetch(`${API_URL}/auth/reset-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, otp, newPassword }),
    });
    return response.json();
  },

  // ==================== AUTH ====================
  
  // Register new user
  register: async (userData) => {
    const response = await fetch(`${API_URL}/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(userData),
    });
    const data = await response.json();
    if (data.success && data.data.token) {
      const accountId = data.data.user.id || data.data.user.email;
      const accountData = {
        id: accountId,
        token: data.data.token,
        user: data.data.user,
        lastActivity: Date.now()
      };
      
      // Check if we already have this account
      const existingAccounts = getStoredAccounts();
      const existingAccount = existingAccounts.find(acc => acc.user.email === data.data.user.email);
      
      if (existingAccount) {
        // Update existing account
        localStorage.setItem(`account_${existingAccount.id}`, JSON.stringify(accountData));
        setActiveAccount(existingAccount.id);
      } else if (existingAccounts.length < MAX_ACCOUNTS) {
        // Add new account
        localStorage.setItem(`account_${accountId}`, JSON.stringify(accountData));
        setActiveAccount(accountId);
      } else {
        // Max accounts reached, replace oldest
        const oldestAccount = existingAccounts.sort((a, b) => a.lastActivity - b.lastActivity)[0];
        localStorage.setItem(`account_${oldestAccount.id}`, JSON.stringify(accountData));
        setActiveAccount(oldestAccount.id);
      }
    }
    return data;
  },

  // Login user
  login: async (email, password) => {
    const response = await fetch(`${API_URL}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    const data = await response.json();
    if (data.success && data.data.token) {
      const accountId = data.data.user.id || data.data.user.email;
      const accountData = {
        id: accountId,
        token: data.data.token,
        user: data.data.user,
        lastActivity: Date.now()
      };
      
      // Check if we already have this account
      const existingAccounts = getStoredAccounts();
      const existingAccount = existingAccounts.find(acc => acc.user.email === data.data.user.email);
      
      if (existingAccount) {
        // Update existing account
        localStorage.setItem(`account_${existingAccount.id}`, JSON.stringify(accountData));
        setActiveAccount(existingAccount.id);
      } else if (existingAccounts.length < MAX_ACCOUNTS) {
        // Add new account
        localStorage.setItem(`account_${accountId}`, JSON.stringify(accountData));
        setActiveAccount(accountId);
      } else {
        // Max accounts reached, replace oldest
        const oldestAccount = existingAccounts.sort((a, b) => a.lastActivity - b.lastActivity)[0];
        localStorage.setItem(`account_${oldestAccount.id}`, JSON.stringify(accountData));
        setActiveAccount(oldestAccount.id);
      }
    }
    return data;
  },

  // Store OAuth login (for AuthCallback after OAuth redirect)
  storeOAuthLogin: (token, user) => {
    const accountId = user._id || user.id || user.email;
    const accountData = {
      id: accountId,
      token: token,
      user: user,
      lastActivity: Date.now()
    };
    
    const existingAccounts = getStoredAccounts();
    const existingAccount = existingAccounts.find(acc => acc.user.email === user.email);
    
    if (existingAccount) {
      localStorage.setItem(`account_${existingAccount.id}`, JSON.stringify(accountData));
      setActiveAccount(existingAccount.id);
    } else if (existingAccounts.length < MAX_ACCOUNTS) {
      localStorage.setItem(`account_${accountId}`, JSON.stringify(accountData));
      setActiveAccount(accountId);
    } else {
      const oldestAccount = existingAccounts.sort((a, b) => a.lastActivity - b.lastActivity)[0];
      localStorage.removeItem(`account_${oldestAccount.id}`);
      localStorage.setItem(`account_${accountId}`, JSON.stringify(accountData));
      setActiveAccount(accountId);
    }
  },

  // Logout current account
  logout: () => {
    const activeAccount = getActiveAccount();
    if (activeAccount) {
      clearAccountSession(activeAccount.id);
    }
  },

  // Logout all accounts
  logoutAll: () => {
    clearAllSessions();
  },

  // Get current user
  getCurrentUser: () => {
    const activeAccount = getActiveAccount();
    if (!activeAccount || isAccountSessionExpired(activeAccount)) {
      if (activeAccount) {
        clearAccountSession(activeAccount.id);
      }
      return null;
    }
    return activeAccount.user;
  },

  // Check if user is logged in
  isAuthenticated: () => {
    const activeAccount = getActiveAccount();
    return !!(activeAccount && !isAccountSessionExpired(activeAccount));
  },

  // Get all stored accounts
  getStoredAccounts: () => {
    return getStoredAccounts().filter(account => !isAccountSessionExpired(account));
  },

  // Switch to different account
  switchAccount: (accountId) => {
    const accounts = getStoredAccounts();
    const account = accounts.find(acc => acc.id === accountId);
    if (account && !isAccountSessionExpired(account)) {
      setActiveAccount(accountId);
      return true;
    }
    return false;
  },

  // Remove account
  removeAccount: (accountId) => {
    clearAccountSession(accountId);
  },

  // Get user from server
  getMe: async () => {
    const response = await fetch(`${API_URL}/auth/me`, {
      headers: getAuthHeaders(),
    });
    return response.json();
  },

  // Get user permissions
  getPermissions: async () => {
    const response = await fetch(`${API_URL}/auth/permissions`, {
      headers: getAuthHeaders(),
    });
    return response.json();
  },

  // ==================== TWO-FACTOR AUTHENTICATION ====================

  // Setup 2FA - get QR code and secret
  setup2FA: async () => {
    const response = await fetch(`${API_URL}/auth/2fa/setup`, {
      method: 'POST',
      headers: getAuthHeaders(),
    });
    return response.json();
  },

  // Verify 2FA setup and enable
  verify2FASetup: async (code) => {
    const response = await fetch(`${API_URL}/auth/2fa/verify-setup`, {
      method: 'POST',
      headers: {
        ...getAuthHeaders(),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ code }),
    });
    return response.json();
  },

  // Disable 2FA
  disable2FA: async (code, password) => {
    const response = await fetch(`${API_URL}/auth/2fa/disable`, {
      method: 'POST',
      headers: {
        ...getAuthHeaders(),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ code, password }),
    });
    return response.json();
  },

  // Verify 2FA code during login
  verify2FA: async (email, code, isBackupCode = false) => {
    const response = await fetch(`${API_URL}/auth/2fa/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, code, isBackupCode }),
    });
    const data = await response.json();
    
    // Handle successful 2FA verification like normal login
    if (data.success && data.data?.token) {
      const accountId = data.data.user.id || data.data.user.email;
      const accountData = {
        id: accountId,
        token: data.data.token,
        user: data.data.user,
        lastActivity: Date.now()
      };
      
      const existingAccounts = getStoredAccounts();
      const existingAccount = existingAccounts.find(acc => acc.user.email === data.data.user.email);
      
      if (existingAccount) {
        localStorage.setItem(`account_${existingAccount.id}`, JSON.stringify(accountData));
        setActiveAccount(existingAccount.id);
      } else if (existingAccounts.length < MAX_ACCOUNTS) {
        localStorage.setItem(`account_${accountId}`, JSON.stringify(accountData));
        setActiveAccount(accountId);
      } else {
        const oldestAccount = existingAccounts.sort((a, b) => a.lastActivity - b.lastActivity)[0];
        localStorage.setItem(`account_${oldestAccount.id}`, JSON.stringify(accountData));
        setActiveAccount(oldestAccount.id);
      }
    }
    return data;
  },

  // Get 2FA status
  get2FAStatus: async () => {
    const response = await fetch(`${API_URL}/auth/2fa/status`, {
      headers: getAuthHeaders(),
    });
    return response.json();
  },

  // Regenerate backup codes
  regenerateBackupCodes: async (code) => {
    const response = await fetch(`${API_URL}/auth/2fa/regenerate-backup`, {
      method: 'POST',
      headers: {
        ...getAuthHeaders(),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ code }),
    });
    return response.json();
  },

  // ==================== DOCUMENTS ====================

  // Upload document
  upload: async (file, title = '') => {
    const formData = new FormData();
    formData.append('document', file);
    if (title) formData.append('title', title);

    const response = await fetch(`${API_URL}/upload`, {
      method: 'POST',
      headers: getAuthHeaders(),
      body: formData,
    });
    return response.json();
  },

  // Get all documents
  getCertificates: async () => {
    const response = await fetch(`${API_URL}/certificates`, {
      headers: getAuthHeaders(),
    });
    return response.json();
  },

  // Search certificates with filters
  searchCertificates: async ({
    q,
    status,
    fileType,
    isOnBlockchain,
    startDate,
    endDate,
    minSize,
    maxSize,
    sortBy = 'createdAt',
    sortOrder = 'desc',
    page = 1,
    limit = 20,
    ownerId
  } = {}) => {
    const params = new URLSearchParams();
    if (q) params.append('q', q);
    if (status) params.append('status', status);
    if (fileType) params.append('fileType', fileType);
    if (isOnBlockchain !== undefined) params.append('isOnBlockchain', isOnBlockchain);
    if (startDate) params.append('startDate', startDate);
    if (endDate) params.append('endDate', endDate);
    if (minSize) params.append('minSize', minSize);
    if (maxSize) params.append('maxSize', maxSize);
    if (sortBy) params.append('sortBy', sortBy);
    if (sortOrder) params.append('sortOrder', sortOrder);
    if (page) params.append('page', page);
    if (limit) params.append('limit', limit);
    if (ownerId) params.append('ownerId', ownerId);
    
    const response = await fetch(`${API_URL}/certificates/search?${params}`, {
      headers: getAuthHeaders(),
    });
    return response.json();
  },

  // Get certificate statistics
  getCertificateStats: async () => {
    const response = await fetch(`${API_URL}/certificates/stats`, {
      headers: getAuthHeaders(),
    });
    return response.json();
  },

  // Get search suggestions (autocomplete)
  getCertificateSuggestions: async (query) => {
    const response = await fetch(`${API_URL}/certificates/suggestions?q=${encodeURIComponent(query)}`, {
      headers: getAuthHeaders(),
    });
    return response.json();
  },

  // Get single document
  getCertificate: async (id) => {
    const response = await fetch(`${API_URL}/certificates/${id}`, {
      headers: getAuthHeaders(),
    });
    return response.json();
  },

  // Update certificate fields (owner or admin)
  updateCertificateFields: async (certificateId, data) => {
    const response = await fetch(`${API_URL}/certificates/${certificateId}/update-fields`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
      body: JSON.stringify(data),
    });
    return response.json();
  },

  // Get field visibility settings
  getFieldVisibility: async (certificateId) => {
    const response = await fetch(`${API_URL}/certificates/${certificateId}/field-visibility`, {
      headers: getAuthHeaders(),
    });
    return response.json();
  },

  // Update field visibility settings
  updateFieldVisibility: async (certificateId, data) => {
    const response = await fetch(`${API_URL}/certificates/${certificateId}/field-visibility`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
      body: JSON.stringify(data),
    });
    return response.json();
  },

  // Verify document (tiered access)
  verify: async (certificateId, accessKey = '') => {
    const response = await fetch(`${API_URL}/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
      body: JSON.stringify({ certificateId, accessKey }),
    });
    return response.json();
  },

  // Quick verify (primary details only)
  quickVerify: async (certificateId) => {
    const response = await fetch(`${API_URL}/verify/quick/${certificateId}`, {
      headers: getAuthHeaders(),
    });
    return response.json();
  },

  // Request full access from document owner
  requestFullAccess: async (certificateId, data) => {
    const response = await fetch(`${API_URL}/verify/request-access/${certificateId}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    });
    return response.json();
  },

  // Approve access request and send email to requester
  approveAccessRequest: async (certificateId, data) => {
    const response = await fetch(`${API_URL}/certificates/${certificateId}/approve-request`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
      body: JSON.stringify(data),
    });
    return response.json();
  },

  // Download document (requires access key)
  getDownloadUrl: (certificateId, accessKey) => {
    return `${API_URL}/download/${certificateId}?accessKey=${accessKey}`;
  },

  // Get preview URL for uploaded files
  getPreviewUrl: (certificateId) => {
    return `${API_URL}/preview/${certificateId}`;
  },

  // Health check
  health: async () => {
    const response = await fetch(`${API_URL}/health`);
    return response.json();
  },

  // ==================== ADMIN ====================

  // Get dashboard statistics
  getStats: async () => {
    const response = await fetch(`${API_URL}/stats`, {
      headers: getAuthHeaders(),
    });
    return response.json();
  },

  // Issue a new certificate (admin)
  issueCertificate: async (data) => {
    const response = await fetch(`${API_URL}/certificates/issue`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
      body: JSON.stringify(data),
    });
    return response.json();
  },

  // Issue document (any user)
  issueUserDocument: async (data) => {
    const response = await fetch(`${API_URL}/documents/issue`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
      body: JSON.stringify(data),
    });
    return response.json();
  },

  // Bulk issue documents (any user)
  bulkIssueDocuments: async (documents) => {
    const response = await fetch(`${API_URL}/documents/bulk-issue`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
      body: JSON.stringify({ documents }),
    });
    return response.json();
  },

  // Save WYSIWYG document (any user)
  saveWYSIWYGDocument: async (data) => {
    const response = await fetch(`${API_URL}/documents/wysiwyg`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
      body: JSON.stringify(data),
    });
    return response.json();
  },

  // Get user's issued documents
  getIssuedDocuments: async () => {
    const response = await fetch(`${API_URL}/documents/issued`, {
      headers: getAuthHeaders(),
    });
    return response.json();
  },

  // Delete/revoke a certificate
  deleteCertificate: async (certificateId) => {
    const response = await fetch(`${API_URL}/certificates/${certificateId}`, {
      method: 'DELETE',
      headers: getAuthHeaders(),
    });
    return response.json();
  },

  // Revoke a certificate (admin only)
  revokeCertificate: async (certificateId, reason) => {
    const response = await fetch(`${API_URL}/certificates/${certificateId}/revoke`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
      body: JSON.stringify({ reason }),
    });
    return response.json();
  },

  // Reinstate a revoked certificate (admin only)
  reinstateCertificate: async (certificateId) => {
    const response = await fetch(`${API_URL}/certificates/${certificateId}/reinstate`, {
      method: 'PUT',
      headers: getAuthHeaders(),
    });
    return response.json();
  },

  // Reissue a certificate (admin only)
  reissueCertificate: async (certificateId, updates = {}) => {
    const response = await fetch(`${API_URL}/certificates/${certificateId}/reissue`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
      body: JSON.stringify({ updates }),
    });
    return response.json();
  },

  // ==================== USERS MANAGEMENT (ADMIN) ====================

  // Get all users
  getUsers: async () => {
    const response = await fetch(`${API_URL}/admin/users`, {
      headers: getAuthHeaders(),
    });
    return response.json();
  },

  // Update user role
  updateUserRole: async (userId, role) => {
    const response = await fetch(`${API_URL}/admin/users/${userId}/role`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
      body: JSON.stringify({ role }),
    });
    return response.json();
  },

  // Update user status
  updateUserStatus: async (userId, status) => {
    const response = await fetch(`${API_URL}/admin/users/${userId}/status`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
      body: JSON.stringify({ status }),
    });
    return response.json();
  },

  // Delete user
  deleteUser: async (userId) => {
    const response = await fetch(`${API_URL}/admin/users/${userId}`, {
      method: 'DELETE',
      headers: getAuthHeaders(),
    });
    return response.json();
  },

  // ==================== PROFILE SETTINGS ====================

  // Get user profile
  getProfile: async () => {
    const response = await fetch(`${API_URL}/auth/me`, {
      headers: getAuthHeaders(),
    });
    return response.json();
  },

  // Update user profile
  updateProfile: async (data) => {
    const response = await fetch(`${API_URL}/auth/profile`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
      body: JSON.stringify(data),
    });
    return response.json();
  },

  // Change password
  changePassword: async (data) => {
    const response = await fetch(`${API_URL}/auth/change-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
      body: JSON.stringify(data),
    });
    return response.json();
  },

  // Disconnect OAuth provider
  disconnectOAuth: async (provider) => {
    const response = await fetch(`${API_URL}/auth/disconnect/${provider}`, {
      method: 'POST',
      headers: getAuthHeaders(),
    });
    return response.json();
  },

  // ==================== BATCH OPERATIONS ====================

  // Batch delete certificates (admin only)
  batchDelete: async (certificateIds) => {
    const response = await fetch(`${API_URL}/batch/delete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
      body: JSON.stringify({ certificateIds }),
    });
    return response.json();
  },

  // Batch revoke certificates (admin only)
  batchRevoke: async (certificateIds, reason) => {
    const response = await fetch(`${API_URL}/batch/revoke`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
      body: JSON.stringify({ certificateIds, reason }),
    });
    return response.json();
  },

  // Batch verify certificates
  batchVerify: async (certificateIds) => {
    const response = await fetch(`${API_URL}/batch/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ certificateIds }),
    });
    return response.json();
  },

  // Batch export certificates (admin only)
  batchExport: async (certificateIds, format = 'json') => {
    const response = await fetch(`${API_URL}/batch/export`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
      body: JSON.stringify({ certificateIds, format }),
    });
    
    if (format === 'csv') {
      const blob = await response.blob();
      return { success: true, blob };
    }
    return response.json();
  },

  // ==================== DASHBOARD ====================

  // Get user dashboard data
  getUserDashboard: async () => {
    const response = await fetch(`${API_URL}/dashboard/user`, {
      headers: getAuthHeaders(),
    });
    return response.json();
  },

  // Get widget configuration
  getWidgetConfig: async () => {
    const response = await fetch(`${API_URL}/dashboard/widgets`, {
      headers: getAuthHeaders(),
    });
    return response.json();
  },

  // Save widget configuration
  saveWidgetConfig: async (widgets) => {
    const response = await fetch(`${API_URL}/dashboard/widgets`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
      body: JSON.stringify({ widgets }),
    });
    return response.json();
  },

  // Get activity feed
  getActivityFeed: async ({ page = 1, limit = 20 } = {}) => {
    const params = new URLSearchParams({ page, limit });
    const response = await fetch(`${API_URL}/dashboard/activity-feed?${params}`, {
      headers: getAuthHeaders(),
    });
    return response.json();
  },

  // Get quick actions
  getQuickActions: async () => {
    const response = await fetch(`${API_URL}/dashboard/quick-actions`, {
      headers: getAuthHeaders(),
    });
    return response.json();
  },

  // ==================== WEBHOOKS ====================

  // Get user's webhooks
  getWebhooks: async () => {
    const response = await fetch(`${API_URL}/webhooks`, {
      headers: getAuthHeaders(),
    });
    return response.json();
  },

  // Get available webhook events
  getWebhookEvents: async () => {
    const response = await fetch(`${API_URL}/webhooks/events`, {
      headers: getAuthHeaders(),
    });
    return response.json();
  },

  // Create webhook
  createWebhook: async (data) => {
    const response = await fetch(`${API_URL}/webhooks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
      body: JSON.stringify(data),
    });
    return response.json();
  },

  // Get webhook details
  getWebhook: async (webhookId) => {
    const response = await fetch(`${API_URL}/webhooks/${webhookId}`, {
      headers: getAuthHeaders(),
    });
    return response.json();
  },

  // Update webhook
  updateWebhook: async (webhookId, updates) => {
    const response = await fetch(`${API_URL}/webhooks/${webhookId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
      body: JSON.stringify(updates),
    });
    return response.json();
  },

  // Delete webhook
  deleteWebhook: async (webhookId) => {
    const response = await fetch(`${API_URL}/webhooks/${webhookId}`, {
      method: 'DELETE',
      headers: getAuthHeaders(),
    });
    return response.json();
  },

  // Test webhook
  testWebhook: async (webhookId) => {
    const response = await fetch(`${API_URL}/webhooks/${webhookId}/test`, {
      method: 'POST',
      headers: getAuthHeaders(),
    });
    return response.json();
  },

  // Regenerate webhook secret
  regenerateWebhookSecret: async (webhookId) => {
    const response = await fetch(`${API_URL}/webhooks/${webhookId}/regenerate-secret`, {
      method: 'POST',
      headers: getAuthHeaders(),
    });
    return response.json();
  },

  // Get webhook deliveries
  getWebhookDeliveries: async (webhookId, { limit = 50, status } = {}) => {
    const params = new URLSearchParams();
    if (limit) params.append('limit', limit);
    if (status) params.append('status', status);
    
    const response = await fetch(`${API_URL}/webhooks/${webhookId}/deliveries?${params}`, {
      headers: getAuthHeaders(),
    });
    return response.json();
  },

  // Retry failed delivery
  retryWebhookDelivery: async (webhookId, deliveryId) => {
    const response = await fetch(`${API_URL}/webhooks/${webhookId}/deliveries/${deliveryId}/retry`, {
      method: 'POST',
      headers: getAuthHeaders(),
    });
    return response.json();
  },

  // ==================== SHARING & COLLABORATION ====================

  // Create share link
  createShare: async (certificateId, options = {}) => {
    const response = await fetch(`${API_URL}/shares`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
      body: JSON.stringify({ certificateId, ...options }),
    });
    return response.json();
  },

  // Get user's shares
  getShares: async () => {
    const response = await fetch(`${API_URL}/shares`, {
      headers: getAuthHeaders(),
    });
    return response.json();
  },

  // Get shares for a certificate
  getCertificateShares: async (certificateId) => {
    const response = await fetch(`${API_URL}/shares/certificate/${certificateId}`, {
      headers: getAuthHeaders(),
    });
    return response.json();
  },

  // Access shared certificate (public)
  accessShare: async (token) => {
    const response = await fetch(`${API_URL}/shares/${token}`);
    return response.json();
  },

  // Verify password for protected share
  verifySharePassword: async (token, password) => {
    const response = await fetch(`${API_URL}/shares/${token}/verify`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password }),
    });
    return response.json();
  },

  // Update share settings
  updateShare: async (shareId, updates) => {
    const response = await fetch(`${API_URL}/shares/${shareId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
      body: JSON.stringify(updates),
    });
    return response.json();
  },

  // Revoke share
  revokeShare: async (shareId, reason) => {
    const response = await fetch(`${API_URL}/shares/${shareId}`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
      body: JSON.stringify({ reason }),
    });
    return response.json();
  },

  // Get share analytics
  getShareAnalytics: async (shareId) => {
    const response = await fetch(`${API_URL}/shares/${shareId}/analytics`, {
      headers: getAuthHeaders(),
    });
    return response.json();
  },

  // ==================== FIELD VISIBILITY CONTROL ====================

  // Get field visibility settings for a certificate
  getFieldVisibility: async (certificateId) => {
    const response = await fetch(`${API_URL}/certificates/${certificateId}/field-visibility`, {
      headers: getAuthHeaders(),
    });
    return response.json();
  },

  // Update field visibility settings
  updateFieldVisibility: async (certificateId, settings) => {
    const response = await fetch(`${API_URL}/certificates/${certificateId}/field-visibility`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
      body: JSON.stringify(settings),
    });
    return response.json();
  },

  // ==================== DOCUMENT VERSIONING ====================

  // Get version history for a certificate
  getVersionHistory: async (certificateId, { limit = 50, includeArchived = false } = {}) => {
    const params = new URLSearchParams();
    if (limit) params.append('limit', limit);
    if (includeArchived) params.append('includeArchived', includeArchived);
    
    const response = await fetch(`${API_URL}/certificates/${certificateId}/versions?${params}`, {
      headers: getAuthHeaders(),
    });
    return response.json();
  },

  // Get specific version
  getVersion: async (certificateId, versionId) => {
    const response = await fetch(`${API_URL}/certificates/${certificateId}/versions/${versionId}`, {
      headers: getAuthHeaders(),
    });
    return response.json();
  },

  // Create new version
  createVersion: async (certificateId, { changeType, changeDescription, changedFields } = {}) => {
    const response = await fetch(`${API_URL}/certificates/${certificateId}/versions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
      body: JSON.stringify({ changeType, changeDescription, changedFields }),
    });
    return response.json();
  },

  // Compare two versions
  compareVersions: async (certificateId, version1, version2) => {
    const response = await fetch(`${API_URL}/certificates/${certificateId}/versions/compare`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
      body: JSON.stringify({ version1, version2 }),
    });
    return response.json();
  },

  // Rollback to a specific version
  rollbackToVersion: async (certificateId, versionId) => {
    const response = await fetch(`${API_URL}/certificates/${certificateId}/versions/${versionId}/rollback`, {
      method: 'POST',
      headers: getAuthHeaders(),
    });
    return response.json();
  },

  // Archive a version (admin only)
  archiveVersion: async (certificateId, versionId) => {
    const response = await fetch(`${API_URL}/certificates/${certificateId}/versions/${versionId}`, {
      method: 'DELETE',
      headers: getAuthHeaders(),
    });
    return response.json();
  },

  // ==================== EXPORT OPERATIONS ====================

  // Export single certificate
  exportCertificate: async (certificateId, format = 'json') => {
    const response = await fetch(`${API_URL}/export/certificate/${certificateId}?format=${format}`, {
      headers: getAuthHeaders(),
    });
    
    if (format === 'csv' || format === 'html') {
      const blob = await response.blob();
      const filename = format === 'csv' 
        ? `certificate-${certificateId}.csv` 
        : `certificate-${certificateId}.html`;
      return { success: true, blob, filename };
    }
    return response.json();
  },

  // Export multiple certificates
  exportCertificates: async ({ format = 'json', status, startDate, endDate, limit } = {}) => {
    const params = new URLSearchParams({ format });
    if (status) params.append('status', status);
    if (startDate) params.append('startDate', startDate);
    if (endDate) params.append('endDate', endDate);
    if (limit) params.append('limit', limit);
    
    const response = await fetch(`${API_URL}/export/certificates?${params}`, {
      headers: getAuthHeaders(),
    });
    
    if (format === 'csv') {
      const blob = await response.blob();
      return { success: true, blob, filename: `certificates-export-${Date.now()}.csv` };
    }
    return response.json();
  },

  // Export audit logs (admin only)
  exportAuditLogs: async ({ format = 'json', action, startDate, endDate, limit } = {}) => {
    const params = new URLSearchParams({ format });
    if (action) params.append('action', action);
    if (startDate) params.append('startDate', startDate);
    if (endDate) params.append('endDate', endDate);
    if (limit) params.append('limit', limit);
    
    const response = await fetch(`${API_URL}/export/audit-logs?${params}`, {
      headers: getAuthHeaders(),
    });
    
    if (format === 'csv') {
      const blob = await response.blob();
      return { success: true, blob, filename: `audit-logs-export-${Date.now()}.csv` };
    }
    return response.json();
  },

  // Export summary report (admin only)
  exportReport: async ({ format = 'json', startDate, endDate } = {}) => {
    const params = new URLSearchParams({ format });
    if (startDate) params.append('startDate', startDate);
    if (endDate) params.append('endDate', endDate);
    
    const response = await fetch(`${API_URL}/export/report?${params}`, {
      headers: getAuthHeaders(),
    });
    
    if (format === 'csv' || format === 'html') {
      const blob = await response.blob();
      const filename = format === 'csv' 
        ? `report-${Date.now()}.csv` 
        : `report-${Date.now()}.html`;
      return { success: true, blob, filename };
    }
    return response.json();
  },

  // Helper to download blob
  downloadBlob: (blob, filename) => {
    const url = window.URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    window.URL.revokeObjectURL(url);
    document.body.removeChild(a);
  },

  // ==================== WYSIWYG DOCUMENTS ====================

  // Create document from WYSIWYG editor
  createWYSIWYGDocument: async (data) => {
    const response = await fetch(`${API_URL}/documents/wysiwyg`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
      body: JSON.stringify(data),
    });
    return response.json();
  },

  // Update WYSIWYG document
  updateWYSIWYGDocument: async (documentId, data) => {
    const response = await fetch(`${API_URL}/documents/wysiwyg/${documentId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
      body: JSON.stringify(data),
    });
    return response.json();
  },

  // Get WYSIWYG document for editing
  getWYSIWYGDocument: async (documentId) => {
    const response = await fetch(`${API_URL}/documents/wysiwyg/${documentId}`, {
      headers: getAuthHeaders(),
    });
    return response.json();
  },

  // ==================== BLOCKCHAIN ====================

  // Get blockchain status
  getBlockchainStatus: async () => {
    const response = await fetch(`${API_URL}/blockchain/status`, {
      headers: getAuthHeaders(),
    });
    return response.json();
  },

  // Verify document on blockchain
  verifyOnBlockchain: async (documentId) => {
    const response = await fetch(`${API_URL}/blockchain/verify/${documentId}`, {
      headers: getAuthHeaders(),
    });
    return response.json();
  },

  // Get blockchain transaction details
  getBlockchainTransaction: async (documentId) => {
    const response = await fetch(`${API_URL}/blockchain/transaction/${documentId}`, {
      headers: getAuthHeaders(),
    });
    return response.json();
  },

  // ==================== AI SERVICES ====================

  // Extract fields from document using AI
  aiExtract: async (text, documentType = null, filePath = null) => {
    const response = await fetch(`${API_URL}/ai/extract`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
      body: JSON.stringify({ text, documentType, filePath }),
    });
    return response.json();
  },

  // Get AI suggestions for field value
  aiSuggest: async (fieldName, partialValue, context = {}) => {
    const response = await fetch(`${API_URL}/ai/suggest`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
      body: JSON.stringify({ fieldName, partialValue, context }),
    });
    return response.json();
  },

  // Validate and enhance extracted data
  aiValidate: async (fields, documentType) => {
    const response = await fetch(`${API_URL}/ai/validate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
      body: JSON.stringify({ fields, documentType }),
    });
    return response.json();
  },

  // Get supported document types
  getDocumentTypes: async () => {
    const response = await fetch(`${API_URL}/ai/document-types`, {
      headers: getAuthHeaders(),
    });
    return response.json();
  },

  // Get recommended fields for document type
  getRecommendedFields: async (documentType) => {
    const response = await fetch(`${API_URL}/ai/fields/${documentType}`, {
      headers: getAuthHeaders(),
    });
    return response.json();
  },

  // Generate document summary
  generateSummary: async (text, documentType) => {
    const response = await fetch(`${API_URL}/ai/summary`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
      body: JSON.stringify({ text, documentType }),
    });
    return response.json();
  },

  // Get AI service status
  getAIStatus: async () => {
    const response = await fetch(`${API_URL}/ai/status`, {
      headers: getAuthHeaders(),
    });
    return response.json();
  },

  // ==================== TEMPLATES ====================

  // Get templates
  getTemplates: async (options = {}) => {
    const params = new URLSearchParams();
    if (options.category) params.append('category', options.category);
    if (options.search) params.append('search', options.search);
    if (options.page) params.append('page', options.page);
    if (options.limit) params.append('limit', options.limit);
    if (options.includePublic !== undefined) params.append('includePublic', options.includePublic);
    
    const response = await fetch(`${API_URL}/templates?${params}`, {
      headers: getAuthHeaders(),
    });
    return response.json();
  },

  // Get single template
  getTemplate: async (id) => {
    const response = await fetch(`${API_URL}/templates/${id}`, {
      headers: getAuthHeaders(),
    });
    return response.json();
  },

  // Create template
  createTemplate: async (templateData) => {
    const response = await fetch(`${API_URL}/templates`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
      body: JSON.stringify(templateData),
    });
    return response.json();
  },

  // Update template
  updateTemplate: async (id, updates) => {
    const response = await fetch(`${API_URL}/templates/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
      body: JSON.stringify(updates),
    });
    return response.json();
  },

  // Delete template
  deleteTemplate: async (id) => {
    const response = await fetch(`${API_URL}/templates/${id}`, {
      method: 'DELETE',
      headers: getAuthHeaders(),
    });
    return response.json();
  },

  // Duplicate template
  duplicateTemplate: async (id) => {
    const response = await fetch(`${API_URL}/templates/${id}/duplicate`, {
      method: 'POST',
      headers: getAuthHeaders(),
    });
    return response.json();
  },

  // Record template usage
  recordTemplateUsage: async (id) => {
    const response = await fetch(`${API_URL}/templates/${id}/use`, {
      method: 'POST',
      headers: getAuthHeaders(),
    });
    return response.json();
  },

  // Get template categories
  getTemplateCategories: async () => {
    const response = await fetch(`${API_URL}/templates/categories/list`, {
      headers: getAuthHeaders(),
    });
    return response.json();
  },

  // ==================== AUDIT LOGS (ADMIN) ====================

  // Get audit logs
  getAuditLogs: async (options = {}) => {
    const params = new URLSearchParams();
    if (options.action) params.append('action', options.action);
    if (options.userId) params.append('userId', options.userId);
    if (options.targetType) params.append('targetType', options.targetType);
    if (options.targetId) params.append('targetId', options.targetId);
    if (options.status) params.append('status', options.status);
    if (options.startDate) params.append('startDate', options.startDate);
    if (options.endDate) params.append('endDate', options.endDate);
    if (options.page) params.append('page', options.page);
    if (options.limit) params.append('limit', options.limit);
    
    const response = await fetch(`${API_URL}/admin/audit-logs?${params}`, {
      headers: getAuthHeaders(),
    });
    return response.json();
  },

  // Get audit log statistics
  getAuditLogStats: async (days = 7) => {
    const response = await fetch(`${API_URL}/admin/audit-logs/stats?days=${days}`, {
      headers: getAuthHeaders(),
    });
    return response.json();
  },

  // Get user activity summary
  getUserAuditSummary: async (userId, days = 30) => {
    const response = await fetch(`${API_URL}/admin/audit-logs/user/${userId}?days=${days}`, {
      headers: getAuthHeaders(),
    });
    return response.json();
  },

  // ==================== SYSTEM SETTINGS (ADMIN) ====================

  // Get system settings
  getSystemSettings: async () => {
    const response = await fetch(`${API_URL}/admin/settings`, {
      headers: getAuthHeaders(),
    });
    return response.json();
  },

  // Update system settings
  updateSystemSettings: async (settings) => {
    const response = await fetch(`${API_URL}/admin/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
      body: JSON.stringify(settings),
    });
    return response.json();
  },

  // ==================== GAS ESTIMATION ====================

  // Get current gas prices
  getGasPrices: async () => {
    const response = await fetch(`${API_URL}/blockchain/gas/prices`, {
      headers: getAuthHeaders(),
    });
    return response.json();
  },

  // Estimate gas for operation
  estimateGas: async (operation, params = {}) => {
    const response = await fetch(`${API_URL}/blockchain/gas/estimate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
      body: JSON.stringify({ operation, ...params }),
    });
    return response.json();
  },

  // Get wallet balance
  getWalletBalance: async () => {
    const response = await fetch(`${API_URL}/blockchain/wallet`, {
      headers: getAuthHeaders(),
    });
    return response.json();
  },

  // ==================== ANALYTICS ====================

  // Get detailed analytics (admin)
  getDetailedAnalytics: async () => {
    const response = await fetch(`${API_URL}/analytics/detailed`, {
      headers: getAuthHeaders(),
    });
    return response.json();
  },

  // Get realtime analytics (admin)
  getRealtimeAnalytics: async () => {
    const response = await fetch(`${API_URL}/analytics/realtime`, {
      headers: getAuthHeaders(),
    });
    return response.json();
  },

  // ==================== CACHE ====================

  // Get cache stats (admin)
  getCacheStats: async () => {
    const response = await fetch(`${API_URL}/cache/stats`, {
      headers: getAuthHeaders(),
    });
    return response.json();
  },

  // Invalidate cache entry (admin)
  invalidateCache: async (type, id) => {
    const response = await fetch(`${API_URL}/cache/invalidate/${type}/${id}`, {
      method: 'DELETE',
      headers: getAuthHeaders(),
    });
    return response.json();
  },

  // ==================== NOTIFICATIONS ====================

  // Get notifications
  getNotifications: async (options = {}) => {
    const params = new URLSearchParams();
    if (options.limit) params.append('limit', options.limit);
    if (options.offset) params.append('offset', options.offset);
    if (options.unreadOnly) params.append('unreadOnly', options.unreadOnly);
    
    const response = await fetch(`${API_URL}/notifications?${params}`, {
      headers: getAuthHeaders(),
    });
    return response.json();
  },

  // Get unread notification count
  getUnreadNotificationCount: async () => {
    const response = await fetch(`${API_URL}/notifications/unread-count`, {
      headers: getAuthHeaders(),
    });
    return response.json();
  },

  // Mark notification as read
  markNotificationRead: async (id) => {
    const response = await fetch(`${API_URL}/notifications/${id}/read`, {
      method: 'PUT',
      headers: getAuthHeaders(),
    });
    return response.json();
  },

  // Mark all notifications as read
  markAllNotificationsRead: async () => {
    const response = await fetch(`${API_URL}/notifications/mark-all-read`, {
      method: 'PUT',
      headers: getAuthHeaders(),
    });
    return response.json();
  },

  // Delete notification
  deleteNotification: async (id) => {
    const response = await fetch(`${API_URL}/notifications/${id}`, {
      method: 'DELETE',
      headers: getAuthHeaders(),
    });
    return response.json();
  },

  // Delete all notifications
  deleteAllNotifications: async () => {
    const response = await fetch(`${API_URL}/notifications`, {
      method: 'DELETE',
      headers: getAuthHeaders(),
    });
    return response.json();
  },

  // ==================== LEGAL & COMPLIANCE (GDPR/DPDP) ====================

  // Update consent preferences
  updateConsent: async (consentData) => {
    const response = await fetch(`${API_URL}/consent`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...getAuthHeaders(),
      },
      body: JSON.stringify(consentData),
    });
    return response.json();
  },

  // Get current consent status
  getConsent: async () => {
    const response = await fetch(`${API_URL}/consent`, {
      headers: getAuthHeaders(),
    });
    return response.json();
  },

  // Request data export (GDPR Right to Portability)
  requestDataExport: async () => {
    const response = await fetch(`${API_URL}/data-request/export`, {
      method: 'POST',
      headers: getAuthHeaders(),
    });
    return response.json();
  },

  // Request account deletion (GDPR Right to Erasure)
  requestDeletion: async (confirmEmail, reason) => {
    const response = await fetch(`${API_URL}/data-request/deletion`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...getAuthHeaders(),
      },
      body: JSON.stringify({ confirmEmail, reason }),
    });
    return response.json();
  },

  // Cancel deletion request
  cancelDeletion: async () => {
    const response = await fetch(`${API_URL}/data-request/cancel-deletion`, {
      method: 'POST',
      headers: getAuthHeaders(),
    });
    return response.json();
  },

  // Get privacy policy
  getPrivacyPolicy: async () => {
    const response = await fetch(`${API_URL}/privacy-policy`);
    return response.json();
  },

  // ==================== AI FORGERY DETECTION ====================

  // Analyze document for forgery
  analyzeForgery: async (documentData, documentType = 'general') => {
    const response = await fetch(`${API_URL}/ai/forgery-detect`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...getAuthHeaders(),
      },
      body: JSON.stringify({ documentData, documentType }),
    });
    return response.json();
  },

  // Upload and analyze document for forgery
  analyzeForgeryFile: async (file, documentType = 'general') => {
    const formData = new FormData();
    formData.append('document', file);
    formData.append('documentType', documentType);
    
    const headers = getAuthHeaders();
    delete headers['Content-Type'];
    
    const response = await fetch(`${API_URL}/ai/forgery-detect`, {
      method: 'POST',
      headers,
      body: formData,
    });
    return response.json();
  },

  // Verify document integrity against stored hash
  verifyIntegrity: async (documentId, documentData) => {
    const response = await fetch(`${API_URL}/ai/verify-integrity`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...getAuthHeaders(),
      },
      body: JSON.stringify({ documentId, documentData }),
    });
    return response.json();
  },
};

export default api;
