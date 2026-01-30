import { useState, useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Link } from 'react-router-dom';
import { 
  HiBell, 
  HiCheck, 
  HiCheckCircle, 
  HiTrash, 
  HiX,
  HiDocumentText,
  HiExclamationCircle,
  HiShieldCheck,
  HiDocumentDuplicate,
  HiBan,
  HiSpeakerphone,
  HiKey,
  HiDownload,
  HiMail
} from 'react-icons/hi';
import api from '../services/api';
import toast from 'react-hot-toast';

const notificationIcons = {
  certificate_created: HiDocumentText,
  certificate_verified: HiCheckCircle,
  certificate_revoked: HiBan,
  certificate_reinstated: HiShieldCheck,
  certificate_reissued: HiDocumentDuplicate,
  certificate_deleted: HiTrash,
  verification_success: HiCheckCircle,
  verification_failed: HiExclamationCircle,
  system_announcement: HiSpeakerphone,
  account_update: HiCheckCircle,
  access_request: HiKey,
  download_request: HiDownload
};

const notificationColors = {
  certificate_created: 'text-green-400 bg-green-500/20',
  certificate_verified: 'text-blue-400 bg-blue-500/20',
  certificate_revoked: 'text-orange-400 bg-orange-500/20',
  certificate_reinstated: 'text-green-400 bg-green-500/20',
  certificate_reissued: 'text-blue-400 bg-blue-500/20',
  certificate_deleted: 'text-red-400 bg-red-500/20',
  verification_success: 'text-green-400 bg-green-500/20',
  verification_failed: 'text-red-400 bg-red-500/20',
  system_announcement: 'text-purple-400 bg-purple-500/20',
  account_update: 'text-gray-400 bg-gray-500/20',
  access_request: 'text-yellow-400 bg-yellow-500/20',
  download_request: 'text-blue-400 bg-blue-500/20'
};

