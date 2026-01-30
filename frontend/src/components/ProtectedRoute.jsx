import { Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';

/**
 * ProtectedRoute - Role and permission-based route protection
 * 
 * @param {ReactNode} children - Child components to render
 * @param {string[]} allowedRoles - Array of roles allowed to access this route
 * @param {string[]} requiredPermissions - Array of permissions required (user must have ALL)
 * @param {string[]} anyPermissions - Array of permissions (user must have at least ONE)
 */
const ProtectedRoute = ({ 
  children, 
  allowedRoles = [], 
  requiredPermissions = [],
  anyPermissions = []
}) => {
  const location = useLocation();
  const { isAuthenticated, user, hasPermission, hasAnyPermission, hasAllPermissions } = useAuth();

  // Not logged in - redirect to login
  if (!isAuthenticated) {
    return <Navigate to="/login" state={{ from: location }} replace />;
  }

  // Check role if specified
  if (allowedRoles.length > 0 && user && !allowedRoles.includes(user.role)) {
    // Redirect to appropriate dashboard based on role
    if (user.role === 'admin' || user.role === 'institution') {
      return <Navigate to="/admin" replace />;
    } else {
      return <Navigate to="/dashboard" replace />;
    }
  }

  // Check required permissions (must have ALL)
  if (requiredPermissions.length > 0 && !hasAllPermissions(requiredPermissions)) {
    return <Navigate to="/dashboard" state={{ error: 'Insufficient permissions' }} replace />;
  }

  // Check any permissions (must have at least ONE)
  if (anyPermissions.length > 0 && !hasAnyPermission(anyPermissions)) {
    return <Navigate to="/dashboard" state={{ error: 'Insufficient permissions' }} replace />;
  }

  return children;
};

export default ProtectedRoute;
