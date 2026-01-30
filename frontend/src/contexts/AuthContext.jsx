import { createContext, useContext, useEffect, useCallback, useState, useMemo } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import toast from 'react-hot-toast';
import api from '../services/api';

const AuthContext = createContext(null);

// Permission definitions (mirror of backend)
const permissionsByRole = {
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

/**
 * AuthProvider - Handles session management and auto-logout
 * Checks for session timeout and redirects to login when expired
 */
export const AuthProvider = ({ children }) => {
  const navigate = useNavigate();
  const location = useLocation();
  const [isAuthenticated, setIsAuthenticated] = useState(api.isAuthenticated());
  const [user, setUser] = useState(api.getCurrentUser());
  const [accounts, setAccounts] = useState(api.getStoredAccounts());

  // Check session and handle expiry
  const checkSession = useCallback(() => {
    const wasAuthenticated = isAuthenticated;
    const sessionValid = api.checkSession();
    
    if (wasAuthenticated && !sessionValid) {
      setIsAuthenticated(false);
      setUser(null);
      setAccounts(api.getStoredAccounts());
      toast.error('Session expired. Please log in again.');
      
      // Redirect to login with return URL
      const returnUrl = location.pathname !== '/login' ? location.pathname : '/dashboard';
      navigate('/login', { state: { from: returnUrl } });
    }
  }, [isAuthenticated, navigate, location.pathname]);

  // Update activity on user interactions
  const updateActivity = useCallback(() => {
    if (api.isAuthenticated()) {
      api.checkSession();
    }
  }, []);

  // Set up session check interval and activity listeners
  useEffect(() => {
    // Check session every minute
    const intervalId = setInterval(checkSession, 60000);

    // Update activity on user interactions
    const events = ['mousedown', 'keydown', 'scroll', 'touchstart'];
    events.forEach(event => {
      window.addEventListener(event, updateActivity, { passive: true });
    });

    return () => {
      clearInterval(intervalId);
      events.forEach(event => {
        window.removeEventListener(event, updateActivity);
      });
    };
  }, [checkSession, updateActivity]);

  // Update state when auth changes
  useEffect(() => {
    const handleStorageChange = () => {
      setIsAuthenticated(api.isAuthenticated());
      setUser(api.getCurrentUser());
      setAccounts(api.getStoredAccounts());
    };

    window.addEventListener('storage', handleStorageChange);
    return () => window.removeEventListener('storage', handleStorageChange);
  }, []);

  // Login handler
  const login = async (email, password) => {
    const result = await api.login(email, password);
    if (result.success) {
      setIsAuthenticated(true);
      setUser(result.data.user);
      setAccounts(api.getStoredAccounts());
    }
    return result;
  };

  // OAuth login handler (for use after OAuth redirect)
  const loginWithOAuth = useCallback((token, userData) => {
    api.storeOAuthLogin(token, userData);
    setIsAuthenticated(true);
    setUser(userData);
    setAccounts(api.getStoredAccounts());
  }, []);

  // Logout handler
  const logout = useCallback(() => {
    api.logout();
    setIsAuthenticated(false);
    setUser(null);
    setAccounts(api.getStoredAccounts());
    navigate('/login');
  }, [navigate]);

  // Logout all accounts
  const logoutAll = useCallback(() => {
    api.logoutAll();
    setIsAuthenticated(false);
    setUser(null);
    setAccounts([]);
    navigate('/login');
  }, [navigate]);

  // Switch account
  const switchAccount = useCallback((accountId) => {
    if (api.switchAccount(accountId)) {
      setIsAuthenticated(true);
      const currentUser = api.getCurrentUser();
      setUser(currentUser);
      setAccounts(api.getStoredAccounts());
      toast.success('Switched account successfully');
      // Redirect based on role
      if (currentUser?.role === 'admin' || currentUser?.role === 'institution') {
        navigate('/admin');
      } else {
        navigate('/dashboard');
      }
    } else {
      toast.error('Failed to switch account');
    }
  }, [navigate]);

  // Remove account
  const removeAccount = useCallback((accountId) => {
    api.removeAccount(accountId);
    setAccounts(api.getStoredAccounts());
    // If we removed the active account, update state
    if (!api.isAuthenticated()) {
      setIsAuthenticated(false);
      setUser(null);
    }
    toast.success('Account removed');
  }, []);

  // Get user's permissions based on role
  const permissions = useMemo(() => {
    if (!user?.role) return [];
    return permissionsByRole[user.role] || [];
  }, [user?.role]);

  // Check if user has a specific permission
  const hasPermission = useCallback((permission) => {
    return permissions.includes(permission);
  }, [permissions]);

  // Check if user has any of the specified permissions
  const hasAnyPermission = useCallback((permissionList) => {
    return permissionList.some(p => permissions.includes(p));
  }, [permissions]);

  // Check if user has all of the specified permissions
  const hasAllPermissions = useCallback((permissionList) => {
    return permissionList.every(p => permissions.includes(p));
  }, [permissions]);

  // Check if user is admin
  const isAdmin = useMemo(() => user?.role === 'admin', [user?.role]);

  // Check if user is institution
  const isInstitution = useMemo(() => user?.role === 'institution', [user?.role]);

  const value = {
    isAuthenticated,
    user,
    accounts,
    login,
    loginWithOAuth,
    logout,
    logoutAll,
    switchAccount,
    removeAccount,
    checkSession,
    getSessionTimeRemaining: api.getSessionTimeRemaining,
    // Permission helpers
    permissions,
    hasPermission,
    hasAnyPermission,
    hasAllPermissions,
    isAdmin,
    isInstitution,
  };

  return (
    <AuthContext.Provider value={value}>
      {children}
    </AuthContext.Provider>
  );
};

// Hook to use auth context
export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};

export default AuthProvider;