const NotificationBell = () => {
  const [isOpen, setIsOpen] = useState(false);
  const [notifications, setNotifications] = useState([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [loading, setLoading] = useState(false);
  const dropdownRef = useRef(null);

  // Fetch unread count on mount and periodically
  useEffect(() => {
    fetchUnreadCount();
    const interval = setInterval(fetchUnreadCount, 30000); // Every 30 seconds
    return () => clearInterval(interval);
  }, []);

  // Close dropdown when clicking outside
  useEffect(() => {
    const handleClickOutside = (event) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target)) {
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const fetchUnreadCount = async () => {
    try {
      const response = await api.getUnreadNotificationCount();
      if (response.success) {
        setUnreadCount(response.unreadCount);
      }
    } catch (error) {
      console.error('Failed to fetch unread count:', error);
    }
  };

  const fetchNotifications = async () => {
    setLoading(true);
    try {
      const response = await api.getNotifications({ limit: 10 });
      if (response.success) {
        setNotifications(response.notifications);
        setUnreadCount(response.unreadCount);
      }
    } catch (error) {
      console.error('Failed to fetch notifications:', error);
    } finally {
      setLoading(false);
    }
  };

  const handleOpen = () => {
    setIsOpen(!isOpen);
    if (!isOpen) {
      fetchNotifications();
    }
  };

  const handleMarkRead = async (id, e) => {
    e.stopPropagation();
    try {
      await api.markNotificationRead(id);
      setNotifications(notifications.map(n => 
        n._id === id ? { ...n, read: true } : n
      ));
      setUnreadCount(Math.max(0, unreadCount - 1));
    } catch (error) {
      console.error('Failed to mark notification as read:', error);
    }
  };

  const handleMarkAllRead = async () => {
    try {
      await api.markAllNotificationsRead();
      setNotifications(notifications.map(n => ({ ...n, read: true })));
      setUnreadCount(0);
    } catch (error) {
      console.error('Failed to mark all as read:', error);
    }
  };

  const handleDelete = async (id, e) => {
    e.stopPropagation();
    try {
      await api.deleteNotification(id);
      setNotifications(notifications.filter(n => n._id !== id));
      const deletedNotification = notifications.find(n => n._id === id);
      if (deletedNotification && !deletedNotification.read) {
        setUnreadCount(Math.max(0, unreadCount - 1));
      }
    } catch (error) {
      console.error('Failed to delete notification:', error);
    }
  };

  const handleApproveRequest = async (notification, e) => {
    e.stopPropagation();
    const { certificateId, requesterEmail, requesterName, requestType } = notification.data || {};
    
    if (!certificateId || !requesterEmail) {
      toast.error('Missing request information');
      return;
    }

    try {
      const isDownloadRequest = requestType === 'document_download';
      const response = await api.approveAccessRequest(certificateId, {
        requesterEmail,
        requesterName,
        requestType,
        includeAccessKey: true,
        includeDownloadLink: isDownloadRequest,
        message: `Your ${isDownloadRequest ? 'download' : 'access'} request has been approved.`
      });

      if (response.success) {
        toast.success(`Approval email sent to ${requesterEmail}`);
        // Mark the notification as read
        await api.markNotificationRead(notification._id);
        setNotifications(notifications.map(n => 
          n._id === notification._id ? { ...n, read: true } : n
        ));
        setUnreadCount(Math.max(0, unreadCount - 1));
      } else {
        toast.error(response.message || 'Failed to approve request');
      }
    } catch (error) {
      console.error('Failed to approve request:', error);
      toast.error('Failed to send approval email');
    }
  };

  const formatTime = (date) => {
    const now = new Date();
    const notificationDate = new Date(date);
    const diffMs = now - notificationDate;
    const diffMins = Math.floor(diffMs / 60000);
    const diffHours = Math.floor(diffMs / 3600000);
    const diffDays = Math.floor(diffMs / 86400000);

    if (diffMins < 1) return 'Just now';
    if (diffMins < 60) return `${diffMins}m ago`;
    if (diffHours < 24) return `${diffHours}h ago`;
    if (diffDays < 7) return `${diffDays}d ago`;
    return notificationDate.toLocaleDateString();
  };

  return (
    <div className="relative" ref={dropdownRef}>
      {/* Bell Button */}
      <button
        onClick={handleOpen}
        className="relative p-2 text-gray-400 hover:text-white hover:bg-white/10 rounded-lg transition-colors"
      >
        <HiBell className="w-5 h-5" />
        {unreadCount > 0 && (
          <motion.span
            initial={{ scale: 0 }}
            animate={{ scale: 1 }}
            className="absolute -top-1 -right-1 w-5 h-5 bg-red-500 text-white text-xs font-bold rounded-full flex items-center justify-center"
          >
            {unreadCount > 9 ? '9+' : unreadCount}
          </motion.span>
        )}
      </button>

      {/* Dropdown */}
      <AnimatePresence>
        {isOpen && (
          <motion.div
            initial={{ opacity: 0, y: -10, scale: 0.95 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -10, scale: 0.95 }}
            transition={{ duration: 0.15 }}
            className="absolute right-0 mt-2 w-80 sm:w-96 bg-gray-900 border border-white/10 rounded-xl shadow-2xl overflow-hidden z-50"
          >
            {/* Header */}
            <div className="flex items-center justify-between px-4 py-3 border-b border-white/10">
              <h3 className="text-white font-semibold">Notifications</h3>
              <div className="flex items-center gap-2">
                {unreadCount > 0 && (
                  <button
                    onClick={handleMarkAllRead}
                    className="text-xs text-primary-400 hover:text-primary-300 transition-colors"
                  >
                    Mark all read
                  </button>
                )}
                <button
                  onClick={() => setIsOpen(false)}
                  className="p-1 text-gray-400 hover:text-white hover:bg-white/10 rounded-lg transition-colors"
                >
                  <HiX className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Notification List */}
            <div className="max-h-96 overflow-y-auto">
              {loading ? (
                <div className="flex items-center justify-center py-8">
                  <div className="w-6 h-6 border-2 border-primary-500/30 border-t-primary-500 rounded-full animate-spin" />
                </div>
              ) : notifications.length === 0 ? (
                <div className="text-center py-8">
                  <HiBell className="w-12 h-12 text-gray-600 mx-auto mb-3" />
                  <p className="text-gray-400 text-sm">No notifications yet</p>
                </div>
              ) : (
                notifications.map((notification) => {
                  const Icon = notificationIcons[notification.type] || HiBell;
                  const colorClass = notificationColors[notification.type] || 'text-gray-400 bg-gray-500/20';
                  
                  return (
                    <motion.div
                      key={notification._id}
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      exit={{ opacity: 0 }}
                      className={`px-4 py-3 border-b border-white/5 hover:bg-white/5 transition-colors ${
                        !notification.read ? 'bg-primary-500/5' : ''
                      }`}
                    >
                      <div className="flex gap-3">
                        {/* Icon */}
                        <div className={`p-2 rounded-lg ${colorClass} flex-shrink-0`}>
                          <Icon className="w-4 h-4" />
                        </div>
                        
                        {/* Content */}
                        <div className="flex-1 min-w-0">
                          <div className="flex items-start justify-between gap-2">
                            <p className={`text-sm font-medium ${notification.read ? 'text-gray-300' : 'text-white'}`}>
                              {notification.title}
                            </p>
                            <span className="text-xs text-gray-500 flex-shrink-0">
                              {formatTime(notification.createdAt)}
                            </span>
                          </div>
                          <p className="text-gray-400 text-sm mt-1 line-clamp-2">
                            {notification.message}
                          </p>
                          
                          {/* Actions */}
                          <div className="flex items-center gap-2 mt-2">
                            {/* Approve button for access/download requests */}
                            {(notification.type === 'access_request' || notification.type === 'download_request') && notification.data?.requesterEmail && (
                              <button
                                onClick={(e) => handleApproveRequest(notification, e)}
                                className="flex items-center gap-1 px-2 py-1 text-xs bg-green-600 hover:bg-green-500 text-white rounded-md transition-colors"
                              >
                                <HiMail className="w-3 h-3" />
                                Approve & Send
                              </button>
                            )}
                            {notification.data?.actionUrl && (
                              <Link
                                to={notification.data.actionUrl}
                                onClick={() => setIsOpen(false)}
                                className="text-xs text-primary-400 hover:text-primary-300 transition-colors"
                              >
                                View Details
                              </Link>
                            )}
                            <div className="flex-1" />
                            {!notification.read && (
                              <button
                                onClick={(e) => handleMarkRead(notification._id, e)}
                                className="p-1 text-gray-500 hover:text-green-400 transition-colors"
                                title="Mark as read"
                              >
                                <HiCheck className="w-4 h-4" />
                              </button>
                            )}
                            <button
                              onClick={(e) => handleDelete(notification._id, e)}
                              className="p-1 text-gray-500 hover:text-red-400 transition-colors"
                              title="Delete"
                            >
                              <HiTrash className="w-4 h-4" />
                            </button>
                          </div>
                        </div>
                        
                        {/* Unread indicator */}
                        {!notification.read && (
                          <div className="w-2 h-2 bg-primary-500 rounded-full flex-shrink-0 mt-2" />
                        )}
                      </div>
                    </motion.div>
                  );
                })
              )}
            </div>

            {/* Footer */}
            {notifications.length > 0 && (
              <div className="px-4 py-3 border-t border-white/10 text-center">
                <Link
                  to="/dashboard/notifications"
                  onClick={() => setIsOpen(false)}
                  className="text-sm text-primary-400 hover:text-primary-300 transition-colors"
                >
                  View all notifications
                </Link>
              </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};

export default NotificationBell;
